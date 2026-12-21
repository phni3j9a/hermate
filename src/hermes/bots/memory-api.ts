// Agent memory over the gateway's HTTP routes (`hermes_cli/web_routers/status.py`,
// `agent/learning_graph.py`, `agent/learning_mutations.py`):
//   GET  /api/learning/graph?profile=         → nodes / edges / memory cards
//   GET  /api/learning/node?id=&profile=      → full entry (or SKILL.md) content
//   PUT  /api/learning/node {id, content, profile} → rewrite one entry (stripped by the server)
//   DELETE /api/learning/node {id, profile}   → archive a skill / remove a memory entry
//   GET  /api/config?profile=                 → memory.memory_char_limit / user_char_limit
// Pure TS over the client's `requestJson` and snapshot, so bun tests drive it with a fake.
// Unsupported gateways: old servers answer 404/405/501; a dev-attach connection has no HTTP
// session; an HTML/SPA fallback fails JSON parsing. Hermes' own 404s always name their cause
// (`Profile '…' does not exist.`, `memory node id is stale — refresh the graph`,
// `skill '…' not found`, `MEMORY.md not found`), so — exactly like skill-content-api — only a
// bare 404 (`Not Found` / no detail) is treated as "route missing"; detailed 404s propagate as
// ordinary failures. This keeps unknown profiles and vanished nodes distinct from an old Gateway.
import { DocumentSaveError, type DocumentLoadResult, type DocumentValue } from '../../features/documents/document-logic';
import { UnsafeProfileTargetError } from '../transport/profile-guard';
import {
  DEFAULT_MEMORY_LIMITS, MEMORY_BODY_PREVIEW_LIMIT, MEMORY_DELIMITER_LINE_ERROR_TEXT,
  MEMORY_FILE_NAMES, buildMemoryEntries, formatMemoryLimitMessage, formatNumberJa,
  isMemorySource, memoryCharCount, memoryContentHasDelimiterLine, parseMemoryNodeId, pythonStrip,
  resolveMemoryNodeIdAfterSaveWithFetch, type MemoryCard, type MemoryCluster, type MemoryEdge, type MemoryEntry,
  type MemoryGraph, type MemoryLimits, type MemoryNode, type MemoryNodeDetail,
  type MemoryNodeKind, type MemorySource,
} from '../../features/memory/memory-logic';

/** A gateway without these routes, or a connection with no HTTP session (dev-attach). */
export class MemoryUnavailable extends Error {}

export type MemoryClient = {
  getSnapshot(): { devAttach: boolean };
  requestJson<T>(path: string, init?: RequestInit): Promise<T>;
};

export const MEMORY_GRAPH_PATH = '/api/learning/graph';
export const MEMORY_NODE_PATH = '/api/learning/node';
const CONFIG_PATH = '/api/config';

function encodeProfile(profile: string): string {
  return encodeURIComponent(profile);
}

/** `GET /api/learning/graph?profile=…` */
export function memoryGraphPath(profile: string): string {
  return `${MEMORY_GRAPH_PATH}?profile=${encodeProfile(profile)}`;
}

/** `GET /api/learning/node?id=…&profile=…` */
export function memoryNodePath(profile: string, id: string): string {
  return `${MEMORY_NODE_PATH}?id=${encodeURIComponent(id)}&profile=${encodeProfile(profile)}`;
}

/** `PUT` / `DELETE /api/learning/node?profile=…` (the body also carries `profile`, per isTestHttpWrite). */
export function memoryNodeWritePath(profile: string): string {
  return `${MEMORY_NODE_PATH}?profile=${encodeProfile(profile)}`;
}

/** `GET /api/config?profile=…` (memory char limits live under `memory`). */
export function memoryConfigPath(profile: string): string {
  return `${CONFIG_PATH}?profile=${encodeProfile(profile)}`;
}

// ---------------------------------------------------------------- error helpers

