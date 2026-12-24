// Pure list rules for the memory screen (#235): the combined MEMORY.md /
// USER.md / skill list, type + text filters, file-capacity percentages and the
// read-only imported list built from an HML share graph. No React imports so
// `bun poc/test-memory-treering.ts` can drive it directly.
import {
  MEMORY_FILE_NAMES, buildMemoryEntries, formatMemoryFileCount, memoryActionMatches,
  type MemoryActionKind, type MemoryEntry, type MemoryGraph, type MemoryLimits, type MemoryNode,
  type MemorySource,
} from './memory-logic';
import { ageDaysForTimestamp, estimatedFileAges, formatTreeAgeLabel } from './starmap/treering';
import type { StarmapGraph, StarmapNode } from './starmap/types';

export type MemoryListKind = 'memory' | 'profile' | 'skill';
export type MemoryListFilter = 'all' | MemoryListKind;

export const MEMORY_LIST_FILTERS: readonly { value: MemoryListFilter; label: string }[] = [
  { value: 'all', label: 'すべて' },
  { value: 'memory', label: '仕事の記憶' },
  { value: 'profile', label: 'ユーザー情報' },
  { value: 'skill', label: 'スキル' },
];

export const MEMORY_LIST_KIND_LABELS: Record<MemoryListKind, string> = {
  memory: '仕事の記憶',
  profile: 'ユーザー情報',
  skill: '習得したスキル',
};

export interface MemoryListEntry {
  /** Stable list key (`memory:0`, `profile:2`, `memory-node:<id>`, `skill:<name>`, or `imported:<id>`). */
  key: string;
  kind: MemoryListKind;
  title: string;
  body: string;
  /** False when the server preview may be cut at 1,200 chars. */
  bodyComplete: boolean;
  nodeId: string | null;
  useCount: number;
  timestamp: number | null;
  timestampKnown: boolean;
  /** Real age before the ring clamp; null for entries without a timestamp. */
  rawAgeDays: number | null;
  ageLabel: string;
  readOnly: boolean;
  /** Present for live MEMORY.md / USER.md entries (opens the entry editor). */
  memoryEntry?: MemoryEntry;
  /** Present for live skills and every imported node. */
  node?: MemoryNode | StarmapNode;
}

function finiteTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function sortList(entries: MemoryListEntry[]): MemoryListEntry[] {
  return entries.sort((a, b) => {
    const aa = a.rawAgeDays ?? Number.POSITIVE_INFINITY;
    const bb = b.rawAgeDays ?? Number.POSITIVE_INFINITY;
    if (aa !== bb) return aa - bb;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
}

function listDates(nodes: readonly (MemoryNode | StarmapNode)[], nowSec: number) {
  const estimates = estimatedFileAges(nodes, nowSec);
  return (id: string | null, timestamp: number | null) => {
    const estimate = id ? estimates.get(id) : undefined;
    const rawAgeDays = estimate ?? ageDaysForTimestamp(timestamp, nowSec);
    const timestampKnown = rawAgeDays !== null;
    const label = formatTreeAgeLabel(rawAgeDays, timestampKnown);
    return { timestamp, rawAgeDays, timestampKnown, ageLabel: estimate != null ? `${label}（推定）` : label };
  };
}

// Append nodes without cards, including every node in a read-only HML import.
// Only a verified match from buildMemoryEntries may suppress a row.
function withNodes(
  rows: MemoryListEntry[], nodes: readonly (MemoryNode | StarmapNode)[],
  dates: ReturnType<typeof listDates>, readOnly: boolean,
): MemoryListEntry[] {
  const seen = new Set(rows.map(row => row.nodeId));
  for (const node of nodes) {
    if (!node.id || seen.has(node.id) || node.kind === 'other') continue;
    seen.add(node.id);
    const kind = node.kind === 'skill' ? 'skill' : node.memorySource === 'profile' ? 'profile' : 'memory';
    rows.push({
      key: `${readOnly ? 'imported' : kind === 'skill' ? 'skill' : 'memory-node'}:${node.id}`,
      kind, title: node.label.trim() || '無題', body: '', bodyComplete: !readOnly && kind === 'skill',
      nodeId: node.id, node, readOnly,
      useCount: kind === 'skill' && Number.isFinite(node.useCount) ? Math.max(0, node.useCount) : 0,
      ...dates(node.id, finiteTimestamp(node.timestamp)),
    });
  }
  return sortList(rows);
}

export function buildLiveMemoryList(graph: MemoryGraph, nowSec: number): MemoryListEntry[] {
  const dates = listDates(graph.nodes, nowSec);
  const cards = new Map(graph.cards.map(card => [`${card.source}:${card.index}`, finiteTimestamp(card.timestamp)]));
  const nodes = new Map(graph.nodes.map(node => [node.id, finiteTimestamp(node.timestamp)]));
  const rows = buildMemoryEntries(graph).map(entry => ({
    key: entry.key, kind: entry.source, title: entry.displayTitle, body: entry.body,
    bodyComplete: entry.bodyComplete, nodeId: entry.nodeId, useCount: 0, readOnly: false, memoryEntry: entry,
    ...dates(entry.nodeId, cards.get(entry.key) ?? (entry.nodeId ? nodes.get(entry.nodeId) : null) ?? null),
  }));
  return withNodes(rows, graph.nodes, dates, false);
}

export function buildImportedMemoryList(graph: StarmapGraph, nowSec: number): MemoryListEntry[] {
  return withNodes([], graph.nodes, listDates(graph.nodes, nowSec), true);
}

/** Type pill + text search (title, body, kind label and node id, case-insensitive). */
export function filterMemoryListEntries(
  entries: readonly MemoryListEntry[],
  filter: MemoryListFilter,
  query: string,
): MemoryListEntry[] {
  const needle = query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (filter !== 'all' && entry.kind !== filter) return false;
    if (!needle) return true;
    const haystack = `${entry.title}\n${entry.body}\n${MEMORY_LIST_KIND_LABELS[entry.kind]}\n${entry.nodeId ?? ''}`.toLowerCase();
    return haystack.includes(needle);
  });
}

