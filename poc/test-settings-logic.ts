// bun poc/test-settings-logic.ts — pure wording/state logic of the settings on 管理, Server, About and Push, plus the paper
// structure / no-decorative-face source checks for the five Phase 4a screens.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  NOTIFY_ROWS, compareServerVersion, diagnosticsText, formatRegisteredAt, lockSummary, pushDeliveryRows,
  pushServerNote, pushStatusView, serverUpdateNotice, versionLabel, type PushViewInput,
} from '../src/features/settings/settings-logic';
import { MIN_SERVER_VERSION } from '../src/features/settings/app-info';

// ---------------------------------------------------------------- notification categories (moved from Settings)
assert.deepEqual(NOTIFY_ROWS.map((r) => r.key), ['reply', 'ask', 'routine']);
assert.deepEqual(NOTIFY_ROWS.map((r) => r.label), ['返信が届いたとき', '承認や質問があるとき', 'ルーティンの結果']);

// ---------------------------------------------------------------- lock summary
assert.equal(lockSummary(null), null);
assert.equal(lockSummary({ enabled: false, grace: '5' }), 'オフ');
assert.equal(lockSummary({ enabled: true, grace: '0' }), 'すぐ');
assert.equal(lockSummary({ enabled: true, grace: '1' }), '1分');
assert.equal(lockSummary({ enabled: true, grace: '5' }), '5分');

// ---------------------------------------------------------------- version + diagnostics
assert.equal(versionLabel('0.1.0'), '0.1.0');
assert.equal(versionLabel('0.1.0', 26), '0.1.0 (26)');
assert.equal(versionLabel('0.1.0', 0), '0.1.0 (0)');
assert.equal(MIN_SERVER_VERSION, '1.1.2');

// Numeric SemVer comparison: 1.1.10 > 1.1.2, optional v, prerelease below stable, build/date ignored.
for (const [version, expected] of [
  ['1.1.2', 0], ['v1.1.2', 0], ['  v1.1.2 (2026.9.24)  ', 0], ['1.1.2+build.5', 0],
  ['1.1.2+abc (2026.9.24)', 0], ['1.1.2-rc1', -1], ['v1.1.2-rc1+abc (2026.9.24)', -1],
  ['1.1.1', -1], ['1.1.0', -1], ['1.0.99', -1], ['1.1.10', 1], ['v1.1.10', 1], ['1.2.0', 1], ['2.0.0', 1],
] as const) assert.equal(compareServerVersion(version), expected, version);
for (const unknown of [null, undefined, '', '   ', 'demo', 'unknown', '1.1', '1.1.2.3', '1.1.x',
  '1.1.2-', '1.1.2+', '1.1.2 (bad)', 'Hermes Agent 1.1.2', '1.1.2-rc1 extra',
  '1.1.1-rc..1', '1.1.1+build.', '01.1.1', '1.1.1-01', '0.1.9007199254740992']) {
  assert.equal(compareServerVersion(unknown), null, String(unknown));
}

// Only a known strictly older version gets the shared non-blocking update notice.
const updateNotice = 'Hermes Agent v1.1.2 以上への更新をおすすめします。';
assert.equal(serverUpdateNotice('1.1.1'), updateNotice);
assert.equal(serverUpdateNotice('1.1.2-rc1'), updateNotice);
assert.equal(serverUpdateNotice('v1.1.1'), updateNotice);
for (const fine of ['1.1.2', 'v1.1.2', '1.1.2+build', '1.1.10', '1.2.0', 'demo', 'unknown', '', null, undefined, 'bad']) {
  assert.equal(serverUpdateNotice(fine), null, String(fine));
}
// nanoHermes uses its own versioning: never show the Hermes Agent update warning, but keep legacy inputs exact.
assert.equal(serverUpdateNotice('1.1.1', 'nanohermes'), null);
assert.equal(serverUpdateNotice({ kind: 'nanohermes', server: { version: '1.1.1', backend: 'nanohermes' } }), null);
assert.equal(serverUpdateNotice({ kind: 'hermes', server: { version: '1.1.1' } }), updateNotice);
assert.equal(serverUpdateNotice({ server: { version: '1.1.1', backend: 'nanohermes' } }), null);
assert.equal(serverUpdateNotice({ server: { version: '1.1.1', backend: 'hermes' } }), updateNotice);

assert.equal(diagnosticsText({ appVersion: '0.1.0', serverVersion: 'Hermes Agent 1.1.2', os: 'android', osVersion: 36, model: 'Pixel 10' }),
  'Hermate 0.1.0\nサーバー: Hermes Agent 1.1.2\nOS: android 36\n機種: Pixel 10');
assert.equal(diagnosticsText({ appVersion: '0.1.0', serverVersion: null, os: 'ios', osVersion: '18.0' }),
  'Hermate 0.1.0\nサーバー: 不明\nOS: ios 18.0');
// Only versions/OS/model; no address, user name or secret fields are accepted at all.
assert.doesNotMatch(diagnosticsText({ appVersion: '0.1.0', serverVersion: null, os: 'android', osVersion: 36, model: 'Pixel 10' }),
  /https?:\/\/|password|username|user@/i);

