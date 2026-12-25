import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../../hermes/client-context';
import { fetchApprovals } from '../../notifications/inbox-api';
import * as api from '../logic/api';
import { groupSessions, mergeSessions, type SessionSummary } from '../logic/history';
type Paging = { offset: number; editing: number; busy: Promise<void> | null; again: boolean };
const freshPaging = (): Paging => ({ offset: 0, editing: 0, busy: null, again: false });
export function useSessions({
  archived = false, approvals = false, profile = api.chatProfile(), enabled = true,
}: { archived?: boolean; approvals?: boolean; profile?: string; enabled?: boolean } = {}) {
  const client = useHermesClient(),
    auth = useAuthState();
  const [rows, setRows] = useState<SessionSummary[]>([]),
    [loading, setLoading] = useState(false),
    [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!enabled || !approvals) return;
    let live = true;
    setWaiting(new Set());
    if (auth.state === 'connected') void fetchApprovals(client, [profile]).then((cards) => {
      if (live) setWaiting(new Set(cards.map((card) => card.sessionId)));
    }).catch(() => {});
    return () => { live = false; };
  }, [enabled, approvals, profile, auth.state, auth.origin, auth.username, client]);
  const seq = useRef(0),
    epoch = useRef(0);
  const [hasMore, setHasMore] = useState(false),
    [loadingMore, setLoadingMore] = useState(false);
  // one read at a time: a refresh asked for meanwhile (an event, an edit) is answered by the one re-read the running
  // read starts when it ends, over the range it settled, so an event neither drops a page being added nor keeps
  // cancelling a long re-read; the caller waits for that re-read, not for later events
  const paging = useRef(freshPaging());
  const read = useCallback((more: boolean): Promise<void> => {
    const page = paging.current;
    if (!more && (page.editing || page.busy)) page.again = true;
    if (page.editing) return Promise.resolve();
    if (page.busy) return more ? page.busy : page.busy.then(() => page.busy ?? undefined);
    page.again = false;
    return (page.busy = (async () => {
      const n = ++seq.current;
      setLoading(!more);
      setLoadingMore(more);
      setError(null);
      try {
        const offset = more ? page.offset : 0;
        const size = !more && page.offset > api.PAGE_SIZE ? page.offset : undefined;
        const result = await api.listSessions(client, { archived, offset, size }, profile);
        if (n !== seq.current) return;
        page.offset = offset + result.count;
        setHasMore(result.hasMore);
        setRows((old) => mergeSessions(old, result.rows, more));
      } catch (e) {
        if (n !== seq.current) return;
        setError(String(e));
        // a row deleted meanwhile shifts the range a failed re-read left unsure: refresh before reading on
        if (!more) setHasMore(false);
      } finally {
        if (n === seq.current) {
          setLoading(false);
          setLoadingMore(false);
        }
        page.busy = null;
        if (page.again && !page.editing && paging.current === page) void read(false);
      }
    })());
  }, [client, archived, profile]);
  const refresh = useCallback(() => enabled ? read(false) : Promise.resolve(), [enabled, read]);
  useEffect(() => {
    if (!enabled) return;
    paging.current = freshPaging();
    setHasMore(false);
    setLoadingMore(false);
    setError(null);
    setRows([]);
    setLoading(false);
    if (auth.state !== 'connected') return;
    void refresh();
    const off = client.onEvent((e) => {
      if (
        (!e.profile || e.profile === profile) &&
        (e.type === 'sessions.changed' || e.type === 'session.title' || e.type === 'message.complete')
      )
        void refresh();
    });
    return () => {
      seq.current++;
      epoch.current++;
      paging.current = freshPaging(); // a refresh still queued must not run after unmount
      off();
    };
  }, [enabled, client, profile, auth.state, auth.origin, auth.username, auth.runtime?.instance_id, refresh]);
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
        .liveRunning(client, profile)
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
  }, [busy, profile, auth.state, auth.origin, auth.username, auth.runtime?.instance_id, archived, client]);
  /** Resolves true when the server write succeeded (even if this hook unmounted meanwhile), false on failure. */
  async function edit(
    id: string,
    patch: Partial<SessionSummary> | null,
    write: (row: SessionSummary) => Promise<unknown>,
  ): Promise<boolean> {
    const before = rows.find((r) => r.id === id);
    if (!before) return false;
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
      // The write landed even if this list was reset/unmounted while it ran; callers still need its outcome.
      if (current !== epoch.current) return true;
      // re-read the same range: a pin Hermes appends past the page never counted in the offset
      paging.current.editing--;
      await refresh();
      return true;
    } catch (e) {
      if (current !== epoch.current) return false;
      const page = paging.current;
      page.editing--;
      setRows((list) => [...list.filter((r) => r.id !== id), before]);
      // a re-read now would clear this error: the rows wait for the next change, as before paging, and no page is
      // read on from a range that dropped re-read left unsure
      if (page.again) setHasMore(false);
      page.again = false;
      setError(String(e));
      return false;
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
    rename: (id: string, title: string) => edit(id, { title }, (r) => api.renameSession(client, id, title, r, profile)),
    setPinned: (id: string, pinned: boolean) =>
      edit(id, { pinned }, (r) => api.setPinned(client, id, pinned, r, profile)),
    setArchived: (id: string, value: boolean) =>
      edit(id, { archived: value }, (r) => api.setArchived(client, id, value, r, profile)),
    remove: (id: string) => edit(id, null, (r) => api.deleteSession(client, id, r, profile)),
  };
}
