// What waits on the person, for the slip over the tab bar, the inbox tray and Team's faces: one list from the inbox
// store (approvals, waiting sessions), the questions this client saw being asked, and the waiting store (groups,
// tasks, connections).
import { useMemo, useSyncExternalStore } from 'react';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import { connectorProfile } from '../../hermes/connectors/connectors-api';
import { groupsApi } from '../../hermes/groups/groups-api';
import { createKanbanApi } from '../../hermes/kanban/kanban-api';
import { accountKey } from '../../hermes/routines/routines-api';
import type { HermesClient } from '../../hermes/transport/client';
import { currentAccount } from '../../storage/account-data';
import { supportsFeature } from '../backend-features';
import { MAIN_ATTENTION_KEY, useAttentionNotes } from '../bots/bots-store';
import { isCanonical } from '../bots/conversation';
import { loadApps, loadMcp } from '../connectors/use-connectors';
import { hubLinks } from '../hub/home-model';
import { otherWaitingSessions } from './inbox-model';
import { useInbox } from './use-inbox';
import { buildWaiting, type QuestionNote, type WaitingItem } from './waiting-model';
import { fetchBlockedTasks, fetchRoomAsks, waitingStore, WaitingStore } from './waiting-store';

function storeFor(client: HermesClient, account: string): WaitingStore {
  return waitingStore(client, account, () => {
    const owner = currentAccount(), groups = groupsApi(client), profile = connectorProfile();
    return new WaitingStore(client, {
      rooms: (last, only) => supportsFeature(client.getSnapshot(), 'groups') ? fetchRoomAsks(groups, last, only) : Promise.resolve([]),
      tasks: (last) => supportsFeature(client.getSnapshot(), 'kanban')
        ? fetchBlockedTasks((board) => createKanbanApi(client, { board }), last) : Promise.resolve([]),
      links: async () => {
        const [apps, mcp] = await Promise.allSettled([loadApps(client, profile), loadMcp(client, profile)]);
        if (apps.status === 'rejected' && mcp.status === 'rejected') throw apps.reason;
        return hubLinks(apps.status === 'fulfilled' ? apps.value : null, mcp.status === 'fulfilled' ? mcp.value : null);
      },
    }, () => owner === currentAccount() && client.getSnapshot().state !== 'signed_out' && accountKey(client.getSnapshot()) === account);
  });
}

export interface Waiting {
  items: WaitingItem[];
  inbox: ReturnType<typeof useInbox>;
  store: WaitingStore;
  /** The connections that need a sign-in or a setting. */
  links: ReturnType<typeof hubLinks>;
}

export function useWaiting(): Waiting {
  const client = useHermesClient();
  const account = accountKey(useAuthState());
  const rows = useProfiles();
  const inbox = useInbox();
  const notes = useAttentionNotes();
  const store = useMemo(() => storeFor(client, account), [client, account]);
  const { rooms, tasks, links } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const questions = useMemo(() => rows.flatMap(({ name }): QuestionNote[] =>
    Object.entries(notes[name] ?? {}).filter(([, note]) => note.question).map(([key, note]) =>
      ({ profile: name, text: note.text, ...(key !== MAIN_ATTENTION_KEY && { sessionId: key }) }))), [rows, notes]);
  const { approvals, waiting, failed } = inbox;
  const items = useMemo(() => buildWaiting({
    approvals, questions, rooms, tasks,
    inputs: otherWaitingSessions(waiting, failed, approvals, ({ profile, id }) => questions.some((q) =>
      q.profile === profile && (q.sessionId ? q.sessionId === id : isCanonical(rows.find((r) => r.name === profile), id)))),
  }), [approvals, waiting, failed, questions, rooms, tasks, rows]);
  return { items, inbox, store, links: useMemo(() => links.filter((l) => l.attention), [links]) };
}
