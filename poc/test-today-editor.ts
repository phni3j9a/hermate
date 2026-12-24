// bun poc/test-today-editor.ts — routine create/duplicate/focus logic against fake gateways; no network.
import assert from 'node:assert/strict';
import {
  composeSchedule, defaultDraft, draftFromSchedule, draftSummary, findRunForFocus, RUN_FOCUS_TOLERANCE_MS, sameSchedule,
  type RunRow,
} from '../src/hermes/routines/routine-format';
import {
  CreateUnsupported, createRoutineAdvanced, CronRefused, duplicateRoutine, HttpRequired, needsHttpCreate, newRoutinePayload,
  PausedCreateUnsupported, RoutineCreatePartial, RoutinePausedConflict, type NewRoutineAdvanced, type RoutineClient,
} from '../src/hermes/routines/routines-api';

// ---------------------------------------------------------------- hourly minute picker / legacy `every 1h`
{
  const legacy = draftFromSchedule('every 1h');
  assert.equal(legacy.freq, 'hourly');
  assert.equal(legacy.hourlyMinute, null);
  assert.equal(composeSchedule(legacy), 'every 1h', 'an existing every 1h is untouched');
  assert.equal(draftSummary(legacy), '1 時間ごとに実行します');
  const legacy60 = draftFromSchedule('every 60m');
  assert.equal(legacy60.freq, 'hourly');
  assert(sameSchedule(composeSchedule(legacy60), 'every 60m'));

  for (const m of [0, 15, 30, 45]) {
    const d = draftFromSchedule(`${m} * * * *`);
    assert.equal(d.freq, 'hourly');
    assert.equal(d.hourlyMinute, m);
    assert.equal(composeSchedule(d), `${m} * * * *`);
    assert.equal(draftSummary(d), `毎時 ${m} 分に実行します`);
  }
  const fresh = { ...defaultDraft(), freq: 'hourly' as const, hourlyMinute: 30 };
  assert.equal(composeSchedule(fresh), '30 * * * *', 'a new hourly pick is a minute cron expression');
  assert.equal(draftSummary(fresh), '毎時 30 分に実行します');
  const plain = { ...defaultDraft(), freq: 'hourly' as const };
  assert.equal(composeSchedule(plain), 'every 1h', 'a draft without a picked minute keeps the legacy shape');
}

// ---------------------------------------------------------------- create payloads and the HTTP decision
const basics: NewRoutineAdvanced = {
  profile: 'haru', title: ' 朝の予定 ', prompt: ' まとめて ', schedule: ' 0 7 * * * ', repeat: null,
  deliver: '', continuity: false, failureDeliver: null, timezone: '', catchUp: null, graceMinutes: null, model: '', provider: '',
};
{
  assert.equal(needsHttpCreate(basics), false);
  assert.deepEqual(newRoutinePayload(basics), {
    name: '[bot:haru] 朝の予定', prompt: 'まとめて', schedule: '0 7 * * *', deliver: 'local',
  });
  for (const patch of [
    { continuity: true }, { failureDeliver: 'local' }, { timezone: 'Asia/Tokyo' }, { catchUp: false }, { graceMinutes: 0 },
    { model: 'gpt-x' }, { provider: 'openrouter' }, { contextFrom: ['other'] },
  ] satisfies Partial<NewRoutineAdvanced>[]) {
    assert.equal(needsHttpCreate({ ...basics, ...patch }), true, JSON.stringify(patch));
  }
  assert.equal(needsHttpCreate({ ...basics, contextFrom: ['self'] }), false, 'self alone is not an extra context ref');

  const full = newRoutinePayload({
    ...basics,
    continuity: true, failureDeliver: 'inbox', timezone: ' Asia/Tokyo ', catchUp: false, graceMinutes: 0,
    model: ' gpt-x ', provider: ' openrouter ', repeat: 3, deliver: 'bot-chat', contextFrom: ['other', 'self'],
  });
  assert.deepEqual(full, {
    name: '[bot:haru] 朝の予定', prompt: 'まとめて', schedule: '0 7 * * *', deliver: 'bot-chat', repeat: 3,
    context_from: ['other', 'self'], timezone: 'Asia/Tokyo', catch_up: false, grace_minutes: 0, model: 'gpt-x', provider: 'openrouter',
  });
  assert.equal('failure_deliver' in full, false, 'failure_deliver is never part of the create POST body');
  assert.deepEqual(newRoutinePayload({ ...basics, contextFrom: ['other'] }).context_from, ['other']);
  assert.equal(newRoutinePayload({ ...basics, repeat: 1 }).repeat, 1);
}

