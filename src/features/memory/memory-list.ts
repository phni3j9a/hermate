// Pure list rules for the memory screen (#235): the combined MEMORY.md /
// USER.md / skill list, type + text filters, file-capacity percentages and the
// read-only imported list built from an HML share graph. No React imports so
// `bun poc/test-memory-treering.ts` can drive it directly.
import {
  MEMORY_FILE_NAMES, buildMemoryEntries, formatMemoryFileCount, memoryActionMatches, parseMemoryNodeId,
  type MemoryActionKind, type MemoryEntry, type MemoryGraph, type MemoryLimits, type MemoryNode,
  type MemorySource,
} from './memory-logic';
import { ageDaysForTimestamp, formatTreeAgeLabel } from './starmap/treering';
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

/**
 * Live list: verified memory cards (MEMORY.md then USER.md via buildMemoryEntries),
 * unmatched memory nodes that have no card, and skill nodes. Nodes are deduplicated
 * by id only (never by label), and a node is represented by the same verified match
 * `buildMemoryEntries` made — never paired with a card by array position.
 */
export function buildLiveMemoryList(graph: MemoryGraph, nowSec: number): MemoryListEntry[] {
  const cardStamps = new Map<string, number | null>();
  for (const card of graph.cards) {
    cardStamps.set(`${card.source}:${card.index}`, finiteTimestamp(card.timestamp));
  }
  const nodeStamps = new Map<string, number | null>();
  for (const node of graph.nodes) nodeStamps.set(node.id, finiteTimestamp(node.timestamp));

  const out: MemoryListEntry[] = [];
  const representedNodes = new Set<string>();
  for (const entry of buildMemoryEntries(graph)) {
    if (entry.nodeId) representedNodes.add(entry.nodeId);
    const timestamp = cardStamps.get(entry.key) ?? (entry.nodeId ? nodeStamps.get(entry.nodeId) ?? null : null);
    const raw = ageDaysForTimestamp(timestamp, nowSec);
    out.push({
      key: entry.key,
      kind: entry.source,
      title: entry.displayTitle,
      body: entry.body,
      bodyComplete: entry.bodyComplete,
      nodeId: entry.nodeId,
      useCount: 0,
      timestamp,
      timestampKnown: raw !== null,
      rawAgeDays: raw,
      ageLabel: formatTreeAgeLabel(raw, raw !== null),
      readOnly: false,
      memoryEntry: entry,
    });
  }

  const seenNodes = new Set<string>(representedNodes);
  for (const node of graph.nodes) {
    if (!node.id || seenNodes.has(node.id)) continue;
    if (node.kind === 'memory') {
      seenNodes.add(node.id);
      const timestamp = finiteTimestamp(node.timestamp);
      const raw = ageDaysForTimestamp(timestamp, nowSec);
      out.push({
        key: `memory-node:${node.id}`,
        kind: node.memorySource === 'profile' ? 'profile' : 'memory',
        title: node.label.trim() || '無題',
        body: '',
        bodyComplete: true,
        nodeId: node.id,
        useCount: 0,
        timestamp,
        timestampKnown: raw !== null,
        rawAgeDays: raw,
        ageLabel: formatTreeAgeLabel(raw, raw !== null),
        readOnly: false,
        node,
      });
    } else if (node.kind === 'skill') {
      seenNodes.add(node.id);
      const timestamp = finiteTimestamp(node.timestamp);
      const raw = ageDaysForTimestamp(timestamp, nowSec);
      out.push({
        key: `skill:${node.id}`,
        kind: 'skill',
        title: node.label.trim() || '無題',
        body: '',
        bodyComplete: true,
        nodeId: node.id,
        useCount: Number.isFinite(node.useCount) ? Math.max(0, node.useCount) : 0,
        timestamp,
        timestampKnown: raw !== null,
        rawAgeDays: raw,
        ageLabel: formatTreeAgeLabel(raw, raw !== null),
        readOnly: false,
        node,
      });
    }
  }

  return sortList(out);
}

/**
 * Imported list from an HML graph (share codes drop prose): every memory/skill
 * node becomes a read-only row, with no card body and no write actions.
 */
export function buildImportedMemoryList(graph: StarmapGraph, nowSec: number): MemoryListEntry[] {
  const out: MemoryListEntry[] = [];
  const seen = new Set<string>();
  for (const node of graph.nodes) {
    if (node.kind !== 'memory' && node.kind !== 'skill') continue;
    if (!node.id || seen.has(node.id)) continue;
    seen.add(node.id);
    const kind: MemoryListKind = node.kind === 'skill'
      ? 'skill'
      : node.memorySource === 'profile' ? 'profile' : 'memory';
    const timestamp = finiteTimestamp(node.timestamp);
    const raw = ageDaysForTimestamp(timestamp, nowSec);
    out.push({
      key: `imported:${node.id}`,
      kind,
      title: node.label.trim() || '無題',
      body: '',
      bodyComplete: false,
      nodeId: node.id,
      useCount: Number.isFinite(node.useCount) ? Math.max(0, node.useCount) : 0,
      timestamp,
      timestampKnown: raw !== null,
      rawAgeDays: raw,
      ageLabel: formatTreeAgeLabel(raw, raw !== null),
      readOnly: true,
      node,
    });
  }
  return sortList(out);
}

