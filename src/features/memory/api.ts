// REST access to Hermes' learning graph (`hermes_cli/web_routers/status.py`):
//   GET    /api/learning/graph?profile=         → build_learning_graph()
//   GET    /api/learning/node?id=&profile=      → node_detail(id)
//   PUT    /api/learning/node {id, content, profile}
//   DELETE /api/learning/node {id, profile}
// Only the existing gateway HTTP session (`client.requestJson`) is used, never the global-enabled
// `learning.*` RPCs (they are not profile-scoped, so they could mutate the launch profile).
// 404/405/501, non-JSON, malformed graph/detail envelopes and "No HTTP session" collapse into
// MemoryUnavailableError; domain failures become MemoryRequestError with Japanese messages.
import type { HermesClient } from '../../hermes/transport/client';
import {
  MEMORY_AUTH_MESSAGE, MEMORY_DELETE_FAILED_MESSAGE, MEMORY_EDIT_FAILED_MESSAGE, MEMORY_EMPTY_EDIT_MESSAGE,
  MEMORY_FORBIDDEN_MESSAGE, MEMORY_GENERIC_MESSAGE, MEMORY_NOT_FOUND_MESSAGE, MEMORY_OVER_BUDGET_MESSAGE,
  MEMORY_PINNED_DELETE_MESSAGE, MEMORY_STALE_MESSAGE, MEMORY_VALIDATION_MESSAGE, clustersForItems,
  isMemoryNotFoundError, isMemoryStaleError, memoryNodeKind, memoryPreview, parseMemoryNodeId,
  shouldRefreshAfterMemoryError,
} from './logic';
import type {
  MemoryCluster, MemoryDetail, MemoryEdge, MemoryGraph, MemoryGraphStats, MemoryItem, MemoryKind,
  MemorySource,
} from './types';

export type MemoryClient = Pick<HermesClient, 'requestJson'>;

/** The server does not expose the learning routes (old server, dev-attach without HTTP, bad shape). */
export class MemoryUnavailableError extends Error {
  constructor(message = 'Memory and learning is not available on this server') {
    super(message);
    this.name = 'MemoryUnavailableError';
  }
}

/** A request was superseded by an account/profile switch or unmount; its result was discarded. */
export class MemoryCancelledError extends Error {
  constructor(message = '読み込みを中止しました') {
    super(message);
    this.name = 'MemoryCancelledError';
  }
}

export type MemoryErrorKind =
  | 'not_found' | 'stale' | 'pinned' | 'empty_content' | 'over_budget' | 'validation'
  | 'forbidden' | 'auth' | 'edit_failed' | 'delete_failed' | 'generic';

/** A domain failure (ok:false, HTTP 400/404, validation); `message` is user-facing Japanese. */
export class MemoryRequestError extends Error {
  readonly kind: MemoryErrorKind;
  readonly status?: number;
  /** Raw server message when one was available (never shown verbatim to the user). */
  readonly serverMessage?: string;
  constructor(kind: MemoryErrorKind, message: string, options: { status?: number; serverMessage?: string } = {}) {
    super(message);
    this.name = 'MemoryRequestError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
    if (options.serverMessage !== undefined) this.serverMessage = options.serverMessage;
  }
}

export function isMemoryUnavailableError(error: unknown): boolean {
  return error instanceof MemoryUnavailableError;
}

/** True when the error asks the hook to refresh the graph (stale id / not found / ambiguous 400). */
export function isMemoryStale(error: unknown): boolean {
  return error instanceof MemoryRequestError ? error.kind === 'stale' : isMemoryStaleError(error);
}

export function isMemoryNotFound(error: unknown): boolean {
  return error instanceof MemoryRequestError ? error.kind === 'not_found' : isMemoryNotFoundError(error);
}

export { shouldRefreshAfterMemoryError };

// ---------------------------------------------------------------- paths / requests

const LEARNING_API = '/api/learning';

function profileParam(profile: string): string {
  return encodeURIComponent(typeof profile === 'string' ? profile.trim() : '');
}

/** `GET /api/learning/graph?profile=…` */
export function memoryGraphPath(profile: string): string {
  return `${LEARNING_API}/graph?profile=${profileParam(profile)}`;
}

