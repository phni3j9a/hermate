// bun poc/test-onboarding.ts — 初回表示・設定の保存とデモ分離・セットアップ案内・URL 判定
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import {
  appEntry, authEntry, classifyServerInput, setupPrompt, shouldShowOnboarding, shouldShowWelcomeRevisit,
} from '../src/features/auth/onboarding';
import {
  clearSignInEntryRequest, isSignInEntryRequested, requestAddServer, requestSignInEntry,
} from '../src/features/auth/add-server';
import { enterDemoAccount } from '../src/storage/account-data';

const first = { state: 'signed_out', origin: null, onboardingSeen: false, prefsLoaded: true } as const;
assert.equal(shouldShowOnboarding(first), true);
assert.equal(shouldShowOnboarding({ ...first, onboardingSeen: true }), false);
assert.equal(shouldShowOnboarding({ ...first, origin: 'https://my-pc.ts.net' }), false);
assert.equal(shouldShowOnboarding({ ...first, prefsLoaded: false }), false);
for (const state of ['auth_expired', 'connecting', 'connected', 'reconnecting', 'offline'] as const) {
  assert.equal(shouldShowOnboarding({ ...first, state }), false, state);
}

// Revisit lands on Welcome only for a signed-out account without an origin; expired sessions keep direct sign-in.
const revisit = { state: 'signed_out', origin: null, onboardingSeen: true, prefsLoaded: true } as const;
assert.equal(shouldShowWelcomeRevisit(revisit), true);
assert.equal(shouldShowWelcomeRevisit({ ...revisit, onboardingSeen: false }), false);
assert.equal(shouldShowWelcomeRevisit({ ...revisit, origin: 'https://my-pc.ts.net' }), false);
assert.equal(shouldShowWelcomeRevisit({ ...revisit, prefsLoaded: false }), false);
for (const state of ['auth_expired', 'connecting', 'connected', 'reconnecting', 'offline'] as const) {
  assert.equal(shouldShowWelcomeRevisit({ ...revisit, state }), false, state);
}

// Adding a server or leaving the active server opens the sign-in form, never onboarding / welcome again.
assert.equal(shouldShowOnboarding({ ...first, addingServer: true }), false);
assert.equal(shouldShowWelcomeRevisit({ ...revisit, addingServer: true }), false);
assert.equal(authEntry(first), 'intro');
assert.equal(authEntry(revisit), 'welcome');
assert.equal(authEntry({ ...revisit, addingServer: true }), 'signin');
assert.equal(authEntry({ ...first, addingServer: true }), 'signin');
assert.equal(authEntry({ state: 'auth_expired', origin: 'https://my-pc.ts.net', onboardingSeen: true, prefsLoaded: true }), 'signin');
assert.equal(isSignInEntryRequested(), false);
requestAddServer();
assert.equal(isSignInEntryRequested(), true);
clearSignInEntryRequest();
assert.equal(isSignInEntryRequested(), false);
requestSignInEntry();
assert.equal(isSignInEntryRequested(), true);
clearSignInEntryRequest();

const real = { state: 'connected', demo: false, devAttach: false } as const;
assert.equal(appEntry('intro', real), 'ready');
assert.equal(appEntry('intro', { ...real, demo: true }), 'main');
assert.equal(appEntry('intro', { ...real, devAttach: true }), 'main');
assert.equal(appEntry(null, real), 'main', 'restored session');
assert.equal(appEntry('welcome', real), 'main');
assert.equal(appEntry('signin', real), 'main');
assert.equal(appEntry('intro', { ...real, state: 'reconnecting' }), 'pending');
assert.equal(appEntry('pending', { ...real, state: 'offline' }), 'pending');
assert.equal(appEntry('pending', real), 'ready');
assert.equal(appEntry('ready', real), 'ready');
assert.equal(appEntry('main', real), 'main');

