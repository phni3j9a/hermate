// bun poc/test-routines-management.ts — routine edit (S-1), run now / stop (S-2), 詳細設定 and delivery targets (A-8)
// and the test-profile guard of their HTTP writes, against fake gateways; no network.
import assert from 'node:assert/strict';
import { composeSchedule, draftFromSchedule, sameSchedule } from '../src/hermes/routines/routine-format';
import {
  cancelRoutineRun, CronRefused, editedKind, editOf, fetchDeliveryTargets, fetchRoutine, HttpRequired, isCronSchedule, RoutineBusy,
  RoutineChanged, RoutineGone, RoutinePartlySaved, routineUpdates, runFailureNotice, runNowNotice, RunsUnavailable, sameSettings, singleFlight,
  stopNotice, toRoutine, triggerRoutine, updateRoutine, type Routine, type RoutineClient,
} from '../src/hermes/routines/routines-api';
import { cronJobOfWrite, HermesClient, isTestHttpWrite, TEST_PROFILE } from '../src/hermes/transport/client';
import { GatewaySession } from '../src/hermes/transport/session';

// ---------------------------------------------------------------- the job record (v0.23.6 HTTP shape)
const job = {
  id: 'abc123', name: '[bot:hermate-test] 朝のブリーフィング', prompt: '今日の予定を。', profile: 'hermate-test',
  schedule: { kind: 'cron', expr: '0 7 * * *', display: '0 7 * * *' }, schedule_display: '0 7 * * *',
  repeat: { times: 10, completed: 3 }, enabled: true, state: 'scheduled', next_run_at: '2026-12-10T07:00:00+09:00',
  last_run_at: '2026-12-09T07:00:00+09:00', last_status: 'ok', deliver: 'bot-chat,telegram:-100123', context_from: ['self', 'f00d'],
  failure_deliver: 'inbox', timezone: 'Asia/Tokyo', catch_up: false, grace_minutes: 0, model: 'gpt-x', provider: 'openrouter',
};
const base = toRoutine(job)!;
assert.equal(base.kind, 'cron');
assert.deepEqual(base.contextFrom, ['self', 'f00d']);
assert.equal(base.continuity, true);
assert.equal(base.failureDeliver, 'inbox');
assert.equal(base.timezone, 'Asia/Tokyo');
assert.equal(base.catchUp, false);
assert.equal(base.graceMinutes, 0, 'a 0 grace (never catch up) is a value, not unset');
assert.equal(base.model, 'gpt-x');
assert.equal(base.provider, 'openrouter');
const bare = toRoutine({ id: 'b', name: 'バックアップ', schedule: { kind: 'interval', minutes: 120 }, context_from: 'self' })!;
assert.deepEqual([bare.kind, bare.catchUp, bare.graceMinutes, bare.timezone, bare.failureDeliver, bare.model], ['interval', null, null, null, null, null]);
assert.deepEqual(bare.contextFrom, ['self']);
assert.equal(toRoutine({ id: 'c', schedule: 'every 2h' })!.kind, null, '`cron.manage list` rows have no kind');
// Hermes also stores a list form of deliver; it reads as the comma form, so an edit keeps those targets
assert.equal(toRoutine({ id: 'd', deliver: ['telegram:123', ' discord ', 3, ''], failure_deliver: ['inbox'] })!.deliver, 'telegram:123,discord');
assert.equal(toRoutine({ id: 'd', failure_deliver: ['inbox'] })!.failureDeliver, 'inbox');
assert.equal(toRoutine({ id: 'd', deliver: [] })!.deliver, null);
assert.equal(base.live, false);
assert.equal(toRoutine({ ...job, live_execution: { id: 'x1', status: 'running' } })!.live, true);