// ---------------------------------------------------------------- registration timestamp (local time)
const iso = new Date(2026, 11, 3, 8, 5).toISOString(); // 木曜 8:05 local
assert.equal(formatRegisteredAt(iso), '12月3日（木）8:05');
assert.equal(formatRegisteredAt(new Date(2026, 0, 4, 23, 0).toISOString()), '1月4日（日）23:00');
assert.equal(formatRegisteredAt(''), null);
assert.equal(formatRegisteredAt(null), null);
assert.equal(formatRegisteredAt('not-a-date'), null);

// ---------------------------------------------------------------- Push status card states
const base: PushViewInput = { phase: 'ok', creds: null, stopped: false, deviceName: 'Pixel 10' };
assert.deepEqual(pushStatusView({ ...base, creds: { registeredAt: iso } }),
  { title: 'この端末で受け取れます', sub: 'Pixel 10・12月3日（木）8:05 に登録', warn: false, tone: 'ok' });
assert.deepEqual(pushStatusView(base), { title: 'この端末で受け取れます', sub: 'Pixel 10', warn: false, tone: 'ok' });
assert.deepEqual(pushStatusView({ ...base, phase: 'perm' }),
  { title: '通知が許可されていません', sub: 'この端末の設定で止められています', warn: true, tone: 'warn' });
assert.deepEqual(pushStatusView({ ...base, phase: 'plugin' }),
  { title: 'サーバーの準備が必要です', sub: '通知用のプラグインが見つかりません', warn: true, tone: 'warn' });
assert.deepEqual(pushStatusView({ ...base, phase: 'signin' }),
  { title: 'サインインが必要です', sub: '開発用の接続では登録できません', warn: true, tone: 'warn' });
assert.deepEqual(pushStatusView({ ...base, phase: 'busy' }),
  { title: '確認しています…', sub: 'サーバーに問い合わせ中', warn: false, tone: 'busy' });
assert.deepEqual(pushStatusView({ ...base, phase: 'off', stopped: true }),
  { title: 'この端末では受け取りません', sub: '登録を消しました', warn: false, tone: 'idle' });
assert.deepEqual(pushStatusView({ ...base, phase: 'off', stopped: true, error: 'relay_unreachable' }),
  { title: 'この端末では受け取りません', sub: '登録されていません', warn: false, tone: 'idle' });
assert.deepEqual(pushStatusView({ ...base, phase: 'off', creds: { registeredAt: iso }, error: 'relay_mismatch' }),
  { title: '通知が届いていない可能性があります', sub: '「修復」で登録し直せます', warn: true, tone: 'warn' });
assert.deepEqual(pushStatusView({ ...base, phase: 'off' }),
  { title: 'この端末では受け取りません', sub: '登録されていません', warn: false, tone: 'idle' });

// ---------------------------------------------------------------- 配信状況 rows (real values only)
const fullServer = { pluginVersion: '2.0.4', paired: 3, total: 3 };
assert.deepEqual(pushDeliveryRows({ ...base, creds: { registeredAt: iso }, server: fullServer }), [
  { label: '端末', value: 'Pixel 10' },
  { label: '登録', value: '12月3日（木）8:05' },
  { label: 'サーバーのプラグイン', value: 'v2.0.4' },
  { label: '配信経路', value: 'サーバー → リレー → 端末' },
  { label: '対象', value: 'すべてのプロファイル（3）' },
]);
assert.equal(pushDeliveryRows({ ...base, creds: { registeredAt: iso }, server: fullServer, testProfileOnly: true })
  .find((r) => r.label === '対象')?.value, 'テスト用プロファイルのみ');
const partial = pushDeliveryRows({ ...base, creds: { registeredAt: iso }, server: { pluginVersion: null, paired: 2, total: 3 } });
assert.equal(partial.find((r) => r.label === 'サーバーのプラグイン')?.value, '導入済み');
assert.equal(partial.find((r) => r.label === '対象')?.value, '2 / 3 プロファイル');
// No server data: never invent a version, date or target.
const unknown = pushDeliveryRows({ ...base, phase: 'off', creds: null });
assert.equal(unknown.find((r) => r.label === '登録')?.value, '登録していません');
assert.equal(unknown.find((r) => r.label === 'サーバーのプラグイン')?.value, '確認できません');
assert.equal(unknown.find((r) => r.label === '対象')?.value, '—');
assert.equal(pushDeliveryRows({ ...base, phase: 'plugin', creds: null }).find((r) => r.label === 'サーバーのプラグイン')?.value, '見つかりません');
assert.equal(pushDeliveryRows({ ...base, phase: 'perm', creds: null }).find((r) => r.label === '登録')?.value, '許可されていません');
assert.equal(pushDeliveryRows({ ...base, phase: 'off', stopped: true, creds: null }).find((r) => r.label === '登録')?.value, '登録を消しました');
assert.equal(pushDeliveryRows({ ...base, phase: 'off', creds: { registeredAt: iso }, error: 'relay_mismatch' })
  .find((r) => r.label === '登録')?.value, '登録を確認できません');

