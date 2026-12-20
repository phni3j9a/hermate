// Pure data rules for the Agent memory screen (#199): entry ordering and numbering,
// node ↔ entry matching, server-compatible character totals, Japanese number/footer text
// and the deterministic graph layout from design-spec §3. No React / React Native / API
// imports so bun tests and the relay tsconfig can load it directly.

export type MemorySource = 'memory' | 'profile';
/** Node kind from `/api/learning/graph`; any unknown kind is kept as `other`. */
export type MemoryNodeKind = 'memory' | 'skill' | 'other';
/** Visual / layout class: known memory sources split out, unknown source becomes `other`. */
export type MemoryNodeClass = 'memory' | 'profile' | 'skill' | 'other';

export type MemoryLimits = { memory: number; profile: number };
export type MemoryFileTotals = { memory: number | null; profile: number | null };

/** Hermes defaults (`hermes_cli/config_defaults.py`). */
export const DEFAULT_MEMORY_LIMITS: MemoryLimits = { memory: 2200, profile: 1375 };
export const MEMORY_FILE_NAMES: Record<MemorySource, string> = { memory: 'MEMORY.md', profile: 'USER.md' };
/** `tools/memory_tool_store.py` ENTRY_DELIMITER. */
export const MEMORY_ENTRY_DELIMITER = '\n§\n';
/** `agent/learning_graph.py` `_memory_cards` card body slice (`chunk[:1200]`). */
export const MEMORY_BODY_PREVIEW_LIMIT = 1200;
export const UNTITLED_MEMORY_ENTRY = '無題';

export type MemoryNode = {
  id: string;
  /** Server label (empty when the payload omits it). */
  label: string;
  kind: MemoryNodeKind;
  /** Only for `kind: 'memory'` with a known source; otherwise null. */
  memorySource: MemorySource | null;
  category: string | null;
  useCount: number;
  /** Epoch seconds from `/api/learning/graph` (null when missing/invalid). */
  timestamp: number | null;
  /** Usage lifecycle state (`active` / `stale` / `archived` / `disabled` / `draft`). */
  state: string;
  /** `agent` / `learn` / `user` / `memory` / …; null when absent. */
  createdBy: string | null;
  pinned: boolean;
};

export type MemoryEdge = { source: string; target: string };

export type MemoryCluster = { category: string; count: number };

export type MemoryCard = {
  /** Position in the server's `memory[]` array (global card index: MEMORY.md then USER.md). */
  index: number;
  source: MemorySource;
  title: string;
  body: string;
  /** False when the server may have cut the body at 1,200 chars (or the body was not a string). */
  bodyComplete: boolean;
  fingerprint: string | null;
  /** Epoch seconds (file mtime + card offset); null when missing/invalid. */
  timestamp: number | null;
};

export type MemoryGraph = {
  nodes: MemoryNode[];
  edges: MemoryEdge[];
  cards: MemoryCard[];
  /** True when the payload carried a `memory` array (without it file totals are unknown). */
  hasMemoryCards: boolean;
  /** Server `clusters` array (category counts), empty when missing/invalid. */
  clusters: MemoryCluster[];
  /** Server `stats` object (density/memory counts), empty when missing/invalid. */
  stats: Record<string, unknown>;
};

export type MemoryEntry = {
  /** Stable key: `${source}:${globalIndex}`. */
  key: string;
  source: MemorySource;
  fileName: string;
  /** Card index in the server's combined `memory[]` list (MEMORY.md cards first). */
  globalIndex: number;
  /** Index within this source's entries (0-based). */
  localIndex: number;
  /** 1-based continuous number across MEMORY.md then USER.md. */
  number: number;
  /** Card title (first line, as the server derived it). */
  title: string;
  /** Card body (may be cut at 1,200 chars; see `bodyComplete`). */
  body: string;
  bodyComplete: boolean;
  fingerprint: string | null;
  /** Matching graph node id, or null when no node can be verified for this entry. */
  nodeId: string | null;
  nodeLabel: string | null;
  /** List row title: title → node label → first non-empty body line → 無題. */
  displayTitle: string;
  bodyTruncated: boolean;
};

export type MemoryNodeDetail = {
  id: string;
  kind: MemoryNodeKind;
  label: string;
  content: string;
};

