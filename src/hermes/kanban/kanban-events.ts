// Framework-agnostic Kanban live-sync controller (no React / React Native imports).
//
// The controller keeps one `/api/plugins/kanban/events` WebSocket open while the
// Kanban screen is focused and the app is active, advancing a per-target cursor
// (`origin/account/profile/board`) from every frame and debouncing a single
// non-overlapping `onChange` refresh on non-heartbeat events. When the gateway
// cannot open plugin sockets (demo mode, older gateway, ticket refusal, repeated
// connect failures, missing WebSocket) it falls back to REST polling while
// active. Everything that touches the outside world — socket factory, ticket
// minter, cursor fetch, timers/clock, refresh callback — is injected so bun tests
// drive it deterministically.
import {
  isKanbanTicketUnsupportedError, kanbanEventsUrl, kanbanTicketProtocols,
  type KanbanTimer,
} from './kanban-api';
import type { KanbanEvent } from './types';

export type KanbanSyncStatus = 'live' | 'connecting' | 'polling' | 'idle';
export type KanbanRefreshReason = 'activate' | 'events' | 'poll' | 'manual';

/** Target scope that owns a socket and a cursor bucket. */
export interface KanbanEventTarget {
  /** Gateway origin, e.g. `https://gw.example`. */
  origin: string;
  /** Connection/account key (`kanbanConnectionKey(snapshot)`). */
  account: string;
  /** Target profile segment ('' = none). */
  profile?: string;
  /** Board slug ('' = the server's active board). */
  board: string;
}

export interface KanbanRefreshContext {
  reason: KanbanRefreshReason;
  target: KanbanEventTarget;
  events: KanbanEvent[];
  /** False once the target switched, the screen went inactive, or the controller was disposed. */
  isCurrent(): boolean;
}

/** The subset of WebSocket the controller drives (a browser/RN WebSocket fits with a cast). */
export interface KanbanEventSocket {
  onopen: ((event?: unknown) => void) | null;
  onmessage: ((event: { data?: unknown }) => void) | null;
  onerror: ((event?: unknown) => void) | null;
  onclose: ((event?: unknown) => void) | null;
  close(): void;
}

export type KanbanSocketFactory = (url: string, protocols: string[]) => KanbanEventSocket | null | undefined;

export interface KanbanEventsOptions {
  /** Reads the current target; call `syncTarget()` when any part changes. */
  target: () => KanbanEventTarget;
  /** Resolve the board's initial cursor (`GET /board` → `latest_event_id`). */
  fetchLatestEventId: (target: KanbanEventTarget) => Promise<number | null | undefined>;
  /** Mint a single-use plugin ticket; `null` means WS unsupported → polling. */
  mintTicket: (target: KanbanEventTarget) => Promise<string | null>;
  /**
   * Refresh board list + board + open task detail. Called debounced on live
   * events, immediately on activate/poll, and never overlapping; the returned
   * promise (when any) is awaited before the next coalesced refresh starts.
   */
  onChange: (context: KanbanRefreshContext) => Promise<void> | void;
  /** WebSocket factory; defaults to the global WebSocket. `null` forces polling. */
  createSocket?: KanbanSocketFactory | null;
  /** Gates socket use (e.g. `() => !snapshot.demo`); false forces polling. */
  canUseSocket?: () => boolean;
  /** Injected timers (defaults to setTimeout/clearTimeout). */
  timer?: KanbanTimer;
  /** Injected clock for snapshot timestamps (defaults to Date.now). */
  now?: () => number;
  /** Initial active state (default false; screens flip this via `setActive`). */
  active?: boolean;
  /** Debounce window for coalescing event refreshes (default 150 ms). */
  refreshDebounceMs?: number;
  /** REST polling cadence while active and WS unavailable (default 30 s: Desktop task detail). */
  pollIntervalMs?: number;
  /** Deterministic exponential reconnect schedule (default 1s → 30s, no jitter). */
  reconnectDelaysMs?: readonly number[];
  /** Consecutive connect failures before switching to polling (default 3). */
  connectFailureThreshold?: number;
  /** Per-dial open timeout counted as a failed connect (default 15 s; 0 disables). */
  connectTimeoutMs?: number;
  /** A connection must deliver a frame or stay open this long before it resets backoff/failures (default 5 s). */
  stableConnectionMs?: number;
  heartbeatKind?: string;
  /** Optional status observer; `subscribe` also works. */
  onStatus?: (status: KanbanSyncStatus) => void;
}

