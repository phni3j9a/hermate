// bun poc/test-bot-tool-prefs.ts — #168: prefs defaults/sanitize/persist/demo isolation for the two toggles.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { enterDemoAccount } from '../src/storage/account-data';

const key = 'hermate.prefs.v1';
const disk = new Map<string, string>();
const setItem = mock(async (k: string, value: string) => { disk.set(k, value); });
mock.module('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (k: string) => disk.get(k) ?? null, setItem,
} }));

// Legacy saved JSON without either toggle: both default off, and loading never writes.
disk.set(key, JSON.stringify({ onboardingSeen: true }));
const { DEFAULT_PREFS, getPrefs, loadPrefs, updatePrefs } = await import('../src/storage/prefs-store.ts?tool-prefs');
assert.equal(DEFAULT_PREFS.showToolCalls, false);
assert.equal(DEFAULT_PREFS.showThinking, false);
const loaded = await loadPrefs();
assert.equal(loaded.showToolCalls, false);
assert.equal(loaded.showThinking, false);
assert.equal(setItem.mock.calls.length, 0);

// updatePrefs persists both booleans independently.
await updatePrefs({ showToolCalls: true });
assert.equal(getPrefs().showToolCalls, true);
assert.equal(getPrefs().showThinking, false);
assert.equal(JSON.parse(disk.get(key)!).showToolCalls, true);
assert.equal(JSON.parse(disk.get(key)!).showThinking, false);
await updatePrefs({ showThinking: true, showToolCalls: false });
assert.deepEqual([getPrefs().showToolCalls, getPrefs().showThinking], [false, true]);
assert.deepEqual([JSON.parse(disk.get(key)!).showToolCalls, JSON.parse(disk.get(key)!).showThinking], [false, true]);

// Demo mode toggles stay in memory and never touch AsyncStorage.
const writes = setItem.mock.calls.length;
const exitDemo = enterDemoAccount();
assert.deepEqual([getPrefs().showToolCalls, getPrefs().showThinking], [false, false]);
await updatePrefs({ showToolCalls: true, showThinking: true });
assert.deepEqual([getPrefs().showToolCalls, getPrefs().showThinking], [true, true]);
assert.equal(setItem.mock.calls.length, writes);
exitDemo();
assert.deepEqual([getPrefs().showToolCalls, getPrefs().showThinking], [false, true]);

// Non-boolean stored values sanitize to false on a fresh load.
disk.set(key, JSON.stringify({ showToolCalls: 'true', showThinking: 1 }));
const fresh = await import('../src/storage/prefs-store.ts?tool-prefs-raw');
const sanitized = await fresh.loadPrefs();
assert.equal(sanitized.showToolCalls, false);
assert.equal(sanitized.showThinking, false);

console.log('bot tool/thinking prefs tests passed');