// ---------------------------------------------------------------- server note
assert.equal(pushServerNote(null), null);
assert.equal(pushServerNote({ pluginVersion: null, paired: 2, total: 3 }), '「修復」で残りのプロファイルも設定します。\nサーバー側で固定されている設定は変わりません。');
assert.equal(pushServerNote(fullServer), 'サーバーのすべてのプロファイルに\n適用されます。');
assert.equal(pushServerNote(fullServer, true), 'テスト用プロファイルだけに適用されます。');

// ---------------------------------------------------------------- source structure of the five screens
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const files = {
  hub: read('../src/features/hub/HubHomeScreen.tsx'),
  server: read('../src/features/settings/ServerScreen.tsx'),
  row: read('../src/features/settings/ServerRow.tsx'),
  about: read('../src/features/settings/AboutScreen.tsx'),
  push: read('../src/features/notifications/PushSettingsScreen.tsx'),
};
for (const [name, source] of Object.entries(files)) {
  assert.doesNotMatch(source, /face-fill|BotFace|faceOf/, `${name}: no decorative faces`);
  assert.doesNotMatch(source, name === 'hub' ? /theme\.yellow|theme\.red/ : /theme\.yellow|theme\.red|fontStyle\('800'\)/, `${name}: warning colour / 800 only where designed`);
}
for (const key of ['server', 'about', 'push'] as const) {
  for (const part of ['PageHead', 'PageSlab']) assert.ok(files[key].includes(part), `${key}: ${part}`);
}
for (const key of ['hub', 'server', 'push'] as const) assert.ok(files[key].includes('PageSection'), `${key}: PageSection`);
// 管理 holds what 設定 held: every item once, on this one page.
for (const [label, route] of [['ロックと本人確認', 'LockSettings'], ['プッシュ通知', 'Push'], ['接続先', 'Server'], ['このアプリについて', 'About'],
  ['既定のモデル', 'ModelPicker'], ['表示するモデル', 'ModelManage'], ['AI プロバイダー', 'Providers'],
  ['パスワード・カード・住所', 'Vault'], ['外部パスワード管理', 'Managers'], ['API キー', 'ApiKeys'], ['使い方を見る', 'Intro']] as const) {
  assert.equal(files.hub.split(`label="${label}"`).length, 2, `${label}: once`);
  assert.ok(files.hub.includes(`navigate('${route}'`), route);
}
assert.match(files.hub, /lockSummary\(lock\.settings\)/);
assert.match(files.hub, /pushEnabled && !snap\.demo/);
assert.match(files.hub, /作業の画面を自動で開く/);
assert.match(files.hub, /label="テーマ"/);
assert.match(files.hub, /label="チームの表示"/);
assert.doesNotMatch(files.hub, /navigate\('Settings'|タブバー|並べ替え/);
assert.match(files.server, /接続を確認/);
assert.match(files.server, /別のサーバーを追加/);
assert.match(files.server, /beginAddConnection/);
assert.match(files.server, /SavedServersList/);
assert.doesNotMatch(files.server, /別のサーバーに接続|つなげるサーバーは 1 つ|signOutBody\(snap, true\)/);
assert.match(files.server, /serverUpdateNotice\(snap\)/);
assert.match(files.server, /versionNotice \? <Note icon="info"/);
assert.match(files.about, /オープンソースライセンス/);
assert.match(files.about, /診断情報をコピー/);
assert.match(files.about, /serverUpdateNotice\(snap\)/);
assert.match(files.about, /isNanoHermes\(snap\)/);
assert.match(files.about, /versionNotice \? <Note icon="info"/);
assert.ok(!files.about.includes('BottomSheet'));
assert.match(files.push, /syncPushPrefs/);
assert.match(files.push, /syncBotMutes/);
assert.match(files.push, /updateBotsLocal/);
assert.match(files.push, /通知する内容/);
assert.match(files.push, /配信状況/);
assert.match(files.push, /通知に内容を表示/);
assert.match(files.push, /この端末への通知を止める/);
assert.match(files.push, /通知のペアリングをすべて解除/);
assert.match(files.push, /通知するエージェント/);
assert.match(files.push, /!creds \? switchNotice/);
assert.match(files.push, /v1\.1\.2/);
assert.match(files.push, /自動でインストール/);
assert.match(files.push, /導入済みなら有効化から/);
assert.match(files.push, /onPress=\{\(\) => copy\(command\)\}/);
assert.match(files.push, /Clipboard\.setStringAsync\(command\)/, 'install must not block enable for an installed but disabled plugin');
assert.match(files.push, /hermes plugins install/);
assert.match(files.push, /hermes plugins enable/);
assert.match(files.push, /hermes gateway restart --detach/);
assert.ok(files.push.includes("operator_config: 'サーバー側の設定で固定されているプロファイルは、解除できませんでした。'"));

console.log('OK: 管理 / server / about / push logic and source structure');
