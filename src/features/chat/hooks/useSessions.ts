import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../../hermes/client-context';
import { fetchApprovals } from '../../notifications/inbox-api';
import * as api from '../logic/api';
import { groupSessions, mergeSessions, type SessionSummary } from '../logic/history';
export function useSessions({ archived = false, approvals = false } = {}) {
  const client = useHermesClient(),
    auth = useAuthState();
  const [rows, setRows] = useState<SessionSummary[]>([]),
    [loading, setLoading] = useState(false),
    [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!approvals) return;
    let live = true;
    setWaiting(new Set());
    if (auth.state === 'connected') void fetchApprovals(client, [api.chatProfile()]).then((cards) => {
      if (live) setWaiting(new Set(cards.map((card) => card.sessionId)));
    }).catch(() => {});
    return () => { live = false; };
  }, [approvals, auth.state, auth.origin, auth.username, client]);
  const seq = useRef(0),
    epoch = useRef(0);
  const [hasMore, setHasMore] = useState(false),
    [loadingMore, setLoadingMore] = useState(false);
  const paging = useRef({ offset: 0, appended: false, editing: 0 });
  const read = useCallback(async (more: boolean) => {
    const page = paging.current;
    if (page.editing) return;
    const n = ++seq.current;
    setLoading(!more);
    setLoadingMore(more);
    setError(null);
    try {
      const result = await api.listSessions(client, { archived, offset: more ? page.offset : 0 });
      if (n !== seq.current) return;
      // A refresh updates the head without resetting how far we read (including duplicates).
      const retain = page.appended && result.hasMore;
      if (more || !retain) {
        page.offset = (more ? page.offset : 0) + result.count;
        page.appended = more;
        setHasMore(result.hasMore);
      } else if (typeof result.total === 'number') {
        setHasMore(page.offset < result.total);
      }
      setRows((old) => more ? mergeSessions(old, result.rows) : mergeSessions(result.rows, retain ? old : []));
    } catch (e) {
      if (n === seq.current) setError(String(e));
    } finally {
      if (n === seq.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [client, archived]);
  const refresh = useCallback(() => read(false), [read]);
  useEffect(() => {
    paging.current = { offset: 0, appended: false, editing: 0 };
    setHasMore(false);
    setLoadingMore(false);
    setError(null);
    setRows([]);
    setLoading(false);
    if (auth.state !== 'connected') return;
    void refresh();
    const off = client.onEvent((e) => {
      if (
        (!e.profile || e.profile === api.chatProfile()) &&
        (e.type === 'sessions.changed' || e.type === 'session.title' || e.type === 'message.complete')
      )
        void refresh();
    });
    return () => {
      seq.current++;
      epoch.current++;
      off();
    };
  }, [client, auth.state, auth.origin, auth.username, auth.runtime?.instance_id, refresh]);
  // a turn ending on another device sends this socket no message.complete: re-read the running flags while a
  // row still runs. Only the flags: rows a pending edit hid or renamed stay as they are, and errors stay quiet.
  const busy = rows.some((r) => r.running);
  useEffect(() => {
    if (!busy || auth.state !== 'connected') return;
    let gone = false,
      asking = false;
    const timer = setInterval(() => {
      if (asking) return;
      asking = true;
      void api
        .liveRunning(client)
        .then((live) => {
          const on = (r: SessionSummary) => live.get(r.id) ?? false;
          if (!gone) setRows((list) => (list.some((r) => r.running !== on(r)) ? list.map((r) => ({ ...r, running: on(r) })) : list));
        })
        .catch(() => {})
        .finally(() => {
          asking = false;
        });
    }, 5000);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [busy, auth.state, auth.origin, auth.username, auth.runtime?.instance_id, archived, client]);
  async function edit(
    id: string,
    patch: Partial<SessionSummary> | null,
    write: (row: SessionSummary) => Promise<unknown>,
  ) {
    const before = rows.find((r) => r.id === id);
    if (!before) return;
    const current = epoch.current;
    const leaving = !patch || (patch.archived !== undefined && patch.archived !== archived);
    ++seq.current;
    paging.current.editing++;
    setLoadingMore(false);
    setLoading(false);
    setError(null);
    setRows((list) =>
      list.flatMap((r) =>
        r.id !== id
          ? [r]
          : leaving
            ? []
            : [{ ...r, ...patch }],
      ),
    );
    try {
      await write(before);
      if (current !== epoch.current) return;
      if (leaving) paging.current.offset = Math.max(0, paging.current.offset - 1);
      paging.current.editing--;
      await refresh();
    } catch (e) {
      if (current !== epoch.current) return;
      paging.current.editing--;
      setRows((list) => [...list.filter((r) => r.id !== id), before]);
      setError(String(e));
    }
  }
  const sections = useMemo(() => (archived ? [] : groupSessions(rows)), [archived, rows]);
  return {
    rows,
    sections,
    waiting,
    loading,
    error,
    refresh,
    hasMore,
    loadingMore,
    loadMore: () => { if (hasMore && !loading && !loadingMore) void read(true); },
    rename: (id: string, title: string) => edit(id, { title }, (r) => api.renameSession(client, id, title, r)),
    setPinned: (id: string, pinned: boolean) => edit(id, { pinned }, (r) => api.setPinned(client, id, pinned, r)),
    setArchived: (id: string, value: boolean) =>
      edit(id, { archived: value }, (r) => api.setArchived(client, id, value, r)),
    remove: (id: string) => edit(id, null, (r) => api.deleteSession(client, id, r)),
  };
}