/** `GET /api/learning/node?id=…&profile=…` (detail) */
export function memoryNodePath(profile: string, id: string): string {
  return `${LEARNING_API}/node?id=${encodeURIComponent(id)}&profile=${profileParam(profile)}`;
}

/** `PUT|DELETE /api/learning/node?profile=…` (the body also carries the target profile). */
function memoryNodeMutationPath(profile: string): string {
  return `${LEARNING_API}/node?profile=${profileParam(profile)}`;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

// Keep Android OkHttp's disk cache from persisting (or serving stale) memory graph/detail bodies.
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store', Pragma: 'no-cache' } as const;
const noStoreInit = (): RequestInit => ({ headers: { ...NO_STORE_HEADERS } });

// ---------------------------------------------------------------- error helpers

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const nonEmptyText = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : null;

const finiteNumber = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

const STATUS_MESSAGE_RE = /^(?:Gateway )?HTTP (\d{3})$/;

function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && Number.isFinite(status)) return status;
  const message = (error as { message?: unknown } | null)?.message;
  const match = typeof message === 'string' ? STATUS_MESSAGE_RE.exec(message.trim()) : null;
  return match ? Number(match[1]) : undefined;
}

const isJsonParseError = (error: unknown): boolean =>
  error instanceof SyntaxError || (error as { name?: unknown } | null)?.name === 'SyntaxError';

const errorMessageOf = (error: unknown): string => {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message.trim() : '';
};

/** A server-provided detail string, when the error carries one (demo/tests, RPC wrappers). */
function errorDetailOf(error: unknown): string | null {
  if (!isRecord(error)) return null;
  const direct = nonEmptyText(error.detail) ?? nonEmptyText(error.serverMessage);
  if (direct) return direct;
  if (isRecord(error.data)) {
    const nested = nonEmptyText(error.data.detail) ?? nonEmptyText(error.data.message);
    if (nested) return nested;
  }
  const message = errorMessageOf(error);
  if (!message || STATUS_MESSAGE_RE.test(message) || message === 'No HTTP session') return null;
  if (/^(?:Failed to fetch|Network request failed|Not connected|Cancelled|Invalid .* response)$/i.test(message)) return null;
  return message;
}

/** True when the failure means "this server does not support the route" (not a node error). */
function isRouteUnavailable(error: unknown, route: 'graph' | 'detail' | 'mutation'): boolean {
  if (error instanceof MemoryUnavailableError) return true;
  if (error instanceof MemoryRequestError) return false;
  if (isJsonParseError(error)) return true;
  if (errorMessageOf(error) === 'No HTTP session') return true;
  const status = statusOf(error);
  if (status === 405 || status === 501) return true;
  if (status === 404) {
    if (route === 'graph') return true;
    const detail = errorDetailOf(error);
    if (detail && /unknown profile|profile not found/i.test(detail)) return true;
    // The node route exists once the graph loaded; its 404 names a missing/stale node.
    if (route === 'detail') return false;
    // Mutation 404: a bare route 404 is an unsupported route; a named node message is domain.
    return !(detail && serverDomainError(detail, 'delete', false) !== null);
  }
  return false;
}

/** Map known Hermes `learning_mutations` messages to error kinds (null when unrecognized). */
function serverDomainError(
  message: string,
  context: 'detail' | 'edit' | 'delete',
  fallbackOnUnknown = true,
): MemoryRequestError | null {
  const m = message.toLowerCase();
  const make = (kind: MemoryErrorKind, text: string) =>
    new MemoryRequestError(kind, text, { serverMessage: message });
  if (/memory node id is stale|refresh the graph|\bstale\b/.test(m)) return make('stale', MEMORY_STALE_MESSAGE);
  if (/pinned|unpin/.test(m)) return make('pinned', MEMORY_PINNED_DELETE_MESSAGE);
  if (/empty memory|use delete/.test(m)) return make('empty_content', MEMORY_EMPTY_EDIT_MESSAGE);
  if (/over_budget|over budget|shorten|replacement would put memory|char limit|too long/.test(m)) {
    return make('over_budget', MEMORY_OVER_BUDGET_MESSAGE);
  }
  if (/bad memory node id|invalid|required|must|frontmatter|validation|cannot be empty|empty /.test(m)) {
    return make('validation', MEMORY_VALIDATION_MESSAGE);
  }
  if (/not found|no such|does not exist|missing/.test(m)) return make('not_found', MEMORY_NOT_FOUND_MESSAGE);
  if (/permission|forbidden/.test(m)) return make('forbidden', MEMORY_FORBIDDEN_MESSAGE);
  if (/unauthori[sz]ed|not authenticated|auth/.test(m)) return make('auth', MEMORY_AUTH_MESSAGE);
  if (!fallbackOnUnknown) return null;
  if (context === 'edit') return make('edit_failed', MEMORY_EDIT_FAILED_MESSAGE);
  if (context === 'delete') return make('delete_failed', MEMORY_DELETE_FAILED_MESSAGE);
  return make('not_found', MEMORY_NOT_FOUND_MESSAGE);
}

