// bun poc/test-routines-inbox.ts — pure logic of Routines & Inbox (Phase 1D) against fakes; no network.
import assert from 'node:assert/strict';
import {
  composeSchedule, defaultDraft, deliverLabel, deliverShort, deliverValue, draftSummary, durationLabel, groupRuns,
  lastResult, nextWhen, normalizeRuns, parseDeliver, parseRepeat, parseRoutineName, repeatLabel, routineName,
  runWhen, scheduleLabel, shortWhen, type ScheduleDraft,
} from '../src/hermes/routines/routine-format';
import {
  accountKey, createRoutine, CronRefused, fetchRoutines, fetchRunOutput, fetchRuns, removeRoutine, routineScope, RunsUnavailable,
  setRoutineEnabled, toRoutine, type RoutineClient,
} from '../src/hermes/routines/routines-api';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../src/hermes/transport/client';
import { answerApproval, fetchApprovals, fetchInbox, inboxProfiles, setInboxRead } from '../src/features/notifications/inbox-api';
import {
  approvalKey, approvalWhere, findApproval, inboxAnswerBlocked, inboxFilterOptions, inboxView, needsAttention,
  otherWaitingSessions, overlayWrites, sameApproval, setReadLocal, toEntries, unreadCount, unreadIds, unreadText,
} from '../src/features/notifications/inbox-model';

// The mocks' "today": Wednesday 2026-12-09, noon local time.
const now = new Date(2026, 11, 9, 12, 0);
const at = (d: number, h: number, m = 0, month = 11, y = 2026) => new Date(y, month, d, h, m).getTime();

// ---------------------------------------------------------------- [bot:<profile>]
assert.equal(routineName('hermate-test', '  朝のブリーフィング '), '[bot:hermate-test] 朝のブリーフィング');
assert.deepEqual(parseRoutineName('[bot:Haru_2] 週次レビュー'), { bot: 'haru_2', title: '週次レビュー' });
assert.deepEqual(parseRoutineName('[bot:haru]週次'), { bot: 'haru', title: '週次' });
assert.deepEqual(parseRoutineName('バックアップ'), { bot: null, title: 'バックアップ' });
assert.deepEqual(parseRoutineName('[bot:-bad] x'), { bot: null, title: '[bot:-bad] x' });
assert.deepEqual(parseRoutineName('[bot:haru] '), { bot: 'haru', title: '名前のないルーティン' });
assert.equal(parseRoutineName(routineName('hermate-test', 'a')).bot, 'hermate-test');

// ---------------------------------------------------------------- schedules (all modes)
const draft = (patch: Partial<ScheduleDraft>): ScheduleDraft => ({ ...defaultDraft(), hour: 21, minute: 30, ...patch });
const cases: [Partial<ScheduleDraft>, string, string][] = [
  [{ freq: 'once' }, 'in 1h', '1 時間後に 1 回だけ実行します'],
  [{ freq: 'once', onceN: 30, onceUnit: 'm' }, 'in 30m', '30 分後に 1 回だけ実行します'],
  [{ freq: 'once', onceN: 2, onceUnit: 'h' }, 'in 2h', '2 時間後に 1 回だけ実行します'],
  [{ freq: 'hourly' }, 'every 1h', '1 時間ごとに実行します'],
  [{ freq: 'daily' }, '30 21 * * *', '毎日 21:30 に実行します'],
  [{ freq: 'weekdays' }, '30 21 * * 1-5', '月曜〜金曜の 21:30 に実行します'],
  [{ freq: 'weekly', weekdays: [5] }, '30 21 * * 5', '毎週金曜の 21:30 に実行します'],
  [{ freq: 'weekly', weekdays: [0, 5, 1, 5] }, '30 21 * * 0,1,5', '毎週月・金・日曜の 21:30 に実行します'],
  [{ freq: 'weekly', weekdays: [] }, '30 21 * * 1', '毎週月曜の 21:30 に実行します'],
  [{ freq: 'monthly', monthday: 25 }, '30 21 25 * *', '毎月 25 日の 21:30 に実行します'],
  [{ freq: 'monthly', monthday: 31 }, '30 21 31 * *', '毎月 31 日の 21:30 に実行します（その日がない月は休み）'],
  [{ freq: 'interval' }, 'every 30m', '30 分ごとに実行します'],
  [{ freq: 'interval', intervalN: 2, intervalUnit: 'h' }, 'every 2h', '2 時間ごとに実行します'],
  [{ freq: 'interval', intervalN: 45, intervalUnit: 'm' }, 'every 45m', '45 分ごとに実行します'],
  [{ freq: 'advanced', raw: '  0 9 * * 1  ' }, '0 9 * * 1', '入力した式のとおりに実行します'],
  [{ freq: 'daily', hour: 7, minute: 5 }, '5 7 * * *', '毎日 7:05 に実行します'],
  [{ freq: 'daily', hour: 99, minute: -3 }, '0 23 * * *', '毎日 23:00 に実行します'],
];
for (const [patch, schedule, summary] of cases) {
  assert.equal(composeSchedule(draft(patch)), schedule, JSON.stringify(patch));
  assert.equal(draftSummary(draft(patch)), summary, JSON.stringify(patch));
}
assert.equal(draftSummary(draft({ freq: 'daily' }), 10), '毎日 21:30 に実行します（10 回まで）');
assert.equal(draftSummary(draft({ freq: 'once' }), 10), '1 時間後に 1 回だけ実行します', 'no limit on a one-off');
assert.equal(draftSummary(draft({ freq: 'advanced' }), 3), '入力した式のとおりに実行します');

