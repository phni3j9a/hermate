// bun poc/test-onboarding.ts — 初回表示・設定の保存とデモ分離・セットアップ案内・URL 判定
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { classifyServerInput, setupPrompt, shouldShowOnboarding } from '../src/features/auth/onboarding';
import { enterDemoAccount } from '../src/storage/account-data';

const first = { state: 'signed_out', origin: null, onboardingSeen: false, prefsLoaded: true } as const;
assert.equal(shouldShowOnboarding(first), true);
assert.equal(shouldShowOnboarding({ ...first, onboardingSeen: true }), false);
assert.equal(shouldShowOnboarding({ ...first, origin: 'https://my-pc.ts.net' }), false);
assert.equal(shouldShowOnboarding({ ...first, prefsLoaded: false }), false);
for (const state of ['auth_expired', 'connecting', 'connected', 'reconnecting', 'offline'] as const) {
  assert.equal(shouldShowOnboarding({ ...first, state }), false, state);
}

const key = 'hermate.prefs.v1';
const disk = new Map([[key, JSON.stringify({ onboardingSeen: 'true' })]]);
const setItem = mock(async (k: string, value: string) => { disk.set(k, value); });
mock.module('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (k: string) => disk.get(k) ?? null, setItem,
} }));
const { DEFAULT_PREFS, getPrefs, loadPrefs, updatePrefs } = await import('../src/storage/prefs-store');
assert.equal(DEFAULT_PREFS.onboardingSeen, false);
assert.equal(DEFAULT_PREFS.liveAutoOpen, true);
assert.equal((await loadPrefs()).onboardingSeen, false);
assert.equal((await loadPrefs()).liveAutoOpen, true); // old stored prefs without the key get the default on
const exitDemo = enterDemoAccount();
await updatePrefs({ onboardingSeen: true });
assert.equal(getPrefs().onboardingSeen, true);
assert.equal(setItem.mock.calls.length, 0);
exitDemo();
assert.equal(getPrefs().onboardingSeen, false);
await updatePrefs({ onboardingSeen: true });
assert.equal(JSON.parse(disk.get(key)!).onboardingSeen, true);

const fresh = setupPrompt('fresh'), existing = setupPrompt('existing');
assert.match(fresh, /Hermes Agent をインストール/);
assert.match(existing, /既存の Hermes Agent .*壊さず/);
assert.doesNotMatch(existing, /Hermes Agent をインストール/);
for (const prompt of [fresh, existing]) {
  for (const phrase of [
    'OS', '既存設定', 'Tailscale の利用可否', 'ファイル・サービスの変更前に', '承認を得て',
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
}

for (const [expected, inputs] of Object.entries({
  empty: ['', '  '],
  ok: ['my-pc.tailnet.ts.net', 'https://x.ts.net:8444', 'http://127.0.0.1:9120', 'http://localhost:9120'],
  http: ['http://192.168.1.10:9120', 'http://100.64.0.1:9120', ' HTTP://example.com/path '],
  format: ['https://host/path/..', 'https://host?', 'https://host#', 'https://@host', 'http://127.1', 'http://0x7f000001',
    'https://x/path', 'https://x/?q=1', 'https://x/#a', 'https://u:p@x', 'ht!tp:/bad', 'http://', 'http://localhost/path', 'ftp://x'],
})) for (const input of inputs) assert.equal(classifyServerInput(input), expected, input);

console.log('onboarding: OK');
