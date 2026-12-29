// One Inbox store per client, account and scope, shared by every screen that shows it. While anything listens it
// follows the gateway's change events (`sessions.changed`, `cron.changed`, `approval.cancelled`) plus a slow poll
// (a run reaching an approval changes nothing those events report), keeps the read writes still in flight on top of
// each list, and drives the Inbox attention dot.
import { useMemo, useSyncExternalStore } from 'react';
import { setTabAttention } from '../../components';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import { accountKey } from '../../hermes/routines/routines-api';
import type { HermesClient } from '../../hermes/transport/client';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import { holdsBotSession, liveBotSession } from '../bots/use-bot';
import {
  answerApproval, answerClarify, fetchApprovalDetails, fetchWaiting, fetchInbox, inboxProfiles, setInboxRead,
  type ApprovalDetailsStatus, type Held, type InboxChoice,
} from './inbox-api';
import {
  mergeApprovalDetails, needsAttention, overlayWrites, preserveApprovalDetails, sameApproval, setReadLocal, unreadIds,
  type ApprovalCard, type InboxEntry,
} from './inbox-model';

export interface InboxSnapshot extends Awaited<ReturnType<typeof fetchWaiting>> {
  items: InboxEntry[];
  refreshedAt: number;
  /** The first list has landed (or failed). */
  loaded: boolean;
  /** The last list failed; what is shown is the last good one. */
  error: boolean;
}

// a finished run moves state.db several times in a row; one list after the burst is enough
const COALESCE_MS = 1500;
const EVENTS = ['sessions.changed', 'cron.changed', 'approval.cancelled'] as const;
const POLL_MS = 30_000;
/** An open Agent Chat (main or side chat) keeps its subscription: the Inbox's temporary resume must not detach it. */
export const heldByBotChat: Held = (profile, id) => holdsBotSession(profile, id) || liveBotSession.get(profile) === id;

/** The store whose account set the Inbox dot, and its watch for that account leaving. */
let dot: { owner: InboxStore; off: () => void } | null = null;

class InboxStore {
  private snap: InboxSnapshot = {
    items: [], approvals: [], waiting: [], checked: [], failed: [], refreshedAt: 0, loaded: false, error: false,
  };
  private listeners = new Set<() => void>();
  /** Read states being written (session id → read); dropped once the write settles. */
  private pending = new Map<string, boolean>();
  /** Settled writes so far: a list fetched across one may predate it. */
  private writes = 0;
  private offs: (() => void)[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private poll?: ReturnType<typeof setInterval>;
  private running = false;
  private again = false;
  private connected = false;
  /** request id → when this client first saw it */
  private seen = new Map<string, number>();

  constructor(private client: HermesClient, private account: string, private profiles: string[], private ownsDot: boolean) {}

  private owner = currentAccount();
  private current() {
    return this.owner === currentAccount() && this.client.getSnapshot().state !== 'signed_out' && accountKey(this.client.getSnapshot()) === this.account;
  }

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
    this.poll = setInterval(() => this.connected && void this.refresh(), POLL_MS);
  }

  private stop() {
    for (const off of this.offs) off();
    this.offs = [];
    clearTimeout(this.timer);
    clearInterval(this.poll);
  }

  private set(patch: Partial<InboxSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    // Only the global (unscoped) store owns the Inbox attention dot so a single-Agent Inbox never overwrites it.
    if (!this.ownsDot || !this.current()) return void this.notify();
    if (dot?.owner !== this) {
      dot?.off();
      // signed out or another account: this account's dot goes; the next account's store sets its own
      const off = this.client.subscribe(() => {
        if (this.current()) return;
        off();
        dot = null;
        setTabAttention('inbox', false);
      });
      dot = { owner: this, off };
    }
    setTabAttention('inbox', needsAttention(this.snap.items, this.snap.approvals));
    this.notify();
  }

  private notify() {
    for (const l of this.listeners) l();
  }

