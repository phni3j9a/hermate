// Pure logic for the Memory & Learning screen (#182): server-message → Japanese error mapping,
// filter/search/sort/counts, graph data helpers (degrees/adjacency) and the account/profil
// connection key + request gate (reusing the Kanban/Execution stale-response guards).
// No React / React Native / API imports so bun tests can import this file directly.
import {
  createRequestGate, kanbanConnectionKey, type KanbanOwnerIdentity, type KanbanServerIdentity,
} from '../kanban/logic';
import type {
  MemoryCluster, MemoryEdge, MemoryFilter, MemoryFilterCounts, MemoryItem, MemoryKind, MemorySource,
} from './types';

export { createRequestGate };

// ---------------------------------------------------------------- user-facing messages

export const MEMORY_UNAVAILABLE_MESSAGE = 'このサーバーではメモリと学習に対応していません';
export const MEMORY_OFFLINE_MESSAGE = 'サーバーに接続できませんでした';
export const MEMORY_CANCELLED_MESSAGE = '読み込みを中止しました';
export const MEMORY_GENERIC_MESSAGE = '操作に失敗しました';
export const MEMORY_VALIDATION_MESSAGE = '入力内容を確認してください';
export const MEMORY_STALE_MESSAGE = 'この項目は古くなっています。一覧を更新してからもう一度お試しください';
export const MEMORY_NOT_FOUND_MESSAGE = '項目が見つかりませんでした。一覧を更新してからもう一度お試しください';
export const MEMORY_PINNED_DELETE_MESSAGE = '固定されたスキルは削除できません。先にピン留めを解除してください';
export const MEMORY_EMPTY_EDIT_MESSAGE = '空のメモリは保存できません。削除する場合は削除を選んでください';
export const MEMORY_OVER_BUDGET_MESSAGE = 'メモリの文字数上限を超えています。内容を短くしてください';
export const MEMORY_EDIT_FAILED_MESSAGE =
  '保存できませんでした。内容が文字数上限を超えているか、一覧が古くなっている可能性があります。短くするか、更新してからお試しください';
export const MEMORY_DELETE_FAILED_MESSAGE =
  '削除できませんでした。固定されたスキルは先にピン留めを解除してください。一覧が古い場合は更新してからお試しください';
export const MEMORY_FORBIDDEN_MESSAGE = 'この操作を行う権限がありません';
export const MEMORY_AUTH_MESSAGE = 'ログインし直してください';
export const MEMORY_SERVER_ERROR_MESSAGE = 'サーバーでエラーが発生しました';

/** Filters in tab order. */
export const MEMORY_FILTERS: readonly MemoryFilter[] = ['all', 'memory', 'user', 'skill'];

// ---------------------------------------------------------------- ids / preview helpers

/** `memory:...` ids are memory entries; everything else is a skill name. */
export function memoryNodeKind(id: string): MemoryKind {
  return id.startsWith('memory:') ? 'memory' : 'skill';
}

export interface ParsedMemoryNodeId {
  source: MemorySource;
  /** Global card index. */
  index: number;
  /** sha256[:12] fingerprint, or null for legacy ids made before the graph carried one. */
  fingerprint: string | null;
}

/** Parse `memory:<source>:<index>[:<fingerprint>]`; null for any other id. */
export function parseMemoryNodeId(id: unknown): ParsedMemoryNodeId | null {
  if (typeof id !== 'string') return null;
  const parts = id.split(':');
  if (parts.length !== 3 && parts.length !== 4) return null;
  if (parts[0] !== 'memory' || (parts[1] !== 'memory' && parts[1] !== 'profile')) return null;
  const index = Number(parts[2]);
  if (!Number.isInteger(index) || index < 0) return null;
  return { source: parts[1], index, fingerprint: parts.length === 4 && parts[3] ? parts[3] : null };
}

/** Short plain-text preview for a memory card body: collapse whitespace, drop the title line's
 *  repetition, cap at 100 chars with an ellipsis. Empty input → ''. */
export function memoryPreview(body: unknown, title = ''): string {
  const raw = typeof body === 'string' ? body.replace(/\s+/g, ' ').trim() : '';
  if (!raw) return '';
  const heading = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : '';
  let text = raw;
  if (heading && raw.startsWith(heading)) {
    // Body begins with the entry's own title line: show only what follows as the preview.
    text = raw.slice(heading.length).replace(/^[\s\-—–:：・…]+/, '').trim();
  }
  return text.length > 100 ? `${text.slice(0, 99).trimEnd()}…` : text;
}

