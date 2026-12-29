import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useHermesClient } from '../../hermes/client-context';
import type { GroupsStateResult, RoomEvent, GroupsChangedPayload } from '../../hermes/vendor/gateway-contract.generated';
import { friendlyError } from '../chat/thread/format';
import { useGroups } from './group-parts';

export function useRoom(id: string, profile?: string, enabled = true) {
  const client = useHermesClient(),
    api = useGroups(profile);
  const [state, setState] = useState<GroupsStateResult>(),
    [loaded, setLoaded] = useState(false),
    [events, setEvents] = useState<RoomEvent[]>([]),
    [error, setError] = useState('');
  const refresh = useRef<() => void>(() => {});
  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      let active = true,
        reading = false,
        queued = false,
        cursor = 0,
        limit = 0,
        delay = 2500,
        timer: ReturnType<typeof setTimeout>;
      const broadcasts = new Set<string>();
      setState(undefined);
      setEvents([]);
      setLoaded(false);
      setError('');
      async function read() {
        if (!active) return;
        if (reading) {
          queued = true;
          return;
        }
        clearTimeout(timer);
        reading = true;
        try {
          if (!limit) limit = (await api.capabilities()).max_log_limit || 100;
          const state = await api.state(id);
          if (!active) return;
          delay = state.change_events ? 30000 : 2500;
          setState(state);
          do {
            const page = await api.log(id, cursor, limit);
            if (!active) return;
            const fresh = page.events.filter((e) => e.seq > cursor);
            if (fresh.length) setEvents((old) => old.concat(fresh));
            if (page.cursor <= cursor || !Number.isFinite(page.cursor)) break;
            cursor = page.cursor;
            if (!page.has_more) break;
          } while (active);
          setLoaded(true);
          setError('');
        } catch (e) {
          if (active) setError(friendlyError(String(e)));
        } finally {
          reading = false;
          if (active) {
            timer = setTimeout(read, queued ? 0 : delay);
            queued = false;
          }
        }
      }
      refresh.current = read;
      const off = client.onEvent((e) => {
        if (e.type !== 'groups.changed') return;
        const p = e.payload as GroupsChangedPayload | undefined;
        if (p?.room_ids && !p.room_ids.includes(id)) return;
        if (p?.broadcast_id) {
          if (broadcasts.has(p.broadcast_id)) return;
          if (broadcasts.size > 128) broadcasts.clear();
          broadcasts.add(p.broadcast_id);
        }
        void read();
      });
      // Catch up from the current cursor immediately, even if groups.changed was missed while offline.
      let connected = client.getSnapshot().state === 'connected';
      const unsubscribe = client.subscribe(() => {
        const now = client.getSnapshot().state === 'connected';
        if (now && !connected) void read();
        connected = now;
      });
      void read();
      return () => {
        active = false;
        clearTimeout(timer);
        unsubscribe();
        off();
      };
    }, [client, api, id, enabled]),
  );
  return { api, state, events, loaded, error, refresh: () => refresh.current() };
}