// labels of existing jobs (what the server keeps as schedule_display / expr)
const labels: [string, string][] = [
  ['0 7 * * *', '毎日 7:00'],
  ['0 17 * * 5', '毎週 金曜 17:00'],
  ['0 9 * * 1,3,0', '毎週 月・水・日曜 9:00'],
  ['0 9 25 * *', '毎月 25 日 9:00'],
  ['30 8 * * 1-5', '平日 8:30'],
  ['15 * * * *', '毎時 15 分'],
  ['every 120m', '2 時間ごと'],
  ['every 60m', '毎時'],
  ['every 1440m', '毎日'],
  ['every 2880m', '2 日ごと'],
  ['every 45m', '45 分ごと'],
  ['30m', '30 分ごと'],
  ['once in 30m', '1 回 · 30 分後'],
  ['once at 2026-12-10 09:00', '1 回 · 12/10 9:00'],
  ['*/5 * * * *', '*/5 * * * *'],
  ['every monday 9am', 'every monday 9am'],
  ['', '—'],
];
for (const [s, label] of labels) assert.equal(scheduleLabel(s, null, now), label, s);
assert.equal(scheduleLabel('once in 30m', at(9, 12, 30), now), '1 回 · 今日 12:30');

// ---------------------------------------------------------------- dates
assert.equal(runWhen(at(9, 7), now), '今日 7:00');
assert.equal(runWhen(at(8, 7), now), '昨日 7:00');
assert.equal(runWhen(at(7, 7), now), '12/7 (月) 7:00');
assert.equal(runWhen(at(31, 7, 0, 11, 2025), now), '2025/12/31 (水) 7:00');
assert.equal(nextWhen(at(10, 7), now), '明日 7:00');
assert.equal(nextWhen(at(11, 17), now), '金曜 17:00');
assert.equal(nextWhen(at(25, 9), now), '12/25 9:00');
assert.equal(shortWhen(at(9, 7), now), '7:00');
assert.equal(shortWhen(at(8, 7), now), '昨日');
assert.equal(shortWhen(at(4, 17), now), '金曜');
assert.equal(shortWhen(at(1, 17), now), '12/1');

// ---------------------------------------------------------------- repeat
assert.deepEqual(parseRepeat({ times: null, completed: 0 }), { times: null, completed: 0 });
assert.deepEqual(parseRepeat('forever'), { times: null, completed: 0 });
assert.deepEqual(parseRepeat('once'), { times: 1, completed: 0 });
assert.deepEqual(parseRepeat('3/10'), { times: 10, completed: 3 });
assert.deepEqual(parseRepeat('10 times'), { times: 10, completed: 0 });
assert.equal(parseRepeat('?'), null);
assert.equal(repeatLabel(parseRepeat('forever')), 'なし');
assert.equal(repeatLabel(parseRepeat('10 times')), '10 回まで');
assert.equal(repeatLabel(parseRepeat({ times: 10, completed: 3 })), '3 / 10 回');

