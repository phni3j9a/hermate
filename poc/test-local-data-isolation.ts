// bun poc/test-local-data-isolation.ts — real stores over in-memory native modules, no Gateway needed.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { accountScopeKey, scopeOf, scopedKey } from '../src/storage/account-scope';
import { BOTS_KEY, currentAccount, removeAccountData, SEARCH_KEY, switchAccount } from '../src/storage/account-data';
import { draftKey } from '../src/storage/drafts-logic';
import { createLocalStore, EMPTY_LOCAL, pushRecent, setNotify } from '../src/hermes/bots/local-state';
import { HermesClient } from '../src/hermes/transport/client';
import { stopPushDevice, syncRelayDevice, unpairPushGateway, type PushDeps } from '../src/hermes/push/service';
import {
  kanbanBoardPrefsStorageKey, kanbanBoardStorageKey, kanbanFiltersStorageKey,
  type KanbanScopeSnapshot,
} from '../src/hermes/kanban/scope';

const alice = { origin: 'https://host', username: 'Alice' };
const a = scopeOf(alice)!;
const b = scopeOf({ ...alice, username: 'Bob' })!;
const c = scopeOf({ ...alice, origin: 'https://other' })!;
assert.equal(a, accountScopeKey({ origin: ' HTTPS://Host:443/ ', subject: 'Alice' }));
assert.equal(scopeOf({ origin: null, username: null }), null);
assert.equal(new Set([a, b, c, scopeOf({ ...alice, username: 'alice' }),
  accountScopeKey({ origin: alice.origin, subject: 'Alice', issuer: 'https://issuer' })]).size, 5);

const disk = new Map<string, string>(), secure = new Map<string, string>();
const writes: string[] = [];
let wait: Promise<void> | undefined;
const storage = {
  async getItem(key: string) { const raw = disk.get(key); await wait; return raw ?? null; },
  async setItem(key: string, value: string) { writes.push(key); disk.set(key, value); },
  async removeItem(key: string) { writes.push('rm:' + key); disk.delete(key); },
  async getAllKeys() { return [...disk.keys()]; },
  async multiRemove(keys: string[]) { for (const key of keys) disk.delete(key); },
};
let cache = true;
let nativeConfig: { previewKey: string; installId: string; previewEnabled: boolean } | null = null;
let nativeMuted: { installId: string; profiles: string[] } | null = null;
const nativeCalls: string[] = [];
mock.module('react-native', () => ({ NativeModules: { HermatePushNative: {
  async setConfig(previewKey: string, installId: string, previewEnabled: boolean) {
    nativeCalls.push('setConfig'); nativeConfig = { previewKey, installId, previewEnabled };
  },
  async clearConfig() { nativeCalls.push('clearConfig'); nativeConfig = null; },
  async setMutedProfiles(installId: string, profiles: string[]) {
    nativeCalls.push('setMuted'); nativeMuted = { installId, profiles };
  },
  async clearMutedProfiles() { nativeCalls.push('clearMuted'); nativeMuted = null; },
  async setPreviewEnabled(enabled: boolean) {
    nativeCalls.push('preview'); if (nativeConfig) nativeConfig.previewEnabled = enabled;
  },
} } }));
mock.module('expo-secure-store', () => ({
  getItemAsync: async (key: string) => secure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { secure.set(key, value); },
  deleteItemAsync: async (key: string) => { secure.delete(key); },
}));
mock.module('expo-crypto', () => ({ getRandomBytesAsync: async (n: number) => crypto.getRandomValues(new Uint8Array(n)) }));
mock.module('@react-native-async-storage/async-storage', () => ({ default: storage }));
mock.module('../src/hermes/client-context', () => ({ useHermesClient: null, useAuthState: null }));
const { recentTask } = await import('../src/features/chat/hooks/useChatSearch');
const { drafts } = await import('../src/storage/drafts-store');
const {
  pushKeyFor, pushNative, pushStore, reconcilePushNative, removePushScope,
} = await import('../src/hermes/push/store');
const bots = createLocalStore(storage);
const change = (scope: string | null) => switchAccount(scope, { storage, sweepCache() { cache = false; } });
const cleanup = { storage, drafts, removePush: removePushScope };
const credsA = { ...alice, profile: 'default', installKey: 'secret-a', installId: 'a'.repeat(64),
  previewKey: 'preview-a', registeredAt: 'today', relayUrl: 'https://relay.example.test', deviceId: 'device-a' };