/** Map an HTTP/transport error from a learning route; null means rethrow for the fallback mapper. */
function requestErrorOf(
  error: unknown,
  context: 'detail' | 'edit' | 'delete',
): MemoryRequestError | null {
  const status = statusOf(error);
  const detail = errorDetailOf(error);
  if (detail) {
    const mapped = serverDomainError(detail, context, false);
    if (mapped) return new MemoryRequestError(mapped.kind, mapped.message, {
      ...(status !== undefined && { status }), serverMessage: detail,
    });
  }
  if (status === 400 || status === 422) {
    if (context === 'edit') {
      return new MemoryRequestError('edit_failed', MEMORY_EDIT_FAILED_MESSAGE, {
        status, ...(detail && { serverMessage: detail }),
      });
    }
    if (context === 'delete') {
      return new MemoryRequestError('delete_failed', MEMORY_DELETE_FAILED_MESSAGE, {
        status, ...(detail && { serverMessage: detail }),
      });
    }
    return new MemoryRequestError('validation', MEMORY_VALIDATION_MESSAGE, {
      status, ...(detail && { serverMessage: detail }),
    });
  }
  if (status === 404) {
    return new MemoryRequestError('not_found', MEMORY_NOT_FOUND_MESSAGE, {
      status, ...(detail && { serverMessage: detail }),
    });
  }
  if (status === 403) return new MemoryRequestError('forbidden', MEMORY_FORBIDDEN_MESSAGE, { status });
  if (status === 401) return new MemoryRequestError('auth', MEMORY_AUTH_MESSAGE, { status });
  if (status !== undefined) {
    return new MemoryRequestError('generic', status >= 500 ? 'サーバーでエラーが発生しました' : MEMORY_GENERIC_MESSAGE, {
      status, ...(detail && { serverMessage: detail }),
    });
  }
  return null;
}

// ---------------------------------------------------------------- normalization: graph

function timestampMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value >= 1e11 ? Math.trunc(value) : Math.trunc(value * 1000);
  }
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n >= 1e11 ? Math.trunc(n) : Math.trunc(n * 1000);
  }
  return null;
}

interface RawMemoryCard {
  source: MemorySource | null;
  title: string;
  body: string;
  fingerprint: string | null;
}

function normalizeMemoryCard(raw: Record<string, unknown>): RawMemoryCard {
  return {
    source: raw.source === 'profile' ? 'profile' : raw.source === 'memory' ? 'memory' : null,
    title: typeof raw.title === 'string' ? raw.title : '',
    body: typeof raw.body === 'string' ? raw.body : '',
    fingerprint: nonEmptyText(raw.fingerprint),
  };
}

function cardForNode(
  cards: readonly RawMemoryCard[],
  parsed: ReturnType<typeof parseMemoryNodeId>,
  fallbackIndex: number,
  source: MemorySource,
): RawMemoryCard | null {
  if (parsed && parsed.index >= 0 && parsed.index < cards.length) {
    const card = cards[parsed.index];
    if ((!card.source || card.source === source)
      && (!parsed.fingerprint || !card.fingerprint || card.fingerprint === parsed.fingerprint)) {
      return card;
    }
  }
  if (parsed?.fingerprint) {
    const byPrint = cards.find((card) => card.fingerprint === parsed.fingerprint && (!card.source || card.source === source));
    if (byPrint) return byPrint;
  }
  const positional = cards[fallbackIndex];
  if (positional && (!positional.source || positional.source === source)) return positional;
  return null;
}