export interface KanbanSyncSnapshot {
  status: KanbanSyncStatus;
  active: boolean;
  cursor: number | undefined;
  lastFrameAt: number | null;
  lastRefreshAt: number | null;
}

export interface KanbanEventsController {
  /** Focus && AppState.active: false closes the socket and stops polling/timers. */
  setActive(active: boolean): void;
  isActive(): boolean;
  /** Detect a change in origin/account/profile/board; restarts for the new target. */
  syncTarget(): void;
  /** Coalesced immediate refresh for the current target (active only). */
  refreshNow(reason?: KanbanRefreshReason): void;
  status(): KanbanSyncStatus;
  /** Cursor for a target (defaults to the current target). */
  cursor(target?: KanbanEventTarget): number | undefined;
  snapshot(): KanbanSyncSnapshot;
  /** Listen for status changes (for `useSyncExternalStore` / a live indicator). */
  subscribe(listener: (status: KanbanSyncStatus) => void): () => void;
  /** Stop sockets/timers (reusable via `setActive(true)`). */
  stop(): void;
  /** Permanent stop for unmount: clears sockets, timers, listeners and cursors. */
  dispose(): void;
}

/** Desktop board page poll (`refetchInterval: 60_000`). */
export const KANBAN_BOARD_POLL_MS = 60_000;
/** Desktop task drawer poll (`refetchInterval: 30_000`). */
export const KANBAN_TASK_DETAIL_POLL_MS = 30_000;
/**
 * Default fallback poll for the single combined refresh callback: the faster
 * Desktop cadence (task detail 30 s) so an open task is never staler than Desktop.
 */
export const KANBAN_POLL_INTERVAL_MS = KANBAN_TASK_DETAIL_POLL_MS;
export const KANBAN_REFRESH_DEBOUNCE_MS = 150;
export const KANBAN_WS_BACKOFF_MS: readonly number[] = [1000, 2000, 4000, 8000, 16000, 30000];
export const KANBAN_WS_FAILURE_THRESHOLD = 3;
export const KANBAN_WS_CONNECT_TIMEOUT_MS = 15_000;
export const KANBAN_WS_STABLE_MS = 5_000;

const defaultTimer: KanbanTimer = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export const defaultKanbanSocketFactory: KanbanSocketFactory = (url, protocols) => {
  if (typeof WebSocket === 'undefined') return null;
  const SocketCtor = WebSocket as unknown as new (url: string, protocols: string[]) => KanbanEventSocket;
  return new SocketCtor(url, protocols);
};

function normalizeTarget(target: KanbanEventTarget): Required<KanbanEventTarget> {
  return {
    origin: (target.origin ?? '').trim().replace(/\/+$/, ''),
    account: (target.account ?? '').trim(),
    profile: (target.profile ?? '').trim(),
    board: (target.board ?? '').trim(),
  };
}

/** Stable scope key for the cursor map: origin/account/profile/board. */
export function kanbanEventTargetKey(target: KanbanEventTarget): string {
  const t = normalizeTarget(target);
  return [t.origin, t.account, t.profile, t.board].map((part) => encodeURIComponent(part)).join('|');
}

/** Parse a `/events` frame from a JSON string or already-decoded object. */
export function parseKanbanEventFrame(data: unknown): { events: KanbanEvent[]; cursor?: number } | null {
  let value = data;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rec = value as { events?: unknown; cursor?: unknown };
  const events = Array.isArray(rec.events)
    ? rec.events.filter((event): event is KanbanEvent =>
      !!event && typeof event === 'object' && !Array.isArray(event))
    : [];
  const cursor = typeof rec.cursor === 'number' && Number.isFinite(rec.cursor) ? Math.trunc(rec.cursor) : undefined;
  return cursor === undefined ? { events } : { events, cursor };
}

interface PendingRefresh {
  reason: KanbanRefreshReason;
  events: KanbanEvent[];
}