const credsB = { ...alice, username: 'Bob', profile: 'default', installKey: 'secret-b', installId: 'b'.repeat(64),
  previewKey: 'preview-b', registeredAt: 'today', relayUrl: 'https://relay.example.test', deviceId: 'device-b' };
const credsC = { ...alice, origin: 'https://other', profile: 'default', installKey: 'secret-c', installId: 'c'.repeat(64),
  previewKey: 'preview-c', registeredAt: 'today', relayUrl: 'https://relay.example.test', deviceId: 'device-c' };
const requests: string[] = [];
const offline = (async (url: string, init: RequestInit) => {
  requests.push(`${init.method} ${url}`);
  throw Error('offline');
}) as unknown as typeof fetch;
globalThis.fetch = offline;

// Never attribute unowned legacy data to an arbitrary new sign-in.
const legacyBots = JSON.stringify({ v: 1, folders: [], notify: { bot: false }, seen: {}, sessionSeen: {}, collapsed: {}, recent: ['legacy bot'] });
disk.set('hermate.chat.recentSearches.v1', JSON.stringify(['legacy search']));
disk.set('hermate.bots.v1', legacyBots);
disk.set('hermate.prefs.v1', 'theme');
secure.set('hermate.lock.v1', 'on');
secure.set('hermate.stepUpAuth.v1', 'on');
await change(a);
assert(!disk.has('hermate.chat.recentSearches.v1') && !disk.has('hermate.bots.v1'));
assert.deepEqual(await recentTask(currentAccount()), []);
assert.deepEqual((await bots.load()).recent, []);
await recentTask(currentAccount(), () => ['Alice history']);
assert.equal(cache, false);
// Existing scoped data wins over a leftover legacy record.
disk.set('hermate.chat.recentSearches.v1', JSON.stringify(['older']));
await change(a);
assert(!disk.has('hermate.chat.recentSearches.v1'));
assert.deepEqual(await recentTask(currentAccount()), ['Alice history']);

// `hermate.push.v1` migrates to a scope-keyed, SecureStore-safe record without any relay call.
assert.match(pushKeyFor(a), /^hermate\.push\.v2\.[A-Za-z0-9_-]+$/);
secure.set('hermate.push.v1', JSON.stringify(credsA));
assert.deepEqual(await pushStore.load(), credsA);
assert(!secure.has('hermate.push.v1') && secure.has(pushKeyFor(a)));
assert.deepEqual(requests, []);
// An unowned pre-username legacy record is removed and its relay registration is undone once, best-effort.
secure.set('hermate.push.v1', JSON.stringify({ ...credsA, username: undefined, deviceId: 'old-device' }));
assert.deepEqual(await pushStore.load(), credsA); // never overwrites the existing scoped registration
assert(!secure.has('hermate.push.v1'));
await Promise.resolve();
assert.deepEqual(requests, ['DELETE https://relay.example.test/devices/old-device']);
requests.length = 0;