// ---------------------------------------------------------------- delivery
assert.equal(deliverValue('bot-chat'), 'bot-chat');
assert.equal(deliverValue('inbox'), 'inbox');
assert.equal(deliverValue('both'), 'bot-chat,inbox');
assert.deepEqual(parseDeliver('bot-chat:haru, INBOX'), { chats: ['haru'], inbox: true, other: false });
assert.deepEqual(parseDeliver('bot-chat'), { chats: [null], inbox: false, other: false });
assert.deepEqual(parseDeliver('bot-chat:ren,bot-chat:mina,bot-chat,bot-chat:ren'), { chats: ['ren', 'mina', null], inbox: false, other: false });
assert.deepEqual(parseDeliver('local'), { chats: [], inbox: false, other: false });
assert.deepEqual(parseDeliver('telegram:123'), { chats: [], inbox: false, other: true });
assert.equal(deliverLabel('bot-chat', 'コハル'), 'コハルのチャット');
assert.equal(deliverLabel('inbox', 'コハル'), '受信トレイ');
assert.equal(deliverLabel('bot-chat,inbox', 'コハル'), 'コハルのチャットと受信トレイ');
assert.equal(deliverLabel('bot-chat:ren', 'コハル', (p) => (p === 'ren' ? 'レン' : p)), 'レンのチャット', 'a named target is that Bot\'s chat');
assert.equal(deliverLabel('bot-chat:ren,bot-chat:mina,inbox', 'コハル', (p) => (p === 'ren' ? 'レン' : p)), 'レン・minaのチャットと受信トレイ', 'every chat target is named');
assert.equal(deliverLabel('bot-chat,bot-chat:haru', 'コハル', () => 'コハル'), 'コハルのチャット', 'the same Bot once');
assert.equal(deliverLabel('local', 'コハル'), '実行履歴のみ');
assert.equal(deliverLabel(null, 'コハル'), '実行履歴のみ');
assert.equal(deliverShort('bot-chat'), 'チャットに届く');
assert.equal(deliverShort('bot-chat,inbox'), 'チャットと受信トレイに届く');
assert.equal(deliverShort('local'), '履歴のみ');

// ---------------------------------------------------------------- results and runs
assert.equal(lastResult('ok', 1), 'ok');
assert.equal(lastResult('delivery_failed', 1), 'half');
assert.equal(lastResult('error', 1), 'error');
assert.equal(lastResult('blocked_config', 1), 'error');
assert.equal(lastResult(null, null), 'none');
assert.equal(lastResult(null, 1), 'ok');

const sec = (ms: number) => ms / 1000;
const runsRaw = {
  runs: [
    { id: 'local-7', source: 'cron', started_at: sec(at(3, 7)), ended_at: sec(at(3, 7) + 36_000), title: 'Routine', preview: '…' },
    { id: 'local-1', source: 'cron', started_at: sec(at(9, 7)), ended_at: sec(at(9, 7) + 42_000), title: 'Routine', preview: ' おはよう ' },
    { id: 'local-0', source: 'cron', started_at: sec(at(9, 11, 59)), ended_at: null, is_active: true, scheduler_owned: true, title: 'Routine' },
    // recent activity but no scheduler holds it: the run died, it is no success and not running either
    { id: 'local-dead', source: 'cron', started_at: sec(at(8, 23)), ended_at: null, is_active: true, scheduler_owned: false },
    { id: 'cron_output:j:exec:2', source: 'cron_output', started_at: sec(at(5, 7)), ended_at: sec(at(5, 7)), title: 'FAILED · provider busy', preview: 'provider busy' },
    { id: 'local-3', source: 'cron', started_at: sec(at(7, 7)), ended_at: sec(at(7, 7) + 3_725_000), title: 'CANCELLED · Routine', end_reason: 'user' },
    { id: 'local-old', source: 'cron', started_at: sec(at(20, 7, 0, 10)), ended_at: sec(at(20, 7, 0, 10) + 90_000), end_reason: 'error' },
    { nope: true },
  ],
};
const runs = normalizeRuns(runsRaw, { lastStatus: 'delivery_failed' });
assert.deepEqual(runs.map((r) => [r.id, r.status]), [
  ['local-0', 'running'],
  ['local-1', 'half'], // the newest finished run carries the job's delivery_failed
  ['local-dead', 'error'],
  ['local-3', 'error'],
  ['cron_output:j:exec:2', 'error'],
  ['local-7', 'ok'],
  ['local-old', 'error'],
]);
assert.equal(runs[1].preview, 'おはよう');
assert.equal(runs[1].sessionId, 'local-1');
assert.equal(runs[4].sessionId, null, 'a script-only output has no transcript');
assert.equal(runs[4].reason, 'provider busy');
assert.equal(normalizeRuns(runsRaw, { lastStatus: 'ok' })[1].status, 'ok');
assert.equal(normalizeRuns(runsRaw.runs)[1].status, 'ok', 'a bare array works too');
assert.deepEqual(normalizeRuns(null), []);
assert.equal(durationLabel(runs[1]), '42 秒');
assert.equal(durationLabel(runs[0]), '—');
assert.equal(durationLabel(runs[3]), '1 時間 2 分');
assert.equal(durationLabel({ startedAt: 0, endedAt: 192_000 }), '3 分 12 秒');
assert.equal(durationLabel({ startedAt: 0, endedAt: 120_000 }), '2 分');
assert.equal(durationLabel(runs[4]), '—');

