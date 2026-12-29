// bun poc/test-demo-mode.ts — exercise the real client, screen adapters and stores without a device or gateway.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { HermesClient } from '../src/hermes/transport/client';
import { DemoBackend } from '../src/hermes/demo/backend';
import { currentAccount, removeAccountData, switchAccount } from '../src/storage/account-data';
import { scopeOf } from '../src/storage/account-scope';
import { draftKey } from '../src/storage/drafts-logic';
import { pushRecent } from '../src/hermes/bots/local-state';
import { openCanonicalChat } from '../src/hermes/bots/canonical-chat';
import { liveFrame, newLive } from '../src/features/bots/live-turn';
import * as chat from '../src/features/chat/logic/api';
import { initialThread, lastAssistantText, threadReducer } from '../src/features/chat/logic/thread';
import { answerApproval, fetchApprovals, fetchInbox, setInboxRead } from '../src/features/notifications/inbox-api';
import { fetchRoutines, fetchRuns, fetchRunOutput } from '../src/hermes/routines/routines-api';
import { normalizeRuns } from '../src/hermes/routines/routine-format';
import { appBadge, joinApps, linkedApps } from '../src/hermes/connectors/connectors-format';
import type { ConnectorAccountsResult, ConnectorsCatalogResult, ConnectorsListResult } from '../src/hermes/vendor/gateway-contract.generated';
import { listVault, vaultSources } from '../src/hermes/vault/vault-api';
import { loadProviders } from '../src/hermes/vault/providers-api';
import { displayStatus, screenMode } from '../src/hermes/computer/display-api';
import { createKanbanApi } from '../src/hermes/kanban/kanban-api';