// ---------------------------------------------------------------- filter / search / sort

/** Counts per filter tab over the full item list (independent of the search query). */
export function memoryFilterCounts(items: readonly MemoryItem[]): MemoryFilterCounts {
  const counts: MemoryFilterCounts = { all: 0, memory: 0, user: 0, skill: 0 };
  for (const item of items) {
    counts.all += 1;
    if (item.kind === 'skill') counts.skill += 1;
    else if (item.source === 'profile') counts.user += 1;
    else counts.memory += 1;
  }
  return counts;
}

export function matchesMemoryFilter(item: MemoryItem, filter: MemoryFilter): boolean {
  switch (filter) {
    case 'memory': return item.kind === 'memory' && item.source !== 'profile';
    case 'user': return item.kind === 'memory' && item.source === 'profile';
    case 'skill': return item.kind === 'skill';
    default: return true;
  }
}

/** Case-insensitive substring match over title, preview and category (empty query matches all). */
export function matchesMemoryQuery(item: MemoryItem, query: string): boolean {
  const needle = (typeof query === 'string' ? query : '').trim().toLowerCase();
  if (!needle) return true;
  return [item.title, item.preview, item.category ?? ''].some((text) => text.toLowerCase().includes(needle));
}

/**
 * Stable default order: pinned first, then higher use count, newer timestamp (skills), then the
 * server's original order (keeps MEMORY.md/USER.md file order for memories, whose timestamp is
 * intentionally null). Never mutates the input.
 */
export function sortMemoryItems(items: readonly MemoryItem[]): MemoryItem[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) =>
      Number(b.item.pinned) - Number(a.item.pinned)
      || (b.item.useCount ?? 0) - (a.item.useCount ?? 0)
      || (b.item.timestamp ?? -1) - (a.item.timestamp ?? -1)
      || a.item.order - b.item.order
      || a.index - b.index)
    .map(({ item }) => item);
}

/** Filter by tab + query and return the default sorted order (copied; input untouched). */
export function filterMemoryItems(
  items: readonly MemoryItem[],
  query = '',
  filter: MemoryFilter = 'all',
): MemoryItem[] {
  return sortMemoryItems(items.filter((item) =>
    matchesMemoryFilter(item, filter) && matchesMemoryQuery(item, query)));
}

// ---------------------------------------------------------------- graph data helpers

/** Degree (number of incident edges) per node id; nodes without edges are omitted (treat as 0). */
export function degreesOf(edges: readonly MemoryEdge[]): Record<string, number> {
  // Null prototype so ids like "constructor" / "toString" / "__proto__" are ordinary keys.
  const degrees: Record<string, number> = Object.create(null);
  for (const edge of edges) {
    degrees[edge.source] = (degrees[edge.source] ?? 0) + 1;
    degrees[edge.target] = (degrees[edge.target] ?? 0) + 1;
  }
  return degrees;
}

/** Edges touching one node id (undirected: source or target). */
export function adjacentEdges(edges: readonly MemoryEdge[], id: string): MemoryEdge[] {
  return edges.filter((edge) => edge.source === id || edge.target === id);
}

/** Categories sorted by count desc then name; used as the cluster fallback. */
export function clustersForItems(items: readonly MemoryItem[]): MemoryCluster[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.kind === 'memory') {
      counts.set('memory', (counts.get('memory') ?? 0) + 1);
    } else {
      const category = item.category ?? 'general';
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 0)
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
}

// ---------------------------------------------------------------- error classification / messages

const STATUS_MESSAGE_RE = /^(?:Gateway )?HTTP (\d{3})$/;

export function memoryErrorStatus(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && Number.isFinite(status)) return status;
  const message = (error as { message?: unknown } | null)?.message;
  const match = typeof message === 'string' ? STATUS_MESSAGE_RE.exec(message.trim()) : null;
  return match ? Number(match[1]) : undefined;
}

/** True when an Error was thrown because the server does not expose the learning routes. */
export function isMemoryUnavailable(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  if (name === 'MemoryUnavailableError') return true;
  if (name === 'MemoryRequestError' || name === 'MemoryCancelledError') return false;
  if (error instanceof SyntaxError || name === 'SyntaxError') return true;
  const message = (error as { message?: unknown } | null)?.message;
  if (message === 'No HTTP session') return true;
  const status = memoryErrorStatus(error);
  return status === 404 || status === 405 || status === 501;
}

