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
};

export type MemoryEdge = { source: string; target: string };

export type MemoryCard = {
  /** Position in the server's `memory[]` array (global card index: MEMORY.md then USER.md). */
  index: number;
  source: MemorySource;
  title: string;
  body: string;
  /** False when the server may have cut the body at 1,200 chars (or the body was not a string). */
  bodyComplete: boolean;
  fingerprint: string | null;
};

export type MemoryGraph = {
  nodes: MemoryNode[];
  edges: MemoryEdge[];
  cards: MemoryCard[];
  /** True when the payload carried a `memory` array (without it file totals are unknown). */
  hasMemoryCards: boolean;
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

// ---------------------------------------------------------------- id after save

/** `memory:<source>:<index>:<fingerprint>` (legacy id without `:fingerprint` when absent). */
export function memoryNodeIdForCard(card: Pick<MemoryCard, 'source' | 'index' | 'fingerprint'>): string {
  const fingerprint = card.fingerprint?.trim();
  return fingerprint
    ? `memory:${card.source}:${card.index}:${fingerprint}`
    : `memory:${card.source}:${card.index}`;
}

/**
 * Resolve the node id after an edit. The gateway's PUT returns only `{ok, message}` today
 * (no id), and the id embeds a new content hash; after refetching the graph, the card at
 * the same source + index carries the new fingerprint. When `savedContent` is given the
 * card body must match it (cut at 1,200 chars, as the server does) so a concurrent shift
 * never opens the wrong entry. A response id, when a newer gateway provides one, wins.
 */
export function resolveMemoryNodeIdAfterSave(params: {
  responseId?: string | null;
  graph?: MemoryGraph | null;
  source?: MemorySource | null;
  index?: number | null;
  savedContent?: string;
}): string | null {
  const responseId = typeof params.responseId === 'string' ? params.responseId.trim() : '';
  if (responseId) return responseId;
  const { graph, source, index, savedContent } = params;
  if (!graph || !isMemorySource(source) || typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) {
    return null;
  }
  const card = graph.cards.find((entry) => entry.source === source && entry.index === index);
  if (!card) return null;
  if (typeof savedContent === 'string') {
    const saved = savedContent.trim();
    if (!saved) return null;
    if (card.body !== sliceMemoryChars(saved, MEMORY_BODY_PREVIEW_LIMIT)) return null;
  }
  return memoryNodeIdForCard(card);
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
  labelMaxChars: number | null;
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
  curve: 'cubic' | 'quadratic';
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

/** Truncate to at most `maxChars` code points, including the trailing `…`. */
export function truncateMemoryLabel(text: string, maxChars: number): string {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  return chars.slice(0, Math.max(0, maxChars - 1)).join('') + '…';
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

  const nodes: MemoryGraphLayoutNode[] = positioned.map(({ node, x, y, group }) => {
    const nodeClass = memoryNodeClass(node);
    const entry = entryByNodeId.get(node.id) ?? null;
    const rawLabel = node.label.trim() || entry?.displayTitle || UNTITLED_MEMORY_ENTRY;
    const label = normalizeMemoryLabel(rawLabel);
    const labelSide = mode === 'name' ? (both && group === 'A' ? 'left' : 'right') : null;
    const labelMaxChars = mode === 'name' ? (both ? 7 : 12) : null;
    const labelText = labelMaxChars === null ? null : truncateMemoryLabel(label, labelMaxChars);
    const labelBox = mode === 'name' && labelSide
      ? (labelSide === 'left'
        ? { x: 0, y: y - 22, width: Math.max(0, x - 16), height: 44 }
        : { x: x + 16, y: y - 22, width: Math.max(0, W - (x + 16)), height: 44 })
      : null;
    return {
      id: node.id,
      label,
      labelText,
      labelSide,
      labelMaxChars,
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
  const edges: MemoryGraphLayoutEdge[] = [];
  const seen = new Set<string>();
  for (const edge of graph.edges) {
    const from = byId.get(edge.source);
    const to = byId.get(edge.target);
    if (!from || !to || from.id === to.id) continue;
    const pairKey = from.id < to.id ? `${from.id}\u0000${to.id}` : `${to.id}\u0000${from.id}`;
    if (seen.has(pairKey)) continue;
    seen.add(pairKey);
    const key = `${from.id}\u0000${to.id}`;
    // Number mode: a long horizontal edge bows toward the roomier vertical side (ties down).
    const horizontal = from.y === to.y && Math.abs(to.x - from.x) >= 88;
    const bowY = mode === 'number' && horizontal ? ((H - from.y) >= from.y ? 24 : -24) : 0;
    if (from.group !== to.group) {
      const midX = (from.x + to.x) / 2;
      const control1 = { x: midX, y: from.y + bowY };
      const control2 = { x: midX, y: to.y + bowY };
      edges.push({
        key, source: from.id, target: to.id, curve: 'cubic',
        from: { x: from.x, y: from.y },
        to: { x: to.x, y: to.y },
        control1, control2,
        d: `M ${formatCoord(from.x)} ${formatCoord(from.y)} C ${formatCoord(control1.x)} ${formatCoord(control1.y)} ${formatCoord(control2.x)} ${formatCoord(control2.y)} ${formatCoord(to.x)} ${formatCoord(to.y)}`,
      });
    } else {
      const shift = both ? (from.group === 'A' ? 36 : -36) : -36;
      const controlX = clamp((from.x + to.x) / 2 + shift, 4, W - 4);
      const controlY = (from.y + to.y) / 2 + bowY;
      const control = { x: controlX, y: controlY };
      edges.push({
        key, source: from.id, target: to.id, curve: 'quadratic',
        from: { x: from.x, y: from.y },
        to: { x: to.x, y: to.y },
        control,
        d: `M ${formatCoord(from.x)} ${formatCoord(from.y)} Q ${formatCoord(control.x)} ${formatCoord(control.y)} ${formatCoord(to.x)} ${formatCoord(to.y)}`,
      });
    }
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