// ---------------------------------------------------------------- the picker for an existing schedule
assert(sameSchedule('every 2h', 'every 120m'));
assert(sameSchedule(' Every  1h', 'every 60m'));
assert(sameSchedule('0 7 * * *', '0  7 * * * '));
assert(!sameSchedule('0 7 * * *', '0 8 * * *'));
assert(!sameSchedule('every 2h', 'every 3h'));
for (const [schedule, freq] of [
  ['0 7 * * *', 'daily'], ['30 21 * * 1-5', 'weekdays'], ['0 9 * * 1,3,5', 'weekly'], ['0 9 25 * *', 'monthly'],
  ['every 60m', 'hourly'], ['every 120m', 'interval'], ['every 90m', 'interval'], ['every 1440m', 'interval'],
  // shapes the picker cannot make stay 詳細, as written
  ['0 9 * * 5,1', 'advanced'], ['*/5 * * * *', 'advanced'], ['0 9 1 * 1', 'advanced'], ['0 9 * 6 *', 'advanced'],
  ['once at 2026-12-10 09:00', 'advanced'], ['0 7 * * 7', 'advanced'], ['0 7 32 * *', 'advanced'],
] as const) {
  const d = draftFromSchedule(schedule);
  assert.equal(d.freq, freq, schedule);
  assert(sameSchedule(composeSchedule(d), schedule), `${schedule} composes back to ${composeSchedule(d)}`);
}
assert.deepEqual([draftFromSchedule('every 120m').intervalN, draftFromSchedule('every 120m').intervalUnit], [2, 'h']);
assert.deepEqual([draftFromSchedule('every 2880m').intervalN, draftFromSchedule('every 2880m').intervalUnit], [2, 'd']);
assert.deepEqual(draftFromSchedule('0 9 * * 1,3,5').weekdays, [1, 3, 5]);
assert.equal(draftFromSchedule(' 0 9 * * 6,0 ').raw, '0 9 * * 6,0', 'unsorted days keep the string');
assert(isCronSchedule('0 9 * * *') && isCronSchedule('0 8 * * * 0') && isCronSchedule('0 9 * * MON-FRI'));
for (const x of ['every 2h', 'in 30m', 'once at 2026-12-10 09:00', '2026-12-10T09:00', 'every 2 h x y z']) assert(!isCronSchedule(x), x);
for (const [schedule, kind] of [
  ['0 8 * * *', 'cron'], ['every 2h', 'interval'], ['30m', 'interval'], ['every hour', 'interval'], ['every 30 minutes', 'interval'],
  ['Every 2 Hours', 'interval'], ['every day', 'interval'], ['hour', null], ['in 30m', 'once'], ['once in 1h', 'once'], ['2026-12-10T09:00', 'once'],
  // natural phrases are cron to Hermes; unknown here, so a stored grace is left alone
  ['every monday 9am', null], ['weekdays at 9am', null], ['0 7 * * *', 'cron'],
] as const) assert.equal(editedKind(base, schedule), kind, schedule);
assert.equal(editedKind({ schedule: 'every monday 9am', kind: 'cron' }, ' every  monday 9am'), 'cron', 'unchanged: the job\'s own kind');

