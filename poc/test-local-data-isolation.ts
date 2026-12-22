// bun poc/test-local-data-isolation.ts — real stores over in-memory native modules, no Gateway needed.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { accountScopeKey, scopeOf, scopedKey } from '../src/storage/account-scope';
import { BOTS_KEY, SEARCH_KEY, currentAccount, switchAccount } from '../src/storage/account-data';
import { draftKey } from '../src/storage/drafts-logic';
import { createLocalStore, EMPTY_LOCAL, pushRecent, setNotify } from '../src/hermes/bots/local-state';
import { HermesClient } from '../src/hermes/transport/client';
import { stopPushDevice, unpairPushGateway, type PushDeps } from '../src/hermes/push/service';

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
  async removeItem(key: string) { disk.delete(key); },
  async getAllKeys() { return [...disk.keys()]; },
  async multiRemove(keys: string[]) { for (const key of keys) disk.delete(key); },
};
let native = true, muted = true, cache = true;
mock.module('react-native', () => ({ NativeModules: { HermatePushNative: {
  async clearConfig() { native = false; }, async clearMutedProfiles() { muted = false; },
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
const { pushNative, pushStore, clearPushExcept } = await import('../src/hermes/push/store');
const bots = createLocalStore(storage);
const change = (scope: string | null) => switchAccount(scope, {
  storage, drafts, sweepCache() { cache = false; }, clearPush: clearPushExcept,
});
const creds = { ...alice, profile: 'default', installKey: 'secret', installId: 'install', deviceId: 'device',
  previewKey: 'key', registeredAt: 'today', relayUrl: 'https://relay.example.test' };
const requests: string[] = [];
const offline = (async (url: string, init: RequestInit) => {
  requests.push(`${init.method} ${url}`);
  throw Error('offline');
}) as unknown as typeof fetch;
globalThis.fetch = offline;
const legacy = ['hermate.bots.v1', 'hermate.chat.recentSearches.v1'];
for (const key of legacy) disk.set(key, '["private"]');
disk.set('hermate.prefs.v1', 'theme');
secure.set('hermate.lock.v1', 'on');
secure.set('hermate.stepUpAuth.v1', 'on');
secure.set('hermate.push.v1', JSON.stringify({ ...creds, username: undefined }));
assert.equal(await pushStore.load(), null);
const id = draftKey(alice, 'chat')!, other = draftKey({ ...alice, username: 'Bob' }, 'chat')!;
drafts.open(id).update({ text: 'keep' });
drafts.open(other).update({ text: 'remove' });
await drafts.flush();
await change(a);
assert.deepEqual(requests, ['DELETE https://relay.example.test/devices/device']);
assert.equal(drafts.open(id).read()?.text, 'keep');
assert.equal(drafts.open(other).read(), undefined);
assert(!secure.has('hermate.push.v1') && !native && !muted && !cache);
assert(legacy.every(key => !disk.has(key)));
assert.deepEqual(await recentTask(currentAccount()), []);
assert.deepEqual((await bots.load()).recent, []);
for (const next of [b, c]) {
  await pushStore.save(creds);
  native = muted = cache = true;
  const owner = currentAccount(), draft = drafts.open(id);
  await recentTask(owner, () => ['Alice']);
  await bots.update(s => setNotify(pushRecent(s, 'Alice'), 'bot', false));
  assert(disk.has(scopedKey(BOTS_KEY, a)) && disk.has(scopedKey(SEARCH_KEY, a)));
  const count = writes.length;
  let release!: () => void;
  wait = new Promise<void>(resolve => { release = resolve; });
  const reading = recentTask(owner, () => ['late']);
  const queued = bots.update(s => pushRecent(s, 'late'));
  await Promise.resolve();
  const switched = change(next);
  assert.equal(bots.get(), EMPTY_LOCAL);
  draft.update({ text: 'late' });
  release();
  await Promise.all([reading, queued, switched]);
  assert.equal(writes.length, count);
  assert(!disk.has(scopedKey(BOTS_KEY, a)) && !disk.has(scopedKey(SEARCH_KEY, a)));
  assert.deepEqual(await recentTask(currentAccount()), []);
  assert.deepEqual((await bots.load()).notify, {});
  assert.equal(drafts.open(id).read(), undefined);
  assert(!native && !muted && !cache && !secure.has('hermate.push.v1'));
  await change(a);
}

// A native write that already started must finish before purge, but cannot publish under the new owner.
let finish!: () => void, started!: () => void;
const writing = new Promise<void>(resolve => { started = resolve; });
const slowBots = createLocalStore({ ...storage, async setItem(key: string, value: string) {
  started();
  await new Promise<void>(resolve => { finish = resolve; });
  await storage.setItem(key, value);
} });
const updating = slowBots.update(s => pushRecent(s, 'late'));
await writing;
const switched = change(b);
finish();
await Promise.all([updating, switched]);
assert.equal(slowBots.get(), EMPTY_LOCAL);
assert(!disk.has(scopedKey(BOTS_KEY, a)));
await change(a);

const deps = { store: pushStore, native: pushNative, profile: creds.profile, fetchImpl: offline,
  origin: () => alice.origin, username: () => alice.username,
  client: { async requestHttp(path: string, init: RequestInit) { requests.push(`${init.method} ${path}`); return Response.json({}); } },
} as PushDeps;
const unpairs = () => requests.filter(r => r.startsWith('DELETE ') && r.includes('/pair?')).length;
await pushStore.save(creds);
assert.equal((await stopPushDevice(deps)).error, 'relay_unreachable');
assert.equal(unpairs(), 0);
await pushStore.save(creds);
await unpairPushGateway(deps);
assert.equal(unpairs(), 1);

let cleared = false;
const client = new HermesClient({ reconnectDelaysMs: [], fetchImpl: offline, onSignOut: () => change(null),
  storage: { load: async () => ({ ...alice, mode: 'cookie' as const, cookies: { sid: 'offline' } }), save: async () => {}, clear: async () => { cleared = true; } },
});
await client.restoreSession();
assert.equal(scopeOf(client.getSnapshot()), a);
await pushStore.save(creds);
await clearPushExcept(a);
assert.deepEqual(await pushStore.load(), creds);
await recentTask(currentAccount(), () => ['Alice']);
await bots.update(s => pushRecent(s, 'Alice'));
drafts.open(id).update({ text: 'private' });
await drafts.flush();
native = muted = cache = true;
requests.length = 0;
storage.getAllKeys = async () => { throw Error('enumeration unavailable'); };
await client.signOut();
assert(requests.includes('POST https://host/auth/logout'));
assert(requests.includes('DELETE https://relay.example.test/devices/device'));
assert.equal(unpairs(), 0);
assert(cleared && !native && !muted && !cache);
assert.equal(bots.get(), EMPTY_LOCAL);
await bots.update(s => pushRecent(s, 'signed out'));
assert.deepEqual(await recentTask(currentAccount(), () => ['signed out']), []);
assert.deepEqual([...disk], [['hermate.prefs.v1', 'theme']]);
assert.deepEqual([...secure], [['hermate.lock.v1', 'on'], ['hermate.stepUpAuth.v1', 'on']]);
client.dispose();
console.log('local data isolation: ok');