// Populate data for Alice, Bob and Carol; switching preserves every account's records and push registrations.
const idA = draftKey(alice, 'chat')!, idB = draftKey({ ...alice, username: 'Bob' }, 'chat')!;
const idC = draftKey({ ...alice, origin: 'https://other' }, 'chat')!;
await change(a);
drafts.open(idA).update({ text: 'draft A' });
await drafts.flush();
await recentTask(currentAccount(), () => ['Alice']);
await bots.update(s => setNotify(pushRecent(s, 'Alice'), 'bot', false));
await pushStore.save(credsA);
const snapOf = (username: string, origin = alice.origin) => ({
  origin, username, issuer: null, subject: null, devAttach: false, runtime: null, demo: false,
} as unknown as KanbanScopeSnapshot);
const kanbanKeys = [
  kanbanBoardStorageKey(snapOf('Alice'), 'default'),
  kanbanFiltersStorageKey(snapOf('Alice'), 'default', 'board'),
  kanbanBoardPrefsStorageKey(snapOf('Alice'), 'default'),
];
for (const key of kanbanKeys) disk.set(key, 'alice');

await change(b);
drafts.open(idB).update({ text: 'draft B' });
await drafts.flush();
await recentTask(currentAccount(), () => ['Bob']);
await bots.update(s => setNotify(pushRecent(s, 'Bob'), 'bot', false));
await pushStore.save(credsB);
const bobKanban = [
  kanbanBoardStorageKey(snapOf('Bob'), 'default'),
  kanbanFiltersStorageKey(snapOf('Bob'), 'default', 'board'),
  kanbanBoardPrefsStorageKey(snapOf('Bob'), 'default'),
];
for (const key of bobKanban) disk.set(key, 'bob');

await change(c);
drafts.open(idC).update({ text: 'draft C' });
await drafts.flush();
await recentTask(currentAccount(), () => ['Carol']);
await bots.update(s => pushRecent(s, 'Carol'));
await pushStore.save(credsC);

// Switching back to Alice keeps every other account's drafts, searches, bots, Kanban and push without relay calls.
await change(a);
assert.deepEqual(await recentTask(currentAccount()), ['Alice']);
assert.equal((await bots.load()).recent[0], 'Alice');
assert.equal(drafts.open(idA).read()?.text, 'draft A');
assert.equal(drafts.open(idB).read()?.text, 'draft B');
assert.equal(drafts.open(idC).read()?.text, 'draft C');
for (const key of [...kanbanKeys, ...bobKanban]) assert(disk.has(key), key);
for (const [scope, creds] of [[a, credsA], [b, credsB], [c, credsC]] as const) {
  assert.deepEqual(await pushStore.load(scope), creds);
  assert(secure.has(pushKeyFor(scope)));
}
assert.deepEqual(requests, []);
assert.deepEqual(await bots.load().then(s => s.notify), { bot: false });

// Reconcile the single native slot to the active account, including preview prefs and per-account Bot mutes.
await reconcilePushNative(a, () => ({ previewEnabled: true, mutedProfiles: ['bot'] }));
assert.deepEqual(nativeConfig, { previewKey: 'preview-a', installId: 'a'.repeat(64), previewEnabled: true });
assert.deepEqual(nativeMuted, { installId: 'a'.repeat(64), profiles: ['bot'] });
await change(b);
await reconcilePushNative(b, () => ({ previewEnabled: false, mutedProfiles: ['b-bot'] }));
assert.deepEqual(nativeConfig, { previewKey: 'preview-b', installId: 'b'.repeat(64), previewEnabled: false });
assert.deepEqual(nativeMuted, { installId: 'b'.repeat(64), profiles: ['b-bot'] });
// A switch never deregisters the relay device, and a stale native clear for another scope cannot clear the owner.
assert.deepEqual(requests, []);
await pushNative.clearConfig(a);
await pushNative.clearMutedProfiles(a);
assert.deepEqual(nativeConfig, { previewKey: 'preview-b', installId: 'b'.repeat(64), previewEnabled: false });
assert.deepEqual(nativeMuted, { installId: 'b'.repeat(64), profiles: ['b-bot'] });