// ---------------------------------------------------------------- ids / sources / names

export function isMemorySource(value: unknown): value is MemorySource {
  return value === 'memory' || value === 'profile';
}

export function memoryFileName(source: MemorySource): string {
  return MEMORY_FILE_NAMES[source];
}

export type ParsedMemoryNodeId = {
  source: MemorySource;
  /** Global card index in the combined MEMORY.md + USER.md list. */
  index: number;
  /** sha256[:12] fingerprint, or null for legacy ids without one. */
  fingerprint: string | null;
};

/** Parse `memory:<source>:<index>[:<fingerprint>]`; null for anything else. */
export function parseMemoryNodeId(id: unknown): ParsedMemoryNodeId | null {
  if (typeof id !== 'string') return null;
  const parts = id.split(':');
  if (parts.length !== 3 && parts.length !== 4) return null;
  if (parts[0] !== 'memory' || !isMemorySource(parts[1])) return null;
  if (!/^\d+$/.test(parts[2])) return null;
  const index = Number(parts[2]);
  if (!Number.isSafeInteger(index)) return null;
  const fingerprint = parts.length === 4 && parts[3] ? parts[3] : null;
  return { source: parts[1], index, fingerprint };
}

export type MemoryActionKind = 'archive' | 'delete';

/**
 * Whether a confirmed action matches what the server will do for this node id
 * (`agent/learning_mutations.py parse_node_kind`: `memory:` → delete a memory,
 * everything else → archive a skill). A memory delete additionally requires a
 * parseable memory id, and a skill archive rejects any `memory:`-routed id.
 */
export function memoryActionMatches(action: MemoryActionKind, nodeKind: MemoryNodeKind, nodeId: string): boolean {
  if (action === 'delete') {
    return nodeKind === 'memory' && parseMemoryNodeId(nodeId) !== null;
  }
  return nodeKind === 'skill' && !nodeId.startsWith('memory:');
}

/** Visual / layout class for a node (unknown kind or unknown memory source is `other`). */
export function memoryNodeClass(node: Pick<MemoryNode, 'kind' | 'memorySource'>): MemoryNodeClass {
  if (node.kind === 'memory') {
    if (node.memorySource === 'memory') return 'memory';
    if (node.memorySource === 'profile') return 'profile';
  }
  if (node.kind === 'skill') return 'skill';
  return 'other';
}

// ---------------------------------------------------------------- entries / matching / titles

function fingerprintsCompatible(a: string | null, b: string | null): boolean {
  return !a || !b || a === b;
}

