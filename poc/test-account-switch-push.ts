// bun poc/test-account-switch-push.ts — provider wiring: account changes reconcile the one native push slot,
// preserve other accounts, and only explicit removal deregisters that account's relay registration.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const disk = new Map<string, string>(), secure = new Map<string, string>();
const events: string[] = [];
const requests: string[] = [];
let nativeConfig: { previewKey: string; installId: string; previewEnabled: boolean } | null = null;
let nativeMuted: { installId: string; profiles: string[] } | null = null;
const nativeCalls: string[] = [];
const removedDrafts: (string | null)[] = [];

const asyncStorage = {
  async getItem(key: string) { return disk.get(key) ?? null; },
  async setItem(key: string, value: string) { disk.set(key, value); },
  async removeItem(key: string) { disk.delete(key); },
  async getAllKeys() { return [...disk.keys()]; },
  async multiRemove(keys: string[]) { for (const key of keys) disk.delete(key); },
};
mock.module('expo-secure-store', () => ({
  getItemAsync: async (key: string) => secure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { secure.set(key, value); },
  deleteItemAsync: async (key: string) => { secure.delete(key); },
}));
mock.module('@react-native-async-storage/async-storage', () => ({ default: asyncStorage }));
mock.module('expo-crypto', () => ({
  CryptoDigestAlgorithm: {}, digest: mock(), randomUUID: () => crypto.randomUUID(),
  getRandomBytesAsync: async (n: number) => crypto.getRandomValues(new Uint8Array(n)),
}));
mock.module('react-native', () => ({
  NativeModules: { HermatePushNative: {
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
  } },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Linking: { addEventListener: () => ({ remove: () => {} }), getInitialURL: async () => null },
}));
const react = await import('react');
let unmount: () => void = () => {};
type Effect = () => void | (() => void);
mock.module('react', () => ({
  ...react,
  useContext: (ctx: { _currentValue?: unknown }) => ctx?._currentValue,
  useEffect: (fn: Effect) => { unmount = fn() || (() => {}); },
  useState: (value: unknown) => [typeof value === 'function' ? (value as () => unknown)() : value, () => {}],
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
mock.module('../src/config/release', () => ({ pushEnabled: true }));
mock.module('../src/features/artifacts/files', () => ({ sweepCache: () => { events.push('sweep'); } }));
mock.module('../src/features/browser/native', () => ({ nativeBrowser: undefined }));
mock.module('../src/hermes/transport/ticket', () => ({ devTicket: async () => { throw Error('unused'); } }));
mock.module('../src/hermes/native-auth-platform', () => ({ nativeAuth: undefined }));
mock.module('../src/storage/drafts-store', () => ({
  drafts: {
    load: async () => {}, flush: async () => {},
    removeScope: async (scope: string | null) => { removedDrafts.push(scope); },
  },
}));
globalThis.fetch = (async (url: string, init: RequestInit) => {
  requests.push(`${init.method} ${url}`);
  throw Error('offline');
}) as typeof fetch;

const { authStore } = await import('../src/storage/auth-store');
const { scopeOf, scopedKey } = await import('../src/storage/account-scope');
const { BOTS_KEY, currentAccount } = await import('../src/storage/account-data');
const { pushKeyFor, pushNative, pushStore } = await import('../src/hermes/push/store');
const { HermesClientProvider } = await import('../src/hermes/client-context');

const originA = 'https://a.example.test', originB = 'https://b.example.test';
const aliceA = { origin: originA, username: 'alice' }, bobB = { origin: originB, username: 'bob' };
const scopeA = scopeOf(aliceA)!, scopeB = scopeOf(bobB)!;
const credsA = {
  ...aliceA, profile: 'default', installKey: 'key-a', installId: 'a'.repeat(64), previewKey: 'preview-a',
  relayUrl: 'https://relay.example.test', deviceId: 'hm-a', registeredAt: 'today',
};
const credsB = {
  ...bobB, profile: 'default', installKey: 'key-b', installId: 'b'.repeat(64), previewKey: 'preview-b',
  relayUrl: 'https://relay.example.test', deviceId: 'hm-b', registeredAt: 'today',
};
const seedCookie = (who: typeof aliceA) => ({ mode: 'cookie' as const, origin: who.origin, username: who.username, cookies: {} });
const connA = await authStore.upsertConnection({ ...aliceA, scope: scopeA }, { auth: seedCookie(aliceA), active: true });
const connB = await authStore.upsertConnection({ ...bobB, scope: scopeB }, { auth: seedCookie(bobB), active: false });
await pushStore.save(credsA);
await pushStore.save(credsB);
disk.set(scopedKey(BOTS_KEY, scopeA), JSON.stringify({
  v: 1, folders: [], notify: { bot: false, 'on': true, 'Bad': false, '../bad': false }, seen: {}, sessionSeen: {}, collapsed: {}, recent: [],
}));
disk.set(scopedKey(BOTS_KEY, scopeB), JSON.stringify({
  v: 1, folders: [], notify: { 'other-bot': false, 'on': true }, seen: {}, sessionSeen: {}, collapsed: {}, recent: [],
}));
disk.set('hermate.prefs.v1', JSON.stringify({ pushPreviewEnabled: false }));

(globalThis as any).__DEV__ = false;
const provider = HermesClientProvider({ children: null });
const client = provider.props.value as import('../src/hermes/transport/client').HermesClient;
const until = async (test: () => boolean) => {
  const deadline = Date.now() + 2000;
  while (!test()) {
    if (Date.now() > deadline) throw Error('timed out waiting for state');
    await Bun.sleep(2);
  }
};
await until(() => currentAccount().scope === scopeA);
assert.equal(client.getSnapshot().state, 'auth_expired');
assert.equal(client.getSnapshot().connectionId, connA.connection.id);
// Trusted restore (even auth_expired) updates the account and applies that account's native config + muted bots.
await until(() => nativeConfig?.previewKey === 'preview-a');
assert.deepEqual(nativeConfig, { previewKey: 'preview-a', installId: 'a'.repeat(64), previewEnabled: false });
assert.deepEqual(nativeMuted, { installId: 'a'.repeat(64), profiles: ['bot'] });
assert.equal(requests.length, 0, 'restore/switch does not contact the relay');
assert(events.includes('sweep'));

// Switching accounts swaps the single native config to the new owner (including muted profiles), never deregisters.
await client.switchConnection(connB.connection.id);
await until(() => currentAccount().scope === scopeB);
await until(() => nativeConfig?.previewKey === 'preview-b');
assert.deepEqual(nativeConfig, { previewKey: 'preview-b', installId: 'b'.repeat(64), previewEnabled: false });
assert.deepEqual(nativeMuted, { installId: 'b'.repeat(64), profiles: ['other-bot'] });
assert.equal(requests.length, 0);
// A queued native clear intended for the old scope cannot clear the new owner.
await pushNative.clearConfig(scopeA);
await pushNative.clearMutedProfiles(scopeA);
assert.deepEqual(nativeConfig, { previewKey: 'preview-b', installId: 'b'.repeat(64), previewEnabled: false });
assert.deepEqual(nativeMuted, { installId: 'b'.repeat(64), profiles: ['other-bot'] });

// Detaching (adding another server) clears the native slot but keeps every saved connection and push registration.
await client.beginAddConnection();
await until(() => currentAccount().scope === null);
await until(() => nativeConfig === null && nativeMuted === null);
assert(secure.has(pushKeyFor(scopeA)) && secure.has(pushKeyFor(scopeB)));
assert.equal((await client.listConnections()).length, 2);
assert.equal(requests.length, 0);
assert.deepEqual(removedDrafts, []);
await client.switchConnection(connB.connection.id);
await until(() => currentAccount().scope === scopeB);
await until(() => nativeConfig?.previewKey === 'preview-b');
assert.deepEqual(nativeConfig, { previewKey: 'preview-b', installId: 'b'.repeat(64), previewEnabled: false });
assert.deepEqual(nativeMuted, { installId: 'b'.repeat(64), profiles: ['other-bot'] });
assert.equal(requests.length, 0);

// Explicit deletion of inactive Alice removes only Alice's local records and relay registration.
assert(secure.has(pushKeyFor(scopeA)) && secure.has(pushKeyFor(scopeB)));
await client.deleteConnection(connA.connection.id);
await until(() => requests.includes('DELETE https://relay.example.test/devices/hm-a'));
assert(!requests.some(r => r.includes('/devices/hm-b')));
assert(!secure.has(pushKeyFor(scopeA)) && secure.has(pushKeyFor(scopeB)));
assert.deepEqual(removedDrafts, [scopeA]);
assert.deepEqual(nativeConfig, { previewKey: 'preview-b', installId: 'b'.repeat(64), previewEnabled: false });
assert.deepEqual(nativeMuted, { installId: 'b'.repeat(64), profiles: ['other-bot'] });

// Signing out the active account clears native config and wipes only Bob's scoped records/push registration.
await client.signOut();
await until(() => currentAccount().scope === null);
await until(() => nativeConfig === null);
await until(() => requests.includes('DELETE https://relay.example.test/devices/hm-b'));
assert.equal(nativeMuted, null);
assert.deepEqual(removedDrafts, [scopeA, scopeB]);
assert(!secure.has(pushKeyFor(scopeA)) && !secure.has(pushKeyFor(scopeB)));
assert(!disk.has(scopedKey(BOTS_KEY, scopeA)) && !disk.has(scopedKey(BOTS_KEY, scopeB)));
assert.equal(disk.get('hermate.prefs.v1'), JSON.stringify({ pushPreviewEnabled: false }));
assert.equal(requests.filter(r => r.includes('devices/hm-a')).length, 1);
assert.equal(requests.filter(r => r.includes('devices/hm-b')).length, 1);
assert.equal(requests.filter(r => r.startsWith('POST ')).length, 0, 'expired restored sessions do not logout/pair');

unmount();
client.dispose();
mock.restore();
console.log('account switch push reconciliation: ok');