// ---------------------------------------------------------------- PUT updates: only what changed
const form = editOf(base);
assert.deepEqual(routineUpdates(base, form), {}, 'an untouched form changes nothing');
assert.deepEqual(routineUpdates(base, { ...form, title: ' 朝の予定 ' }), { name: '[bot:hermate-test] 朝の予定' }, 'the Bot tag stays');
assert.deepEqual(routineUpdates(bare, { ...editOf(bare), title: '夜間バックアップ' }), { name: '夜間バックアップ' }, 'an untagged job gains no tag');
assert.deepEqual(routineUpdates(base, { ...form, title: '  ' }), {}, 'a blank name is not saved');
assert.deepEqual(routineUpdates(base, { ...form, prompt: ' 今日の予定を。 ' }), {}, 'whitespace only is no change');
assert.deepEqual(routineUpdates(base, { ...form, prompt: '明日の予定を。' }), { prompt: '明日の予定を。' });
assert.deepEqual(routineUpdates(bare, { ...editOf(bare), schedule: 'every 2h' }), {}, 'the same interval in other units');
// with a new schedule the limit is sent only when it differs from what Hermes re-derives; a hidden limit is left to Hermes
assert.deepEqual(routineUpdates(base, { ...form, schedule: '30 6 * * *' }), { schedule: '30 6 * * *' }, 'same kind keeps the limit');
assert.deepEqual(routineUpdates(base, { ...form, schedule: '30 6 * * *', repeat: 3 }), { schedule: '30 6 * * *', repeat: 3 });
assert.deepEqual(routineUpdates(base, { ...form, schedule: '30 6 * * *', repeat: undefined }), { schedule: '30 6 * * *' });
const oneOff = toRoutine({ id: 'o1', schedule: { kind: 'once', run_at: '2026-12-10T09:00:00+09:00', display: 'once in 1h' }, repeat: { times: 1, completed: 0 } })!;
assert.deepEqual(routineUpdates(oneOff, { ...editOf(oneOff), schedule: '0 9 * * *', repeat: null }), { schedule: '0 9 * * *' }, 'once → cron: Hermes lifts the 1');
assert.deepEqual(routineUpdates(oneOff, { ...editOf(oneOff), schedule: '0 9 * * *', repeat: 1 }), { schedule: '0 9 * * *', repeat: 1 }, 'a 1 kept on purpose');
assert.deepEqual(routineUpdates(oneOff, { ...editOf(oneOff), schedule: 'every monday 9am', repeat: null }), { schedule: 'every monday 9am', repeat: null }, 'unknown kind: said explicitly');
assert.deepEqual(routineUpdates(base, { ...form, repeat: undefined }), {});
// repeat: the limit only; Hermes keeps the completed count (`_normalize_job_updates`)
assert.deepEqual(routineUpdates(base, { ...form, repeat: 30 }), { repeat: 30 });
assert.deepEqual(routineUpdates(base, { ...form, repeat: null }), { repeat: null });
// deliver: order-insensitive, `local` = empty, unknown external targets are kept as they are
assert.deepEqual(routineUpdates(base, { ...form, deliver: 'telegram:-100123,bot-chat' }), {});
assert.deepEqual(routineUpdates(base, { ...form, deliver: 'bot-chat,telegram:-100123,inbox' }), { deliver: 'bot-chat,telegram:-100123,inbox' });
assert.deepEqual(routineUpdates(base, { ...form, deliver: '' }), { deliver: 'local' });
assert.deepEqual(routineUpdates({ ...base, deliver: 'local' }, { ...form, deliver: '' }), {});
assert.deepEqual(routineUpdates(base, { ...form, failureDeliver: null }), { failure_deliver: null }, 'clears to the success targets');
assert.deepEqual(routineUpdates(base, { ...form, failureDeliver: 'telegram' }), { failure_deliver: 'telegram' });
// a failure target of `local` (report nowhere) is not the same as none (report like a success)
assert.deepEqual(routineUpdates({ ...base, failureDeliver: 'local' }, { ...form, failureDeliver: null }), { failure_deliver: null });
assert.deepEqual(routineUpdates(base, { ...form, failureDeliver: 'local' }), { failure_deliver: 'local' });
assert(!sameSettings(base, { ...base, failureDeliver: 'local' }));
// continuity edits context_from and keeps its other jobs; `continuity` is create-only and never sent
assert.deepEqual(routineUpdates(base, { ...form, continuity: false }), { context_from: ['f00d'] });
assert.deepEqual(routineUpdates({ ...base, contextFrom: ['abc123'] }, { ...form, continuity: false }), { context_from: [] });
assert.deepEqual(routineUpdates(bare, { ...editOf(bare), continuity: false }), { context_from: [] });
assert.deepEqual(routineUpdates({ ...bare, continuity: false, contextFrom: ['x1'] }, { ...editOf(bare), continuity: true }), { context_from: ['x1', 'self'] });
// 詳細設定: blank = inherit (null); grace only for a cron expression (Hermes 400s it otherwise)
assert.deepEqual(routineUpdates(base, { ...form, timezone: ' Europe/Paris ' }), { timezone: 'Europe/Paris' });
assert.deepEqual(routineUpdates(base, { ...form, timezone: ' ' }), { timezone: null });
assert.deepEqual(routineUpdates(base, { ...form, catchUp: true }), { catch_up: true });
assert.deepEqual(routineUpdates(base, { ...form, catchUp: null }), { catch_up: null });
assert.deepEqual(routineUpdates(base, { ...form, graceMinutes: 30 }), { grace_minutes: 30 });
assert.deepEqual(routineUpdates(base, { ...form, graceMinutes: null }), { grace_minutes: null });
// off a cron expression the stored grace goes too (Hermes keeps it and 400s the next zone edit); an unknown kind keeps it
assert.deepEqual(routineUpdates(base, { ...form, graceMinutes: 30, schedule: 'every 2h', repeat: undefined }), { schedule: 'every 2h', grace_minutes: null });
assert.deepEqual(routineUpdates(base, { ...form, graceMinutes: 30, schedule: 'every monday 9am', repeat: undefined }), { schedule: 'every monday 9am' });
assert.deepEqual(routineUpdates(base, { ...form, graceMinutes: 30, schedule: '0 8 * * 1' }), { schedule: '0 8 * * 1', grace_minutes: 30 });
assert.deepEqual(routineUpdates(base, { ...form, schedule: 'every 30 minutes', repeat: undefined }), { schedule: 'every 30 minutes', grace_minutes: null });
assert.deepEqual(routineUpdates({ ...base, graceMinutes: null }, { ...form, graceMinutes: 30, schedule: 'every 2h', repeat: undefined }), { schedule: 'every 2h' });
assert.deepEqual(routineUpdates(bare, { ...editOf(bare), graceMinutes: 5 }), {}, 'no grace on an interval');
assert.deepEqual(routineUpdates(base, { ...form, model: '', provider: ' anthropic ' }), { model: null, provider: 'anthropic' });
for (const e of [form, { ...form, title: 'x', continuity: false, deliver: '', model: 'm' }]) {
  const keys = Object.keys(routineUpdates(base, e));
  for (const k of ['continuity', 'enabled', 'state', 'profile', 'id', 'next_run_at']) assert(!keys.includes(k), k);
}