/** Row title: `title` → node label → first non-empty body line → 無題. */
export function memoryEntryTitle(title: string, nodeLabel: string | null, body: string): string {
  const direct = typeof title === 'string' ? title.trim() : '';
  if (direct) return direct;
  const fromNode = typeof nodeLabel === 'string' ? nodeLabel.trim() : '';
  if (fromNode) return fromNode;
  const firstLine = (typeof body === 'string' ? body : '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  return firstLine || UNTITLED_MEMORY_ENTRY;
}

/**
 * Entries in display order: MEMORY.md cards, then USER.md cards, each in original order,
 * numbered continuously from 1. A node is matched only by parsed source + original card
 * index, with the fingerprint checked whenever both sides carry one; a node whose index
 * shifted is found by its unique fingerprint (never by label). Entries without a verified
 * node stay in the list with `nodeId: null`.
 */
export function buildMemoryEntries(graph: MemoryGraph): MemoryEntry[] {
  const sorted = [...graph.cards].sort((a, b) => a.index - b.index);
  const ordered = [
    ...sorted.filter((card) => card.source === 'memory'),
    ...sorted.filter((card) => card.source === 'profile'),
  ];
  const memoryNodes = graph.nodes
    .filter((node) => node.kind === 'memory' && node.memorySource !== null)
    .map((node) => ({ node, parsed: parseMemoryNodeId(node.id) }));
  const claimed = new Set<string>();
  const localCount: Record<MemorySource, number> = { memory: 0, profile: 0 };
  const entries: MemoryEntry[] = [];

  ordered.forEach((card, i) => {
    let found = memoryNodes.find(({ node, parsed }) =>
      !claimed.has(node.id)
      && parsed !== null
      && parsed.source === card.source
      && parsed.index === card.index
      && fingerprintsCompatible(parsed.fingerprint, card.fingerprint));
    if (!found && card.fingerprint) {
      found = memoryNodes.find(({ node, parsed }) =>
        !claimed.has(node.id)
        && parsed !== null
        && parsed.source === card.source
        && parsed.fingerprint === card.fingerprint);
    }
    if (found) claimed.add(found.node.id);

    const nodeId = found ? found.node.id : null;
    const nodeLabel = found && found.node.label.trim() ? found.node.label.trim() : null;
    const title = card.title.trim();
    const body = card.body;
    entries.push({
      key: `${card.source}:${card.index}`,
      source: card.source,
      fileName: MEMORY_FILE_NAMES[card.source],
      globalIndex: card.index,
      localIndex: localCount[card.source]++,
      number: i + 1,
      title,
      body,
      bodyComplete: card.bodyComplete,
      fingerprint: card.fingerprint,
      nodeId,
      nodeLabel,
      displayTitle: memoryEntryTitle(title, nodeLabel, body),
      bodyTruncated: !card.bodyComplete,
    });
  });

  return entries;
}

export function memoryFileEntries(entries: readonly MemoryEntry[], source: MemorySource): MemoryEntry[] {
  return entries.filter((entry) => entry.source === source);
}

/** The entry a graph node opens (and its number), or null for an unmatched node. */
export function memoryEntryForNodeId(entries: readonly MemoryEntry[], nodeId: string): MemoryEntry | null {
  return entries.find((entry) => entry.nodeId === nodeId) ?? null;
}

// ---------------------------------------------------------------- server-compatible totals

function cardsCoverSource(graph: MemoryGraph, source: MemorySource): boolean {
  if (!graph.hasMemoryCards) return false;
  const positions = new Set<number>();
  for (const card of graph.cards) if (card.source === source) positions.add(card.index);
  for (const node of graph.nodes) {
    if (node.kind !== 'memory' || node.memorySource !== source) continue;
    const parsed = parseMemoryNodeId(node.id);
    if (!parsed || parsed.source !== source || !positions.has(parsed.index)) return false;
  }
  return true;
}

/** Stripped, non-empty, de-duplicated entries (the store's `dict.fromkeys` + parser). */
function uniqueEntryTexts(bodies: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of bodies) {
    const text = raw.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

/** Code points, matching Python's `len(str)` (Japanese chars 1, emoji 1 — not UTF-16 units). */
export function memoryCharCount(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
    }
    count++;
  }
  return count;
}

/** Slice by code points (the server's `chunk[:1200]`), keeping surrogate pairs intact. */
export function sliceMemoryChars(text: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  let count = 0;
  let i = 0;
  while (i < text.length && count < maxChars) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      i += next >= 0xdc00 && next <= 0xdfff ? 2 : 1;
    } else {
      i += 1;
    }
    count++;
  }
  return text.slice(0, i);
}

/** `len(ENTRY_DELIMITER.join(entries))` without allocating the joined string. */
function joinedLength(texts: readonly string[]): number {
  if (!texts.length) return 0;
  let length = 0;
  for (const text of texts) length += memoryCharCount(text);
  return length + MEMORY_ENTRY_DELIMITER.length * (texts.length - 1);
}

function sourceEntriesFor(graph: MemoryGraph, source: MemorySource): MemoryEntry[] | null {
  if (!cardsCoverSource(graph, source)) return null;
  return memoryFileEntries(buildMemoryEntries(graph), source);
}

/** Whole-file character count as the server counts it (`\n§\n` between stripped entries). */
export function memoryFileTotalChars(graph: MemoryGraph, source: MemorySource): number | null {
  const entries = sourceEntriesFor(graph, source);
  if (!entries) return null;
  if (entries.some((entry) => !entry.bodyComplete)) return null;
  return joinedLength(uniqueEntryTexts(entries.map((entry) => entry.body)));
}

/**
 * Whole-file count with one entry replaced by the editor draft (saved stripped, like the
 * server's `_edit_memory`), or null when any other entry's card body may be cut at 1,200.
 */