// A reconcile that started for the old account must not overwrite the new owner's config after switching.
let release!: () => void;
const gate = new Promise<void>(resolve => { release = resolve; });
const oldReconcile = reconcilePushNative(a, async () => {
  await gate;
  return { previewEnabled: true, mutedProfiles: ['old'] };
});
await Promise.resolve();
await change(c);
const newReconcile = reconcilePushNative(c, () => ({ previewEnabled: true, mutedProfiles: [] }));
release();
await Promise.all([oldReconcile, newReconcile]);
assert.deepEqual(nativeConfig, { previewKey: 'preview-c', installId: 'c'.repeat(64), previewEnabled: true });
assert.deepEqual(nativeMuted, { installId: 'c'.repeat(64), profiles: [] });
// Switching to an account with no push credentials clears the single native slot.
await change(a);
await pushStore.clear(a);
await reconcilePushNative(a, () => ({ previewEnabled: true, mutedProfiles: [] }));
assert.equal(nativeConfig, null);
assert.equal(nativeMuted, null);
requests.length = 0;
// Restore Alice's registration for the stale-write and explicit-removal checks below.
await pushStore.save(credsA);
await reconcilePushNative(a, () => ({ previewEnabled: true, mutedProfiles: [] }));
assert.deepEqual(nativeConfig, { previewKey: 'preview-a', installId: 'a'.repeat(64), previewEnabled: true });

// An in-flight relay sync that loses the active account keeps the still-saved account's registration.
await pushStore.save({ ...credsA, relayUrl: 'https://hermate-push.quarterlambda.com' });
let syncStarted!: () => void, releaseSync!: () => void;
const syncGate = new Promise<void>(resolve => { releaseSync = resolve; });
const syncStartedP = new Promise<void>(resolve => { syncStarted = resolve; });
const syncFetch = (async (url: string, init: RequestInit) => {
  requests.push(`${init.method} ${url}`);
  if (init.method === 'POST') { syncStarted(); await syncGate; return Response.json({ ok: true, registered_at: 'now' }); }
  return Response.json({ ok: true });
}) as typeof fetch;
const syncDeps = {
  client: { async requestHttp() { return Response.json({}); } },
  profile: 'default', origin: () => alice.origin, username: () => 'Alice',
  store: pushStore, native: pushNative, fetchImpl: syncFetch,
  device: { permission: async () => 'granted', requestPermission: async () => 'granted',
    fcmToken: async () => 'fcm-token', label: () => 'device', randomBytes: (n: number) => new Uint8Array(n) },
  prefs: () => ({ notifications: { reply: true, ask: true, routine: true }, pushPreviewEnabled: true }),
} as unknown as PushDeps;
const syncing = syncRelayDevice(syncDeps, 'fcm-token');
await syncStartedP;
const switchingDuringSync = change(c);
releaseSync();
assert.equal(await syncing, null);
await switchingDuringSync;
assert.equal(requests.filter(r => r.startsWith('DELETE ')).length, 0, 'account switch does not deregister the relay device');
await change(a);
await pushStore.save(credsA);
requests.length = 0;

// Stale writes from a screen of the previous account are ignored after switching (bot state, searches, drafts).
const oldDraft = drafts.open(idA);
let releaseRead!: () => void;
const reading = new Promise<void>(resolve => { releaseRead = resolve; });
wait = reading;
const queuedRecent = recentTask(currentAccount(), () => ['late']);
const queuedBots = bots.update(s => pushRecent(s, 'late'));
await Promise.resolve();
const switchedAfterRead = change(b);
oldDraft.update({ text: 'late draft A' });
releaseRead();
await Promise.all([queuedRecent, queuedBots, drafts.flush(), switchedAfterRead]);
wait = undefined;
assert.equal(drafts.open(idA).read()?.text, 'draft A');
assert.equal((await bots.load()).recent.includes('late'), false);
assert(!disk.has(scopedKey(BOTS_KEY, a)) || !JSON.parse(disk.get(scopedKey(BOTS_KEY, a))!).recent.includes('late'));
assert.deepEqual(await recentTask(currentAccount()), ['Bob']);