// ---------------------------------------------------------------- the API over a fake gateway
type Call = [string, string, RequestInit | undefined];
type Answer = unknown | ((path: string, init?: RequestInit) => unknown);
const httpError = (status: number) => Object.assign(Error(`Gateway HTTP ${status}`), { status });
function fake(answers: Record<string, Answer> = {}, opts: { devAttach?: boolean; noHttp?: boolean } = {}) {
  const calls: Call[] = [];
  const client = {
    getSnapshot: () => ({ devAttach: !!opts.devAttach }),
    requestJson: async (path: string, init?: RequestInit) => {
      calls.push([init?.method ?? 'GET', path, init]);
      if (opts.noHttp) throw Error('No HTTP session');
      const key = `${init?.method ?? 'GET'} ${path}`;
      if (!(key in answers)) throw httpError(404);
      const a = answers[key];
      return typeof a === 'function' ? (a as (p: string, i?: RequestInit) => unknown)(path, init) : a;
    },
    readRpc: async () => { throw Error('unexpected'); },
    writeRpc: async () => { throw Error('unexpected'); },
  } as unknown as RoutineClient;
  return { client, calls };
}
const LIST = 'GET /api/cron/jobs?profile=hermate-test';
const PUT = 'PUT /api/cron/jobs/abc123?profile=hermate-test';
const put = (calls: Call[]) => calls.filter((c) => c[0] === 'PUT');