const mergeEvents = (existing: KanbanEvent[], incoming: KanbanEvent[]): KanbanEvent[] => {
  if (!incoming.length) return existing;
  const seen = new Set(existing.map((event) => event.id));
  const merged = [...existing];
  for (const event of incoming) {
    if (typeof event.id === 'number') {
      if (seen.has(event.id)) continue;
      seen.add(event.id);
    }
    merged.push(event);
  }
  return merged;
};

export function createKanbanEvents(options: KanbanEventsOptions): KanbanEventsController {
  const timer = options.timer ?? defaultTimer;
  const now = options.now ?? (() => Date.now());
  const debounceMs = options.refreshDebounceMs ?? KANBAN_REFRESH_DEBOUNCE_MS;
  const pollMs = options.pollIntervalMs ?? KANBAN_POLL_INTERVAL_MS;
  const reconnectDelays = options.reconnectDelaysMs && options.reconnectDelaysMs.length
    ? [...options.reconnectDelaysMs]
    : [...KANBAN_WS_BACKOFF_MS];
  const failureThreshold = Math.max(1, Math.trunc(options.connectFailureThreshold ?? KANBAN_WS_FAILURE_THRESHOLD));
  const connectTimeoutMs = options.connectTimeoutMs ?? KANBAN_WS_CONNECT_TIMEOUT_MS;
  const stableConnectionMs = options.stableConnectionMs ?? KANBAN_WS_STABLE_MS;
  const heartbeatKind = options.heartbeatKind ?? 'heartbeat';

  const cursors = new Map<string, number>();
  const listeners = new Set<(status: KanbanSyncStatus) => void>();

  let active = options.active === true;
  let disposed = false;
  let status: KanbanSyncStatus = 'idle';
  let lastFrameAt: number | null = null;
  let lastRefreshAt: number | null = null;

  let generation = 0;
  let currentTarget: Required<KanbanEventTarget> | null = null;
  let currentKey: string | null = null;
  let sessionTarget: Required<KanbanEventTarget> | null = null;
  let sessionKey: string | null = null;

  let socket: KanbanEventSocket | null = null;
  let socketSeq = 0;
  let socketConnectTimer: unknown = null;
  let reconnectTimer: unknown = null;
  let pollTimer: unknown = null;
  let refreshTimer: unknown = null;
  let reconnectAttempt = 0;
  let connectFailures = 0;
  let polling = false;

  let pendingRefresh: PendingRefresh | null = null;
  let refreshInFlightGen: number | null = null;

  const clearTimer = (handle: unknown) => {
    if (handle !== null && handle !== undefined) timer.clear(handle);
  };

  function setStatus(next: KanbanSyncStatus) {
    if (status === next) return;
    status = next;
    if (disposed) return;
    try {
      options.onStatus?.(next);
    } catch {
      /* status observers must not break sync */
    }
    for (const listener of [...listeners]) {
      try {
        listener(next);
      } catch {
        /* listener failure must not break sync */
      }
    }
  }

  /**
   * Close a socket. React Native's close() before `onopen` is a no-op, so keep
   * an `onopen` guard that closes a socket that opens late and drop all other
   * handlers so its frames/errors/close are ignored.
   */
  function discardSocket(sock: KanbanEventSocket) {
    sock.onmessage = null;
    sock.onerror = null;
    sock.onclose = null;
    sock.onopen = () => {
      try {
        sock.close();
      } catch {
        /* already closed */
      }
    };
    try {
      sock.close();
    } catch {
      /* already closed */
    }
  }

  function closeActiveSocket() {
    if (!socket) return;
    const sock = socket;
    socket = null;
    discardSocket(sock);
  }

  function teardown() {
    generation++;
    socketSeq++;
    closeActiveSocket();
    clearTimer(socketConnectTimer); socketConnectTimer = null;
    clearTimer(reconnectTimer); reconnectTimer = null;
    clearTimer(pollTimer); pollTimer = null;
    clearTimer(refreshTimer); refreshTimer = null;
    pendingRefresh = null;
    refreshInFlightGen = null;
    polling = false;
    reconnectAttempt = 0;
    connectFailures = 0;
  }

  const isCurrentSession = (gen: number) => active && !disposed && gen === generation;

  function finishRefresh(gen: number) {
    if (gen !== generation) return; // stale generation: ignore completely
    refreshInFlightGen = null;
    if (!active || disposed) return;
    // A queued follow-up waits out its debounce timer if one is still armed;
    // otherwise (timer fired while the previous refresh was in flight) start now.
    if (pendingRefresh && refreshTimer === null) flushPendingRefresh(gen);
  }

  function flushPendingRefresh(gen: number) {
    if (!isCurrentSession(gen) || !sessionTarget) return;
    if (refreshInFlightGen === gen) return; // no overlapping refreshes
    const pending = pendingRefresh;
    if (!pending) return;
    pendingRefresh = null;
    const target: KanbanEventTarget = { ...sessionTarget };
    const context: KanbanRefreshContext = {
      reason: pending.reason,
      target,
      events: pending.events,
      isCurrent: () => isCurrentSession(gen),
    };
    refreshInFlightGen = gen;
    lastRefreshAt = now();
    let result: Promise<void> | void;
    try {
      result = options.onChange(context);
    } catch {
      finishRefresh(gen);
      return;
    }
    if (result && typeof (result as Promise<void>).then === 'function') {
      (result as Promise<void>).then(() => finishRefresh(gen), () => finishRefresh(gen));
    } else {
      finishRefresh(gen);
    }
  }

  function scheduleRefresh(reason: KanbanRefreshReason, events: KanbanEvent[] = [], immediate = false) {
    if (!active || disposed) return;
    const gen = generation;
    if (!pendingRefresh) {
      pendingRefresh = { reason, events: [...events] };
    } else {
      pendingRefresh.events = mergeEvents(pendingRefresh.events, events);
      if (reason === 'events' || pendingRefresh.reason !== 'events') pendingRefresh.reason = reason;
    }
    if (immediate) {
      clearTimer(refreshTimer);
      refreshTimer = null;
      flushPendingRefresh(gen);
      return;
    }
    clearTimer(refreshTimer);
    refreshTimer = timer.set(() => {
      refreshTimer = null;
      if (!isCurrentSession(gen)) return;
      flushPendingRefresh(gen);
    }, debounceMs);
  }

  function startPollTimer(gen: number) {
    clearTimer(pollTimer);
    pollTimer = timer.set(() => {
      pollTimer = null;
      if (!isCurrentSession(gen) || !polling) return;
      scheduleRefresh('poll', [], true);
      startPollTimer(gen);
    }, pollMs);
  }

  function enterPolling(gen: number) {
    if (!isCurrentSession(gen)) return;
    socketSeq++;
    closeActiveSocket();
    clearTimer(socketConnectTimer); socketConnectTimer = null;
    clearTimer(reconnectTimer); reconnectTimer = null;
    polling = true;
    setStatus('polling');
    startPollTimer(gen);
  }

  function scheduleReconnect(gen: number) {
    if (!isCurrentSession(gen)) return;
    const attempt = reconnectAttempt++;
    const delay = reconnectDelays[Math.min(attempt, reconnectDelays.length - 1)] ?? 1000;
    setStatus('connecting');
    clearTimer(reconnectTimer);
    reconnectTimer = timer.set(() => {
      reconnectTimer = null;
      if (!isCurrentSession(gen) || polling) return;
      void dial(gen);
    }, delay);
  }

  function handleDialFailure(gen: number) {
    if (!isCurrentSession(gen)) return;
    connectFailures++;
    if (connectFailures >= failureThreshold) {
      enterPolling(gen);
      return;
    }
    scheduleReconnect(gen);
  }

  function handleFrame(gen: number, data: unknown, onValidFrame?: () => void) {
    if (!isCurrentSession(gen) || !sessionKey) return;
    const frame = parseKanbanEventFrame(data);
    if (!frame) return;
    onValidFrame?.();
    lastFrameAt = now();
    let nextCursor = frame.cursor;
    if (nextCursor === undefined) {
      for (const event of frame.events) {
        if (typeof event.id === 'number' && Number.isFinite(event.id)) {
          nextCursor = Math.max(nextCursor ?? 0, Math.trunc(event.id));
        }
      }
    }
    if (nextCursor !== undefined) {
      const previous = cursors.get(sessionKey);
      cursors.set(sessionKey, previous === undefined ? nextCursor : Math.max(previous, nextCursor));
    }
    const meaningful = frame.events.filter((event) => event.kind !== heartbeatKind);
    if (meaningful.length) scheduleRefresh('events', meaningful);
  }

  function attachSocket(gen: number, sock: KanbanEventSocket) {
    const token = ++socketSeq;
    socket = sock;
    let opened = false;
    let openedAt = 0;
    let stable = false;
    let closed = false;

    const clearConnectTimer = () => {
      clearTimer(socketConnectTimer);
      socketConnectTimer = null;
    };
    const markStable = () => {
      if (closed || stable) return;
      stable = true;
      reconnectAttempt = 0;
      connectFailures = 0;
    };
    const down = (event?: unknown) => {
      if (closed || token !== socketSeq || gen !== generation) return;
      const closeCode = typeof event === 'object' && event !== null
        && typeof (event as { code?: unknown }).code === 'number'
        ? (event as { code: number }).code
        : undefined;
      // A long-lived connection that simply never sent a frame still counts as
      // stable once it outlives the stability window.
      if (opened && !stable && stableConnectionMs > 0 && now() - openedAt >= stableConnectionMs) {
        markStable();
      }
      closed = true;
      clearConnectTimer();
      if (socket === sock) socket = null;
      discardSocket(sock);
      if (!isCurrentSession(gen) || polling) return;
      // Server policy refusal (deleted/archived board, rejected upgrade) will
      // never succeed on redial: fall back to REST polling instead of looping.
      if (closeCode === 1008) {
        enterPolling(gen);
        return;
      }
      if (opened && stable) {
        scheduleReconnect(gen);
        return;
      }
      // Failed connect or an open that closed before becoming stable: count it
      // toward the polling threshold and keep advancing the backoff.
      connectFailures++;
      if (connectFailures >= failureThreshold) {
        enterPolling(gen);
        return;
      }
      scheduleReconnect(gen);
    };

    sock.onopen = () => {
      if (closed || token !== socketSeq || gen !== generation) return;
      opened = true;
      openedAt = now();
      clearConnectTimer();
      setStatus('live');
      // Without a cursor the server starts at its current tail, so anything that
      // changed between the displayed fetch and this open would never arrive.
      if (sessionKey && !cursors.has(sessionKey)) scheduleRefresh('activate', [], true);
    };
    sock.onmessage = (event) => {
      if (closed || token !== socketSeq || gen !== generation) return;
      handleFrame(gen, event?.data, markStable);
    };
    sock.onerror = () => down();
    sock.onclose = (event) => down(event);

    if (connectTimeoutMs > 0) {
      socketConnectTimer = timer.set(() => {
        socketConnectTimer = null;
        down();
      }, connectTimeoutMs);
    }
  }

  function canOpenSocket(): boolean {
    if (options.canUseSocket && !options.canUseSocket()) return false;
    if (options.createSocket === null) return false;
    if (options.createSocket === undefined && typeof WebSocket === 'undefined') return false;
    return true;
  }

  async function dial(gen: number, skipCursorFetch = false): Promise<void> {
    if (!isCurrentSession(gen) || polling || !sessionTarget || !sessionKey) return;
    const target = sessionTarget;
    const key = sessionKey;
    if (options.canUseSocket && !options.canUseSocket()) {
      enterPolling(gen);
      return;
    }
    if (options.createSocket === null) {
      enterPolling(gen);
      return;
    }
    if (options.createSocket === undefined && typeof WebSocket === 'undefined') {
      enterPolling(gen);
      return;
    }
    setStatus('connecting');

    if (!cursors.has(key) && !skipCursorFetch) {
      try {
        const latest = await options.fetchLatestEventId(target);
        if (!isCurrentSession(gen)) return;
        if (typeof latest === 'number' && Number.isFinite(latest) && latest >= 0) {
          if (!cursors.has(key)) cursors.set(key, Math.trunc(latest));
        }
      } catch {
        if (!isCurrentSession(gen)) return;
        // Like Desktop: a failed snapshot still opens the stream without `since`
        // (the server starts at the board's current tail).
      }
    }
    if (!isCurrentSession(gen) || polling) return;
    if (options.canUseSocket && !options.canUseSocket()) {
      enterPolling(gen);
      return;
    }

    let ticket: string | null;
    try {
      ticket = await options.mintTicket(target);
    } catch (e) {
      if (!isCurrentSession(gen) || polling) return;
      if (isKanbanTicketUnsupportedError(e)) {
        enterPolling(gen);
        return;
      }
      handleDialFailure(gen);
      return;
    }
    if (!isCurrentSession(gen) || polling) return;
    if (!ticket || !ticket.trim()) {
      enterPolling(gen);
      return;
    }

    const url = kanbanEventsUrl(target.origin, target.board, cursors.get(key));
    const protocols = kanbanTicketProtocols(ticket);
    const factory = options.createSocket ?? defaultKanbanSocketFactory;
    let sock: KanbanEventSocket | null | undefined;
    try {
      sock = factory(url, protocols);
    } catch {
      if (!isCurrentSession(gen) || polling) return;
      handleDialFailure(gen);
      return;
    }
    if (!isCurrentSession(gen) || polling) return;
    if (!sock) {
      enterPolling(gen);
      return;
    }
    attachSocket(gen, sock);
  }

  async function primeCursorAndStart(
    gen: number,
    key: string,
    target: Required<KanbanEventTarget>,
  ): Promise<void> {
    try {
      const latest = await options.fetchLatestEventId(target);
      if (!isCurrentSession(gen)) return;
      if (typeof latest === 'number' && Number.isFinite(latest) && latest >= 0 && !cursors.has(key)) {
        cursors.set(key, Math.trunc(latest));
      }
    } catch {
      if (!isCurrentSession(gen)) return;
      // Like Desktop: a failed snapshot still opens the stream without `since`
      // (the server starts at the board's current tail).
    }
    if (!isCurrentSession(gen)) return;
    // Establish the cursor BEFORE the activate refresh: a change between the
    // displayed data fetch and the /board cursor fetch would otherwise be
    // skipped by the live socket.
    scheduleRefresh('activate', [], true);
    void dial(gen, true);
  }

  function beginSession() {
    teardown();
    sessionTarget = null;
    sessionKey = null;
    const target = normalizeTarget(options.target());
    currentTarget = target;
    currentKey = kanbanEventTargetKey(target);
    if (!active || disposed) {
      setStatus('idle');
      return;
    }
    if (!target.origin) {
      setStatus('idle');
      return;
    }
    sessionTarget = target;
    sessionKey = currentKey;
    const gen = generation;
    setStatus('connecting');
    if (!canOpenSocket() || cursors.has(sessionKey)) {
      scheduleRefresh('activate', [], true);
      void dial(gen);
      return;
    }
    void primeCursorAndStart(gen, sessionKey, sessionTarget);
  }

  const controller: KanbanEventsController = {
    setActive(next: boolean) {
      if (disposed) return;
      const want = next === true;
      if (want === active) {
        if (want) controller.syncTarget();
        return;
      }
      active = want;
      if (active) beginSession();
      else {
        teardown();
        setStatus('idle');
      }
    },
    isActive: () => active && !disposed,
    syncTarget() {
      if (disposed) return;
      const next = normalizeTarget(options.target());
      const nextKey = kanbanEventTargetKey(next);
      if (nextKey === currentKey && currentTarget) return;
      if (!active) {
        currentTarget = next;
        currentKey = nextKey;
        sessionTarget = null;
        sessionKey = null;
        return;
      }
      beginSession();
    },
    refreshNow(reason: KanbanRefreshReason = 'manual') {
      if (!active || disposed) return;
      scheduleRefresh(reason, [], true);
    },
    status: () => status,
    cursor(target?: KanbanEventTarget) {
      const resolved = target ? normalizeTarget(target) : sessionTarget ?? currentTarget;
      if (!resolved) return undefined;
      return cursors.get(kanbanEventTargetKey(resolved));
    },
    snapshot(): KanbanSyncSnapshot {
      const key = sessionKey ?? currentKey;
      return {
        status,
        active: active && !disposed,
        cursor: key ? cursors.get(key) : undefined,
        lastFrameAt,
        lastRefreshAt,
      };
    },
    subscribe(listener) {
      if (disposed) return () => undefined;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    stop() {
      if (disposed) return;
      active = false;
      teardown();
      setStatus('idle');
    },
    dispose() {
      if (disposed) return;
      active = false;
      teardown();
      setStatus('idle');
      disposed = true;
      listeners.clear();
      cursors.clear();
    },
  };


  if (options.active === true) beginSession();

  return controller;
}