export function memoryFileTotalCharsWithDraft(
  graph: MemoryGraph,
  source: MemorySource,
  entryKey: string,
  draft: string,
): number | null {
  const entries = sourceEntriesFor(graph, source);
  if (!entries) return null;
  const target = entries.find((entry) => entry.key === entryKey);
  if (!target) return null;
  const others = entries.filter((entry) => entry.key !== entryKey);
  if (others.some((entry) => !entry.bodyComplete)) return null;

  const list = uniqueEntryTexts(others.map((entry) => entry.body));
  if (target.bodyComplete) {
    // The store de-duplicates entries before a mutation; replacing a duplicate removes it.
    const oldText = target.body.trim();
    if (oldText) {
      const at = list.indexOf(oldText);
      if (at >= 0) list.splice(at, 1);
    }
  }
  const replacement = (typeof draft === 'string' ? draft : '').trim();
  if (replacement) list.push(replacement);
  return joinedLength(list);
}

export function memoryFileTotals(graph: MemoryGraph): MemoryFileTotals {
  return {
    memory: memoryFileTotalChars(graph, 'memory'),
    profile: memoryFileTotalChars(graph, 'profile'),
  };
}

// ---------------------------------------------------------------- Japanese formatting

/** ja-JP three-digit grouping for integers (avoids locale-dependent ICU in Hermes). */
export function formatNumberJa(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const n = Math.trunc(value);
  const sign = n < 0 ? '-' : '';
  return sign + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** List header: `1,234 / 2,200` or `— / 2,200` when the total is unknown. */
export function formatMemoryFileCount(total: number | null, limit: number): string {
  return `${total === null ? '—' : formatNumberJa(total)} / ${formatNumberJa(limit)}`;
}

/** Edit footer: `このファイル 1,234 / 2,200 文字` / `このファイルは 2,200 文字まで` + overrun. */
export function formatMemoryEditFooter(total: number | null, limit: number): string {
  if (total === null) return `このファイルは ${formatNumberJa(limit)} 文字まで`;
  const base = `このファイル ${formatNumberJa(total)} / ${formatNumberJa(limit)} 文字`;
  return total > limit ? `${base}（${formatNumberJa(total - limit)} 文字超過）` : base;
}

/** Save-error summary copy for an over-limit entry. */
export function formatMemoryLimitMessage(fileName: string, limit: number): string {
  return `${fileName} の上限は ${formatNumberJa(limit)} 文字です。本文を短くしてください。`;
}

// ---------------------------------------------------------------- delimiter guard

/** Python's universal-newline text reads (`ENTRY_DELIMITER` parsing and node detail). */
export function normalizeMemoryNewlines(text: string): string {
  return (typeof text === 'string' ? text : '').replace(/\r\n?/g, '\n');
}

/** Python `str.strip()` (the server strips entries): its whitespace set differs from JS `trim()` (e.g. U+FEFF, U+001C–U+001F). */
export function pythonStrip(text: string): string {
  return text.replace(/^[\t\n\v\f\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\t\n\v\f\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/g, '');
}

/** Saved entry text as the server stores it: universal newlines, then `strip()`. */
function normalizeSavedMemory(text: string): string {
  return pythonStrip(normalizeMemoryNewlines(text));
}

/** `tools/memory_tool_store.py` `ENTRY_DELIMITER` line: a line holding only `§` splits entries. */
export const MEMORY_DELIMITER_LINE_ERROR_TEXT = '「§」だけの行は項目の区切りになるため使えません。';

/**
 * The server parses entries with `raw.split("\n§\n")` after Python's universal-newline
 * decoding, so any line consisting solely of `§` (including at the start/end of the text)
 * is a delimiter line and would split the saved entry. Inline `§` (e.g. `a § b`) is safe.
 */
export function memoryContentHasDelimiterLine(content: string): boolean {
  // Check after the server's strip() too: `本文\n§ ` becomes `本文\n§`, a delimiter next to the following entry.
  const text = normalizeMemoryNewlines(content);
  return [text, pythonStrip(text)].some((t) => t.split('\n').some((line) => line === '§'));
}

// ---------------------------------------------------------------- id after save

/** `memory:<source>:<index>:<fingerprint>` (legacy id without `:fingerprint` when absent). */
export function memoryNodeIdForCard(card: Pick<MemoryCard, 'source' | 'index' | 'fingerprint'>): string {
  const fingerprint = card.fingerprint?.trim();
  return fingerprint
    ? `memory:${card.source}:${card.index}:${fingerprint}`
    : `memory:${card.source}:${card.index}`;
}

/** The first 1,200 code points of the saved stripped text, exactly as a card preview stores it. */
export function memorySavedPreview(savedContent: string): string {
  return sliceMemoryChars(normalizeSavedMemory(savedContent), MEMORY_BODY_PREVIEW_LIMIT);
}

/** Same-source cards whose 1,200-char preview matches the saved stripped text. */
export function memoryCardCandidatesAfterSave(
  graph: MemoryGraph,
  source: MemorySource,
  savedContent: string,
): MemoryCard[] {
  const saved = normalizeSavedMemory(savedContent);
  if (!saved) return [];
  const preview = memorySavedPreview(saved);
  return graph.cards.filter((card) => card.source === source && normalizeMemoryNewlines(card.body) === preview);
}

function memoryNodeIdForCardInGraph(graph: MemoryGraph, card: MemoryCard): string | null {
  const entry = buildMemoryEntries(graph).find((item) =>
    item.source === card.source && item.globalIndex === card.index);
  return entry?.nodeId ?? null;
}

/**
 * Resolve the node id after an edit from the saved full content, never from the old index
 * alone (the server dedupes entries on write, shifting indices). The gateway's PUT returns
 * only `{ok, message}` today, so the refreshed graph is matched by the saved preview; when
 * exactly one same-source card has that preview and an uncut body its node id is returned. When several cards
 * share the preview the synchronous form is unresolved; use the fetch form to compare full
 * contents via `/api/learning/node`. A response id, when a newer gateway provides one, wins.
 */
export function resolveMemoryNodeIdAfterSave(params: {
  responseId?: string | null;
  graph?: MemoryGraph | null;
  source?: MemorySource | null;
  savedContent?: string;
}): string | null {
  const responseId = typeof params.responseId === 'string' ? params.responseId.trim() : '';
  if (responseId) return responseId;
  const { graph, source, savedContent } = params;
  if (!graph || !isMemorySource(source) || typeof savedContent !== 'string') return null;
  if (!normalizeSavedMemory(savedContent)) return null;
  const candidates = memoryCardCandidatesAfterSave(graph, source, savedContent);
  // A cut preview only proves the first 1,200 chars; the fetch form verifies the full text.
  if (candidates.length !== 1 || !candidates[0].bodyComplete) return null;
  return memoryNodeIdForCardInGraph(graph, candidates[0]);
}

/** Async form: when several same-source cards share the saved preview, fetch each full entry. */
export async function resolveMemoryNodeIdAfterSaveWithFetch(params: {
  responseId?: string | null;
  graph?: MemoryGraph | null;
  source?: MemorySource | null;
  savedContent?: string;
  fetchContent: (id: string) => Promise<string>;
}): Promise<string | null> {
  const responseId = typeof params.responseId === 'string' ? params.responseId.trim() : '';
  if (responseId) return responseId;
  const { graph, source, savedContent, fetchContent } = params;
  if (!graph || !isMemorySource(source) || typeof savedContent !== 'string') return null;
  const saved = normalizeSavedMemory(savedContent);
  if (!saved) return null;
  const candidates = memoryCardCandidatesAfterSave(graph, source, saved);
  if (!candidates.length) return null;
  if (candidates.length === 1 && candidates[0].bodyComplete) return memoryNodeIdForCardInGraph(graph, candidates[0]);

  const entries = buildMemoryEntries(graph);
  const tried = new Set<string>();
  for (const card of candidates) {
    const nodeId = entries.find((item) =>
      item.source === card.source && item.globalIndex === card.index)?.nodeId ?? null;
    if (!nodeId || tried.has(nodeId)) continue;
    tried.add(nodeId);
    try {
      const content = await fetchContent(nodeId);
      if (typeof content === 'string' && normalizeSavedMemory(content) === saved) return nodeId;
    } catch {
      // A failed candidate lookup is not a match; try the remaining candidates.
    }
  }
  return null;
}