// weeks start on Monday: Mon 12/7 is this week, Sun 12/6 is last week (D-RoutineRuns)
const groups = groupRuns(runs, now);
assert.deepEqual(groups.map((g) => [g.name, g.runs.map((r) => r.id)]), [
  ['今週', ['local-0', 'local-1', 'local-dead', 'local-3']],
  ['先週', ['cron_output:j:exec:2', 'local-7']],
  ['それ以前', ['local-old']],
]);
assert.deepEqual(groupRuns([{ startedAt: at(6, 23, 59) }, { startedAt: at(7, 0, 0) }], now).map((g) => g.name), ['今週', '先週']);
assert.deepEqual(groupRuns([], now), []);

// ---------------------------------------------------------------- the API over a fake client
type Call = [string, string, Record<string, unknown> | undefined];
function fake(opts: { devAttach?: boolean; guard?: boolean; http?: (path: string) => unknown; rpc?: (m: string, p: Record<string, unknown>) => unknown } = {}) {
  const calls: Call[] = [];
  const client = {
    getSnapshot: () => ({ devAttach: !!opts.devAttach }),
    requestJson: async (path: string) => {
      calls.push(['http', path, undefined]);
      if (!opts.http) throw Error('No HTTP session');
      return opts.http(path);
    },
    readRpc: async (m: string, p?: Record<string, unknown>) => {
      calls.push(['read', m, p]);
      return opts.rpc?.(m, p ?? {});
    },
    writeRpc: async (m: string, p: Record<string, unknown> = {}) => {
      calls.push(['write', m, p]);
      // optional guard check (mirrors HermesClient with testProfileOnly: true)
      if ((opts.guard ?? TEST_PROFILE_ONLY) && 'profile' in p && p.profile !== TEST_PROFILE) throw Error('Test authority required');
      return opts.rpc?.(m, p);
    },
  } as unknown as RoutineClient;
  return { client, calls };
}

assert.equal(TEST_PROFILE_ONLY, false, 'production profiles are unlocked by default');
assert.equal(routineScope('haru'), 'haru');
assert.equal(routineScope(undefined), undefined);
// caches are per gateway and account (dev-attach: per gateway instance), since the scope is the same everywhere
const acct = (o: Partial<Parameters<typeof accountKey>[0]>) => accountKey({ origin: null, username: null, devAttach: false, runtime: null, ...o });
assert.notEqual(acct({ origin: 'https://a.test', username: 'u' }), acct({ origin: 'https://b.test', username: 'u' }));
assert.notEqual(acct({ origin: 'https://a.test', username: 'u' }), acct({ origin: 'https://a.test', username: 'v' }));
assert.notEqual(acct({ devAttach: true, runtime: { instance_id: 'x' } as never }), acct({ devAttach: true, runtime: { instance_id: 'y' } as never }));

const httpJob = {
  id: 'abc123', name: '[bot:hermate-test] 朝のブリーフィング', prompt: '今日の予定を。', profile: 'hermate-test',
  schedule: { kind: 'cron', expr: '0 7 * * *', display: '0 7 * * *' }, schedule_display: '0 7 * * *',
  repeat: { times: null, completed: 0 }, enabled: true, state: 'scheduled', next_run_at: '2026-12-10T07:00:00+09:00',
  last_run_at: '2026-12-09T07:00:00+09:00', last_status: 'ok', deliver: 'bot-chat,inbox', context_from: ['self'],
};
{
  const { client, calls } = fake({ http: () => [httpJob, { name: 'no id' }] });
  const list = await fetchRoutines(client, TEST_PROFILE);
  assert.deepEqual(calls, [['http', '/api/cron/jobs?profile=hermate-test', undefined]]);
  assert.equal(list.length, 1);
  const r = list[0];
  assert.equal(r.id, 'abc123');
  assert.equal(r.title, '朝のブリーフィング');
  assert.equal(r.bot, 'hermate-test');
  assert.equal(r.profile, 'hermate-test');
  assert.equal(r.schedule, '0 7 * * *');
  assert.equal(r.enabled, true);
  assert.equal(r.continuity, true);
  assert.equal(r.nextRunAt, Date.parse('2026-12-10T07:00:00+09:00'));
  assert.equal(r.deliver, 'bot-chat,inbox');
  assert.deepEqual(r.repeat, { times: null, completed: 0 });
}
assert.equal(toRoutine({ id: 'i', schedule: { kind: 'interval', minutes: 120, display: 'every 120m' } })?.schedule, 'every 120m');
assert.equal(toRoutine({ id: 'o', schedule: { kind: 'once', run_at: '2026-12-10T09:00:00+09:00', display: 'once in 30m' } })?.runAt,
  Date.parse('2026-12-10T09:00:00+09:00'));