// Explicit removal of inactive Bob wipes only Bob: data, Kanban prefs, drafts, push + relay registration.
const activeDraft = drafts.open(idB);
await change(a);
const draftA = drafts.open(idA);
drafts.open(idA).update({ text: 'still active' });
await drafts.flush();
// Stale handle created while Bob was active cannot write after switching to Alice.
activeDraft.update({ text: 'bob late' });
requests.length = 0;
await removeAccountData(b, cleanup);
await Promise.resolve();
assert.deepEqual(requests, ['DELETE https://relay.example.test/devices/device-b']);
assert(!disk.has(scopedKey(BOTS_KEY, b)));
assert(!disk.has(scopedKey(SEARCH_KEY, b)));
for (const key of bobKanban) assert(!disk.has(key), key);
for (const key of kanbanKeys) assert(disk.has(key), key);
assert.equal(drafts.open(idB).read(), undefined);
assert.equal(draftA.read()?.text, 'still active');
// Removing Bob did not invalidate Alice's active draft handle.
draftA.update({ text: 'still active after removal' });
await drafts.flush();
assert.equal(drafts.open(idA).read()?.text, 'still active after removal');
assert.deepEqual(await pushStore.load(a), credsA);
assert(!secure.has(pushKeyFor(b)));
assert(secure.has(pushKeyFor(c)));
assert.deepEqual(nativeConfig, { previewKey: 'preview-a', installId: 'a'.repeat(64), previewEnabled: true });
// A removed scope's old handles stay invalid even if that scope becomes current again.
await change(b);
assert.equal(drafts.open(idB).read(), undefined);
activeDraft.update({ text: 'resurrect' });
await drafts.flush();
await change(a);
assert.equal(drafts.open(idB).read(), undefined);

// Explicit sign-out removes only the active target; another account's local data and save registrations survive.
const remainingScope = c;
await change(c);
drafts.open(idC).update({ text: 'draft C' });
await drafts.flush();
await recentTask(currentAccount(), () => ['Carol']);
await pushStore.save(credsC);
await change(a);
drafts.open(idA).update({ text: 'draft A' });
await drafts.flush();
await pushStore.save(credsA);
requests.length = 0;
const { authStore } = await import('../src/storage/auth-store');
await authStore.save({ ...alice, mode: 'cookie', cookies: { sid: 'offline' } });
const client = new HermesClient({
  fetchImpl: offline, reconnectDelaysMs: [],
  storage: authStore,
  onAccountScopeChange: (scope) => {
    void switchAccount(scope, { storage, sweepCache() { cache = false; } });
    const account = currentAccount();
    if (!account.demo) void reconcilePushNative(account.scope, () => ({ previewEnabled: true, mutedProfiles: [] }));
  },
  onConnectionRemoved: (scope) => removeAccountData(scope, cleanup),
});
await client.restoreSession();
assert.equal(scopeOf(client.getSnapshot()), a);
await pushStore.save(credsA);
requests.length = 0;
await client.signOut();
assert(requests.includes('POST https://host/auth/logout'));
assert(requests.includes('DELETE https://relay.example.test/devices/device-a'));
assert(!requests.some(r => r.includes('device-c')));
assert.equal(nativeConfig, null);
assert.equal(nativeMuted, null);
assert(!disk.has(scopedKey(SEARCH_KEY, a)));
assert(!disk.has(scopedKey(BOTS_KEY, a)));
for (const key of kanbanKeys) assert(!disk.has(key), key);
assert(secure.has(pushKeyFor(remainingScope)) && !secure.has(pushKeyFor(a)));
// Carol's draft/search/bots/push survive Alice's sign-out (draft handle from Alice's account is invalid).
assert.equal(drafts.open(idC).read()?.text, 'draft C');
assert.equal(drafts.open(idA).read(), undefined);
await change(remainingScope);
assert.deepEqual(await recentTask(currentAccount()), ['Carol']);
assert.deepEqual(await pushStore.load(remainingScope), credsC);
client.dispose();