type ErrorInfo = { status?: number; detail?: string; message?: string; data?: { detail?: unknown } };
const infoOf = (e: unknown): ErrorInfo => (e && typeof e === 'object' ? (e as ErrorInfo) : {});
const statusOf = (e: unknown): number | undefined => {
  const info = infoOf(e);
  if (typeof info.status === 'number' && Number.isFinite(info.status)) return info.status;
  const match = typeof info.message === 'string' ? /^(?:Gateway )?HTTP (\d{3})$/.exec(info.message.trim()) : null;
  return match ? Number(match[1]) : undefined;
};
const detailOf = (e: unknown): string | undefined => {
  const info = infoOf(e);
  if (typeof info.detail === 'string' && info.detail.trim()) return info.detail;
  const nested = info.data?.detail;
  return typeof nested === 'string' && nested.trim() ? nested : undefined;
};
const noHttp = (e: unknown) => e instanceof Error && e.message === 'No HTTP session';
const isJsonParse = (e: unknown) =>
  e instanceof SyntaxError || /JSON|Unexpected token|Unexpected end/i.test(String((e as Error | null)?.message ?? ''));
/** Only a bare `Not Found` (or no detail) is an old gateway without the route; any specific 404
 * detail (unknown profile, stale memory node, missing skill/file) comes from the route itself. */
const routeMissing = (detail: string | undefined) => !detail || detail === 'Not Found';

function unsupported(e: unknown): boolean {
  if (e instanceof MemoryUnavailable || noHttp(e) || isJsonParse(e)) return true;
  const status = statusOf(e);
  if (status === 405 || status === 501) return true;
  if (status === 404) return routeMissing(detailOf(e));
  return false;
}

