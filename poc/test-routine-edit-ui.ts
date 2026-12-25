// bun poc/test-routine-edit-ui.ts — the inline clock and natural-language schedule summary, the mock's common
// candidates, and the RoutineNew edit page structure (single MockPage paper, mock components, no always-on cron).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  composeSchedule, defaultDraft, draftFromSchedule, draftSummary, FREQS, INTERVAL_PRESETS, MONTHDAY_PRESETS,
  ONCE_PRESETS, onceTimes, scheduleLabel, REPEAT_OPTIONS, repeatOptionLabel, sameSchedule, stepHour, stepMinute, type ScheduleDraft,
} from '../src/hermes/routines/routine-format';

// ---------------------------------------------------------------- inline clock (initial 8:00, ±1h / ±5m wrap)
const fresh = defaultDraft();
assert.deepEqual([fresh.freq, fresh.hour, fresh.minute], ['daily', 8, 0]);
assert.equal(`${fresh.hour}:${String(fresh.minute).padStart(2, '0')}`, '8:00');
assert.equal(stepHour(8, 1), 9);
assert.equal(stepHour(23, 1), 0, 'hour wraps within a day');
assert.equal(stepHour(0, -1), 23);
assert.equal(stepMinute(0, -5), 55);
assert.equal(stepMinute(58, 5), 3, 'minute wraps within the hour, like the mock');
assert.equal(stepMinute(3, 5), 8);

// ---------------------------------------------------------------- natural-language summary only
const summary = (patch: Partial<ScheduleDraft>, repeat: number | null = null) => draftSummary({ ...defaultDraft(), ...patch }, repeat);
assert.equal(summary({}), '毎日 8:00 に実行します');
assert.equal(summary({ hour: 21, minute: 30 }), '毎日 21:30 に実行します');
assert.equal(summary({ freq: 'weekdays', hour: 7, minute: 5 }), '月曜〜金曜の 7:05 に実行します');
assert.equal(summary({ freq: 'weekly', weekdays: [1, 3, 5], hour: 9 }), '毎週月・水・金曜の 9:00 に実行します');
assert.equal(summary({ freq: 'monthly', monthday: 25, hour: 9 }), '毎月 25 日の 9:00 に実行します');
assert.equal(summary({ freq: 'hourly', hourlyMinute: 15 }), '毎時 15 分に実行します');
assert.equal(summary({ freq: 'interval', intervalN: 6, intervalUnit: 'h' }), '6 時間ごとに実行します');
assert.equal(summary({ freq: 'once', onceN: 30, onceUnit: 'm' }), '30 分後に 1 回だけ実行します');
assert.equal(summary({ freq: 'daily' }, 5), '毎日 8:00 に実行します（5 回まで）');
const advanced = summary({ freq: 'advanced', raw: '0 9 * * 1-5' });
assert.equal(advanced, '入力した式のとおりに実行します');
assert(!advanced.includes('0 9'), 'raw cron stays out of the natural summary');

// ---------------------------------------------------------------- mock candidates / labels
assert.deepEqual(FREQS.map((x) => x.value), ['once', 'hourly', 'daily', 'weekdays', 'weekly', 'monthly', 'interval', 'advanced']);
assert.deepEqual(FREQS.map((x) => x.label), ['1回', '毎時', '毎日', '平日', '毎週', '毎月', '間隔', '高度な式（cron）']);
assert.deepEqual(MONTHDAY_PRESETS, [1, 5, 10, 15, 20, 25, 28]);
assert.deepEqual(INTERVAL_PRESETS.map((p) => `${p.n}${p.unit}`), ['10m', '30m', '1h', '6h', '2d']);
assert.deepEqual(ONCE_PRESETS.map((p) => `${p.n}${p.unit}`), ['30m', '1h']);
const now = new Date(2026, 11, 31, 20, 59);
const [tonight, tomorrow] = onceTimes(now);
assert.equal(tonight.disabled, false);
assert.equal(onceTimes(new Date(2026, 11, 31, 21))[0].disabled, true);
assert.equal(Number(tonight.value), new Date(2026, 11, 31, 21).getTime());
const once = composeSchedule({ ...fresh, freq: 'once', onceAt: Number(tomorrow.value) });
assert.equal(once, new Date(2027, 0, 1, 9).toISOString());
assert.equal(scheduleLabel(once, null, now), '1 回 · 明日 9:00');
assert.deepEqual(REPEAT_OPTIONS, [null, 1, 5, 30]);
assert.deepEqual(REPEAT_OPTIONS.map(repeatOptionLabel), ['なし', '1回', '5回', '30回']);

// ---------------------------------------------------------------- untouched edit values round-trip
for (const s of ['0 9 * * 1,3,5', 'every 90m', '0 9 31 * *', '0 9 * * 5,1', 'every 1h', 'in 30m', '0 9 * * *']) {
  const d = draftFromSchedule(s);
  assert(sameSchedule(composeSchedule(d), s), `${s} -> ${composeSchedule(d)}`);
}