assert.equal(toRoutine({ id: 'p', state: 'paused' })?.enabled, false);
assert.equal(toRoutine({ id: 'q', enabled: false })?.enabled, false);
{
  // dev-attach: no HTTP session → cron.manage list on the test profile, tagged rows only when unscoped
  const rows = [
    { job_id: 'j1', name: '[bot:hermate-test] a', schedule: 'every 120m', repeat: '3/10', prompt_preview: 'p', continuity: true },
    { job_id: 'j2', name: '[bot:haru] b', schedule: '0 9 * * *' },
  ];
  const { client, calls } = fake({ devAttach: true, rpc: () => ({ jobs: rows }) });
  const list = await fetchRoutines(client, TEST_PROFILE);
  assert.deepEqual(calls, [['write', 'cron.manage', { action: 'list', include_disabled: true, profile: 'hermate-test' }]]);
  assert.deepEqual(list.map((r) => r.id), ['j1'], 'an unscoped answer keeps only the scope\'s tagged jobs');
  assert.deepEqual(list[0].repeat, { times: 10, completed: 3 });
  assert.equal(list[0].prompt, 'p');
  assert.equal(list[0].continuity, true);
  const scoped = fake({ devAttach: true, rpc: () => ({ jobs: rows, scoped: 'hermate-test' }) });
  assert.equal((await fetchRoutines(scoped.client, TEST_PROFILE)).length, 2);
  // an HTTP session that turns out missing falls back too
  const gone = fake({ rpc: () => ({ jobs: rows, scoped: 'hermate-test' }) });
  assert.equal((await fetchRoutines(gone.client, TEST_PROFILE)).length, 2);
  assert.deepEqual(gone.calls.map((c) => c[1]), ['/api/cron/jobs?profile=hermate-test', 'cron.manage']);
  await assert.rejects(fetchRoutines(fake({ devAttach: true, rpc: () => ({ error: 'boom' }) }).client, TEST_PROFILE), /boom/);
}
{
  const { client, calls } = fake({ rpc: () => ({ success: true }) });
  await createRoutine(client, {
    profile: TEST_PROFILE, title: ' 夜のふりかえり ', prompt: ' 3 行で。 ', schedule: '30 21 * * *', repeat: 10, deliver: 'bot-chat,inbox', continuity: true,
  });
  await createRoutine(client, { profile: TEST_PROFILE, title: 'x', prompt: 'y', schedule: 'in 30m', repeat: null, deliver: 'inbox', continuity: false });
  const routine = toRoutine(httpJob)!;
  await setRoutineEnabled(client, routine, false);
  await setRoutineEnabled(client, routine, true);
  await removeRoutine(client, routine);
  assert.deepEqual(calls.map((c) => c[2]), [
    { action: 'add', name: '[bot:hermate-test] 夜のふりかえり', schedule: '30 21 * * *', prompt: '3 行で。', repeat: 10, continuity: true, deliver: 'bot-chat,inbox', profile: 'hermate-test' },
    { action: 'add', name: '[bot:hermate-test] x', schedule: 'in 30m', prompt: 'y', deliver: 'inbox', profile: 'hermate-test' },
    // cron.manage names the job in `name` (methods_tools.py: jid = params.get("name"))
    { action: 'pause', name: 'abc123', profile: 'hermate-test' },
    { action: 'resume', name: 'abc123', profile: 'hermate-test' },
    { action: 'remove', name: 'abc123', profile: 'hermate-test' },
  ]);
  // when guarded, a job of another profile is never written; unlocked production allows it
  await assert.rejects(removeRoutine(fake({ guard: true }).client, { ...routine, profile: 'haru' }), /Test authority required/);
  await removeRoutine(client, { ...routine, profile: 'haru' });
  await assert.rejects(createRoutine(fake({ rpc: () => ({ success: false, error: 'bad schedule' }) }).client,
    { profile: TEST_PROFILE, title: 'x', prompt: 'y', schedule: '?', repeat: null, deliver: 'inbox', continuity: false }),
    (e) => e instanceof CronRefused && e.message === 'bad schedule', 'the cron tool\'s own refusal is told apart');
}
{
  const { client, calls } = fake({ http: () => runsRaw, rpc: () => ({ rows: [
    { role: 'assistant', text: '古い', row_id: 3 }, { role: 'user', text: '指示', row_id: 4 },
    { role: 'assistant', text: ' 新しい結果 ', row_id: 5 }, { role: 'assistant', text: '  ', row_id: 6 },
  ] }) });
  assert.equal(await fetchRuns(client, 'a b', TEST_PROFILE), runsRaw);
  assert.equal(await fetchRunOutput(client, 'local-1', TEST_PROFILE), '新しい結果');
  assert.deepEqual(calls, [
    ['http', '/api/cron/jobs/a%20b/runs?profile=hermate-test&limit=30', undefined],
    ['read', 'session.transcript', { session_id: 'local-1', order: 'latest', limit: 20, profile: 'hermate-test' }],
  ]);
  await assert.rejects(fetchRuns(fake({ devAttach: true }).client, 'a', TEST_PROFILE), RunsUnavailable);
  await assert.rejects(fetchRuns(fake({}).client, 'a', TEST_PROFILE), RunsUnavailable);
}