{
  // S-1: list check, then PUT {"updates": …} with the changed fields only; the answer is the job
  const saved = { ...job, name: '[bot:hermate-test] 朝の予定', timezone: 'Europe/Paris', next_run_at: '2026-12-10T15:00:00+09:00' };
  const { client, calls } = fake({ [LIST]: [{ ...job, id: 'other' }, { ...job, last_run_at: '2026-12-09T08:00:00+09:00', repeat: { times: 10, completed: 4 } }], [PUT]: saved });
  const r = await updateRoutine(client, base, { ...form, title: '朝の予定', timezone: 'Europe/Paris' });
  assert.deepEqual(calls.map((c) => `${c[0]} ${c[1]}`), [LIST, PUT], 'a run in between (bookkeeping) is no conflict');
  assert.deepEqual(JSON.parse(String(calls[1][2]?.body)), { updates: { name: '[bot:hermate-test] 朝の予定', timezone: 'Europe/Paris' } });
  assert.equal(new Headers(calls[1][2]?.headers).get('content-type'), 'application/json');
  assert.equal(r.title, '朝の予定');
  assert.equal(r.nextRunAt, Date.parse('2026-12-10T15:00:00+09:00'), 'the next run Hermes recomputed');
}
{
  // a schedule string with `repeat` and a zone / grace would 500 on v0.23.6 (unparsed schedule): the limit goes second
  const { client, calls } = fake({ [LIST]: [job], [PUT]: (_p: string, init?: RequestInit) => ({ ...job, ...JSON.parse(String(init?.body)).updates, schedule: job.schedule }) });
  await updateRoutine(client, base, { ...form, schedule: '0 8 * * *', repeat: 5, timezone: 'Europe/Paris' });
  assert.deepEqual(put(calls).map((c) => JSON.parse(String(c[2]?.body))), [
    { updates: { schedule: '0 8 * * *', timezone: 'Europe/Paris' } }, { updates: { repeat: 5 } },
  ]);
  const one = fake({ [LIST]: [job], [PUT]: job });
  await updateRoutine(one.client, base, { ...form, schedule: '0 8 * * *', repeat: 5 });
  assert.deepEqual(put(one.calls).map((c) => JSON.parse(String(c[2]?.body))), [{ updates: { schedule: '0 8 * * *', repeat: 5 } }], 'one write otherwise');
  // no grace in effect: Hermes returns before reading the schedule, so one write
  const noGrace = { ...job, grace_minutes: undefined };
  const free = fake({ [LIST]: [noGrace], [PUT]: noGrace });
  await updateRoutine(free.client, toRoutine(noGrace)!, { ...editOf(toRoutine(noGrace)!), schedule: '0 8 * * *', repeat: 5, timezone: 'Europe/Paris' });
  assert.equal(put(free.calls).length, 1);
  // the second write lost: told apart from a plain failure (the rest is saved; reload)
  let n = 0;
  const half = fake({ [LIST]: [job], [PUT]: () => { if (n++) throw TypeError('Network request failed'); return job; } });
  await assert.rejects(updateRoutine(half.client, base, { ...form, schedule: '0 8 * * *', repeat: 5, timezone: 'Europe/Paris' }), RoutinePartlySaved);
}
{
  // nothing changed: no PUT
  const { client, calls } = fake({ [LIST]: [job] });
  assert.equal((await updateRoutine(client, base, form)).id, 'abc123');
  assert.deepEqual(put(calls), []);
}
{
  // gone from the profile's list (removed, a finished one-off, or only in another store): no PUT
  const { client, calls } = fake({ [LIST]: [{ ...job, id: 'other' }] });
  await assert.rejects(updateRoutine(client, base, { ...form, prompt: 'x' }), RoutineGone);
  assert.deepEqual(put(calls), []);
  await assert.rejects(updateRoutine(fake({}).client, base, { ...form, prompt: 'x' }), RoutineGone, 'the profile is gone (404)');
  await assert.rejects(updateRoutine(fake({}).client, { ...base, profile: null }, { ...form, prompt: 'x' }), RoutineGone);
}
{
  // changed elsewhere since the form loaded: reload first, no PUT
  for (const moved of [{ prompt: '別の指示' }, { schedule: { kind: 'cron', expr: '0 8 * * *' } }, { deliver: 'inbox' }, { repeat: { times: 5, completed: 3 } },
    { context_from: ['self'] }, { timezone: null }, { catch_up: true }, { grace_minutes: 10 }, { model: 'm2' }, { failure_deliver: null }]) {
    const { client, calls } = fake({ [LIST]: [{ ...job, ...moved }] });
    await assert.rejects(updateRoutine(client, base, { ...form, title: 'x' }), RoutineChanged, JSON.stringify(moved));
    assert.deepEqual(put(calls), []);
  }
  assert(sameSettings(base, toRoutine({ ...job, enabled: false, state: 'paused', last_status: 'error', next_run_at: null })!), 'pause / runs are not settings');
}
{
  // the gateway's answers to the PUT
  const answer = (status: number) => fake({ [LIST]: [job], [PUT]: () => { throw httpError(status); } }).client;
  await assert.rejects(updateRoutine(answer(400), base, { ...form, timezone: 'Mars/Base' }), (e) => e instanceof CronRefused);
  await assert.rejects(updateRoutine(answer(422), base, { ...form, prompt: 'x' }), (e) => e instanceof CronRefused);
  await assert.rejects(updateRoutine(answer(404), base, { ...form, prompt: 'x' }), RoutineGone);
  await assert.rejects(updateRoutine(answer(409), base, { ...form, prompt: 'x' }), RoutineBusy);
  const down = fake({ [LIST]: [job], [PUT]: () => { throw TypeError('Network request failed'); } }).client;
  await assert.rejects(updateRoutine(down, base, { ...form, prompt: 'x' }), (e) => e instanceof TypeError, 'a transport failure stays one');
}
{
  // GET one job: an answer from another profile's store (Hermes' fallback) is not this one
  const one = 'GET /api/cron/jobs/abc123?profile=hermate-test';
  assert.equal((await fetchRoutine(fake({ [one]: job }).client, 'abc123', TEST_PROFILE)).prompt, '今日の予定を。');
  await assert.rejects(fetchRoutine(fake({ [one]: { ...job, profile: 'default' } }).client, 'abc123', TEST_PROFILE), RoutineGone);
  await assert.rejects(fetchRoutine(fake({ [one]: { ...job, id: 'zzz' } }).client, 'abc123', TEST_PROFILE), RoutineGone);
  await assert.rejects(fetchRoutine(fake({}).client, 'abc123', TEST_PROFILE), RoutineGone);
}
{
  // dev-attach (no HTTP session): every HTTP-only operation says so before any request
  const { client, calls } = fake({}, { devAttach: true });
  for (const p of [fetchRoutine(client, 'abc123', TEST_PROFILE), updateRoutine(client, base, { ...form, prompt: 'x' }), triggerRoutine(client, base),
    cancelRoutineRun(client, base), fetchDeliveryTargets(client, TEST_PROFILE)]) await assert.rejects(p, HttpRequired);
  assert.deepEqual(calls, []);
  await assert.rejects(triggerRoutine(fake({}, { noHttp: true }).client, base), HttpRequired, 'a session that turns out missing');
  assert(new RunsUnavailable() instanceof HttpRequired, 'the run history error is the same kind');
}