  private soon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), COALESCE_MS);
  }

  refresh = async (): Promise<void> => {
    if (!this.current()) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    const refreshedAt = Date.now(); // start time: a sheet opened mid-refresh must ignore this result
    const writes = this.writes;
    try {
      const list = await fetchInbox(this.client, this.profiles);
      if (!this.current()) return;
      // if all live lists fail, keep the cards shown; `seen` keeps every first sighting (a few ids per session)
      const fetched = await fetchWaiting(this.client, this.profiles, list).catch(() => null);
      for (const a of fetched?.approvals ?? []) if (!this.seen.has(a.requestId)) this.seen.set(a.requestId, a.since);
      const approvals = fetched?.approvals.map((a) => {
        const card = { ...a, since: this.seen.get(a.requestId)! };
        const previous = this.snap.approvals.find(p =>
          p.profile === card.profile && p.sessionId === card.sessionId && p.requestId === card.requestId);
        return previous ? preserveApprovalDetails(card, previous) : card;
      }) ?? this.snap.approvals;
      if (writes !== this.writes) this.again = true; // a read write settled meanwhile: this list may predate it
      else this.set({
        ...(fetched && { ...fetched, refreshedAt }), items: overlayWrites(list, this.pending), approvals, loaded: true, error: false,
      });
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
      this.set({ items: setReadLocal(this.snap.items, [entry.session_id], !read) });
      throw e;
    } finally {
      this.pending.delete(entry.session_id);
      this.writes++;
    }
  };

  /** Marks every unread result read; resolves to how many the gateway took. */
  markAllRead = async (): Promise<number> => {
    const ids = new Set(unreadIds(this.snap.items));
    const done = await Promise.allSettled(this.snap.items.filter((i) => ids.has(i.session_id)).map((i) => this.markRead(i)));
    return done.filter((d) => d.status === 'fulfilled').length;
  };

  answer = async (card: ApprovalCard, choice: InboxChoice, selection?: readonly number[]) => {
    const status = await answerApproval(this.client, card, choice, heldByBotChat, selection);
    // A refused selection sent nothing: keep the card so the person can tick a job instead of losing it.
    if (status === 'selection_required' || status === 'invalid_selection') return status;
    this.set({ approvals: this.snap.approvals.filter(a =>
      a.profile !== card.profile || a.sessionId !== card.sessionId || a.requestId !== card.requestId) });
    this.soon();
    return status;
  };

  answerClarify = async (card: ApprovalCard, answer: string) => {
    const status = await answerClarify(this.client, card, answer, heldByBotChat);
    this.soon();
    return status;
  };

  /** Explicit detail lookup for one identified card; never called by polling. */
  loadDetails = async (card: ApprovalCard): Promise<ApprovalDetailsStatus> => {
    if (!this.current()) return 'unknown';
    const result = await fetchApprovalDetails(this.client, card, heldByBotChat);
    if (result.status !== 'found') return result.status;
    if (!this.current()) return 'unknown';
    const live = this.snap.approvals.find(a =>
      sameApproval(a, card) && a.command === card.command && a.description === card.description);
    if (!live) return 'gone';
    const merged = mergeApprovalDetails(live, result.generation, result.details);
    if (!merged) return 'changed';
    this.set({ approvals: this.snap.approvals.map(a => a === live ? merged : a) });
    return 'found';
  };
}

let stores = new WeakMap<HermesClient, Map<string, InboxStore>>();
onAccountChange(() => { stores = new WeakMap(); });

function storeFor(client: HermesClient, account: string, profiles: string[], ownsDot: boolean): InboxStore {
  const key = `${account}\n${ownsDot ? 'all' : 'scoped'}\n${profiles.join('\n')}`;
  const byKey = stores.get(client) ?? new Map<string, InboxStore>();
  stores.set(client, byKey);
  let store = byKey.get(key);
  if (!store) byKey.set(key, (store = new InboxStore(client, account, profiles, ownsDot)));
  return store;
}

/** The Inbox of `profile`, or of every Agent (under TEST_PROFILE_ONLY always the test profile's). */
export function useInbox(profile?: string) {
  const client = useHermesClient();
  const account = accountKey(useAuthState());
  const names = useProfiles().map((p) => p.name).join('\n');
  const store = useMemo(
    () => storeFor(client, account, inboxProfiles(profile, names ? names.split('\n') : []), !profile),
    [client, account, profile, names],
  );
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return {
    ...snap, refresh: store.refresh, markRead: store.markRead, markAllRead: store.markAllRead,
    answer: store.answer, answerClarify: store.answerClarify, loadDetails: store.loadDetails,
  };
}

/**
 * Keeps the Inbox attention dot (and the counts the team's Inbox pill shows) live while mounted. Mount it
 * where the tabs live; until then the dot follows the Inbox while it is open.
 */
export function useInboxSummary(): { unread: number; waiting: number; running: number } {
  const { items, approvals } = useInbox();
  return {
    unread: items.filter((i) => i.unread).length,
    waiting: approvals.length,
    running: items.filter((i) => i.running).length,
  };
}