async function call<T>(client: MemoryClient, path: string, init?: RequestInit): Promise<T> {
  if (client.getSnapshot().devAttach) throw new MemoryUnavailable();
  try {
    return await client.requestJson<T>(path, init);
  } catch (e) {
    if (unsupported(e)) throw new MemoryUnavailable();
    throw e;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const nonEmptyText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

// ---------------------------------------------------------------- graph parsing

function normalizeNode(raw: unknown): MemoryNode | null {
  if (!isRecord(raw)) return null;
  const id = nonEmptyText(raw.id);
  if (!id) return null;
  const kind: MemoryNodeKind = raw.kind === 'memory' ? 'memory' : raw.kind === 'skill' ? 'skill' : 'other';
  let memorySource: MemorySource | null = null;
  if (kind === 'memory') {
    if (isMemorySource(raw.memorySource)) memorySource = raw.memorySource;
    else memorySource = parseMemoryNodeId(id)?.source ?? null;
  }
  const category = nonEmptyText(raw.category);
  const rawUse = raw.useCount;
  const useCount = typeof rawUse === 'number' && Number.isFinite(rawUse) && rawUse >= 0 ? Math.trunc(rawUse) : 0;
  const timestamp = typeof raw.timestamp === 'number' && Number.isFinite(raw.timestamp) ? raw.timestamp : null;
  return {
    id,
    label: typeof raw.label === 'string' ? raw.label.trim() : '',
    kind,
    memorySource,
    category,
    useCount,
    timestamp,
    state: nonEmptyText(raw.state) ?? 'active',
    createdBy: nonEmptyText(raw.createdBy),
    pinned: raw.pinned === true,
  };
}

/**
 * Validate and normalize `build_learning_graph()` defensively. A non-object payload or one
 * without a `nodes` array is invalid (not "unsupported"); malformed individual nodes/edges/
 * cards are skipped. Unknown node kinds become `other`; dangling/self/duplicate edges are dropped.
 */
export function normalizeMemoryGraph(raw: unknown): MemoryGraph {
  if (!isRecord(raw) || !Array.isArray(raw.nodes)) throw Error('Invalid memory graph response');

  const nodes: MemoryNode[] = [];
  const seenNodes = new Set<string>();
  for (const entry of raw.nodes) {
    const node = normalizeNode(entry);
    if (!node || seenNodes.has(node.id)) continue;
    seenNodes.add(node.id);
    nodes.push(node);
  }

  const edges: MemoryEdge[] = [];
  const seenEdges = new Set<string>();
  if (Array.isArray(raw.edges)) {
    for (const entry of raw.edges) {
      if (!isRecord(entry)) continue;
      const source = nonEmptyText(entry.source);
      const target = nonEmptyText(entry.target);
      if (!source || !target || source === target) continue;
      if (!seenNodes.has(source) || !seenNodes.has(target)) continue;
      const key = source < target ? `${source}\u0000${target}` : `${target}\u0000${source}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      edges.push({ source, target });
    }
  }

  const hasMemoryCards = Array.isArray(raw.memory);
  const cards: MemoryCard[] = [];
  if (Array.isArray(raw.memory)) {
    raw.memory.forEach((entry, index) => {
      if (!isRecord(entry) || !isMemorySource(entry.source)) return;
      const body = typeof entry.body === 'string' ? entry.body : '';
      cards.push({
        index,
        source: entry.source,
        title: typeof entry.title === 'string' ? entry.title : '',
        body,
        // The server slices `chunk[:1200]`: anything at/above that cap (or a non-string
        // body) cannot be trusted as the full entry text.
        bodyComplete: typeof entry.body === 'string' && memoryCharCount(body) < MEMORY_BODY_PREVIEW_LIMIT,
        fingerprint: nonEmptyText(entry.fingerprint),
        timestamp: typeof entry.timestamp === 'number' && Number.isFinite(entry.timestamp) ? entry.timestamp : null,
      });
    });
  }

  const clusters: MemoryCluster[] = [];
  if (Array.isArray(raw.clusters)) {
    for (const entry of raw.clusters) {
      if (!isRecord(entry)) continue;
      const category = nonEmptyText(entry.category);
      const count = typeof entry.count === 'number' && Number.isFinite(entry.count) && entry.count >= 0
        ? Math.trunc(entry.count)
        : null;
      if (!category || count === null) continue;
      clusters.push({ category, count });
    }
  }

  const stats = isRecord(raw.stats) ? { ...raw.stats } : {};

  return { nodes, edges, cards, hasMemoryCards, clusters, stats };
}

export async function fetchMemoryGraph(client: MemoryClient, profile: string): Promise<MemoryGraph> {
  const raw = await call<unknown>(client, memoryGraphPath(profile));
  return normalizeMemoryGraph(raw);
}

// ---------------------------------------------------------------- limits (/api/config)

function validLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value > 0;
}

/** Parse `memory.memory_char_limit` / `memory.user_char_limit`; missing/invalid → defaults. */
export function parseMemoryLimits(raw: unknown): MemoryLimits {
  const memory = isRecord(raw) && isRecord(raw.memory) ? raw.memory : null;
  const memoryLimit = memory && validLimit(memory.memory_char_limit)
    ? memory.memory_char_limit
    : DEFAULT_MEMORY_LIMITS.memory;
  const profileLimit = memory && validLimit(memory.user_char_limit)
    ? memory.user_char_limit
    : DEFAULT_MEMORY_LIMITS.profile;
  return { memory: memoryLimit, profile: profileLimit };
}

/** Limits never reject: config failures fall back to the Hermes defaults so the screen still loads. */
export async function fetchMemoryLimits(client: MemoryClient, profile: string): Promise<MemoryLimits> {
  if (client.getSnapshot().devAttach) return { ...DEFAULT_MEMORY_LIMITS };
  try {
    const raw = await client.requestJson<unknown>(memoryConfigPath(profile));
    return parseMemoryLimits(raw);
  } catch {
    return { ...DEFAULT_MEMORY_LIMITS };
  }
}

/** Screen load contract: graph + limits, with an unsupported gateway as a value. */
export type MemoryGraphLoad = { unsupported: true } | { graph: MemoryGraph; limits: MemoryLimits };

export async function loadMemoryGraph(client: MemoryClient, profile: string): Promise<MemoryGraphLoad> {
  try {
    const [graph, limits] = await Promise.all([
      fetchMemoryGraph(client, profile),
      fetchMemoryLimits(client, profile),
    ]);
    return { graph, limits };
  } catch (e) {
    if (e instanceof MemoryUnavailable) return { unsupported: true };
    throw e;
  }
}

// ---------------------------------------------------------------- node detail / save

/** `GET /api/learning/node?id=&profile=` → full entry content (`content` is the raw chunk). */
export async function fetchMemoryEntry(client: MemoryClient, profile: string, id: string): Promise<MemoryNodeDetail> {
  const nodeId = typeof id === 'string' ? id.trim() : '';
  if (!nodeId) throw Error('Memory node id is required');
  const raw = await call<unknown>(client, memoryNodePath(profile, nodeId));
  if (!isRecord(raw)) throw Error('Invalid memory node response');
  if (raw.ok === false) {
    const message = nonEmptyText(raw.message);
    throw Error(message ?? 'Memory node could not be loaded');
  }
  if (raw.ok !== true || typeof raw.content !== 'string') throw Error('Invalid memory node response');
  const kind: MemoryNodeKind = raw.kind === 'memory' ? 'memory' : raw.kind === 'skill' ? 'skill' : 'other';
  return {
    id: nonEmptyText(raw.id) ?? nodeId,
    kind,
    label: typeof raw.label === 'string' ? raw.label : '',
    content: raw.content,
  };
}

export type MemorySaveResponse = {
  ok: true;
  /** A newer gateway may return the rewritten id; current Hermes returns only `{ok, message}`. */
  id: string | null;
  message: string | null;
};

/** `PUT /api/learning/node` with exactly `{id, content, profile}` and `?profile=`. */
export async function saveMemoryEntry(
  client: MemoryClient,
  profile: string,
  id: string,
  content: string,
): Promise<MemorySaveResponse> {
  const nodeId = typeof id === 'string' ? id.trim() : '';
  if (!nodeId) throw Error('Memory node id is required');
  if (typeof content !== 'string') throw Error('Invalid memory content');
  const raw = await call<unknown>(client, memoryNodeWritePath(profile), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: nodeId, content, profile }),
  });
  if (!isRecord(raw) || raw.ok !== true) throw Error('Memory entry was not saved');
  return { ok: true, id: nonEmptyText(raw.id), message: nonEmptyText(raw.message) };
}

// ---------------------------------------------------------------- archive / delete

/** Skills are archived (restorable), memories are removed; only the wording differs. */
export type MemoryDeleteKind = 'memory' | 'skill';
export type MemoryDeleteResponse = { ok: true; kind: MemoryDeleteKind; message: string | null };

/** A delete/archive failure with a message written for the user. */
export class MemoryDeleteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MemoryDeleteError';
  }
}

/** Server `agent/learning_mutations.py parse_node_kind`: `memory:` prefix → memory, else skill. */
export function memoryDeleteKind(id: string): MemoryDeleteKind {
  return typeof id === 'string' && id.startsWith('memory:') ? 'memory' : 'skill';
}

const deleteVerb = (kind: MemoryDeleteKind): string => (kind === 'skill' ? 'アーカイブ' : '削除');

function memoryDeleteSummary(raw: string): string | undefined {
  if (/is pinned|unpin it first/i.test(raw)) return 'ピン留めされたスキルはアーカイブできません。先にピン留めを解除してください。';
  if (/stale|refresh the graph/i.test(raw)) return '項目が古くなっています。一覧を更新してからもう一度お試しください。';
  if (/bad memory node id|invalid memory node/i.test(raw)) return '項目を特定できませんでした。一覧を更新してからもう一度お試しください。';
  if (/\b(?:MEMORY|USER)\.md not found\b/i.test(raw)) return 'メモリーファイルが見つかりません。';
  if (/protected built-in/i.test(raw)) return '保護された組み込みスキルはアーカイブできません。';
  if (/hub-installed|never archive/i.test(raw)) return 'ハブからインストールしたスキルはアーカイブできません。';
  if (/bundled built-in|prune_builtins/i.test(raw)) return '組み込みスキルはアーカイブできません。';
  if (/external_dirs|external skills are read-only/i.test(raw)) return '外部ディレクトリのスキルは変更できません。';
  if (/skill '.*' not found|SKILL\.md missing/i.test(raw)) return 'スキルが見つかりません。一覧を更新してからもう一度お試しください。';
  if (/not found|no such/i.test(raw)) return '項目が見つかりません。一覧を更新してからもう一度お試しください。';
  if (/permission|forbidden/i.test(raw)) return 'この操作を行う権限がありません。';
  return undefined;
}

/** A server delete/archive detail as the UI shows it: a Japanese summary plus the original line. */
export function formatMemoryDeleteError(detail: string, kind: MemoryDeleteKind = 'memory'): string {
  const raw = detail.trim();
  if (!raw) return '';
  const summary = memoryDeleteSummary(raw);
  return summary ? `${summary}\n${raw}` : `${deleteVerb(kind)}できませんでした。\n${raw}`;
}

const isNetworkError = (e: unknown): boolean => {
  const message = (e as Error | null)?.message ?? '';
  return /network|fetch|connection|offline|timed?\s?out/i.test(message);
};

/**
 * `DELETE /api/learning/node` with `{id, profile}` and `?profile=` (same shape as PUT, per
 * isTestHttpWrite). The server archives a skill or removes a memory entry; a non-ok result is
 * HTTP 400 with `detail`. Unsupported gateways, server details and network failures all become a
 * Japanese `MemoryDeleteError` (skill wording = アーカイブ, memory wording = 削除).
 */
export async function deleteLearningNode(
  client: MemoryClient,
  profile: string,
  id: string,
): Promise<MemoryDeleteResponse> {
  const nodeId = typeof id === 'string' ? id.trim() : '';
  if (!nodeId) throw Error('Memory node id is required');
  const kind = memoryDeleteKind(nodeId);
  try {
    const raw = await call<unknown>(client, memoryNodeWritePath(profile), {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: nodeId, profile }),
    });
    if (!isRecord(raw)) throw Error('Invalid memory node response');
    if (raw.ok === false) {
      const message = formatMemoryDeleteError(nonEmptyText(raw.message) ?? '', kind);
      throw new MemoryDeleteError(message || `${deleteVerb(kind)}できませんでした。`);
    }
    if (raw.ok !== true) throw Error('Invalid memory node response');
    return { ok: true, kind, message: nonEmptyText(raw.message) };
  } catch (e) {
    if (e instanceof MemoryDeleteError) throw e;
    if (e instanceof UnsafeProfileTargetError) throw new MemoryDeleteError(e.message);
    if (e instanceof MemoryUnavailable) {
      throw new MemoryDeleteError(kind === 'skill'
        ? 'この Gateway はスキルのアーカイブに対応していません。Gateway を更新してからもう一度お試しください。'
        : 'この Gateway はメモリーの削除に対応していません。Gateway を更新してからもう一度お試しください。');
    }
    const detail = detailOf(e);
    if (detail) {
      const message = formatMemoryDeleteError(detail, kind);
      if (message) throw new MemoryDeleteError(message);
    }
    if (isNetworkError(e)) {
      throw new MemoryDeleteError(kind === 'skill'
        ? 'スキルをアーカイブできませんでした。接続を確認してもう一度お試しください。'
        : 'メモリーを削除できませんでした。接続を確認してもう一度お試しください。');
    }
    throw e;
  }
}

// ---------------------------------------------------------------- user-facing save errors

export type MemorySaveErrorContext = { fileName?: string; limit?: number };

const INT_WITH_COMMAS = /([\d,]+)\s*\/\s*([\d,]+)\s*chars/i;
const OVER_LIMIT_RE = /would put memory at|over[_ ]?budget|shorten the new content|exceed(?:s)? (?:the )?(?:char(?:acter)? )?limit|too long/i;
const parseCommaInt = (text: string): number | null => {
  const n = Number(text.replace(/,/g, ''));
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};

function memorySaveSummary(raw: string, context: MemorySaveErrorContext): string | undefined {
  if (OVER_LIMIT_RE.test(raw)) {
    const match = INT_WITH_COMMAS.exec(raw);
    const parsedLimit = match ? parseCommaInt(match[2]) : null;
    const limit = parsedLimit ?? (typeof context.limit === 'number' ? context.limit : null);
    const fileName = context.fileName?.trim();
    if (fileName && limit !== null) return formatMemoryLimitMessage(fileName, limit);
    if (limit !== null) return `文字数の上限は ${formatNumberJa(limit)} 文字です。本文を短くしてください。`;
    return '文字数の上限を超えています。本文を短くしてください。';
  }
  if (/empty memory|use delete/i.test(raw)) return '本文が空です。内容を入力してください。';
  if (/stale|refresh the graph/i.test(raw)) return '項目が古くなっています。一覧を更新してからもう一度お試しください。';
  if (/bad memory node id|invalid memory node/i.test(raw)) return '項目を特定できませんでした。一覧を更新してからもう一度お試しください。';
  if (/\b(?:MEMORY|USER)\.md not found\b/i.test(raw)) return 'メモリーファイルが見つかりません。';
  if (/skill '.*' not found|SKILL\.md missing/i.test(raw)) return 'スキルが見つかりません。';
  if (/not found|no such/i.test(raw)) return '項目が見つかりません。一覧を更新してからもう一度お試しください。';
  if (/permission|forbidden/i.test(raw)) return 'この操作を行う権限がありません。';
  return undefined;
}

/** A server validation detail as the editor shows it: a Japanese summary plus the original, or the original alone. */
export function formatMemorySaveError(detail: string, context: MemorySaveErrorContext = {}): string {
  const raw = detail.trim();
  if (!raw) return '';
  const summary = memorySaveSummary(raw, context);
  return summary ? `${summary}\n${raw}` : `保存できませんでした。\n${raw}`;
}

/** The document screen's load contract: unsupported is a value, every other failure rejects. */
export async function loadMemoryDocument(client: MemoryClient, profile: string, id: string): Promise<DocumentLoadResult> {
  try {
    const node = await fetchMemoryEntry(client, profile, id);
    return { exists: true, text: node.content };
  } catch (e) {
    if (e instanceof MemoryUnavailable) return { unsupported: true };
    if (e instanceof UnsafeProfileTargetError) return { error: e.message };
    throw e;
  }
}

export type MemorySaveDocumentOptions = {
  source?: MemorySource;
  limits?: MemoryLimits;
};

/** Shown when the entry could not be re-identified after a save; never PUT a stale id. */
export const MEMORY_SAVE_UNRESOLVED_TEXT =
  '保存後の項目を確認できませんでした。メモリー一覧から開き直してください。';

export type MemorySaveReconciliation = {
  id: string;
  graph: MemoryGraph | null;
  limits: MemoryLimits | null;
  entry: MemoryEntry | null;
};

/**
 * After a successful PUT, refetch the graph and resolve the entry by its saved full content
 * (same-source preview, then `/api/learning/node` for same-preview candidates). Returns null
 * when the graph/entry cannot be confirmed; callers keep an unresolved state and retry later.
 */
export async function reconcileMemorySave(
  client: MemoryClient,
  profile: string,
  params: { responseId?: string | null; source: MemorySource; savedContent: string },
): Promise<MemorySaveReconciliation | null> {
  let graph: MemoryGraph | null = null;
  let limits: MemoryLimits | null = null;
  try {
    const loaded = await loadMemoryGraph(client, profile);
    if (!('unsupported' in loaded)) {
      graph = loaded.graph;
      limits = loaded.limits;
    }
  } catch {
    // Keep the explicit response id path usable even when the graph refetch fails.
  }
  let id: string | null = null;
  try {
    id = await resolveMemoryNodeIdAfterSaveWithFetch({
      responseId: params.responseId ?? null,
      graph,
      source: params.source,
      savedContent: params.savedContent,
      fetchContent: async (nodeId) => (await fetchMemoryEntry(client, profile, nodeId)).content,
    });
  } catch {
    id = null;
  }
  if (!id) return null;
  const entry = graph
    ? buildMemoryEntries(graph).find((item) => item.nodeId === id && item.source === params.source) ?? null
    : null;
  return { id, graph, limits, entry };
}

/** Same as `reconcileMemorySave`, but fails with a plain Japanese `DocumentSaveError`. */
export async function resolveMemorySaveOrThrow(
  client: MemoryClient,
  profile: string,
  params: { responseId?: string | null; source: MemorySource; savedContent: string },
): Promise<MemorySaveReconciliation> {
  const resolved = await reconcileMemorySave(client, profile, params);
  if (!resolved) throw new DocumentSaveError(MEMORY_SAVE_UNRESOLVED_TEXT);
  return resolved;
}

/**
 * The document screen's save contract. The server stores memory entries stripped
 * (`_edit_memory`), so the returned `text` is the draft after Python's `strip()`. The PUT response carries no
 * new id today; resolve it from the refreshed graph with `resolveMemoryNodeIdAfterSave`.
 */
export async function saveMemoryDocument(
  client: MemoryClient,
  profile: string,
  id: string,
  text: string,
  options: MemorySaveDocumentOptions = {},
): Promise<DocumentValue & { id: string | null }> {
  if (memoryContentHasDelimiterLine(text)) throw new DocumentSaveError(MEMORY_DELIMITER_LINE_ERROR_TEXT);
  try {
    const result = await saveMemoryEntry(client, profile, id, text);
    return { exists: true, text: pythonStrip(text), id: result.id };
  } catch (e) {
    if (e instanceof MemoryUnavailable) {
      throw new DocumentSaveError('この Gateway はメモリーの保存に対応していません。Gateway を更新してからもう一度お試しください。');
    }
    if (e instanceof UnsafeProfileTargetError) throw new DocumentSaveError(e.message);
    const detail = detailOf(e);
    if (detail) {
      const parsedSource = parseMemoryNodeId(id)?.source ?? (isMemorySource(options.source) ? options.source : null);
      const fileName = parsedSource ? MEMORY_FILE_NAMES[parsedSource] : undefined;
      const limit = parsedSource ? (options.limits?.[parsedSource] ?? DEFAULT_MEMORY_LIMITS[parsedSource]) : undefined;
      const message = formatMemorySaveError(detail, { ...(fileName ? { fileName } : {}), ...(limit ? { limit } : {}) });
      if (message) throw new DocumentSaveError(message);
    }
    throw e;
  }
}
