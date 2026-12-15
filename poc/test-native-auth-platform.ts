// bun poc/test-native-auth-platform.ts — Android browser guard and loopback error mapping without a device.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const opened: { url: string; returnUrl: string; options: object }[] = [];
let pending = Promise.withResolvers<{ type: string }>();
let rejectNext = false;
mock.module('react-native', () => ({
  Platform: { OS: 'android' },
  NativeModules: { HermateLoopbackAuth: {
    async start(...args: unknown[]) {
      if (args[3] === 'boom') throw Object.assign(Error('x'), { code: 'E_LOOPBACK' });
      return { id: 'id', port: 1234 };
    },
    async awaitCallback() { throw Object.assign(Error('x'), { code: 'E_TIMEOUT' }); },
    async cancel() { return null; },
  } },
}));
mock.module('expo-crypto', () => ({}));
mock.module('expo-web-browser', () => ({
  async openAuthSessionAsync(url: string, returnUrl: string, options: object) {
    opened.push({ url, returnUrl, options });
    if (rejectNext) throw Error('WebBrowser is already open, only one can be open at a time');
    return pending.promise;
  },
}));
const { nativeAuth } = await import('../src/hermes/native-auth-platform');
const browser = nativeAuth!.browser;

const first = browser.open('https://a/1', 'hermate://auth-complete?attempt=a');
// A stuck session blocks a retry without calling Expo again.
await assert.rejects(browser.open('https://a/2', 'hermate://auth-complete?attempt=b'), { message: 'browser' });
assert.equal(opened.length, 1);
assert.deepEqual(opened[0].options, { createTask: false, showInRecents: false });
// A session that settles within the wait lets the retry open, unless that retry was cancelled meanwhile.
const controller = new AbortController();
const cancelled = browser.open('https://a/3', 'hermate://auth-complete?attempt=c', controller.signal);
controller.abort();
pending.resolve({ type: 'dismiss' });
assert.equal(await first, 'closed');
await assert.rejects(cancelled, { message: 'cancelled' });
pending = Promise.withResolvers();
const second = browser.open('https://a/4', 'hermate://auth-complete?attempt=d');
pending.resolve({ type: 'success' });
assert.equal(await second, 'returned');
assert.equal(opened.length, 2);
rejectNext = true;
await assert.rejects(browser.open('https://a/5', 'hermate://auth-complete?attempt=e'), { message: 'browser' });

const listener = await nativeAuth!.loopback.listen({ path: '/callback', timeoutMs: 1, completeUrl: 'hermate://x', expectedState: 's' });
await assert.rejects(listener.callback, { message: 'timeout' });
await assert.rejects(nativeAuth!.loopback.listen({ path: '/callback', timeoutMs: 1, completeUrl: 'hermate://x', expectedState: 'boom' }),
  { message: 'unreachable' });
console.log('test-native-auth-platform: all assertions passed');