function normalizeClusters(raw: unknown): MemoryCluster[] {
  if (!Array.isArray(raw)) return [];
  const out: MemoryCluster[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const category = nonEmptyText(entry.category);
    const count = finiteNumber(entry.count);
    if (!category || count === null || count <= 0) continue;
    out.push({ category, count: Math.trunc(count) });
  }
  return out;
}

function normalizeTopCategories(raw: unknown, fallback: readonly MemoryCluster[]): MemoryCluster[] {
  const out: MemoryCluster[] = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (Array.isArray(entry) && entry.length >= 2) {
        const category = nonEmptyText(entry[0]);
        const count = finiteNumber(entry[1]);
        if (category && count !== null && count > 0) out.push({ category, count: Math.trunc(count) });
      } else if (isRecord(entry)) {
        const category = nonEmptyText(entry.category) ?? nonEmptyText(entry.name);
        const count = finiteNumber(entry.count);
        if (category && count !== null && count > 0) out.push({ category, count: Math.trunc(count) });
      }
    }
  } else if (isRecord(raw)) {
    for (const [category, value] of Object.entries(raw)) {
      const count = finiteNumber(value);
      if (category.trim() && count !== null && count > 0) out.push({ category, count: Math.trunc(count) });
    }
  }
  return (out.length ? out : [...fallback]).slice(0, 8);
}

/**
 * Normalize `build_learning_graph()` defensively. Missing/extra fields are tolerated; a payload
 * without a `nodes` array is treated as an unsupported server response. Memory timestamps are
 * intentionally discarded (they describe MEMORY.md/USER.md file mtime + index, not an entry).
 */
export function normalizeMemoryGraph(raw: unknown): MemoryGraph {
  if (!isRecord(raw) || !Array.isArray(raw.nodes)) {
    throw new MemoryUnavailableError('Invalid learning graph response');
  }
  const cards = Array.isArray(raw.memory)
    ? raw.memory.filter(isRecord).map(normalizeMemoryCard)
    : [];
  const items: MemoryItem[] = [];
  const seen = new Set<string>();
  let memoryIndex = 0;
  raw.nodes.forEach((entry, index) => {
    if (!isRecord(entry)) return;
    const id = nonEmptyText(entry.id);
    if (!id || seen.has(id)) return;
    seen.add(id);
    const kind = entry.kind === 'skill' || entry.kind === 'memory' ? entry.kind : memoryNodeKind(id);
    const parsed = kind === 'memory' ? parseMemoryNodeId(id) : null;
    const source: MemorySource | null = kind === 'memory'
      ? (entry.memorySource === 'profile' || entry.memorySource === 'memory'
        ? entry.memorySource
        : parsed?.source ?? 'memory')
      : null;
    const title = typeof entry.label === 'string' && entry.label.trim() ? entry.label : id;
    const card = kind === 'memory' ? cardForNode(cards, parsed, memoryIndex, source ?? 'memory') : null;
    if (kind === 'memory') memoryIndex += 1;
    const body = card?.body || (typeof entry.body === 'string' ? entry.body : '');
    const useCount = kind === 'skill'
      ? Math.max(0, Math.trunc(finiteNumber(entry.useCount) ?? 0))
      : null;
    items.push({
      id,
      kind,
      source,
      title,
      preview: kind === 'memory' ? memoryPreview(body, title) : '',
      category: nonEmptyText(entry.category),
      timestamp: kind === 'memory' ? null : timestampMs(entry.timestamp),
      useCount,
      pinned: entry.pinned === true,
      createdBy: nonEmptyText(entry.createdBy),
      state: nonEmptyText(entry.state),
      order: index,
    });
  });

  const edges: MemoryEdge[] = [];
  const edgeSeen = new Set<string>();
  if (Array.isArray(raw.edges)) {
    for (const entry of raw.edges) {
      if (!isRecord(entry)) continue;
      const source = nonEmptyText(entry.source);
      const target = nonEmptyText(entry.target);
      if (!source || !target || source === target) continue;
      if (!seen.has(source) || !seen.has(target)) continue;
      const pair = source < target ? `${source}\u0000${target}` : `${target}\u0000${source}`;
      if (edgeSeen.has(pair)) continue;
      edgeSeen.add(pair);
      const weight = finiteNumber(entry.weight);
      edges.push({ source, target, ...(weight !== null ? { weight } : {}) });
    }
  }

  const rawClusters = normalizeClusters(raw.clusters);
  const clusters = rawClusters.length ? rawClusters : clustersForItems(items);
  const skills = items.filter((item) => item.kind === 'skill');
  const memories = items.filter((item) => item.kind === 'memory');
  const linked = new Set(edges.flatMap((edge) => [edge.source, edge.target]));
  const skillLinked = new Set<string>();
  let relatedEdges = 0;
  let memorySkillEdges = 0;
  for (const edge of edges) {
    const sourceMemory = edge.source.startsWith('memory:');
    const targetMemory = edge.target.startsWith('memory:');
    if (!sourceMemory && !targetMemory) {
      relatedEdges += 1;
      skillLinked.add(edge.source);
      skillLinked.add(edge.target);
    } else if (sourceMemory !== targetMemory) {
      memorySkillEdges += 1;
    }
  }
  const linkedSkills = skills.filter((item) => skillLinked.has(item.id)).length;
  const computedIsolated = skills.length
    ? Math.round(1000 * (skills.length - linkedSkills) / skills.length) / 10
    : 0;
  const rawStats = isRecord(raw.stats) ? raw.stats : {};
  const statInt = (key: string, fallback: number): number => {
    const value = finiteNumber(rawStats[key]);
    return value === null ? fallback : Math.max(0, Math.trunc(value));
  };
  const rawIsolated = finiteNumber(rawStats.isolated_pct);
  const categories = statInt('categories', clusters.length);
  const stats: MemoryGraphStats = {
    skills: statInt('learned_skills', statInt('nodes', skills.length)),
    memories: statInt('memory_nodes', memories.length),
    totalNodes: items.length,
    relatedEdges: statInt('related_edges', relatedEdges),
    memorySkillEdges: statInt('memory_skill_edges', memorySkillEdges),
    totalEdges: edges.length,
    categories,
    linkedNodes: statInt('linked_nodes', linked.size),
    isolatedPct: rawIsolated === null ? computedIsolated : rawIsolated,
    agentCreated: statInt('agent_created', skills.filter((item) => item.createdBy === 'agent').length),
    used: statInt('used', skills.filter((item) => (item.useCount ?? 0) > 0).length),
    topCategories: normalizeTopCategories(rawStats.top_categories, clusters),
  };
  return { items, edges, clusters, stats };
}