/** Memory/skill nodes the star map actually lays out (dedup by id, `other` excluded). */
export function renderedMemoryNodeCount(graph: Pick<StarmapGraph, 'nodes'> | null | undefined): number {
  if (!graph) return 0;
  const ids = new Set<string>();
  for (const node of graph.nodes) {
    if ((node.kind === 'memory' || node.kind === 'skill') && node.id) ids.add(node.id);
  }
  return ids.size;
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

export interface MemoryActionTarget {
  id: string;
  kind: 'memory' | 'skill';
  label: string;
}

/**
 * Snapshot of the target the user confirmed. `graphVersion` ties the decision to
 * one live graph revision; the node/card snapshot additionally rejects a legacy
 * positional `memory:<source>:<index>` id whose entry shifted after an earlier
 * deletion (the server resolves legacy ids by index, so the UI must catch it).
 */
export interface MemoryActionProof {
  action: MemoryActionKind;
  graphVersion: number;
  nodeId: string;
  nodeKind: 'memory' | 'skill';
  label: string;
  memory: {
    source: MemorySource;
    index: number;
    fingerprint: string | null;
    timestamp: number | null;
    card: { key: string; fingerprint: string | null; title: string; body: string } | null;
  } | null;
}

export type MemoryActionProofStatus = 'ok' | 'stale' | 'mismatch';

export function captureMemoryActionProof(input: {
  action: MemoryActionKind;
  target: MemoryActionTarget;
  graph: MemoryGraph;
  graphVersion: number;
}): MemoryActionProof | null {
  const { action, target, graph, graphVersion } = input;
  if (!Number.isFinite(graphVersion)) return null;
  if (!memoryActionMatches(action, target.kind, target.id)) return null;
  const node = graph.nodes.find((item) => item.id === target.id);
  if (!node || node.kind !== target.kind) return null;
  if (node.kind === 'skill') {
    return {
      action,
      graphVersion,
      nodeId: node.id,
      nodeKind: 'skill',
      label: node.label,
      memory: null,
    };
  }
  const parsed = parseMemoryNodeId(node.id);
  if (action !== 'delete' || !parsed) return null;
  const entry = buildMemoryEntries(graph).find((item) => item.nodeId === node.id) ?? null;
  return {
    action,
    graphVersion,
    nodeId: node.id,
    nodeKind: 'memory',
    label: node.label,
    memory: {
      source: parsed.source,
      index: parsed.index,
      fingerprint: parsed.fingerprint,
      timestamp: finiteTimestamp(node.timestamp),
      card: entry ? {
        key: entry.key,
        fingerprint: entry.fingerprint,
        title: entry.title,
        body: entry.body,
      } : null,
    },
  };
}

type MemoryActionProofCard = NonNullable<MemoryActionProof['memory']>['card'];

function sameProofCard(a: MemoryActionProofCard, b: MemoryActionProofCard): boolean {
  if (!a || !b) return a === b;
  return a.key === b.key && a.fingerprint === b.fingerprint && a.title === b.title && a.body === b.body;
}

export function verifyMemoryActionProof(
  proof: MemoryActionProof,
  current: { graph: MemoryGraph | null; graphVersion: number; imported: boolean },
): MemoryActionProofStatus {
  if (!memoryActionMatches(proof.action, proof.nodeKind, proof.nodeId)) return 'mismatch';
  if (current.imported) return 'stale';
  if (!current.graph || current.graphVersion !== proof.graphVersion) return 'stale';
  const node = current.graph.nodes.find((item) => item.id === proof.nodeId);
  if (!node || node.kind !== proof.nodeKind || node.label !== proof.label) return 'stale';
  if (proof.nodeKind === 'skill') return 'ok';
  const parsed = parseMemoryNodeId(node.id);
  const memory = proof.memory;
  if (proof.action !== 'delete' || !parsed || !memory) return 'mismatch';
  if (parsed.source !== memory.source || parsed.index !== memory.index
    || parsed.fingerprint !== memory.fingerprint) return 'stale';
  if (finiteTimestamp(node.timestamp) !== memory.timestamp) return 'stale';
  const entry = buildMemoryEntries(current.graph).find((item) => item.nodeId === node.id) ?? null;
  const card = entry ? {
    key: entry.key,
    fingerprint: entry.fingerprint,
    title: entry.title,
    body: entry.body,
  } : null;
  if (!sameProofCard(card, memory.card)) return 'stale';
  return 'ok';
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
