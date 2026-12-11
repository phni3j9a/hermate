import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../../hermes/client-context';
import { fetchApprovals } from '../../notifications/inbox-api';
import * as api from '../logic/api';
import { groupSessions, type SessionSummary } from '../logic/history';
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
  const refresh = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const list = await api.listSessions(client, { archived });
      if (n === seq.current) setRows(list);
    } catch (e) {
      if (n === seq.current) setError(String(e));
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [client, archived]);
  useEffect(() => {
    setRows([]);
    setLoading(false);
    if (auth.state === 'connected') void refresh();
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
  }, [client, auth.state, auth.origin, auth.username, refresh]);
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
  }, [busy, auth.state, client]);
  async function edit(
    id: string,
    patch: Partial<SessionSummary> | null,
    write: (row: SessionSummary) => Promise<unknown>,
  ) {
    const before = rows.find((r) => r.id === id);
    if (!before) return;
    const current = epoch.current;
    ++seq.current;
    setLoading(false);
    setError(null);
    setRows((list) =>
      list.flatMap((r) =>
        r.id !== id
          ? [r]
          : !patch || (patch.archived !== undefined && patch.archived !== archived)
            ? []
            : [{ ...r, ...patch }],
      ),
    );
    try {
      await write(before);
      if (current === epoch.current) await refresh();
    } catch (e) {
      if (current !== epoch.current) return;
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
    rename: (id: string, title: string) => edit(id, { title }, (r) => api.renameSession(client, id, title, r)),
    setPinned: (id: string, pinned: boolean) => edit(id, { pinned }, (r) => api.setPinned(client, id, pinned, r)),
    setArchived: (id: string, value: boolean) =>
      edit(id, { archived: value }, (r) => api.setArchived(client, id, value, r)),
    remove: (id: string) => edit(id, null, (r) => api.deleteSession(client, id, r)),
  };
}