// ---------------------------------------------------------------- S-2: run now / stop
const TRIGGER = 'POST /api/cron/jobs/abc123/trigger?profile=hermate-test';
const CANCEL = 'POST /api/cron/jobs/abc123/cancel?profile=hermate-test';
{
  const signal = new AbortController().signal;
  const { client, calls } = fake({ [LIST]: [job], [TRIGGER]: { ...job, last_run_at: '2026-12-09T12:00:00+09:00', last_status: 'ok', repeat: { times: 10, completed: 4 } } });
  const after = await triggerRoutine(client, base, signal);
  assert.deepEqual(calls.map((c) => `${c[0]} ${c[1]}`), [LIST, TRIGGER], 'the owner\'s list first: Hermes would fire another store\'s copy');
  assert.equal(calls[1][2]?.signal, signal, 'the caller\'s long deadline replaces the 10 s default');
  assert.equal(calls[1][2]?.body, undefined);
  assert.deepEqual(after.repeat, { times: 10, completed: 4 });
  assert.deepEqual(runNowNotice(base, after), { text: '「朝のブリーフィング」を実行しました', alert: false });
  assert.deepEqual(runNowNotice(base, { ...after, lastStatus: 'error' }), { text: '「朝のブリーフィング」を実行しました: 失敗', alert: true });
  assert.deepEqual(runNowNotice(base, { ...after, lastStatus: 'delivery_failed' }).alert, true);
  assert.deepEqual(runNowNotice(base, { ...after, lastStatus: 'cancelled' }), { text: '「朝のブリーフィング」の実行は中止されました', alert: false });
  // the last run of a limited job: its result, then that the schedule is done
  assert.deepEqual(runNowNotice(base, { ...after, lastStatus: 'error', state: 'completed', enabled: false }),
    { text: '「朝のブリーフィング」を実行しました: 失敗。予定していた実行はすべて終わりました', alert: true });
  // not in the owner's list: nothing fired
  const gone = fake({ [LIST]: [{ ...job, id: 'other' }], [TRIGGER]: job, [CANCEL]: { cancelled: true } });
  await assert.rejects(triggerRoutine(gone.client, base), RoutineGone);
  await assert.rejects(cancelRoutineRun(gone.client, base), RoutineGone);
  assert.deepEqual(gone.calls.map((c) => c[0]), ['GET', 'GET']);
  // paused (or resumed) elsewhere after the person confirmed: Hermes would resume a paused job, so nothing fires
  const paused = fake({ [LIST]: [{ ...job, enabled: false, state: 'paused' }], [TRIGGER]: job });
  await assert.rejects(triggerRoutine(paused.client, base), RoutineChanged);
  assert.deepEqual(paused.calls.map((c) => c[0]), ['GET']);
  assert.match(runFailureNotice(new RoutineChanged(), base, 'run').text, /ほかの場所で一時停止または再開されました/);
  const resumed = fake({ [LIST]: [job], [TRIGGER]: job });
  await assert.rejects(triggerRoutine(resumed.client, { ...base, enabled: false, state: 'paused' }), RoutineChanged);
}
{
  // a one-off that retired itself after the run: Hermes answers the old record as completed
  const once = { ...job, schedule: { kind: 'once', run_at: '2026-12-09T13:00:00+09:00', display: 'once in 1h' }, repeat: { times: 1, completed: 0 } };
  const before = toRoutine(once)!;
  const after = await triggerRoutine(fake({ [LIST]: [once], [TRIGGER]: { ...once, enabled: false, state: 'completed' } }).client, before);
  assert.equal(after.state, 'completed');
  // the old record says nothing about this run's result
  assert.deepEqual(runNowNotice(before, after),
    { text: '「朝のブリーフィング」を実行しました。予定していた実行はすべて終わりました。結果は実行履歴で確かめてください', alert: false });
  assert.equal((await triggerRoutine(fake({ [LIST]: [job], [TRIGGER]: null }).client, base)).state, 'completed', 'an empty answer is no crash');
}
{
  // 409 (running / claimed, or a provider that cannot force a paused job), 404, and a lost answer: told apart, one request each
  const failing = (e: Error) => fake({ [LIST]: [job], [TRIGGER]: () => { throw e; }, [CANCEL]: () => { throw e; } });
  const busy = failing(httpError(409));
  await assert.rejects(triggerRoutine(busy.client, base), RoutineBusy);
  await assert.rejects(triggerRoutine(failing(httpError(404)).client, base), RoutineGone);
  const lost = failing(TypeError('Network request failed'));
  const err = await triggerRoutine(lost.client, base).catch((e: unknown) => e);
  assert(err instanceof TypeError);
  assert.deepEqual(lost.calls.map((c) => c[0]), ['GET', 'POST'], 'never retried');
  const paused = { ...base, enabled: false, state: 'paused' };
  assert.equal(runFailureNotice(new RoutineBusy(), base, 'run').text, 'すでに実行中か、ほかのスケジューラーが実行しています');
  assert.equal(runFailureNotice(new RoutineBusy(), paused, 'run').text, 'このサーバーでは一時停止中のまま実行できないか、すでに実行中です');
  assert.equal(runFailureNotice(new RoutineBusy(), base, 'stop').text, '中止できませんでした。このプロファイルはほかの場所で動いています');
  assert.equal(runFailureNotice(new RoutineGone(), base, 'run').text, '「朝のブリーフィング」が見つかりませんでした。削除されたか、完了しています');
  assert.match(runFailureNotice(err, base, 'run').text, /応答がありませんでした.*実行履歴で確かめて/);
  assert.match(runFailureNotice(TypeError('x'), base, 'stop').text, /中止できたか確かめられませんでした/);
  assert.match(runFailureNotice(new HttpRequired(), base, 'run').text, /この接続ではできません/);
  for (const e of [new RoutineBusy(), new RoutineGone(), err, new HttpRequired(), new CronRefused('')]) assert.equal(runFailureNotice(e, base, 'run').alert, true);
  await assert.rejects(cancelRoutineRun(busy.client, base), RoutineBusy);
}
{
  const { client, calls } = fake({ [LIST]: [job], [CANCEL]: { success: true, cancelled: true, execution_id: 'x1', job_id: 'abc123' } });
  assert.equal(await cancelRoutineRun(client, base), true);
  assert.deepEqual(calls.map((c) => `${c[0]} ${c[1]}`), [LIST, CANCEL]);
  assert.equal(await cancelRoutineRun(fake({ [LIST]: [job], [CANCEL]: { success: true, cancelled: false, execution_id: null } }).client, base), false);
  assert.equal(stopNotice(base, false).text, '実行中の処理はありませんでした');
  assert.equal(stopNotice(base, true).text, '「朝のブリーフィング」の今回の実行に中止を求めました。止まるまで少しかかることがあります');
}
{
  // a second tap while the first request is out does nothing; after it settles (even failing) the next one runs
  const flight = singleFlight();
  let release!: () => void;
  let runs = 0;
  const first = flight('run\nabc123', () => { runs++; return new Promise<string>((r) => { release = () => r('done'); }); });
  assert.equal(await flight('run\nabc123', async () => { runs++; return 'again'; }), undefined);
  assert.equal(await flight('stop\nabc123', async () => 'stop'), 'stop', 'stop is its own request');
  release();
  assert.equal(await first, 'done');
  await assert.rejects(flight('run\nabc123', async () => { runs++; throw Error('lost'); }), /lost/);
  assert.equal(await flight('run\nabc123', async () => { runs++; return 'ok'; }), 'ok');
  assert.equal(runs, 3);
}