// ---------------------------------------------------------------- capacities

export interface MemoryCapacity {
  source: MemorySource;
  fileName: string;
  total: number | null;
  limit: number;
  /** Bar fill fraction, clamped to 0..1. */
  ratio: number;
  /** Actual rounded percentage (can exceed 100); null when the total is unknown. */
  percent: number | null;
  percentLabel: string;
  /** `1,234 / 2,200` (or `— / 2,200` when the total is unknown). */
  countLabel: string;
  over: boolean;
}

export function memoryCapacity(source: MemorySource, total: number | null, limit: number): MemoryCapacity {
  const fileName = MEMORY_FILE_NAMES[source];
  const validLimit = typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? limit : 0;
  const safeTotal = total !== null && typeof total === 'number' && Number.isFinite(total) ? Math.max(0, total) : null;
  if (safeTotal === null || validLimit <= 0) {
    return {
      source,
      fileName,
      total: safeTotal,
      limit: validLimit,
      ratio: 0,
      percent: null,
      percentLabel: '—',
      countLabel: validLimit > 0 ? formatMemoryFileCount(safeTotal, validLimit) : '—',
      over: false,
    };
  }
  const ratio = Math.min(1, safeTotal / validLimit);
  const percent = Math.round((safeTotal / validLimit) * 100);
  return {
    source,
    fileName,
    total: safeTotal,
    limit: validLimit,
    ratio,
    percent,
    percentLabel: `${percent}%`,
    countLabel: formatMemoryFileCount(safeTotal, validLimit),
    over: safeTotal > validLimit,
  };
}

export function memoryCapacities(
  totals: { memory: number | null; profile: number | null },
  limits: MemoryLimits,
): { memory: MemoryCapacity; profile: MemoryCapacity } {
  return {
    memory: memoryCapacity('memory', totals.memory, limits.memory),
    profile: memoryCapacity('profile', totals.profile, limits.profile),
  };
}

// ---------------------------------------------------------------- action proof

// Each successful load replaces the normalized graph. Keep that identity, not
// another copy of the prose: legacy ids can be reused after a deletion.
export interface MemoryActionProof {
  graph: MemoryGraph;
  graphVersion: number;
}

export function captureMemoryActionProof({ action, target, graph, graphVersion }: {
  action: MemoryActionKind;
  target: { id: string; kind: 'memory' | 'skill'; label: string };
  graph: MemoryGraph;
  graphVersion: number;
}): MemoryActionProof | null {
  if (!memoryActionMatches(action, target.kind, target.id)) return null;
  if (!graph.nodes.some(node => node.id === target.id && node.kind === target.kind)) return null;
  return { graph, graphVersion };
}

export function verifyMemoryActionProof(
  proof: MemoryActionProof,
  current: { graph: MemoryGraph | null; graphVersion: number; imported: boolean },
): 'ok' | 'stale' {
  return !current.imported && current.graph === proof.graph && current.graphVersion === proof.graphVersion
    ? 'ok' : 'stale';
}

// ---------------------------------------------------------------- talk draft

/**
 * Composer text for “これについて話す”: placed in a new side-chat draft for
 * the same Agent so the person can edit it and send explicitly (never sent
 * automatically). The body snippet is bounded so a long memory stays readable.
 */
export function buildMemoryTalkDraft(input: {
  kind: MemoryListKind;
  title: string;
  text?: string;
  useCount?: number;
}): string {
  const title = input.title.trim();
  const label = MEMORY_LIST_KIND_LABELS[input.kind];
  const use = input.kind === 'skill' && input.useCount ? `・${input.useCount}回使用` : '';
  const body = (input.text ?? '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(body);
  const snippet = chars.length > 240 ? `${chars.slice(0, 240).join('')}…` : body;
  const head = title ? `「${title}」について話したいです。` : 'この記憶について話したいです。';
  return `${head}\n（${label}${use}）${snippet ? `\n${snippet}` : ''}\n\n`;
}
