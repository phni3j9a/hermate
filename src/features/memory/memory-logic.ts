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

// ---------------------------------------------------------------- deterministic graph layout

export type MemoryLayoutPoint = { x: number; y: number };
export type MemoryLayoutRect = { x: number; y: number; width: number; height: number };
export type MemoryGraphSymbol = {
  shape: 'circle' | 'square' | 'ring' | 'diamond';
  /** Outer diameter / square side / diamond diagonal (dp). */
  size: number;
  strokeWidth?: number;
};
export type MemoryGraphLayoutMode = 'none' | 'name' | 'number';

export type MemoryGraphLayoutNode = {
  id: string;
  /** Unabbreviated resolved name with newlines turned into spaces (a11y / selected name). */
  label: string;
  labelText: string | null;
  labelSide: 'left' | 'right' | null;
  labelBox: MemoryLayoutRect | null;
  kind: MemoryNodeKind;
  nodeClass: MemoryNodeClass;
  group: 'A' | 'B';
  x: number;
  y: number;
  number: number | null;
  showNumber: boolean;
  symbol: MemoryGraphSymbol;
  hitBox: MemoryLayoutRect;
};

export type MemoryGraphLayoutEdge = {
  key: string;
  source: string;
  target: string;
  /**
   * Name mode keeps cubic / quadratic curves; number mode routes edges around
   * nodes through grid gaps as rounded orthogonal polylines (`route`).
   */
  curve: 'cubic' | 'quadratic' | 'route';
  from: MemoryLayoutPoint;
  to: MemoryLayoutPoint;
  /** Cubic (opposite groups): `(midX, y1)`. */
  control1?: MemoryLayoutPoint;
  /** Cubic (opposite groups): `(midX, y2)`. */
  control2?: MemoryLayoutPoint;
  /** Quadratic (same group). */
  control?: MemoryLayoutPoint;
  /** SVG path data using the same points. */
  d: string;
};

export type MemoryGraphLayout = {
  visible: boolean;
  mode: MemoryGraphLayoutMode;
  width: number;
  /** Drawn height H (0 when no graph). */
  height: number;
  both: boolean;
  nodes: MemoryGraphLayoutNode[];
  edges: MemoryGraphLayoutEdge[];
  /** Whole-layer edge opacity (0.17 for 25+ edges, otherwise 0.30). */
  edgeOpacity: number;
  denseEdges: boolean;
};

const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export function normalizeMemoryLabel(text: string): string {
  return text.replace(/\r\n|\r|\n/g, ' ');
}

/** Estimated rendered width at 13dp: ASCII ≈ 0.6em, CJK / full-width / other non-ASCII ≈ 1em. */
export function estimateMemoryLabelWidth(text: string, fontSize = 13): number {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    width += code <= 0x7f ? fontSize * 0.6 : fontSize;
  }
  return width;
}

/**
 * Fit a graph label inside `maxWidth` using the estimated rendered width. The trailing `…`
 * is added only when the full text does not fit; labels are clipped by `numberOfLines={1}`
 * as a final safety net.
 */
export function truncateMemoryLabelToWidth(text: string, maxWidth: number, fontSize = 13): string {
  if (!(maxWidth > 0)) return '';
  if (estimateMemoryLabelWidth(text, fontSize) <= maxWidth + 1e-9) return text;
  const ellipsis = '…';
  const ellipsisWidth = estimateMemoryLabelWidth(ellipsis, fontSize);
  if (ellipsisWidth > maxWidth + 1e-9) return '';
  const budget = maxWidth - ellipsisWidth;
  let used = 0;
  let out = '';
  for (const char of text) {
    const width = estimateMemoryLabelWidth(char, fontSize);
    if (used + width > budget + 1e-9) break;
    out += char;
    used += width;
  }
  return out + ellipsis;
}

function symbolFor(nodeClass: MemoryNodeClass, mode: 'name' | 'number'): MemoryGraphSymbol {
  if (nodeClass === 'memory') return { shape: 'circle', size: mode === 'number' ? 26 : 14 };
  if (nodeClass === 'profile') return { shape: 'square', size: mode === 'number' ? 26 : 14 };
  if (nodeClass === 'skill') return { shape: 'ring', size: 14, strokeWidth: 2 };
  return { shape: 'diamond', size: 12 };
}

