// bun poc/test-first-push-offer.ts — runtime one-shot state for the first-send push offer:
// consume once, demo isolation, and clearing a pending check on account change.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const disk = new Map<string, string>();
mock.module('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (key: string) => disk.get(key) ?? null,
  setItem: async (key: string, value: string) => { disk.set(key, value); },
} }));
mock.module('expo-constants', () => ({ default: { expoConfig: { extra: { pushEnabled: true } } } }));

const { getPrefs, loadPrefs, updatePrefs } = await import('../src/storage/prefs-store');
const { enterDemoAccount } = await import('../src/storage/account-data');
const offer = await import('../src/features/notifications/first-push-offer');

await loadPrefs();
await updatePrefs({ firstPushOfferPending: true });
offer.noteFirstRealSend({ profile: 'haru' });
const first = offer.getFirstPushOfferSnapshot();
assert.ok(first.request, 'a confirmed real send claims the pending offer');
assert.equal(first.active, null);
const id = first.request!.id;
await Promise.resolve();
await Promise.resolve();
assert.equal(getPrefs().firstPushOfferPending, false, 'the pending flag is consumed persistently');
offer.noteFirstRealSend({ profile: 'other' });
assert.equal(offer.getFirstPushOfferSnapshot().request?.id, id, 'a second send cannot claim twice');
offer.showFirstPushOffer(id);
assert.equal(offer.getFirstPushOfferSnapshot().active?.id, id);
offer.dismissFirstPushOffer();
assert.equal(offer.getFirstPushOfferSnapshot().active, null);

// Demo: never claims or shows, and only demoPrefs changes.
const exitDemo = enterDemoAccount();
await updatePrefs({ firstPushOfferPending: true });
offer.noteFirstRealSend({ profile: 'haru' });
assert.equal(offer.getFirstPushOfferSnapshot().request, null);
assert.equal(getPrefs().firstPushOfferPending, true, 'demo leaves its own flag untouched');
exitDemo();
assert.equal(getPrefs().firstPushOfferPending, false, 'the real account flag was already consumed');

// Account change drops a pending check before the host can show it.
await updatePrefs({ firstPushOfferPending: true });
offer.noteFirstRealSend({ profile: 'haru' });
assert.ok(offer.getFirstPushOfferSnapshot().request);
const exitAgain = enterDemoAccount();
assert.equal(offer.getFirstPushOfferSnapshot().request, null);
exitAgain();

console.log('OK: 初回送信後の通知提案の 1 回限り消費・デモ分離・アカウント切替');