// ---------------------------------------------------------------- A-8: delivery targets
{
  const { client, calls } = fake({ 'GET /api/cron/delivery-targets?profile=hermate-test': { targets: [
    { id: 'local', name: 'Local (save only)', home_target_set: true },
    { id: 'telegram', name: 'Telegram', home_target_set: true, home_env_var: 'TELEGRAM_HOME_CHANNEL' },
    { id: 'discord', name: 'Discord', home_target_set: false },
    { id: 'bot-chat:haru', name: 'Bot Chat (haru)', home_target_set: true }, { name: 'no id' }, null,
  ] } });
  assert.deepEqual(await fetchDeliveryTargets(client, TEST_PROFILE), [
    { id: 'telegram', name: 'Telegram', ready: true }, { id: 'discord', name: 'Discord', ready: false },
    { id: 'bot-chat:haru', name: 'Bot Chat (haru)', ready: true },
  ]);
  assert.deepEqual(calls.map((c) => c[1]), ['/api/cron/delivery-targets?profile=hermate-test']);
  assert.deepEqual(await fetchDeliveryTargets(fake({ 'GET /api/cron/delivery-targets?profile=hermate-test': {} }).client, TEST_PROFILE), []);
}

// ---------------------------------------------------------------- the test-profile guard of cron HTTP writes
const updates = JSON.stringify({ updates: { prompt: 'x' } });
for (const [path, method, body] of [
  ['/api/cron/jobs/abc123?profile=hermate-test', 'PUT', updates],
  ['/api/cron/jobs/abc123?profile=hermate-test', 'put', JSON.stringify({ updates: {} })],
  ['/api/cron/jobs/abc123/trigger?profile=hermate-test', 'POST', undefined],
  ['/api/cron/jobs/abc123/cancel?profile=hermate-test', 'POST', undefined],
] as const) assert.equal(isTestHttpWrite(path, method, body), true, `${method} ${path}`);
for (const [path, method, body] of [
  ['/api/cron/jobs/abc123?profile=default', 'PUT', updates],
  ['/api/cron/jobs/abc123?profile=hermate-test&profile=default', 'PUT', updates],
  ['/api/cron/jobs/abc123?profile=all', 'PUT', updates],
  ['/api/cron/jobs/abc123', 'PUT', updates],
  ['/api/cron/jobs/abc123?profile=hermate-test', 'PUT', JSON.stringify({ updates: { prompt: 'x' }, profile: 'default' })],
  ['/api/cron/jobs/abc123?profile=hermate-test', 'PUT', JSON.stringify({ updates: [] })],
  ['/api/cron/jobs/abc123?profile=hermate-test', 'PUT', JSON.stringify({ updates: null })],
  ['/api/cron/jobs/abc123?profile=hermate-test', 'PUT', JSON.stringify({ prompt: 'x' })],
  ['/api/cron/jobs/abc123?profile=hermate-test', 'PUT', 'not json'],
  ['/api/cron/jobs/abc123?profile=hermate-test', 'PUT', undefined],
  ['/api/cron/jobs/abc123?profile=hermate-test', 'POST', updates],
  ['/api/cron/jobs/abc123?profile=hermate-test', 'DELETE', undefined],
  ['/api/cron/jobs/abc123/trigger?profile=hermate-test', 'POST', '{}'],
  ['/api/cron/jobs/abc123/trigger?profile=hermate-test', 'PUT', undefined],
  ['/api/cron/jobs/abc123/trigger?profile=default', 'POST', undefined],
  ['/api/cron/jobs/abc123/pause?profile=hermate-test', 'POST', undefined],
  ['/api/cron/jobs/abc123/resume?profile=hermate-test', 'POST', undefined],
  ['/api/cron/jobs?profile=hermate-test', 'POST', updates],
  ['/api/cron/jobs/abc%2F123/trigger?profile=hermate-test', 'POST', undefined],
  ['/api/cron/jobs/../jobs/abc123/trigger?profile=hermate-test', 'POST', undefined],
  ['/api/cron/jobs/abc123/trigger/?profile=hermate-test', 'POST', undefined],
  ['/api/cron/jobs/abc123/trigger?profile=hermate-test#x', 'POST', undefined],
  ['//api/cron/jobs/abc123/trigger?profile=hermate-test', 'POST', undefined],
  ['/api/cron/blueprints/instantiate?profile=hermate-test', 'POST', undefined],
] as const) assert.equal(isTestHttpWrite(path, method, body), false, `${method} ${path} ${body}`);
assert.equal(cronJobOfWrite('/api/cron/jobs/abc123/cancel?profile=hermate-test'), 'abc123');
assert.equal(cronJobOfWrite('/api/cron/jobs/abc123?profile=hermate-test'), 'abc123');
assert.equal(cronJobOfWrite('/api/config?profile=hermate-test'), null);