function formatCoord(value: number): string {
  if (Number.isInteger(value)) return String(value);
  const rounded = Math.round(value * 100) / 100;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

// ---------------------------------------------------------------- number-mode edge routing
// Number mode routes edges through the free lanes between grid rows / columns so that no
// edge crosses a non-endpoint symbol. Lanes are deterministic, shared lanes get small
// 3–4 dp offsets, corners are rounded (8 dp) and every sample stays >= 4 dp away from
// non-endpoint symbol bounds.

const EDGE_CLEARANCE = 4;
const ROUTE_CORNER_RADIUS = 8;
const ROUTE_EDGE_PAD = 3;
const ROUTE_LANE_STEP = 4;
const ROUTE_LANE_INSET_MAX = 1;
const ROUTE_EPS = 1e-6;

type RouteCoord = number | { token: number };
type RouteSpec = {
  reversed: boolean;
  points: { x: RouteCoord; y: RouteCoord }[];
};
type GapBand = { key: string; lo: number; hi: number };
type RawLayoutEdge = {
  key: string;
  sourceId: string;
  targetId: string;
  from: MemoryGraphLayoutNode;
  to: MemoryGraphLayoutNode;
};

function distancePointToNodeBounds(px: number, py: number, node: MemoryGraphLayoutNode): number {
  const half = node.symbol.size / 2;
  const dx = Math.max(node.x - half - px, 0, px - (node.x + half));
  const dy = Math.max(node.y - half - py, 0, py - (node.y + half));
  return Math.hypot(dx, dy);
}

function curveClearsNodes(
  edge: MemoryGraphLayoutEdge,
  nodes: readonly MemoryGraphLayoutNode[],
  sourceId: string,
  targetId: string,
  clearance: number,
): boolean {
  // A Bézier stays inside its control points' hull, so only nodes near that box can collide.
  const pts = [edge.from, edge.to, edge.control, edge.control1, edge.control2].filter((p): p is MemoryLayoutPoint => !!p);
  const minX = Math.min(...pts.map((p) => p.x)) - clearance;
  const maxX = Math.max(...pts.map((p) => p.x)) + clearance;
  const minY = Math.min(...pts.map((p) => p.y)) - clearance;
  const maxY = Math.max(...pts.map((p) => p.y)) + clearance;
  const near = nodes.filter((node) => {
    if (node.id === sourceId || node.id === targetId) return false;
    const half = node.symbol.size / 2;
    return node.x + half >= minX && node.x - half <= maxX && node.y + half >= minY && node.y - half <= maxY;
  });
  if (!near.length) return true;
  const steps = 128;
  for (let step = 0; step <= steps; step++) {
    const t = step / steps;
    let px: number;
    let py: number;
    if (edge.curve === 'cubic' && edge.control1 && edge.control2) {
      const mt = 1 - t;
      const a = mt * mt * mt;
      const b = 3 * mt * mt * t;
      const c = 3 * mt * t * t;
      const e = t * t * t;
      px = a * edge.from.x + b * edge.control1.x + c * edge.control2.x + e * edge.to.x;
      py = a * edge.from.y + b * edge.control1.y + c * edge.control2.y + e * edge.to.y;
    } else if (edge.curve === 'quadratic' && edge.control) {
      const mt = 1 - t;
      px = mt * mt * edge.from.x + 2 * mt * t * edge.control.x + t * t * edge.to.x;
      py = mt * mt * edge.from.y + 2 * mt * t * edge.control.y + t * t * edge.to.y;
    } else {
      px = edge.from.x + (edge.to.x - edge.from.x) * t;
      py = edge.from.y + (edge.to.y - edge.from.y) * t;
    }
    for (const node of near) {
      if (distancePointToNodeBounds(px, py, node) < clearance) return false;
    }
  }
  return true;
}

function uniqueSortedRows(groupNodes: readonly MemoryGraphLayoutNode[]): number[] {
  const ys = groupNodes.map((node) => node.y).sort((a, b) => a - b);
  const rows: number[] = [];
  for (const y of ys) {
    if (!rows.length || Math.abs(y - rows[rows.length - 1]) > ROUTE_EPS) rows.push(y);
  }
  return rows;
}

function nearestRowIndex(rows: readonly number[], y: number): number {
  let best = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const dist = Math.abs(rows[i] - y);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

/** Free horizontal band above/below a grid row (outside the grid for the first/last row). */
function gridGapBand(
  group: 'A' | 'B',
  rows: readonly number[],
  rowIndex: number,
  dir: 'up' | 'down',
  H: number,
): GapBand {
  const clearance = (group === 'A' ? 13 : 7) + EDGE_CLEARANCE;
  if (dir === 'up') {
    if (rowIndex > 0) {
      return { key: `${group}:gap:${rowIndex - 1}`, lo: rows[rowIndex - 1] + clearance, hi: rows[rowIndex] - clearance };
    }
    return { key: `${group}:top`, lo: ROUTE_EDGE_PAD, hi: rows[0] - clearance };
  }
  if (rowIndex < rows.length - 1) {
    return { key: `${group}:gap:${rowIndex}`, lo: rows[rowIndex] + clearance, hi: rows[rowIndex + 1] - clearance };
  }
  return { key: `${group}:bottom`, lo: rows[rows.length - 1] + clearance, hi: H - ROUTE_EDGE_PAD };
}

function bandWidth(band: GapBand): number {
  return Math.max(0, band.hi - band.lo);
}

function chooseRowGapSide(group: 'A' | 'B', rows: readonly number[], rowIndex: number, H: number): 'up' | 'down' {
  const up = gridGapBand(group, rows, rowIndex, 'up', H);
  const down = gridGapBand(group, rows, rowIndex, 'down', H);
  const upWidth = bandWidth(up);
  const downWidth = bandWidth(down);
  if (upWidth > downWidth + ROUTE_EPS) return 'up';
  if (downWidth > upWidth + ROUTE_EPS) return 'down';
  return 'down';
}

function simplifyRoutePoints(points: readonly MemoryLayoutPoint[]): MemoryLayoutPoint[] {
  const out: MemoryLayoutPoint[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (last && Math.hypot(point.x - last.x, point.y - last.y) < ROUTE_EPS) continue;
    out.push({ x: point.x, y: point.y });
  }
  let changed = true;
  while (changed && out.length > 2) {
    changed = false;
    for (let i = 1; i < out.length - 1; i++) {
      const a = out[i - 1];
      const b = out[i];
      const c = out[i + 1];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
      if (Math.abs(cross) < ROUTE_EPS && dot >= 0) {
        out.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return out;
}

function roundedRoutePath(points: readonly MemoryLayoutPoint[], radius: number): string {
  if (!points.length) return '';
  let lastX = points[0].x;
  let lastY = points[0].y;
  let d = `M ${formatCoord(lastX)} ${formatCoord(lastY)}`;
  const appendLine = (x: number, y: number) => {
    if (Math.hypot(x - lastX, y - lastY) < 1e-3) return;
    d += ` L ${formatCoord(x)} ${formatCoord(y)}`;
    lastX = x;
    lastY = y;
  };
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    const next = points[i + 1];
    const lenPrev = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const lenNext = Math.hypot(next.x - cur.x, next.y - cur.y);
    const rr = Math.min(radius, lenPrev / 2, lenNext / 2);
    if (rr < 1e-3) {
      appendLine(cur.x, cur.y);
      continue;
    }
    const inX = cur.x - ((cur.x - prev.x) / lenPrev) * rr;
    const inY = cur.y - ((cur.y - prev.y) / lenPrev) * rr;
    const outX = cur.x + ((next.x - cur.x) / lenNext) * rr;
    const outY = cur.y + ((next.y - cur.y) / lenNext) * rr;
    appendLine(inX, inY);
    d += ` Q ${formatCoord(cur.x)} ${formatCoord(cur.y)} ${formatCoord(outX)} ${formatCoord(outY)}`;
    lastX = outX;
    lastY = outY;
  }
  const last = points[points.length - 1];
  appendLine(last.x, last.y);
  return d;
}

function buildNumberModeEdges(
  rawEdges: readonly RawLayoutEdge[],
  nodes: readonly MemoryGraphLayoutNode[],
  W: number,
  H: number,
  both: boolean,
  singleColumn: boolean,
): MemoryGraphLayoutEdge[] {
  const nodesA = nodes.filter((node) => node.group === 'A');
  const nodesB = nodes.filter((node) => node.group === 'B');
  const rowsA = uniqueSortedRows(nodesA);
  const rowsB = uniqueSortedRows(nodesB);

  const laneBands = new Map<string, { lo: number; hi: number }>();
  const laneRequests: { key: string; lo: number; hi: number }[] = [];
  const requestLane = (band: GapBand): number => {
    let stored = laneBands.get(band.key);
    if (!stored) {
      let lo = band.lo;
      let hi = band.hi;
      if (lo > hi) {
        const mid = (lo + hi) / 2;
        lo = mid;
        hi = mid;
      }
      stored = { lo, hi };
      laneBands.set(band.key, stored);
    }
    const token = laneRequests.length;
    laneRequests.push({ key: band.key, lo: stored.lo, hi: stored.hi });
    return token;
  };

  const minX = (list: readonly MemoryGraphLayoutNode[]): number =>
    list.reduce((min, node) => Math.min(min, node.x), Number.POSITIVE_INFINITY);
  const maxX = (list: readonly MemoryGraphLayoutNode[]): number =>
    list.reduce((max, node) => Math.max(max, node.x), Number.NEGATIVE_INFINITY);

  const corridorBand: GapBand | null = both
    ? { key: 'corridor', lo: maxX(nodesA) + 13 + EDGE_CLEARANCE, hi: minX(nodesB) - 7 - EDGE_CLEARANCE }
    : null;

  const singleGroupBands = new Map<'A' | 'B', GapBand>();
  const sideBandFor = (group: 'A' | 'B'): GapBand => {
    const existing = singleGroupBands.get(group);
    if (existing) return existing;
    const list = group === 'A' ? nodesA : nodesB;
    const half = group === 'A' ? 13 : 7;
    const left: GapBand = { key: `${group}:side-left`, lo: ROUTE_EDGE_PAD, hi: minX(list) - half - EDGE_CLEARANCE };
    const right: GapBand = { key: `${group}:side-right`, lo: maxX(list) + half + EDGE_CLEARANCE, hi: W - ROUTE_EDGE_PAD };
    const leftWidth = bandWidth(left);
    const rightWidth = bandWidth(right);
    const band = rightWidth >= leftWidth ? right : left;
    singleGroupBands.set(group, band);
    return band;
  };

  const singleColumnBands = (() => {
    if (!singleColumn) return null;
    const x0 = nodes[0]?.x ?? W / 2;
    const maxHalf = nodes.reduce((max, node) => Math.max(max, node.symbol.size / 2), 0);
    const clearance = maxHalf + EDGE_CLEARANCE;
    return {
      left: { key: 'single:left', lo: ROUTE_EDGE_PAD, hi: x0 - clearance } as GapBand,
      right: { key: 'single:right', lo: x0 + clearance, hi: W - ROUTE_EDGE_PAD } as GapBand,
    };
  })();

  const buildDirect = (raw: RawLayoutEdge): MemoryGraphLayoutEdge => {
    const from = raw.from;
    const to = raw.to;
    const horizontal = from.y === to.y && Math.abs(to.x - from.x) >= 88;
    const bowY = horizontal ? ((H - from.y) >= from.y ? 24 : -24) : 0;
    if (from.group !== to.group) {
      const midX = (from.x + to.x) / 2;
      const control1 = { x: midX, y: from.y + bowY };
      const control2 = { x: midX, y: to.y + bowY };
      return {
        key: raw.key, source: raw.sourceId, target: raw.targetId, curve: 'cubic',
        from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y }, control1, control2,
        d: `M ${formatCoord(from.x)} ${formatCoord(from.y)} C ${formatCoord(control1.x)} ${formatCoord(control1.y)} ${formatCoord(control2.x)} ${formatCoord(control2.y)} ${formatCoord(to.x)} ${formatCoord(to.y)}`,
      };
    }
    const shift = both ? (from.group === 'A' ? 36 : -36) : -36;
    const controlX = clamp((from.x + to.x) / 2 + shift, 4, W - 4);
    const controlY = (from.y + to.y) / 2 + bowY;
    const control = { x: controlX, y: controlY };
    return {
      key: raw.key, source: raw.sourceId, target: raw.targetId, curve: 'quadratic',
      from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y }, control,
      d: `M ${formatCoord(from.x)} ${formatCoord(from.y)} Q ${formatCoord(control.x)} ${formatCoord(control.y)} ${formatCoord(to.x)} ${formatCoord(to.y)}`,
    };
  };

  const plans: { raw: RawLayoutEdge; direct?: MemoryGraphLayoutEdge; spec?: RouteSpec }[] = [];
  let singleSideCounter = 0;
  const bSingleColumn = nodesB.length > 0
    && nodesB.every((node) => Math.abs(node.x - nodesB[0].x) < ROUTE_EPS);

  for (const raw of rawEdges) {
    if (singleColumn) {
      const direct = buildDirect(raw);
      if (curveClearsNodes(direct, nodes, raw.sourceId, raw.targetId, EDGE_CLEARANCE + 0.5)) {
        plans.push({ raw, direct });
      } else {
        const bands = singleColumnBands!;
        const leftWidth = bandWidth(bands.left);
        const rightWidth = bandWidth(bands.right);
        let side: 'left' | 'right';
        if (Math.abs(leftWidth - rightWidth) > ROUTE_EPS) side = rightWidth >= leftWidth ? 'right' : 'left';
        else side = singleSideCounter++ % 2 === 0 ? 'right' : 'left';
        const tokenX = requestLane(bands[side]);
        plans.push({
          raw,
          spec: {
            reversed: false,
            points: [
              { x: raw.from.x, y: raw.from.y },
              { x: { token: tokenX }, y: raw.from.y },
              { x: { token: tokenX }, y: raw.to.y },
              { x: raw.to.x, y: raw.to.y },
            ],
          },
        });
      }
      continue;
    }

    if (raw.from.group !== raw.to.group) {
      const aNode = raw.from.group === 'A' ? raw.from : raw.to;
      const bNode = raw.from.group === 'A' ? raw.to : raw.from;
      const reversed = raw.from.group !== 'A';
      const rs = nearestRowIndex(rowsA, aNode.y);
      let aDir: 'up' | 'down';
      if (bNode.y < aNode.y - ROUTE_EPS) aDir = 'up';
      else if (bNode.y > aNode.y + ROUTE_EPS) aDir = 'down';
      else aDir = chooseRowGapSide('A', rowsA, rs, H);
      const aBand = gridGapBand('A', rowsA, rs, aDir, H);
      const aToken = requestLane(aBand);
      const corridorToken = requestLane(corridorBand!);

      const sameRowB = nodesB.filter((node) => Math.abs(node.y - bNode.y) < ROUTE_EPS);
      const leftNeighbor = sameRowB
        .filter((node) => node.x < bNode.x - ROUTE_EPS)
        .sort((a, b) => b.x - a.x)[0] ?? null;

      if (bSingleColumn || !leftNeighbor) {
        plans.push({
          raw,
          spec: {
            reversed,
            points: [
              { x: aNode.x, y: aNode.y },
              { x: aNode.x, y: { token: aToken } },
              { x: { token: corridorToken }, y: { token: aToken } },
              { x: { token: corridorToken }, y: bNode.y },
              { x: bNode.x, y: bNode.y },
            ],
          },
        });
        continue;
      }

      const entryX = (leftNeighbor.x + bNode.x) / 2;
      const rt = nearestRowIndex(rowsB, bNode.y);
      const aNominal = (aBand.lo + aBand.hi) / 2;
      const bDir: 'up' | 'down' = aNominal < bNode.y - ROUTE_EPS ? 'up' : 'down';
      const bBand = gridGapBand('B', rowsB, rt, bDir, H);
      const bToken = requestLane(bBand);
      plans.push({
        raw,
        spec: {
          reversed,
          points: [
            { x: aNode.x, y: aNode.y },
            { x: aNode.x, y: { token: aToken } },
            { x: { token: corridorToken }, y: { token: aToken } },
            { x: { token: corridorToken }, y: { token: bToken } },
            { x: entryX, y: { token: bToken } },
            { x: entryX, y: bNode.y },
            { x: bNode.x, y: bNode.y },
          ],
        },
      });
      continue;
    }

    const direct = buildDirect(raw);
    if (curveClearsNodes(direct, nodes, raw.sourceId, raw.targetId, EDGE_CLEARANCE + 0.5)) {
      plans.push({ raw, direct });
      continue;
    }

    const group = raw.from.group;
    const rows = group === 'A' ? rowsA : rowsB;
    const rs = nearestRowIndex(rows, raw.from.y);
    const rt = nearestRowIndex(rows, raw.to.y);
    if (Math.abs(raw.from.y - raw.to.y) < ROUTE_EPS) {
      const dir = chooseRowGapSide(group, rows, rs, H);
      const band = gridGapBand(group, rows, rs, dir, H);
      const tokenY = requestLane(band);
      plans.push({
        raw,
        spec: {
          reversed: false,
          points: [
            { x: raw.from.x, y: raw.from.y },
            { x: raw.from.x, y: { token: tokenY } },
            { x: raw.to.x, y: { token: tokenY } },
            { x: raw.to.x, y: raw.to.y },
          ],
        },
      });
      continue;
    }
    const srcDir: 'up' | 'down' = rt > rs ? 'down' : 'up';
    const srcBand = gridGapBand(group, rows, rs, srcDir, H);
    const dstDir: 'up' | 'down' = rt > rs ? 'up' : 'down';
    const dstBand = gridGapBand(group, rows, rt, dstDir, H);
    if (srcBand.key === dstBand.key) {
      const tokenY = requestLane(srcBand);
      plans.push({
        raw,
        spec: {
          reversed: false,
          points: [
            { x: raw.from.x, y: raw.from.y },
            { x: raw.from.x, y: { token: tokenY } },
            { x: raw.to.x, y: { token: tokenY } },
            { x: raw.to.x, y: raw.to.y },
          ],
        },
      });
      continue;
    }
    const srcToken = requestLane(srcBand);
    const dstToken = requestLane(dstBand);
    const corrBand = both ? corridorBand! : sideBandFor(group);
    const corrToken = requestLane(corrBand);
    plans.push({
      raw,
      spec: {
        reversed: false,
        points: [
          { x: raw.from.x, y: raw.from.y },
          { x: raw.from.x, y: { token: srcToken } },
          { x: { token: corrToken }, y: { token: srcToken } },
          { x: { token: corrToken }, y: { token: dstToken } },
          { x: raw.to.x, y: { token: dstToken } },
          { x: raw.to.x, y: raw.to.y },
        ],
      },
    });
  }

  // Assign deterministic offsets inside each shared lane band (3–4 dp apart when width allows).
  const requestGroups = new Map<string, number[]>();
  laneRequests.forEach((request, index) => {
    const list = requestGroups.get(request.key);
    if (list) list.push(index);
    else requestGroups.set(request.key, [index]);
  });
  const laneValues = new Array<number>(laneRequests.length).fill(0);
  for (const ids of requestGroups.values()) {
    const first = laneRequests[ids[0]];
    const lo = Math.min(first.lo, first.hi);
    const hi = Math.max(first.lo, first.hi);
    const width = Math.max(0, hi - lo);
    const inset = Math.min(ROUTE_LANE_INSET_MAX, width / 4);
    const usable = Math.max(0, width - 2 * inset);
    const mid = (lo + hi) / 2;
    const step = ids.length > 1 ? Math.min(ROUTE_LANE_STEP, usable / (ids.length - 1)) : 0;
    ids.forEach((token, index) => {
      laneValues[token] = mid + (index - (ids.length - 1) / 2) * step;
    });
  }

  const resolve = (coord: RouteCoord): number => (typeof coord === 'number' ? coord : laneValues[coord.token]);
  const edges: MemoryGraphLayoutEdge[] = [];
  for (const plan of plans) {
    if (plan.direct) {
      edges.push(plan.direct);
      continue;
    }
    const spec = plan.spec!;
    const points = spec.points.map((point) => ({ x: resolve(point.x), y: resolve(point.y) }));
    if (spec.reversed) points.reverse();
    const simplified = simplifyRoutePoints(points);
    edges.push({
      key: plan.raw.key,
      source: plan.raw.sourceId,
      target: plan.raw.targetId,
      curve: 'route',
      from: { x: plan.raw.from.x, y: plan.raw.from.y },
      to: { x: plan.raw.to.x, y: plan.raw.to.y },
      d: roundedRoutePath(simplified, ROUTE_CORNER_RADIUS),
    });
  }
  return edges;
}

function hitBoxAt(x: number, y: number, width: number, mode: 'name' | 'number', labelSide: 'left' | 'right' | null): MemoryLayoutRect {
  if (mode === 'number' || labelSide === null) {
    return { x: x - 22, y: y - 22, width: 44, height: 44 };
  }
  return labelSide === 'left'
    ? { x: 0, y: y - 22, width: x + 22, height: 44 }
    : { x: x - 22, y: y - 22, width: width - (x - 22), height: 44 };
}

/**
 * Deterministic layout for the memory graph (design-spec §3): name mode for a wide
 * enough viewport with ≤5 nodes per side, otherwise the numbered grid (single column
 * below 100dp). Edges are filtered to visible endpoints, deduped, self/dangling loops
 * dropped; same-group edges are quadratic, cross-group edges cubic.
 */
export function layoutMemoryGraph(graph: MemoryGraph, width: number | null | undefined): MemoryGraphLayout {
  const W = typeof width === 'number' && Number.isFinite(width) && width > 0 ? width : null;
  const entries = buildMemoryEntries(graph);
  const entryByNodeId = new Map<string, MemoryEntry>();
  for (const entry of entries) if (entry.nodeId && !entryByNodeId.has(entry.nodeId)) entryByNodeId.set(entry.nodeId, entry);

  const sourceOrder: Record<MemorySource, number> = { memory: 0, profile: 1 };
  const classOrder = (node: MemoryNode): number => sourceOrder[node.memorySource as MemorySource];
  const indexOrder = (node: MemoryNode): number => parseMemoryNodeId(node.id)?.index ?? Number.POSITIVE_INFINITY;
  const A = graph.nodes
    .filter((node) => {
      const cls = memoryNodeClass(node);
      return cls === 'memory' || cls === 'profile';
    })
    .sort((x, y) => {
      const source = classOrder(x) - classOrder(y);
      if (source) return source;
      const ix = indexOrder(x);
      const iy = indexOrder(y);
      if (ix !== iy) return ix < iy ? -1 : 1;
      return compareIds(x.id, y.id);
    });
  const B = [
    ...graph.nodes.filter((node) => memoryNodeClass(node) === 'skill').sort((x, y) => compareIds(x.id, y.id)),
    ...graph.nodes.filter((node) => memoryNodeClass(node) === 'other').sort((x, y) => compareIds(x.id, y.id)),
  ];
  const a = A.length;
  const b = B.length;
  const both = a > 0 && b > 0;

  const empty = (): MemoryGraphLayout => ({
    visible: false, mode: 'none', width: W ?? 0, height: 0, both,
    nodes: [], edges: [], edgeOpacity: 0, denseEdges: false,
  });
  if (W === null || W < 44 || a + b === 0) return empty();

  const nameMode = W >= 280 && Math.max(a, b) <= 5;
  const mode: 'name' | 'number' = nameMode ? 'name' : 'number';
  type Positioned = { node: MemoryNode; x: number; y: number; group: 'A' | 'B' };
  const positioned: Positioned[] = [];
  let H: number;
  let numberLabels = false;

  if (nameMode) {
    H = 48 * Math.max(2, a, b);
    const p = Math.round(0.32 * W);
    const groups: { nodes: MemoryNode[]; group: 'A' | 'B' }[] = [];
    if (a) groups.push({ nodes: A, group: 'A' });
    if (b) groups.push({ nodes: B, group: 'B' });
    for (const { nodes, group } of groups) {
      const x = both && group === 'B' ? W - p : p;
      nodes.forEach((node, i) => {
        const y = H / 2 + (i - (nodes.length - 1) / 2) * 48;
        positioned.push({ node, x, y, group });
      });
    }
  } else if (W < 100) {
    H = 44 * (a + b);
    [...A, ...B].forEach((node, i) => {
      const group: 'A' | 'B' = i < a ? 'A' : 'B';
      positioned.push({ node, x: W / 2, y: 22 + 44 * i, group });
    });
  } else {
    const C = Math.floor((W - (both ? 12 : 0)) / 44);
    let R = 4;
    while (Math.ceil(a / R) + Math.ceil(b / R) > C) R++;
    const K = Math.ceil(a / R) + Math.ceil(b / R);
    const gap = both ? Math.min(64, W - 44 * K) : 0;
    const dx = Math.min(68, (W - gap) / K);
    const dy = Math.max(44, Math.min(56, 240 / R));
    H = R * dy;

    // Number mode with a single-column B group: reserve a right-hand label column
    // (96–120dp) and keep every 44dp target apart; otherwise fall back to the plain grid.
    const labelColumnWidth = Math.min(120, Math.max(96, Math.round(W * 0.32)));
    const xB = W - 16 - labelColumnWidth;
    const kA = a ? Math.ceil(a / R) : 0;
    const kB = b ? Math.ceil(b / R) : 0;
    const canLabelB = b > 0 && kB === 1 && labelColumnWidth >= 96
      && xB >= 22 && xB + 22 <= W
      && (a === 0 || 44 * kA <= xB - 22 + 1e-9);

    if (canLabelB) {
      numberLabels = true;
      const rowsA = a ? Math.ceil(a / kA) : 0;
      if (a) {
        const minCenter = 22;
        const maxCenter = xB - 44;
        const dxA = kA > 1 ? Math.min(68, (maxCenter - minCenter) / (kA - 1)) : 0;
        const centerA = (minCenter + maxCenter) / 2;
        for (let i = 0; i < a; i++) {
          const row = Math.floor(i / kA);
          const col = i % kA;
          const m = Math.min(kA, a - row * kA);
          const x = centerA + (col - (m - 1) / 2) * dxA;
          const y = H / 2 + (row - (rowsA - 1) / 2) * dy;
          positioned.push({ node: A[i], x, y, group: 'A' });
        }
      }
      for (let i = 0; i < b; i++) {
        const y = H / 2 + (i - (b - 1) / 2) * dy;
        positioned.push({ node: B[i], x: xB, y, group: 'B' });
      }
    } else {
      let left = (W - K * dx - gap) / 2;
      const groups: { nodes: MemoryNode[]; group: 'A' | 'B' }[] = [];
      if (a) groups.push({ nodes: A, group: 'A' });
      if (b) groups.push({ nodes: B, group: 'B' });
      for (const { nodes, group } of groups) {
        const n = nodes.length;
        const k = Math.ceil(n / R);
        const rows = Math.ceil(n / k);
        for (let i = 0; i < n; i++) {
          const row = Math.floor(i / k);
          const col = i % k;
          const m = Math.min(k, n - row * k);
          const x = left + (k / 2 + col - (m - 1) / 2) * dx;
          const y = H / 2 + (row - (rows - 1) / 2) * dy;
          positioned.push({ node: nodes[i], x, y, group });
        }
        left += k * dx + gap;
      }
    }
  }

  const nodes: MemoryGraphLayoutNode[] = positioned.map(({ node, x, y, group }) => {
    const nodeClass = memoryNodeClass(node);
    const entry = entryByNodeId.get(node.id) ?? null;
    const rawLabel = node.label.trim() || entry?.displayTitle || UNTITLED_MEMORY_ENTRY;
    const label = normalizeMemoryLabel(rawLabel);
    const numberLabel = mode === 'number' && numberLabels && group === 'B';
    const labelSide = mode === 'name'
      ? (both && group === 'A' ? 'left' : 'right')
      : numberLabel ? 'right' : null;
    let labelBox: MemoryLayoutRect | null = null;
    if (mode === 'name' && labelSide) {
      labelBox = labelSide === 'left'
        ? { x: 0, y: y - 22, width: Math.max(0, x - 16), height: 44 }
        : { x: x + 16, y: y - 22, width: Math.max(0, W - (x + 16)), height: 44 };
    } else if (numberLabel) {
      labelBox = { x: x + 16, y: y - 22, width: Math.max(0, W - (x + 16)), height: 44 };
    }
    const labelText = labelBox ? truncateMemoryLabelToWidth(label, labelBox.width) : null;
    return {
      id: node.id,
      label,
      labelText,
      labelSide,
      labelBox,
      kind: node.kind,
      nodeClass,
      group,
      x,
      y,
      number: entry?.number ?? null,
      showNumber: mode === 'number',
      symbol: symbolFor(nodeClass, mode),
      hitBox: hitBoxAt(x, y, W, mode, labelSide),
    };
  });

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const seen = new Set<string>();
  const rawEdges: RawLayoutEdge[] = [];
  for (const edge of graph.edges) {
    const from = byId.get(edge.source);
    const to = byId.get(edge.target);
    if (!from || !to || from.id === to.id) continue;
    const pairKey = from.id < to.id ? `${from.id}\u0000${to.id}` : `${to.id}\u0000${from.id}`;
    if (seen.has(pairKey)) continue;
    seen.add(pairKey);
    rawEdges.push({ key: `${from.id}\u0000${to.id}`, sourceId: from.id, targetId: to.id, from, to });
  }

  let edges: MemoryGraphLayoutEdge[];
  if (mode === 'name') {
    // Name mode keeps the design-spec curves unchanged.
    edges = rawEdges.map(({ key, sourceId, targetId, from, to }) => {
      if (from.group !== to.group) {
        const midX = (from.x + to.x) / 2;
        const control1 = { x: midX, y: from.y };
        const control2 = { x: midX, y: to.y };
        return {
          key, source: sourceId, target: targetId, curve: 'cubic' as const,
          from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y }, control1, control2,
          d: `M ${formatCoord(from.x)} ${formatCoord(from.y)} C ${formatCoord(control1.x)} ${formatCoord(control1.y)} ${formatCoord(control2.x)} ${formatCoord(control2.y)} ${formatCoord(to.x)} ${formatCoord(to.y)}`,
        };
      }
      const shift = both ? (from.group === 'A' ? 36 : -36) : -36;
      const controlX = clamp((from.x + to.x) / 2 + shift, 4, W - 4);
      const controlY = (from.y + to.y) / 2;
      const control = { x: controlX, y: controlY };
      return {
        key, source: sourceId, target: targetId, curve: 'quadratic' as const,
        from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y }, control,
        d: `M ${formatCoord(from.x)} ${formatCoord(from.y)} Q ${formatCoord(control.x)} ${formatCoord(control.y)} ${formatCoord(to.x)} ${formatCoord(to.y)}`,
      };
    });
  } else {
    edges = buildNumberModeEdges(rawEdges, nodes, W, H, both, W < 100);
  }

  return {
    visible: true,
    mode,
    width: W,
    height: H,
    both,
    nodes,
    edges,
    edgeOpacity: edges.length >= 25 ? 0.17 : 0.3,
    denseEdges: edges.length >= 25,
  };
}