// Sign-out with enumeration unavailable still removes the active account's deterministic data and drafts.
await change(a);
drafts.open(idA).update({ text: 'sign out me' });
await drafts.flush();
await pushStore.save(credsA);
await recentTask(currentAccount(), () => ['Alice again']);
await bots.update(s => pushRecent(s, 'Alice again'));
requests.length = 0;
const noEnum = { ...storage, getAllKeys: async () => { throw Error('enumeration unavailable'); } };
await removeAccountData(a, { storage: noEnum, drafts, removePush: removePushScope });
await Promise.resolve();
assert(requests.includes('DELETE https://relay.example.test/devices/device-a'));
assert(!disk.has(scopedKey(SEARCH_KEY, a)));
assert(!disk.has(scopedKey(BOTS_KEY, a)));
assert(!secure.has(pushKeyFor(a)));
assert.equal(drafts.open(idA).read(), undefined);
// Device-wide prefs/lock stay untouched; Carol's scoped records remain.
assert.equal(disk.get('hermate.prefs.v1'), 'theme');
assert.equal(secure.get('hermate.lock.v1'), 'on');
assert.equal(secure.get('hermate.stepUpAuth.v1'), 'on');
assert(disk.has(scopedKey(BOTS_KEY, remainingScope)) && disk.has(scopedKey(SEARCH_KEY, remainingScope)));
assert.deepEqual(await pushStore.load(remainingScope), credsC);

// A native write that already started must finish before cleanup, but cannot publish under the new owner.
let finish!: () => void, started!: () => void;
const writing = new Promise<void>(resolve => { started = resolve; });
const slowBots = createLocalStore({ ...storage, async setItem(key: string, value: string) {
  started();
  await new Promise<void>(resolve => { finish = resolve; });
  await storage.setItem(key, value);
} });
await change(a);
const updating = slowBots.update(s => pushRecent(s, 'late'));
await writing;
const switched = change(b);
finish();
await Promise.all([updating, switched]);
assert.equal(slowBots.get(), EMPTY_LOCAL);
assert.equal(nativeConfig, null);

// Push service checks still work over scoped store; manual stop only clears the target account.
const deps = { store: pushStore, native: pushNative, profile: credsA.profile, fetchImpl: offline,
  origin: () => alice.origin, username: () => alice.username,
  client: { async requestHttp(path: string, init: RequestInit) { requests.push(`${init.method} ${path}`); return Response.json({}); } },
} as PushDeps;
await change(a);
await pushStore.save(credsA);
requests.length = 0;
assert.equal((await stopPushDevice(deps)).error, 'relay_unreachable');
assert.equal(requests.filter(r => r.startsWith('DELETE ') && r.includes('/pair?')).length, 0);
assert.equal((await pushStore.load(a)), null);
assert.deepEqual(await pushStore.load(remainingScope), credsC);
await pushStore.save(credsA);
requests.length = 0;
await unpairPushGateway(deps);
assert.equal(requests.filter(r => r.startsWith('DELETE ') && r.includes('/pair?')).length, 1);
assert.equal(await pushStore.load(a), null);
// A stale stop for Alice started before a switch must not clear Bob/Carol's native or secure records.
await pushStore.save(credsA);
requests.length = 0;
let releaseStop!: () => void;
const stopGate = new Promise<void>(resolve => { releaseStop = resolve; });
const slowStore = { ...pushStore, async load(scope?: string | null) { const found = await pushStore.load(scope); await stopGate; return found; } };
const stopping = stopPushDevice({ ...deps, store: slowStore });
await Promise.resolve();
await change(remainingScope);
releaseStop();
await stopping;
assert.equal(await pushStore.load(a), null); // explicit stop only clears Alice
assert.deepEqual(await pushStore.load(remainingScope), credsC);
assert.deepEqual([...secure.keys()].filter(k => k.startsWith('hermate.push.')).sort(),
  [pushKeyFor(remainingScope)]);

console.log('local data isolation: ok');