// ---------------------------------------------------------------- fake gateway
type Call = [string, string, RequestInit | undefined];
type Answer = unknown | ((path: string, init?: RequestInit) => unknown);
const httpError = (status: number) => Object.assign(Error(`Gateway HTTP ${status}`), { status });
function fake(answers: Record<string, Answer> = {}, opts: { devAttach?: boolean; demo?: boolean } = {}) {
  const calls: Call[] = [];
  const rpcCalls: [string, Record<string, unknown>][] = [];
  const client = {
    getSnapshot: () => ({ devAttach: !!opts.devAttach, demo: !!opts.demo }),
    requestJson: async (path: string, init?: RequestInit) => {
      calls.push([init?.method ?? 'GET', path, init]);
      const key = `${init?.method ?? 'GET'} ${path}`;
      if (!(key in answers)) throw httpError(404);
      const a = answers[key];
      return typeof a === 'function' ? (a as (p: string, i?: RequestInit) => unknown)(path, init) : a;
    },
    writeRpc: async (method: string, params: Record<string, unknown>) => {
      rpcCalls.push([method, params]);
      const key = `${method} ${String(params.action ?? '')}`;
      if (!(key in answers)) throw Error('unexpected rpc');
      const a = answers[key];
      return typeof a === 'function' ? (a as (p: Record<string, unknown>) => unknown)(params) : a;
    },
    readRpc: async () => { throw Error('unexpected'); },
  } as unknown as RoutineClient;
  return { client, calls, rpcCalls };
}
const bodyOf = (call: Call | undefined) => call?.[2]?.body ? JSON.parse(String(call[2].body)) : undefined;
const planned = {
  id: 'j1', profile: 'haru', name: '[bot:haru] 朝の予定', prompt: 'まとめて',
  schedule: { kind: 'cron', expr: '0 7 * * *', display: '0 7 * * *' }, enabled: true, state: 'scheduled',
  next_run_at: '2026-12-10T07:00:00+09:00', deliver: 'bot-chat',
};
const pausedRaw = {
  ...planned, id: 'copy1', state: 'paused', enabled: false, next_run_at: null,
};
const POST_CREATE = 'POST /api/cron/jobs?profile=haru';
const LIST = 'GET /api/cron/jobs?profile=haru';