// ---------------------------------------------------------------- Inbox state
const items = toEntries(TEST_PROFILE, [
  { session_id: 's1', job_id: 'j1', job_name: '[bot:hermate-test] 朝のブリーフィング', delivered_at: sec(at(9, 7)), preview: 'おはよう', unread: true, running: false },
  { session_id: 's2', job_id: 'j2', job_name: '[bot:hermate-test] 定期テスト', delivered_at: sec(at(9, 11)), preview: '実行中', unread: false, running: true },
  { session_id: 's3', job_id: 'j3', job_name: '週次', delivered_at: sec(at(4, 17)), preview: '下書き', unread: true, running: false },
  { session_id: 's4', job_id: 'j4', job_name: '', delivered_at: sec(at(3, 3)), preview: '完了', unread: false, running: false },
]);
assert.equal(items[0].title, '朝のブリーフィング');
assert.equal(items[0].bot, 'hermate-test');
assert.equal(items[3].title, 'j4', 'falls back to the job id');
assert.equal(unreadCount(items), 2);
assert.equal(unreadText(items), '未読 2 件');
const card = { sessionId: 's2', profile: TEST_PROFILE, requestId: 'r1', command: 'rm -rf build', description: 'delete', choices: ['once', 'deny'], routine: true, bot: 'hermate-test', title: '定期テスト', since: 0 };
assert.equal(approvalWhere(card, 'テスト'), 'ルーティン「定期テスト」の途中で止まっています');
assert.equal(approvalWhere({ routine: false, title: 'チャット' }, 'コハル'), 'コハルのチャットで止まっています');
assert.equal(approvalWhere({ routine: false, title: '旅行の計画' }, 'コハル'), 'チャット「旅行の計画」で止まっています');
assert.deepEqual(inboxView('all', items, [card]), { waiting: [card], results: items, nothing: null });
assert.deepEqual(inboxView('unread', items, [card]), { waiting: [], results: [items[0], items[2]], nothing: null });
assert.deepEqual(inboxView('waiting', items, [card]), { waiting: [card], results: [], nothing: null });
assert.equal(inboxView('waiting', items, []).nothing, '対応待ちはありません');
assert.equal(inboxView('waiting', items, [], 1).nothing, null, 'a Bot question also fills 対応待ち');
assert.deepEqual(inboxFilterOptions(items, [card], 1), [
  { value: 'all', label: 'すべて' },
  { value: 'waiting', label: '対応待ち', count: 2 },
  { value: 'unread', label: '未読', count: 2 },
]);
assert.deepEqual(inboxFilterOptions([], [], 0).map((f) => f.count), [undefined, 0, 0]);
const cardKey = approvalKey(card);
assert.equal(approvalKey({ ...card, requestId: 'r2' }) === cardKey, false, 'a request id separates cards');
assert.equal(approvalKey({ ...card, profile: 'other' }), `other\0s2\0r1`);
assert.equal(sameApproval(card, { ...card }), true);
assert.equal(sameApproval({ ...card, generation: 1 }, { ...card, generation: 1 }), true);
assert.equal(sameApproval({ ...card, generation: 1 }, { ...card, generation: 2 }), false, 'a refreshed generation is another prompt');
assert.equal(findApproval([{ ...card, requestId: 'r2' }, card], { ...card }), card);
assert.equal(findApproval([card], { ...card, sessionId: 'other' }), undefined);
assert.equal(findApproval([card], { ...card, command: 'different command' }), undefined);
const waiting = ['s1', 's2', 's3', 's4'].map(id => ({ id, profile: TEST_PROFILE }));
assert.deepEqual(otherWaitingSessions(waiting, [waiting[0]], [card], s => s.id === 's3'), [waiting[3]]);
// Answers are refused in test mode (the read-only guard) and when the connection is gone.
assert.equal(inboxAnswerBlocked(true, true), 'テストモードでは回答できません');
assert.equal(inboxAnswerBlocked(true, false), 'テストモードでは回答できません');
assert.equal(inboxAnswerBlocked(false, false), '回答できませんでした。接続を確かめてください。');
assert.equal(inboxAnswerBlocked(false, true), null);
assert.equal(needsAttention(items, []), true);
assert.equal(needsAttention(setReadLocal(items, unreadIds(items), true), []), false);
assert.equal(needsAttention(setReadLocal(items, unreadIds(items), true), [card]), true);

