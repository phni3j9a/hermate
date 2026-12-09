// One Inbox store per client and scope, shared by every screen that shows it. It follows the gateway's change
// events (`sessions.changed`, `cron.changed`, `approval.cancelled`) while anything listens, keeps this client's
// unconfirmed read writes on top of each list, and drives the Bot tab's attention dot.
import { useMemo, useSyncExternalStore } from 'react';
import { setTabAttention } from '../../components';
import { useHermesClient, useProfiles } from '../../hermes/client-context';
import type { HermesClient } from '../../hermes/transport/client';
import { answerApproval, fetchApprovals, fetchInbox, inboxProfiles, setInboxRead } from './inbox-api';
import {
  needsAttention, overlayWrites, setReadLocal, unreadIds, type ApprovalCard, type InboxEntry,
} from './inbox-model';

export interface InboxSnapshot {
  items: InboxEntry[];
  approvals: ApprovalCard[];
  /** The first list has landed (or failed). */
  loaded: boolean;
  /** The last list failed; what is shown is the last good one. */
  error: boolean;
}

// a finished run moves state.db several times in a row; one list after the burst is enough
const COALESCE_MS = 1500;
const EVENTS = ['sessions.changed', 'cron.changed', 'approval.cancelled'] as const;

class InboxStore {
  private snap: InboxSnapshot = { items: [], approvals: [], loaded: false, error: false };
  private listeners = new Set<() => void>();
  private pending = new Map<string, boolean>();
  private offs: (() => void)[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private running = false;
  private again = false;
  private connected = false;

  constructor(private client: HermesClient, private profiles: string[]) {}

  getSnapshot = () => this.snap;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.start();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) this.stop();
    };
  };

  private start() {
    this.offs = EVENTS.map((type) => this.client.on(type, () => this.soon()));
    // (re)connecting: read again once the socket is back
    this.connected = false;
    const onState = () => {
      const now = this.client.getSnapshot().state === 'connected';
      if (now && !this.connected) void this.refresh();
      this.connected = now;
    };
    this.offs.push(this.client.subscribe(onState));
    onState();
  }

  private stop() {
    for (const off of this.offs) off();
    this.offs = [];
    clearTimeout(this.timer);
  }

  private set(patch: Partial<InboxSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    // shortcut: the last store to change owns the dot; fine while TEST_PROFILE_ONLY gives one scope, revisit for
    // several scopes at once
    setTabAttention('bots', needsAttention(this.snap.items, this.snap.approvals));
    for (const l of this.listeners) l();
  }

  private soon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), COALESCE_MS);
  }

  refresh = async (): Promise<void> => {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      const items = overlayWrites(await fetchInbox(this.client, this.profiles), this.pending);
      const approvals = await fetchApprovals(this.client, items);
      this.set({ items, approvals, loaded: true, error: false });
    } catch {
      this.set({ loaded: true, error: true });
    } finally {
      this.running = false;
      if (this.again) {
        this.again = false;
        void this.refresh();
      }
    }
  };

  /** Optimistic; rolls back and throws when the gateway refuses. */
  markRead = async (entry: InboxEntry, read = true): Promise<void> => {
    if (entry.unread !== read) return;
    this.pending.set(entry.session_id, read);
    this.set({ items: setReadLocal(this.snap.items, [entry.session_id], read) });
    try {
      await setInboxRead(this.client, entry, read);
    } catch (e) {
      this.pending.delete(entry.session_id);
      this.set({ items: setReadLocal(this.snap.items, [entry.session_id], !read) });
      throw e;
    }
  };

  /** Marks every unread result read; resolves to how many the gateway took. */
  markAllRead = async (): Promise<number> => {
    const ids = new Set(unreadIds(this.snap.items));
    const done = await Promise.allSettled(this.snap.items.filter((i) => ids.has(i.session_id)).map((i) => this.markRead(i)));
    return done.filter((d) => d.status === 'fulfilled').length;
  };

  answer = async (card: ApprovalCard, choice: 'once' | 'deny') => {
    const status = await answerApproval(this.client, card, choice);
    this.set({ approvals: this.snap.approvals.filter((a) => a.requestId !== card.requestId) });
    this.soon();
    return status;
  };
}

const stores = new WeakMap<HermesClient, Map<string, InboxStore>>();

function storeFor(client: HermesClient, profiles: string[]): InboxStore {
  const key = profiles.join('\n');
  const byKey = stores.get(client) ?? new Map<string, InboxStore>();
  stores.set(client, byKey);
  let store = byKey.get(key);
  if (!store) byKey.set(key, (store = new InboxStore(client, profiles)));
  return store;
}

/** The Inbox of `profile`, or of every Bot (under TEST_PROFILE_ONLY always the test profile's). */
export function useInbox(profile?: string) {
  const client = useHermesClient();
  const names = useProfiles().map((p) => p.name).join('\n');
  const store = useMemo(() => storeFor(client, inboxProfiles(profile, names ? names.split('\n') : [])), [client, profile, names]);
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return { ...snap, refresh: store.refresh, markRead: store.markRead, markAllRead: store.markAllRead, answer: store.answer };
}

/**
 * Keeps the Bot tab's attention dot (and the counts the Bot tab's Inbox pill shows) live while mounted. Mount it
 * where the tabs live (1C's Bot tab); until then the dot follows the Inbox while it is open.
 */
export function useInboxSummary(): { unread: number; waiting: number; running: number } {
  const { items, approvals } = useInbox();
  return {
    unread: items.filter((i) => i.unread).length,
    waiting: approvals.length,
    running: items.filter((i) => i.running).length,
  };
}