const calls: string[] = [];
const forbidden = (what: string): never => { calls.push(what); throw Error(what); };
globalThis.fetch = (async () => forbidden('fetch')) as typeof fetch;
globalThis.WebSocket = class { constructor() { forbidden('WebSocket'); } } as unknown as typeof WebSocket;
const store = (name: string) => {
  const data = new Map<string, string>();
  return {
    data,
    async getItem(k: string) { calls.push(name + ':get'); return data.get(k) ?? null; },
    async setItem(k: string, v: string) { calls.push(name + ':set'); data.set(k, v); },
    async removeItem(k: string) { calls.push(name + ':remove'); data.delete(k); },
    async getAllKeys() { calls.push(name + ':keys'); return [...data.keys()]; },
    async multiRemove(keys: string[]) { calls.push(name + ':multiRemove'); keys.forEach(k => data.delete(k)); },
  };
};
const disk = store('AsyncStorage'), secure = store('SecureStore');
mock.module('@react-native-async-storage/async-storage', () => ({ default: disk }));
mock.module('expo-secure-store', () => ({ getItemAsync: secure.getItem, setItemAsync: secure.setItem, deleteItemAsync: secure.removeItem }));
mock.module('expo-crypto', () => ({ CryptoDigestAlgorithm: {}, digest: mock(), randomUUID: mock(), getRandomBytesAsync: async (n: number) => crypto.getRandomValues(new Uint8Array(n)) }));
mock.module('expo-file-system', () => ({ File: class {}, Paths: { cache: 'demo' }, Directory: class { constructor() { forbidden('cache'); } } }));
mock.module('expo-local-authentication', () => ({ getEnrolledLevelAsync: async () => forbidden('biometrics') }));
mock.module('expo-device', () => ({}));
mock.module('react-native', () => ({ Linking: {}, Alert: {}, Share: {}, AppState: { currentState: 'active' }, Platform: { OS: 'android' }, NativeModules: {
  HermatePushNative: { clearConfig: () => forbidden('push clear'), setPreviewEnabled: () => forbidden('push preview') },
} }));
mock.module('react', () => ({
  useCallback: (fn: unknown) => fn,
  useEffect: () => {},
  useMemo: (fn: () => unknown) => fn(),
  useRef: (v: unknown) => ({ current: v }),
  useState: (v: unknown) => [v, () => {}],
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
mock.module('@react-navigation/native', () => ({ useFocusEffect: null }));
mock.module('../src/hermes/client-context', () => ({ useHermesClient: null, useAuthState: null }));
mock.module('../src/config/release', () => ({ pushEnabled: true }));
const { authStore } = await import('../src/storage/auth-store');
const { drafts, createDraftStore } = await import('../src/storage/drafts-store');
const { recentTask } = await import('../src/features/chat/hooks/useChatSearch');
const { loadBotsLocal, updateBotsLocal } = await import('../src/features/bots/bots-store');
const { loadPrefs, updatePrefs, getPrefs } = await import('../src/storage/prefs-store');
const { readStepUp, setStepUp, stepUp } = await import('../src/features/lock/step-up-auth');
const { loadLock } = await import('../src/features/lock/lock-store');
const { removePushScope, pushStore, pushNative } = await import('../src/hermes/push/store');
const { refreshPushSummary, syncPushPrefs, syncBotMutes, usePushPaired } = await import('../src/features/notifications/use-push');
const { sweepCache, saveLocal } = await import('../src/features/artifacts/files');

// Exercise the expired-credentials gate as well as a cold signed-out start. Seed real data *before* counting.
const saved = { origin: 'https://saved.invalid', username: 'owner', mode: 'cookie' as const, cookies: {} };
const client = new HermesClient({ storage: authStore, onSignOut: async () => forbidden('purge') });
await authStore.save(saved);
await client.restoreSession();
await switchAccount(scopeOf(saved), { storage: disk, drafts, sweepCache() {} });
const before = client.getSnapshot(), owner = currentAccount();
assert.equal(before.state, 'auth_expired');
const draft = drafts.open(draftKey(saved, 'new'));
draft.update({ text: 'saved draft' });
await drafts.flush();
await recentTask(owner, () => ['saved search']);
await updateBotsLocal(s => pushRecent(s, 'saved bot'));
await updatePrefs({ defaultModel: 'saved model' });
const prefs = getPrefs(), originalDisk = new Map(disk.data), originalSecure = new Map(secure.data);
calls.length = 0;
await client.startDemo(new DemoBackend());
assert.equal(client.getSnapshot().demo, true);
assert.equal(client.getSnapshot().state, 'connected');
assert.deepEqual(currentAccount(), { demo: true, scope: null, epoch: owner.epoch + 1 });
await client.restoreSession();
await client.signIn(saved.origin, 'ignored', 'ignored');
await client.connectDevAttach({ url: 'wss://ignored.invalid', ticket: 'ignored' });
await client.reconnect(); await client.reconnectOnForeground(); await client.ping(); await client.probeServer(saved.origin);
assert.equal(await authStore.load(), null);
await authStore.save(saved); await authStore.clear();
await createDraftStore().load();
assert.equal(draft.read(), undefined);
draft.update({ text: 'overwrite' });
const stale = drafts.open('demo');
stale.update({ text: 'demo' });
await drafts.clear(); await drafts.flush();
assert.deepEqual(await recentTask(currentAccount(), () => ['demo']), []);
assert.deepEqual((await loadBotsLocal()).recent, []);
await updateBotsLocal(s => pushRecent(s, 'demo'));
assert.equal((await loadPrefs()).defaultModel, null);
await updatePrefs({ defaultModel: 'demo model' });
assert.equal(getPrefs().defaultModel, 'demo model');
await loadLock(); assert.equal(await readStepUp(), false); assert.equal(await setStepUp(true), false);
assert.equal(await stepUp('demo'), true);
await pushStore.load(); await pushStore.clear(); await removePushScope(null);
await pushNative.clearConfig(); await pushNative.setPreviewEnabled(false);
refreshPushSummary(); syncPushPrefs(client); syncBotMutes(client);
assert.throws(sweepCache, /デモモード/);
await assert.rejects(saveLocal({ name: 'demo', uri: 'file:///demo', mime: 'text/plain' }), /デモモード/);
await assert.rejects(client.writeRpc('connectors.connect'), /デモモード/);
assert.deepEqual((await client.readRpc<{ servers: unknown[] }>('mcp.servers.list')).servers, []);
// Local demo connectors: one connected app, one expired warning and one available in the catalog.
const demoApps = joinApps(
  (await client.readRpc<ConnectorsCatalogResult>('connectors.catalog')).connectors,
  (await client.readRpc<ConnectorsListResult>('connectors.list')).connectors,
  (await client.readRpc<ConnectorAccountsResult>('connectors.accounts')).accounts,
);
const demoLinked = linkedApps(demoApps);
assert.deepEqual(demoLinked.map((i) => [i.slug, i.phase, i.accounts.length]), [
  ['demo-calendar', 'connected', 1], ['demo-notes', 'expired', 1],
]);
assert.equal(appBadge(demoLinked[1].phase, demoLinked[1].accounts.length).attention, true);
assert.equal(demoApps.find((i) => i.slug === 'demo-mail')?.phase, 'available');
await assert.rejects(client.writeRpc('mcp.servers.add', { name: 'demo', config: { url: 'https://example.com' } }), /デモモード/);
await assert.rejects(client.requestHttp('/api/env', { method: 'PUT' }), /デモモード/);

const profiles = (await client.refreshProfiles()).map(p => p.name);
assert.deepEqual(profiles, ['default', 'research-bot', 'daily-helper']);
const kanban = createKanbanApi(client, { board: 'default', timer: { set: () => 1, clear: () => {} } });
assert.equal((await kanban.fetchBoards()).boards.length, 2);
const demoBoard = await kanban.fetchBoard();
assert.equal(demoBoard.columns.length, 8);
assert(demoBoard.columns.every((col) => col.tasks.length >= 1));
kanban.dispose();
const rows = (await chat.listSessions(client)).rows;
assert(rows.length >= 3);
const [card] = await fetchApprovals(client, profiles);
assert(rows.some(s => s.id === card.sessionId));
let approval = threadReducer(initialThread, { type: 'snapshot', snapshot: await chat.readChatSnapshot(client, card.sessionId) });
assert.equal(approval.prompts[0].prompt_id, card.requestId);
const offApproval = client.onEvent(event => { approval = threadReducer(approval, { type: 'event', event }); });
assert.equal(await answerApproval(client, card, 'once'), 'resolved');
offApproval();
assert(!approval.running && !approval.prompts.length);
assert.match(lastAssistantText(approval), /追加しました/);
assert.deepEqual(await fetchApprovals(client, profiles), []);
assert.deepEqual((await chat.readChatSnapshot(client, card.sessionId)).prompts, []);

const snap = await chat.createChat(client), id = snap.session_id, text = '流星群の観察メモ';
let state = threadReducer(initialThread, { type: 'snapshot', snapshot: snap });
state = threadReducer(state, { type: 'submitLocal', id: 'msg', text, submissionId: 'msg' });
const bot = await openCanonicalChat({ listProfiles: () => client.refreshProfiles(), write: (m, p) => client.writeRpc(m, p) }, 'research-bot');
let live = newLive('demo', Date.now()), deltas = 0;
const off = client.onEvent(event => {
  state = threadReducer(state, { type: 'event', event });
  if (event.session_id === bot.session_id) live = liveFrame(live, event.type, event.payload ?? {}, Date.now());
});
const offDelta = client.on('message.delta', e => { if (e.session_id === id) deltas++; });
const sent = await chat.submitPrompt(client, id, text, 'msg');
assert.equal(sent.outcome, 'sent');
state = threadReducer(state, { type: 'submitResult', id: 'msg', result: sent.result });
await chat.submitPrompt(client, bot.session_id, '星の色', 'bot-msg', [], 'research-bot');
for (let i = 0; i < 100 && (!live.done || state.running || !deltas); i++) await Bun.sleep(40);
off(); offDelta();
assert(deltas > 1 && live.started && live.done && live.text);
assert.equal(state.running, false);
assert.match(lastAssistantText(state), /オフライン/);
assert.equal((await chat.loadTranscript(client, id)).rows.at(-1)?.text, lastAssistantText(state));
assert.equal((await chat.searchSessions(client, '観察メモ'))[0].id, id);
assert.equal((await chat.searchTimeline(client, id, '観察')).entries.length, 1);
await chat.renameSession(client, id, '観察記録');
assert.equal((await chat.listSessions(client)).rows.find(r => r.id === id)?.title, '観察記録');
await chat.setArchived(client, id, true);
assert.equal((await chat.listSessions(client, { archived: true })).rows[0].id, id);
const [item] = await fetchInbox(client, profiles);
await setInboxRead(client, item, true);
assert.equal((await fetchInbox(client, profiles))[0].unread, false);
const [routine] = await fetchRoutines(client);
const [run] = normalizeRuns(await fetchRuns(client, routine.id, routine.profile));
assert(await fetchRunOutput(client, run.id, routine.profile));
assert((await listVault(client)).length && (await vaultSources(client)).length);
assert((await loadProviders(client)).providers.some(p => p.connected));
const display = await displayStatus(client);
assert.equal(screenMode(display, display.lease), 'unavailable');
client.stopDemo();
assert.deepEqual(client.getSnapshot(), before);
assert.deepEqual(currentAccount(), { ...owner, epoch: owner.epoch + 2 });
assert.equal(getPrefs(), prefs);
assert.equal(drafts.open(draftKey(saved, 'new')).read()?.text, 'saved draft');
stale.update({ text: 'late' });
await drafts.flush();
await client.startDemo(new DemoBackend());
assert.equal((await chat.listSessions(client)).rows.length, rows.length);
assert.deepEqual(await chat.searchSessions(client, text), []);
assert.equal((await fetchInbox(client, profiles))[0].unread, true);
assert.equal((await fetchApprovals(client, profiles))[0].requestId, card.requestId);
assert.equal((await chat.respondApproval(client, card.sessionId, 1, card.requestId, 'deny')).status, 'resolved');
assert.deepEqual(await fetchApprovals(client, profiles), []);
await client.signOut(); // even an unexpected sign-out must never call onSignOut
assert.deepEqual(client.getSnapshot(), before);
const fresh = new HermesClient({ storage: authStore });
await fresh.startDemo(new DemoBackend());
let late = 0;
fresh.onEvent(() => late++);
await chat.submitPrompt(fresh, (await chat.createChat(fresh)).session_id, 'cancel on exit');
fresh.stopDemo();
await Bun.sleep(200);
assert.equal(fresh.getSnapshot().state, 'signed_out');
assert.equal(late, 0);
assert.deepEqual(calls, []);
assert.deepEqual(disk.data, originalDisk);
assert.deepEqual(secure.data, originalSecure);
// The form is visible before an explicit real sign-out finishes. Don't suppress or overlap its cleanup.
let release!: () => void;
const pending = new Promise<void>(resolve => { release = resolve; });
const exiting = new HermesClient({ storage: authStore, onSignOut: () => removeAccountData(scopeOf(saved), {
  storage: { ...disk, getAllKeys: async () => { await pending; return []; } }, drafts, sweepCache() {},
}) });
const logout = exiting.signOut();
const enter = exiting.startDemo(new DemoBackend());
await Bun.sleep(10);
assert(!currentAccount().demo && !exiting.getSnapshot().demo);
release();
await Promise.all([logout, enter]);
assert(!secure.data.has('hermate.auth.v1'));
assert(exiting.getSnapshot().demo);
exiting.stopDemo();

// Settings summary counts only creds for the published relay, same as checkPush.
{
  const scope = scopeOf({ origin: 'https://gw.example.test', username: 'alice' });
  await switchAccount(scope, { storage: disk, drafts, sweepCache() {} });
  const creds = {
    installKey: 'install-key-0123456789abcdefABCDEF', installId: 'a'.repeat(64), previewKey: 'k',
    relayUrl: 'https://hermate-push.quarterlambda.com', deviceId: 'hm-1',
    registeredAt: '2026-12-10T00:00:00.000Z', profile: 'default', origin: 'https://gw.example.test', username: 'alice',
  };
  await pushStore.save(creds);
  refreshPushSummary();
  await Bun.sleep(0);
  assert.equal(usePushPaired(), true);
  await pushStore.save({ ...creds, relayUrl: 'https://old-relay.example.test' });
  refreshPushSummary();
  await Bun.sleep(0);
  assert.equal(usePushPaired(), false);
  await pushStore.clear();
  refreshPushSummary();
  await Bun.sleep(0);
  assert.equal(usePushPaired(), false);
}
console.log('demo mode: streams, history, bots, approvals, reset and zero network / storage calls OK');
