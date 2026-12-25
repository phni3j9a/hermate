// bun poc/test-parity3-hub.ts — Parity 3 mock-A structure checks for the hub editors, API keys, push,
// about and the Inbox: one paper page per screen, a big heading, fixed bottom actions where designed,
// the secret/auth gates kept, and the off-device answer explanation inside the Inbox cards.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const hubReorder = read('../src/features/hub/HubReorderScreen.tsx');
const tabEditor = read('../src/features/hub/TabBarEditorScreen.tsx');
const apiKeys = read('../src/features/settings/ApiKeysScreen.tsx');
const about = read('../src/features/settings/AboutScreen.tsx');
const push = read('../src/features/notifications/PushSettingsScreen.tsx');
const inbox = read('../src/features/notifications/InboxScreen.tsx');

// Hub reorder and tab editor: MockPage, one paper slab, big heading + description, fixed bottom 完了.
for (const [name, src] of [['HubReorder', hubReorder], ['TabBarEditor', tabEditor]] as const) {
  assert.match(src, /<UI\.MockPage/, `${name}: MockPage`);
  assert.match(src, /act=\{\{ label: '完了'/, `${name}: fixed 完了`);
  assert.doesNotMatch(src, /ScreenHeader|HeaderBack/, `${name}: old header removed`);
}
assert.match(hubReorder, /title="並べ替え"/);
assert.match(hubReorder, /subtitle="管理のセクションの並びを変えられます"/);
assert.match(hubReorder, /タブバーを編集/);
assert.match(hubReorder, /初期設定に戻す/);
assert.match(hubReorder, /配置を戻しますか？/);
assert.match(tabEditor, /title="タブバー"/);
assert.match(tabEditor, /subtitle="よく使う画面を4つまで表示できます"/);
assert.match(tabEditor, /追加できる画面/);
assert.match(tabEditor, /入れ替えるタブを選択/);
assert.match(tabEditor, /管理」と「依頼」は、常に右側に表示されます/);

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

// Inbox: MockPage big heading, filters in the paper slab via PillRow (Chip counts), and the off-device
// answer explanation placed inside the waiting card itself.
assert.match(inbox, /title="受信トレイ"/);
assert.match(inbox, /<MockPage/);
assert.match(inbox, /PillRow accessibilityLabel="絞り込み"/);
assert.match(inbox, /<Chip /);
assert.doesNotMatch(inbox, /ScreenHeader|HeaderBack/);
assert.match(inbox, /保管庫の入力は会話の専用シートで、それ以外はサーバーのターミナルで行ってください。/);
assert.match(inbox, /パスワードや秘密の値は、チャット欄に入力しないでください。/);
assert.match(inbox, /dockExtra/);

console.log('OK: Parity 3 mock-A structure (hub editors / API keys / push / about / inbox)');