// ---------------------------------------------------------------- POST create + failure_deliver PUT
{
  const { client, calls } = fake({ [POST_CREATE]: { ...planned, context_from: ['self'] } });
  const made = await createRoutineAdvanced(client, { ...basics, continuity: true });
  assert.deepEqual(calls.map((c) => `${c[0]} ${c[1]}`), [POST_CREATE]);
  assert.deepEqual(bodyOf(calls[0]), {
    name: '[bot:haru] 朝の予定', prompt: 'まとめて', schedule: '0 7 * * *', deliver: 'local', context_from: ['self'],
  });
  assert.equal(made.id, 'j1');
  assert.equal(made.profile, 'haru');
  assert.equal(made.continuity, true);
}
{
  // failure_deliver: POST, proof of ownership (GET list), then PUT; executed only when asked
  const { client, calls } = fake({
    [POST_CREATE]: planned, [LIST]: [planned],
    'PUT /api/cron/jobs/j1?profile=haru': { ...planned, failure_deliver: 'inbox' },
  });
  const made = await createRoutineAdvanced(client, { ...basics, failureDeliver: 'inbox', catchUp: true });
  assert.deepEqual(calls.map((c) => `${c[0]} ${c[1]}`), [POST_CREATE, LIST, 'PUT /api/cron/jobs/j1?profile=haru']);
  assert.equal('failure_deliver' in bodyOf(calls[0]), false);
  assert.deepEqual(bodyOf(calls[2]), { updates: { failure_deliver: 'inbox' } });
  assert.equal(new Headers(calls[2][2]?.headers).get('content-type'), 'application/json');
  assert.equal(made.failureDeliver, 'inbox');
}
{
  // a failed failure_deliver PUT is a partial create: never recreated
  const { client, calls } = fake({
    [POST_CREATE]: planned, [LIST]: [planned],
    'PUT /api/cron/jobs/j1?profile=haru': () => { throw httpError(500); },
  });
  const err = await createRoutineAdvanced(client, { ...basics, failureDeliver: 'inbox' }).catch((e: unknown) => e);
  assert(err instanceof RoutineCreatePartial);
  assert.equal(err.stage, 'failure_deliver');
  assert.deepEqual(err.job, { id: 'j1', profile: 'haru' });
  assert.deepEqual(calls.map((c) => c[0]), ['POST', 'GET', 'PUT'], 'no second create');
}
{
  // ownership check fails: no PUT at all, still partial
  const { client, calls } = fake({ [POST_CREATE]: planned, [LIST]: [] });
  const err = await createRoutineAdvanced(client, { ...basics, failureDeliver: 'local' }).catch((e: unknown) => e);
  assert(err instanceof RoutineCreatePartial);
  assert.equal(err.stage, 'failure_deliver');
  assert.deepEqual(calls.map((c) => c[0]), ['POST', 'GET']);
}
{
  const answer = (status: number) => fake({ [POST_CREATE]: () => { throw httpError(status); } }).client;
  await assert.rejects(createRoutineAdvanced(answer(400), basics), CronRefused);
  await assert.rejects(createRoutineAdvanced(answer(422), basics), CronRefused);
  await assert.rejects(createRoutineAdvanced(answer(404), basics), CreateUnsupported);
  const scheduler = await createRoutineAdvanced(answer(424), basics).catch((e: unknown) => e);
  assert(scheduler instanceof RoutineCreatePartial && scheduler.stage === 'scheduler');
  const dev = fake({}, { devAttach: true });
  await assert.rejects(createRoutineAdvanced(dev.client, basics), HttpRequired);
  assert.deepEqual(dev.calls, []);
}