/** True for a stale memory node id (or any mapped stale domain error). */
export function isMemoryStaleError(error: unknown): boolean {
  if ((error as { kind?: unknown } | null)?.kind === 'stale') return true;
  const text = [errorText(error), errorMessage(error)].join(' ');
  return /\bstale\b|refresh the graph/i.test(text);
}

/** True for a domain "not found" node error (distinct from an unsupported route). */
export function isMemoryNotFoundError(error: unknown): boolean {
  const kind = (error as { kind?: unknown } | null)?.kind;
  if (kind === 'not_found') return true;
  if (kind !== undefined) return false;
  return memoryErrorStatus(error) === 404;
}

/** Whether the hook should re-fetch the graph after this edit/delete/detail error. */
export function shouldRefreshAfterMemoryError(error: unknown): boolean {
  const kind = (error as { kind?: unknown } | null)?.kind;
  if (kind === 'stale' || kind === 'not_found' || kind === 'edit_failed' || kind === 'delete_failed') return true;
  if (kind !== undefined) return false;
  return isMemoryStaleError(error) || isMemoryNotFoundError(error);
}

const errorMessage = (error: unknown): string => {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : '';
};

const errorText = (error: unknown): string => {
  const data = (error as { data?: { detail?: unknown; message?: unknown } } | null)?.data;
  const parts = [
    (error as { detail?: unknown } | null)?.detail,
    (error as { serverMessage?: unknown } | null)?.serverMessage,
    data?.detail,
    data?.message,
  ];
  return parts.filter((v): v is string => typeof v === 'string').join(' ');
};

/**
 * User-facing Japanese message for any Memory API / transport error. Structured API errors
 * (`MemoryUnavailableError`, `MemoryRequestError`, `MemoryCancelledError`) already carry their
 * final Japanese text; raw transport errors are mapped by status/known messages.
 */
export function memoryErrorMessage(error: unknown): string {
  const name = (error as { name?: unknown } | null)?.name;
  const message = errorMessage(error).trim();
  const status = memoryErrorStatus(error);
  if (name === 'MemoryUnavailableError') {
    return MEMORY_UNAVAILABLE_MESSAGE;
  }
  if (name === 'MemoryCancelledError') return MEMORY_CANCELLED_MESSAGE;
  if (name === 'MemoryRequestError' && message) return message;
  if (error instanceof SyntaxError || name === 'SyntaxError' || message === 'No HTTP session') {
    return MEMORY_UNAVAILABLE_MESSAGE;
  }
  if (status === 404 || status === 405 || status === 501) return MEMORY_UNAVAILABLE_MESSAGE;
  if (status === 401) return MEMORY_AUTH_MESSAGE;
  if (status === 403) return MEMORY_FORBIDDEN_MESSAGE;
  if (status !== undefined && status >= 500) return MEMORY_SERVER_ERROR_MESSAGE;
  if (status === 400 || status === 422) return MEMORY_VALIDATION_MESSAGE;
  const detail = errorText(error);
  if (/\bstale\b|refresh the graph/i.test(`${detail} ${message}`)) return MEMORY_STALE_MESSAGE;
  if (/pinned|unpin/i.test(`${detail} ${message}`)) return MEMORY_PINNED_DELETE_MESSAGE;
  if (/empty memory|use delete/i.test(`${detail} ${message}`)) return MEMORY_EMPTY_EDIT_MESSAGE;
  if (/over_budget|shorten|replacement would put memory/i.test(`${detail} ${message}`)) return MEMORY_OVER_BUDGET_MESSAGE;
  return MEMORY_OFFLINE_MESSAGE;
}

// ---------------------------------------------------------------- connection identity

/**
 * Stable identity for profile-scoped memory state: account/server identity (transient connection
 * state excluded so a same-account reconnect keeps the graph) + the profile the requests target.
 */
export function memoryConnectionKey(
  auth: KanbanServerIdentity,
  owner: KanbanOwnerIdentity,
  profile: string,
): string {
  return [kanbanConnectionKey(auth, owner), typeof profile === 'string' ? profile : ''].join('\n');
}