// ---------------------------------------------------------------- RoutineNew structure
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const screen = read('../src/features/routines/RoutineNewScreen.tsx');
const parts = read('../src/features/routines/edit-parts.tsx');
const format = read('../src/hermes/routines/routine-format.ts');
const hook = read('../src/features/routines/use-routine-edit.ts');

// one MockPage paper with the shared mock components (named imports from ../../components)
for (const name of ['MockPage', 'CrewPicker', 'PillRow', 'SwitchRow']) {
  assert.match(screen, new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from '\\.\\./\\.\\./components'`, 's'), `imports ${name}`);
}
assert.match(screen, /<MockPage[\s\S]*?close\b/);
assert.match(screen, /title=\{modeTitle\}/);
assert.match(screen, /scrollRef=\{scroll\}/);
assert.match(screen, /act=\{showForm \? \{ label: actionLabel, onPress: save, disabled: !canSave, busy: saving \} : null\}/);
assert.match(screen, /who=\{owner\}/);
for (const gone of ['BottomSheet', 'SHEET_TITLE', 'Choices(', '<Code']) assert.ok(!screen.includes(gone), `no ${gone}`);
assert.doesNotMatch(screen, /\bCode\b/, 'no raw schedule chip');

// mock wording and examples
for (const text of [
  "'ルーティンを編集'", "'ルーティンを作成'", '例: 朝のブリーフィング',
  '例: 今日の予定と天気を、時刻の早い順に短くまとめて', '送信先がないときは、実行履歴だけに残ります。',
  'draftSummary(draft, repeat)', 'テストモードでは書き込めません',
]) assert.ok(screen.includes(text), `screen: ${text}`);
assert.ok(format.includes("label: '高度な式（cron）'"), 'advanced label is 高度な式（cron）');
assert.match(screen, /f === 'advanced' \?[\s\S]*?<EditField[\s\S]*?accessibilityLabel="スケジュールの式"/, 'cron input only for advanced');
assert.doesNotMatch(parts, /CheckRow|InputRow|BottomSheet/);

// fixed / variable assignee via CrewPicker (no onChange is fixed)
assert.match(screen, /<CrewPicker profiles=\{owner \? \[owner\] : \[\]\} value=\{profile\} label="担当" \/>/);
assert.match(screen, /<CrewPicker profiles=\{visibleProfiles\} value=\{profile\} onChange=\{chooseProfile\} label="担当"/);
assert.ok(screen.includes('担当は編集で変えられません'));

// inline clock labels (±1 hour / ±5 minutes) and large digits
for (const label of ['1時間後に', '1時間前に', '5分後に', '5分前に']) assert.ok(parts.includes(`step('${label}'`), `clock: ${label}`);
assert.match(parts, /fontSize: 58/);
assert.match(screen, /<InlineClock /);
assert.match(screen, /<WeekdayRow /);
assert.ok(screen.includes('<PillRow label="繰り返し"'));
for (const pill of ['日付', '分', '間隔', '実行まで']) assert.ok(screen.includes(`<SchedulePills label="${pill}"`), `schedule pill: ${pill}`);
for (const pill of ['失敗時の送信先', '取りこぼした実行', 'タイムゾーン', 'モデル', '回数の上限']) assert.ok(screen.includes(`<PillRow label="${pill}"`), `advanced pill: ${pill}`);

// delivery switches and the all-off history note
assert.match(screen, /<SwitchRow key=\{c\.part\} label=\{c\.title\} description=\{c\.note\} value=\{picked\.includes\(c\.part\)\}/);
assert.ok(screen.includes('送信先がないときは、実行履歴だけに残ります。'));

// 詳細設定 follows the mock order: failure, continuity, catch-up, grace, zone, model, provider, repeat
const order = [
  '<FormLabel>失敗したときの送信先</FormLabel>',
  '<SwitchRow label="前回の結果を参照する"',
  '<FormLabel>取りこぼした実行</FormLabel>',
  '<EditField label="猶予（分）"',
  '<FormLabel>タイムゾーン</FormLabel>',
  '<FormLabel>モデル</FormLabel>',
  '<EditField label="プロバイダー"',
  '<FormLabel>回数の上限</FormLabel>',
];
let last = -1;
for (const marker of order) {
  const at = screen.indexOf(marker);
  assert.ok(at > last, `advanced order: ${marker}`);
  last = at;
}

// existing save failures, HTTP/test limits, and edit / duplicate safety stay
for (const text of [
  'saveFailureText', 'partialCreateText', 'updateRoutine', 'duplicateRoutine', 'createRoutineAdvanced',
  'keepInternalDelivery', 'copyBlock', 'contextFrom', 'stale', 'stale === \'gone\'', '再読込',
  '停止した状態で保存します', 'HTTP 接続', 'テストモードでは書き込めません',
  'ほかの場所で変更されています', 'このルーティンは見つかりません',
]) assert.ok(screen.includes(text), `safety: ${text}`);
for (const text of [
  'cron.changed', 'sameSettings', 'RoutineGone', 'duplicateId', 'fetchDeliveryTargets', 'HttpRequired', 'setStale',
]) assert.ok(hook.includes(text), `edit hook: ${text}`);

console.log('routine edit ui: inline clock, natural summary, mock layout, edit safety: ok');