// ---------------------------------------------------------------- normalization: detail / mutations

/** Normalize `node_detail(id)`; a 200 `{ok:false,message}` body maps to a domain error. */
export function normalizeMemoryDetail(raw: unknown, requestedId: string): MemoryDetail {
  if (!isRecord(raw)) throw new MemoryUnavailableError('Invalid learning node response');
  if (raw.ok === false) {
    const message = typeof raw.message === 'string' ? raw.message.trim() : '';
    if (message) throw serverDomainError(message, 'detail') ?? new MemoryRequestError('not_found', MEMORY_NOT_FOUND_MESSAGE, { serverMessage: message });
    throw new MemoryRequestError('not_found', MEMORY_NOT_FOUND_MESSAGE);
  }
  if (typeof raw.content !== 'string') throw new MemoryUnavailableError('Invalid learning node response');
  const id = nonEmptyText(raw.id) ?? requestedId;
  const kind: MemoryKind = raw.kind === 'skill' || raw.kind === 'memory' ? raw.kind : memoryNodeKind(id);
  const content = raw.content;
  const title = nonEmptyText(raw.label)
    ?? (kind === 'memory' ? memoryPreview(raw.content, '') || id : id);
  return { id, kind, title, content };
}

export interface MemoryMutationResult {
  ok: true;
  /** Server confirmation text (English); optional display is up to the UI. */
  message: string | null;
}