{
  // HermesClient under the guard: Hermes takes ?profile= as a hint, so the test store must hold the id before a write
  const sent: string[] = [];
  const store = [job];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const line = `${init?.method ?? 'GET'} ${url.pathname}${url.search}`;
    sent.push(line);
    if (line === 'GET /api/cron/jobs?profile=hermate-test') return Response.json(store);
    if (line.startsWith('PUT /api/cron/jobs/') || line.startsWith('POST /api/cron/jobs/')) return Response.json({ ok: true });
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  const withSession = (testProfileOnly: boolean) => {
    const c = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} }, testProfileOnly });
    (c as unknown as { session: GatewaySession }).session = new GatewaySession('https://gw.example.test', { fetchImpl });
    return c;
  };
  const guarded = withSession(true);
  const json = { 'Content-Type': 'application/json' };
  assert.deepEqual(await guarded.requestJson('/api/cron/jobs/abc123?profile=hermate-test', { method: 'PUT', headers: json, body: updates }), { ok: true });
  assert.deepEqual(await guarded.requestJson('/api/cron/jobs/abc123/trigger?profile=hermate-test', { method: 'POST' }), { ok: true });
  assert.deepEqual(sent, [
    'GET /api/cron/jobs?profile=hermate-test', 'PUT /api/cron/jobs/abc123?profile=hermate-test',
    'GET /api/cron/jobs?profile=hermate-test', 'POST /api/cron/jobs/abc123/trigger?profile=hermate-test',
  ]);
  sent.length = 0;
  // a job only another store holds would be found by Hermes' fallback: refused, nothing written
  await assert.rejects(guarded.requestHttp('/api/cron/jobs/beef01/cancel?profile=hermate-test', { method: 'POST' }), /Test authority required/);
  await assert.rejects(guarded.requestHttp('/api/cron/jobs/abc123?profile=default', { method: 'PUT', body: updates }), /Test authority required/);
  await assert.rejects(guarded.requestHttp('/api/cron/jobs/abc123/pause?profile=hermate-test', { method: 'POST' }), /Test authority required/);
  assert.deepEqual(sent, ['GET /api/cron/jobs?profile=hermate-test'], 'only the ownership read went out');
  sent.length = 0;
  // the routines API drives the guarded client end to end: its own list check, then the guard's
  assert.equal(await cancelRoutineRun(guarded, base), false);
  assert.deepEqual(sent, ['GET /api/cron/jobs?profile=hermate-test', 'GET /api/cron/jobs?profile=hermate-test', 'POST /api/cron/jobs/abc123/cancel?profile=hermate-test']);
  await assert.rejects(cancelRoutineRun(guarded, { ...base, id: 'beef01' }), RoutineGone);
  // unlocked production sends as asked (the routines API checks the owner's list before each write)
  const count = sent.length;
  await withSession(false).requestJson('/api/cron/jobs/beef01/trigger?profile=default', { method: 'POST' });
  assert.deepEqual(sent.slice(count), ['POST /api/cron/jobs/beef01/trigger?profile=default'], 'no ownership read in the transport when unlocked');
}

console.log('routines management: ok');