const key = 'hermate.prefs.v1';
const disk = new Map([[key, JSON.stringify({
  onboardingSeen: 'true', firstAskTipPending: 'true', firstPushOfferPending: 1,
})]]);
const setItem = mock(async (k: string, value: string) => { disk.set(k, value); });
mock.module('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (k: string) => disk.get(k) ?? null, setItem,
} }));
const {
  DEFAULT_PREFS, completeFirstRun, enableDemoFirstRunTip, getPrefs, loadPrefs, markOnboardingSeen, updatePrefs,
} = await import('../src/storage/prefs-store');
assert.equal(DEFAULT_PREFS.onboardingSeen, false);
assert.equal(DEFAULT_PREFS.firstAskTipPending, false);
assert.equal(DEFAULT_PREFS.firstPushOfferPending, false);
assert.equal(DEFAULT_PREFS.liveAutoOpen, true);
const saved = await loadPrefs();
assert.equal(saved.onboardingSeen, false);
assert.equal(saved.firstAskTipPending, false, 'strict boolean: string "true" is not enabled');
assert.equal(saved.firstPushOfferPending, false, 'strict boolean: number 1 is not enabled');
assert.equal(saved.liveAutoOpen, true); // old stored prefs without the key get the default on

// Demo entry writes only demoPrefs; the first-time demo turns on only the team hint.
const exitDemo = enterDemoAccount();
await updatePrefs({ onboardingSeen: true });
assert.equal(getPrefs().onboardingSeen, true);
assert.equal(setItem.mock.calls.length, 0);
await enableDemoFirstRunTip();
assert.equal(getPrefs().firstAskTipPending, true);
assert.equal(getPrefs().firstPushOfferPending, false);
await completeFirstRun(); // never writes first-run offers while a demo is active
assert.equal(getPrefs().firstPushOfferPending, false);
exitDemo();
assert.equal(getPrefs().onboardingSeen, false);
assert.equal(getPrefs().firstAskTipPending, false);
assert.equal(getPrefs().firstPushOfferPending, false);

// First-time completion on a real account enables both offers once and persists them.
await completeFirstRun();
assert.equal(getPrefs().onboardingSeen, true);
assert.equal(getPrefs().firstAskTipPending, true);
assert.equal(getPrefs().firstPushOfferPending, true);
assert.equal(JSON.parse(disk.get(key)!).onboardingSeen, true);
assert.equal(JSON.parse(disk.get(key)!).firstAskTipPending, true);
assert.equal(JSON.parse(disk.get(key)!).firstPushOfferPending, true);

// After they are consumed, an existing/replayed account never gets them again.
await updatePrefs({ firstAskTipPending: false, firstPushOfferPending: false });
await completeFirstRun();
assert.equal(getPrefs().firstAskTipPending, false);
assert.equal(getPrefs().firstPushOfferPending, false);

// A demo on an existing account does not touch real prefs; outside demo the demo helper is a no-op.
const exitExistingDemo = enterDemoAccount();
await markOnboardingSeen();
assert.equal(getPrefs().onboardingSeen, false, 'markOnboardingSeen never writes while the demo account is active');
exitExistingDemo();
assert.equal(getPrefs().onboardingSeen, true);
await enableDemoFirstRunTip();
assert.equal(getPrefs().firstAskTipPending, false, 'the demo helper only writes inside demoPrefs');

// Restored sessions / demo entry mark onboarding seen without enabling first-run offers.
await updatePrefs({ onboardingSeen: false, firstAskTipPending: false, firstPushOfferPending: false });
const exitDemoAgain = enterDemoAccount();
await markOnboardingSeen();
assert.equal(getPrefs().onboardingSeen, false);
exitDemoAgain();
await markOnboardingSeen();
assert.equal(getPrefs().onboardingSeen, true);
assert.equal(getPrefs().firstAskTipPending, false);
assert.equal(getPrefs().firstPushOfferPending, false);
assert.equal(JSON.parse(disk.get(key)!).onboardingSeen, true);