function normalizeMutationResult(raw: unknown, context: 'edit' | 'delete'): MemoryMutationResult {
  if (!isRecord(raw)) throw new MemoryUnavailableError('Invalid learning mutation response');
  const message = nonEmptyText(raw.message);
  if (raw.ok === false) {
    if (message) {
      throw serverDomainError(message, context)
        ?? new MemoryRequestError(context === 'edit' ? 'edit_failed' : 'delete_failed',
          context === 'edit' ? MEMORY_EDIT_FAILED_MESSAGE : MEMORY_DELETE_FAILED_MESSAGE, { serverMessage: message });
    }
    throw new MemoryRequestError(
      context === 'edit' ? 'edit_failed' : 'delete_failed',
      context === 'edit' ? MEMORY_EDIT_FAILED_MESSAGE : MEMORY_DELETE_FAILED_MESSAGE,
    );
  }
  if (raw.ok !== true) throw new MemoryUnavailableError('Invalid learning mutation response');
  return { ok: true, message };
}

// ---------------------------------------------------------------- endpoints

export async function fetchMemoryGraph(client: MemoryClient, profile: string): Promise<MemoryGraph> {
  let raw: unknown;
  try {
    raw = await client.requestJson<unknown>(memoryGraphPath(profile), noStoreInit());
  } catch (error) {
    if (isRouteUnavailable(error, 'graph')) {
      throw error instanceof MemoryUnavailableError ? error : new MemoryUnavailableError();
    }
    throw error;
  }
  return normalizeMemoryGraph(raw);
}

export async function fetchMemoryNode(
  client: MemoryClient,
  profile: string,
  id: string,
): Promise<MemoryDetail> {
  const nodeId = typeof id === 'string' ? id.trim() : '';
  if (!nodeId) throw new MemoryRequestError('validation', '項目を選択してください');
  let raw: unknown;
  try {
    raw = await client.requestJson<unknown>(memoryNodePath(profile, nodeId), noStoreInit());
  } catch (error) {
    if (isRouteUnavailable(error, 'detail')) {
      throw error instanceof MemoryUnavailableError ? error : new MemoryUnavailableError();
    }
    if (isJsonParseError(error)) throw new MemoryUnavailableError();
    const mapped = requestErrorOf(error, 'detail');
    if (mapped) throw mapped;
    throw error;
  }
  return normalizeMemoryDetail(raw, nodeId);
}

export async function editMemoryNode(
  client: MemoryClient,
  profile: string,
  id: string,
  content: string,
): Promise<MemoryMutationResult> {
  const nodeId = typeof id === 'string' ? id.trim() : '';
  if (!nodeId) throw new MemoryRequestError('validation', '項目を選択してください');
  if (typeof content !== 'string') throw new MemoryRequestError('validation', MEMORY_VALIDATION_MESSAGE);
  // Refuse before sending when the node is known to be a memory: Hermes trims memory content and
  // rejects an empty body with "empty memory — use delete to remove it".
  if (memoryNodeKind(nodeId) === 'memory' && !content.trim()) {
    throw new MemoryRequestError('empty_content', MEMORY_EMPTY_EDIT_MESSAGE);
  }
  if (!content.trim()) throw new MemoryRequestError('validation', MEMORY_VALIDATION_MESSAGE);
  let raw: unknown;
  try {
    raw = await client.requestJson<unknown>(
      memoryNodeMutationPath(profile),
      jsonInit('PUT', { id: nodeId, content, profile }),
    );
  } catch (error) {
    if (isRouteUnavailable(error, 'mutation')) {
      throw error instanceof MemoryUnavailableError ? error : new MemoryUnavailableError();
    }
    const mapped = requestErrorOf(error, 'edit');
    if (mapped) throw mapped;
    throw error;
  }
  return normalizeMutationResult(raw, 'edit');
}

export async function deleteMemoryNode(
  client: MemoryClient,
  profile: string,
  id: string,
): Promise<MemoryMutationResult> {
  const nodeId = typeof id === 'string' ? id.trim() : '';
  if (!nodeId) throw new MemoryRequestError('validation', '項目を選択してください');
  let raw: unknown;
  try {
    raw = await client.requestJson<unknown>(
      memoryNodeMutationPath(profile),
      jsonInit('DELETE', { id: nodeId, profile }),
    );
  } catch (error) {
    if (isRouteUnavailable(error, 'mutation')) {
      throw error instanceof MemoryUnavailableError ? error : new MemoryUnavailableError();
    }
    const mapped = requestErrorOf(error, 'delete');
    if (mapped) throw mapped;
    throw error;
  }
  return normalizeMutationResult(raw, 'delete');
}
