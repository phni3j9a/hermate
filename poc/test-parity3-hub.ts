// bun poc/test-parity3-hub.ts — Parity 3 mock-A structure checks for API keys, push, about and the
// inbox tray: one paper page per screen, a big heading, fixed bottom actions where designed, the secret/auth
// gates kept, and the off-device answer explanation inside the waiting cards.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const apiKeys = read('../src/features/settings/ApiKeysScreen.tsx');
const about = read('../src/features/settings/AboutScreen.tsx');
const push = read('../src/features/notifications/PushSettingsScreen.tsx');
const tray = read('../src/features/notifications/InboxTray.tsx');

// API keys: the add action moved from the top-right circle to the fixed bottom pill; the sheet and guards remain.
assert.match(apiKeys, /<MockPage/);
assert.match(apiKeys, /title="API キー"/);
assert.match(apiKeys, /subtitle="スキルとツールが使う環境変数"/);
assert.match(apiKeys, /label: 'APIキーを追加'/);
assert.doesNotMatch(apiKeys, /HeaderCircleButton|ScreenHeader/);
assert.match(apiKeys, /KeyboardSheet/);
assert.match(apiKeys, /HTTP_WRITES_GUARDED/);
assert.match(apiKeys, /TEST_PROFILE_ONLY/);

// Push: one concise status card, simple delivery rows, and the target fold with shared SwitchRows.
assert.doesNotMatch(push, /stateTile|PHASE_ICON/);
assert.match(push, /pushStatusView/);
assert.match(push, /pushDeliveryRows/);
assert.match(push, /通知する内容/);
assert.match(push, /配信状況/);
assert.match(push, /SwitchRow/);
assert.match(push, /通知するエージェント/);
assert.match(push, /この端末への通知を止める/);
assert.match(push, /通知のペアリングをすべて解除/);
assert.match(push, /!creds \? switchNotice/);
assert.match(push, /phase === 'perm' \?/);
assert.match(push, /phase === 'plugin' \?/);

// About: the mock card, notes and licence fold keep every real licence.
assert.match(about, /PageHead/);
assert.match(about, /PageSlab/);
assert.match(about, /接続して使う/);
assert.match(about, /バージョン、端末の機種と OS が入ります。/);
assert.match(about, /会話の内容やパスワードは入りません/);
assert.match(about, /オープンソースライセンス/);
assert.match(about, /LICENSES\.length/);
assert.ok(!about.includes('BottomSheet'), 'About stays a single page');

// Inbox tray: a sheet over the screen (no page of its own), 対応待ち above 新着 and 以前の結果 without filters, a held
// button for every permission after the device check, and where a value the app never takes has to be entered.
assert.doesNotMatch(tray, /MockPage|ScreenHeader|HeaderBack|PillRow/);
for (const text of ['対応待ち', '新着', '以前の結果', '連携の確認']) assert.ok(tray.includes(text), text);
assert.match(tray, /ApprovalBody/);
assert.match(tray, /useStepUp|authorize/);
assert.match(tray, /ターミナル/);

console.log('OK: Parity 3 mock-A structure (API keys / push / about / inbox tray)');