// mark one read, then everything: the filters and counts follow
const one = setReadLocal(items, ['s1'], true);
assert.equal(unreadCount(one), 1);
assert.deepEqual(inboxView('unread', one, []).results.map((i) => i.session_id), ['s3']);
assert.deepEqual(unreadIds(one), ['s3']);
const all = setReadLocal(one, unreadIds(one), true);
assert.equal(unreadCount(all), 0);
assert.equal(unreadText(all), 'すべて既読');
assert.equal(inboxView('unread', all, []).nothing, '未読はありません');
assert.equal(setReadLocal(all, ['s1'], true)[0], all[0], 'no change keeps the row');
assert.equal(unreadCount(setReadLocal(all, ['s4'], false)), 1, 'marking unread works too');

// a list that lands mid-write keeps this client's value until the server agrees
const pending = new Map([['s1', true]]);
const stale = overlayWrites(items, pending);
assert.equal(stale[0].unread, false);
assert.equal(pending.size, 1, 'still unconfirmed');
const confirmed = overlayWrites(one, pending);
assert.equal(confirmed[0].unread, false);
assert.equal(pending.size, 0, 'confirmed writes are dropped');

// ---------------------------------------------------------------- Inbox API over a fake client
assert.deepEqual(inboxProfiles('haru', ['a', 'b']), ['haru']);
assert.deepEqual(inboxProfiles(undefined, ['a', 'b']), ['a', 'b']);
{
  const { client, calls } = fake({ rpc: (m, p) => {
    if (m === 'inbox.list') return { items: [items[2], items[0]].map(({ profile: _, bot: __, title: ___, ...raw }) => raw), unread_count: 2 };
    if (m === 'session.active_list') return { sessions: [
      { id: 's2', source: 'cron', status: 'waiting', title: '', started_at: sec(at(9, 9, 12)) },
      { id: 's9', source: 'cron', status: 'waiting', title: '[bot:hermate-test] 月初の振込メモ', started_at: sec(at(9, 9, 0)) },
      { id: 's5', source: 'cron', status: 'working', title: '' },
      { id: 's6', source: 'gui', status: 'waiting', title: 'Bot Chat' },
      { id: 's7', source: 'gui', status: 'waiting', title: '旅行の計画' },
      { id: 's8', source: 'gui', status: 'idle', title: '' },
    ] };
    if (m === 'approval.pending' && p.session_id === 's9') return { approvals: [{ request_id: 'r9', command: 'send', description: 'mail' }] };
    if (m === 'approval.pending') return { approvals: [{ request_id: 'r1', command: 'rm -rf build', description: 'delete', choices: ['once', 'deny', 'session'] }, { command: 'no id' }] };
    if (m === 'inbox.read') return { session_id: p.session_id, unread: !p.read };
    if (m === 'session.resume') return { session_id: 's2', subscription_id: 'sub', prompts: [{ kind: 'approval', prompt_id: 'r1', execution_generation: 4, choices: ['once', 'deny'] }] };
    if (m === 'approval.respond') return { status: 'resolved', prompt_id: p.prompt_id };
    return {};
  } });
  const list = await fetchInbox(client, inboxProfiles(TEST_PROFILE, []));
  assert.deepEqual(list.map((i) => i.session_id), ['s1', 's3'], 'newest first');
  assert.equal(list[0].profile, TEST_PROFILE);
  await setInboxRead(client, list[0], true);
  const cards = await fetchApprovals(client, inboxProfiles(TEST_PROFILE, []), items, 1234);
  // waiting sessions of the profile, chats and routine runs alike (an Inbox entry exists only once a run ended)
  assert.deepEqual(cards.map((c) => [c.sessionId, c.requestId, c.routine, c.title, c.bot]), [
    ['s2', 'r1', true, '定期テスト', 'hermate-test'], // named after its Inbox entry when it has one
    ['s9', 'r9', true, '月初の振込メモ', 'hermate-test'], // else after its session title
    ['s6', 'r1', false, 'チャット', 'hermate-test'], // the Bot's own chat
    ['s7', 'r1', false, '旅行の計画', 'hermate-test'],
  ], 'only waiting sessions are asked, and only cards with an id kept');
  assert.deepEqual(cards[0].choices, ['once', 'deny', 'session']);
  assert.deepEqual(cards[1].choices, ['once', 'deny']);
  assert.equal(cards[0].since, 1234);
  assert.equal(await answerApproval(client, cards[0], 'once'), 'resolved');
  assert.deepEqual(calls.map((c) => [c[0], c[1], c[2]]), [
    ['read', 'inbox.list', { limit: 200, profile: 'hermate-test' }],
    ['write', 'inbox.read', { session_id: 's1', read: true, profile: 'hermate-test' }],
    ['write', 'session.active_list', { profile: 'hermate-test' }],
    ['read', 'approval.pending', { session_id: 's2', profile: 'hermate-test' }],
    ['read', 'approval.pending', { session_id: 's9', profile: 'hermate-test' }],
    ['read', 'approval.pending', { session_id: 's6', profile: 'hermate-test' }],
    ['read', 'approval.pending', { session_id: 's7', profile: 'hermate-test' }],
    ['write', 'session.resume', { session_id: 's2', omit_messages: true, profile: 'hermate-test' }],
    ['write', 'approval.respond', { session_id: 's2', execution_generation: 4, prompt_id: 'r1', choice: 'once', profile: 'hermate-test' }],
    ['write', 'session.detach', { session_id: 's2', subscription_id: 'sub', profile: 'hermate-test' }],
  ]);
  // A refreshed prompt may no longer allow permanent approval.
  assert.equal(await answerApproval(client, cards[0], 'always'), 'already_resolved');
  assert.deepEqual(calls.slice(-2).map(c => c[1]), ['session.resume', 'session.detach']);
  const allowed = fake({ rpc: m => m === 'session.resume'
    ? { session_id: 's2', subscription_id: 'sub', prompts: [{ kind: 'approval', prompt_id: 'r1', execution_generation: 4, choices: ['always'] }] }
    : { status: 'resolved' } });
  assert.equal(await answerApproval(allowed.client, cards[0], 'always'), 'resolved');
  assert.deepEqual(allowed.calls[1].slice(1, 3), ['approval.respond', {
    session_id: 's2', execution_generation: 4, prompt_id: 'r1', choice: 'always', profile: 'hermate-test',
  }]);
  // an approval already answered elsewhere: no respond, still detached
  const gone = fake({ rpc: (m) => (m === 'session.resume' ? { session_id: 's2', subscription_id: 'sub', prompts: [] } : {}) });
  assert.equal(await answerApproval(gone.client, card, 'deny'), 'already_resolved');
  assert.deepEqual(gone.calls.map((c) => c[1]), ['session.resume', 'session.detach']);
  // when guarded, another profile's item is never written; unlocked production allows it
  await assert.rejects(setInboxRead(fake({ guard: true }).client, { session_id: 'x', profile: 'haru' }, true), /Test authority required/);
  await setInboxRead(client, { session_id: 'x', profile: 'haru' }, true);
  // one profile failing keeps the rest; all failing throws
  const flaky = fake({ rpc: (m, p) => { if (p.profile === 'bad') throw Error('down'); return { items: [], unread_count: 0 }; } });
  assert.deepEqual(await fetchInbox(flaky.client, ['ok', 'bad']), []);
  await assert.rejects(fetchInbox(flaky.client, ['bad']), /down/);
  const partial = fake({ rpc: (m, p) => {
    if (p.profile === 'bad') throw Error('runtime_draining');
    if (p.profile === 'empty') return { sessions: [] };
    if (m === 'session.active_list') return { sessions: [{ id: 's', status: 'waiting', title: 'Bot Chat' }] };
    if (m === 'approval.pending') return { approvals: [{ request_id: 'ok' }] };
  } });
  const available = await fetchApprovals(partial.client, ['bad', 'haru']);
  assert.deepEqual(available.map(c => [c.profile, c.requestId]), [['haru', 'ok']]);
  assert.deepEqual(await fetchApprovals(partial.client, ['bad', 'empty']), []);
  assert.deepEqual(await fetchApprovals(partial.client, []), []);
  // a run that left the gateway's memory has no card
  const lost = fake({ rpc: (m) => { if (m === 'session.active_list') return { sessions: [{ id: 's2', source: 'cron', status: 'waiting', title: '', started_at: 0 }] }; throw Error('not_found'); } });
  assert.deepEqual(await fetchApprovals(lost.client, [TEST_PROFILE], items), []);
  await assert.rejects(fetchApprovals(fake({ rpc: () => { throw Error('down'); } }).client, [TEST_PROFILE]), /down/, 'the store keeps its cards');
}

console.log('routines & inbox: ok');