// The gate demo helper: first-time demo marks the real account seen and sets only the demo team hint;
// an existing account's demo gets no first-run hint on either side.
const { startDemoFromGate } = await import('../src/features/auth/gate-demo');
await updatePrefs({ onboardingSeen: false, firstAskTipPending: false, firstPushOfferPending: false });
let exitDemoFlow: (() => void) | null = null;
await startDemoFromGate({ startDemo: async () => { exitDemoFlow = enterDemoAccount(); } } as any);
assert.ok(exitDemoFlow);
assert.equal(getPrefs().onboardingSeen, false, 'demoPrefs starts fresh');
assert.equal(getPrefs().firstAskTipPending, true, 'first-time demo shows the team hint');
assert.equal(getPrefs().firstPushOfferPending, false, 'demo never enables the push offer');
exitDemoFlow!();
assert.equal(getPrefs().onboardingSeen, true, 'real onboarding seen is persisted on first demo');
assert.equal(getPrefs().firstAskTipPending, false, 'demo hint never leaks into real prefs');
assert.equal(getPrefs().firstPushOfferPending, false);
assert.equal(JSON.parse(disk.get(key)!).onboardingSeen, true);

let exitExistingDemoFlow: (() => void) | null = null;
await startDemoFromGate({ startDemo: async () => { exitExistingDemoFlow = enterDemoAccount(); } } as any);
assert.ok(exitExistingDemoFlow);
assert.equal(getPrefs().firstAskTipPending, false, 'existing account demo gets no first-run hint');
assert.equal(getPrefs().firstPushOfferPending, false);
exitExistingDemoFlow!();
assert.equal(getPrefs().onboardingSeen, true);
assert.equal(getPrefs().firstAskTipPending, false);
assert.equal(getPrefs().firstPushOfferPending, false);

const fresh = setupPrompt('fresh'), existing = setupPrompt('existing');
assert.match(fresh, /Hermes Agent v1\.1\.2 以上をインストール/);
assert.match(existing, /既存の Hermes Agent .*壊さず/);
assert.doesNotMatch(existing, /Hermes Agent をインストール/);
assert.match(existing, /Hermes Agent が v1\.1\.2 より古い場合は、v1\.1\.2 以上への更新を提案/);
for (const prompt of [fresh, existing]) {
  for (const phrase of [
    'OS', 'Hermes のバージョン', '既存設定', 'Tailscale の利用可否', 'ファイル・サービスの変更前に', '承認を得て',
    'v1.1.2 以上',
    'Webapp listener', 'webapp.enabled: true', 'host: 127.0.0.1', 'port: 9120', 'public_url',
    'hermes dashboard、ポート 9119）は使いません', 'basic', '認証プロバイダー',
    '未認証での tailscale funnel や 0.0.0.0 での外部公開はしない',
    'localhost と 127.0.0.1 以外では HTTPS が必須', 'LAN', 'オリジンのみ', 'パス・クエリ', 'ユーザー情報なし',
    'tailscale serve --bg 9120', 'tailnet 内限定', 'https://<host>.<tailnet>.ts.net', 'http://100.x.y.z:9120 は使えません',
    'Cloudflare Tunnel', 'Caddy/Nginx', '/api/* と /auth/* の前に Cloudflare Access', 'ログイン画面を置かず',
    'USB', 'adb reverse tcp:9120 tcp:9120', 'http://127.0.0.1:9120',
    '最終 URL 経由で GET /api/status と GET /api/auth/providers を curl', '3 点だけ',
    '1. サーバー URL', '2. ログイン方法とユーザー名', '3. スマホ側の準備', '同じ tailnet',
  ]) assert.ok(prompt.includes(phrase), phrase);
  assert.ok(prompt.indexOf('tailscale serve') < prompt.indexOf('Cloudflare Tunnel'));
  assert.ok(prompt.indexOf('Cloudflare Tunnel') < prompt.indexOf('adb reverse'));
  assert.ok(prompt.indexOf('承認を得て') < prompt.indexOf('Webapp listener'), 'approval comes before changes');
}

console.log('onboarding: OK');