// ---------------------------------------------------------------- paused duplicate (HTTP)
const draftId = '11111111-1111-4111-8111-111111111111';
const PREFLIGHT = `GET /api/cron/jobs/paused/${draftId}?profile=haru`;
const PAUSED_POST = `POST /api/cron/jobs/paused/${draftId}?profile=haru&expected_install=inst-1&expected_profile=haru`;
const copySpec: NewRoutineAdvanced = {
  ...basics, title: '朝の予定のコピー', continuity: true, timezone: 'Asia/Tokyo', catchUp: false, graceMinutes: 15,
  model: 'gpt-x', provider: 'openrouter', failureDeliver: null,
};
{
  const { client, calls } = fake({
    [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' }, [PAUSED_POST]: pausedRaw,
  });
  const made = await duplicateRoutine(client, copySpec, draftId);
  assert.deepEqual(made, { id: 'copy1', profile: 'haru' });
  assert.deepEqual(calls.map((c) => `${c[0]} ${c[1]}`), [PREFLIGHT, PAUSED_POST]);
  const body = bodyOf(calls[1]);
  assert.equal(body.paused, true);
  assert.equal(body.name, '[bot:haru] 朝の予定のコピー');
  assert.deepEqual(body.context_from, ['self']);
  assert.equal(body.timezone, 'Asia/Tokyo');
  assert.equal(body.catch_up, false);
  assert.equal(body.grace_minutes, 15);
  assert.equal(body.model, 'gpt-x');
  assert.equal(body.provider, 'openrouter');
  assert.equal('failure_deliver' in body, false);
}
{
  // failure_deliver on a paused copy: ownership-checked PUT after the paused POST
  const updated = { ...pausedRaw, failure_deliver: 'inbox' };
  const { client, calls } = fake({
    [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' }, [PAUSED_POST]: pausedRaw,
    [LIST]: [pausedRaw], 'PUT /api/cron/jobs/copy1?profile=haru': updated,
  });
  await duplicateRoutine(client, { ...copySpec, failureDeliver: 'inbox' }, draftId);
  assert.deepEqual(calls.map((c) => `${c[0]} ${c[1]}`), [
    PREFLIGHT, PAUSED_POST, LIST, 'PUT /api/cron/jobs/copy1?profile=haru',
  ]);
  assert.deepEqual(bodyOf(calls[3]), { updates: { failure_deliver: 'inbox' } });
}
{
  // old server (no paused route): polite unsupported, never an ordinary POST
  const { client, calls } = fake({});
  await assert.rejects(duplicateRoutine(client, copySpec, draftId), PausedCreateUnsupported);
  assert.deepEqual(calls.map((c) => `${c[0]} ${c[1]}`), [PREFLIGHT]);
  const olderPost = fake({
    [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' },
    [PAUSED_POST]: () => { throw httpError(404); },
  });
  await assert.rejects(duplicateRoutine(olderPost.client, copySpec, draftId), PausedCreateUnsupported);
  assert.deepEqual(olderPost.calls.map((c) => c[0]), ['GET', 'POST'], 'no fallback create');
  assert(olderPost.calls.every((c) => c[1].includes('/paused/')));
}
{
  // a response that is not confirmed paused is an unconfirmed partial: no retry, no PUT
  for (const bad of [
    { ...pausedRaw, enabled: true, state: 'scheduled', next_run_at: '2026-12-10T07:00:00+09:00' },
    { ...pausedRaw, next_run_at: '2026-12-10T07:00:00+09:00' },
    { ...pausedRaw, profile: 'other' },
  ]) {
    const { client, calls } = fake({ [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' }, [PAUSED_POST]: bad });
    const err = await duplicateRoutine(client, copySpec, draftId).catch((e: unknown) => e);
    assert(err instanceof RoutineCreatePartial);
    assert.equal(err.stage, 'unconfirmed');
    assert.equal(err.job.id, 'copy1');
    assert.deepEqual(calls.map((c) => c[0]), ['GET', 'POST']);
  }
}
{
  // failure_deliver PUT fails after the paused copy: partial failure_deliver, still one create POST
  const { client, calls } = fake({
    [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' }, [PAUSED_POST]: pausedRaw, [LIST]: [pausedRaw],
    'PUT /api/cron/jobs/copy1?profile=haru': () => { throw TypeError('Network request failed'); },
  });
  const err = await duplicateRoutine(client, { ...copySpec, failureDeliver: 'inbox' }, draftId).catch((e: unknown) => e);
  assert(err instanceof RoutineCreatePartial && err.stage === 'failure_deliver');
  assert.deepEqual(err.job, { id: 'copy1', profile: 'haru' });
  assert.deepEqual(calls.map((c) => c[0]), ['GET', 'POST', 'GET', 'PUT']);
  assert.equal(calls.filter((c) => c[0] === 'POST').length, 1);
}
{
  // 409 on the paused POST: may already be saved / profile busy; never falls back
  const { client, calls } = fake({
    [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' },
    [PAUSED_POST]: () => { throw httpError(409); },
  });
  await assert.rejects(duplicateRoutine(client, copySpec, draftId), RoutinePausedConflict);
  assert.deepEqual(calls.map((c) => c[0]), ['GET', 'POST']);
  const dev = fake({}, { devAttach: true });
  await assert.rejects(duplicateRoutine(dev.client, copySpec, draftId), HttpRequired);
  assert.deepEqual(dev.calls, []);
}

// ---------------------------------------------------------------- demo duplicate uses the existing RPC, then pause
{
  let pauseResult: unknown = { success: true, job: { job_id: 'copy1', enabled: false, state: 'paused' } };
  const { client, calls, rpcCalls } = fake({
    'cron.manage add': { success: true, job_id: 'copy1' },
    'cron.manage pause': () => pauseResult,
  }, { demo: true });
  const made = await duplicateRoutine(client, copySpec, draftId);
  assert.deepEqual(made, { id: 'copy1', profile: 'haru' });
  assert.deepEqual(calls, [], 'demo never POSTs /api/cron/jobs');
  assert.deepEqual(rpcCalls.map((c) => [c[0], c[1].action]), [['cron.manage', 'add'], ['cron.manage', 'pause']]);
  assert.deepEqual(rpcCalls[0][1], {
    action: 'add', name: '[bot:haru] 朝の予定のコピー', schedule: '0 7 * * *', prompt: 'まとめて',
    continuity: true, deliver: 'local', profile: 'haru',
  });
  assert.deepEqual(rpcCalls[1][1], { action: 'pause', name: 'copy1', profile: 'haru' });

  // pause refusal: the copy exists but is not proven paused -> partial
  pauseResult = { success: false, error: 'refused' };
  const err = await duplicateRoutine(client, copySpec, draftId).catch((e: unknown) => e);
  assert(err instanceof RoutineCreatePartial && err.stage === 'pause');
  // a pause answer still armed: unconfirmed
  pauseResult = { success: true, job: { job_id: 'copy1', enabled: true, state: 'scheduled' } };
  const err2 = await duplicateRoutine(client, copySpec, draftId).catch((e: unknown) => e);
  assert(err2 instanceof RoutineCreatePartial && err2.stage === 'unconfirmed');
}

// ---------------------------------------------------------------- focusAt matching
{
  const run = (id: string, startedAt: number, endedAt: number | null = null): RunRow => ({
    id, sessionId: id, startedAt, endedAt, status: endedAt === null ? 'running' : 'ok', reason: null, preview: '',
  });
  const base = new Date(2026, 11, 9, 7, 0).getTime();
  const min = 60_000;
  const a = run('a', base, base + 40 * 1000);
  const b = run('b', base + 24 * 60 * min, base + 24 * 60 * min + 40 * 1000);
  const rows = [b, a];
  assert.equal(findRunForFocus(rows, base)?.id, 'a', 'exact start');
  assert.equal(findRunForFocus(rows, base + 25 * 1000)?.id, 'a', 'completion inside the run span');
  assert.equal(findRunForFocus(rows, base + (RUN_FOCUS_TOLERANCE_MS + 39 * 1000))?.id, 'a', 'just inside the tolerance');
  assert.equal(findRunForFocus(rows, base + RUN_FOCUS_TOLERANCE_MS + 41 * 1000), null, 'far from every run');
  assert.equal(findRunForFocus(rows, b.startedAt + 30 * min), null, 'a far future focus is no run');
  assert.equal(findRunForFocus([run('live', base, null)], base + 5 * min)?.id, 'live', 'a running run uses its start');
  assert.equal(findRunForFocus([run('live', base, null)], base + 30 * min), null);
  assert.equal(findRunForFocus([], base), null);
  assert.equal(findRunForFocus([a], base - 10 * min)?.id, 'a', 'slightly early (scheduler rounding)');
  // nearest wins when two spans are inside the window
  const early = run('early', base, base + 1000);
  const late = run('late', base + 14 * min, base + 15 * min);
  assert.equal(findRunForFocus([late, early], base + 13 * min)?.id, 'late');
  assert.equal(findRunForFocus([late, early], base + 2 * min)?.id, 'early');
}

console.log('today editor: hourly cron/legacy, advanced payload, POST create/failure_deliver, paused duplicate, demo RPC, focusAt: ok');
