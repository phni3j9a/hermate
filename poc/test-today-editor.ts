// bun poc/test-today-editor.ts — routine create/duplicate/focus logic against fake gateways; no network.
import assert from 'node:assert/strict';
import {
  composeSchedule, defaultDraft, draftFromSchedule, draftSummary, findRunForFocus, FREQS, RUN_FOCUS_TOLERANCE_MS, sameSchedule,
  type RunRow,
} from '../src/hermes/routines/routine-format';
import {
  CopyUnsupported, createRoutine, CreateUnsupported, createRoutineAdvanced, CronRefused, duplicateRoutine,
  HttpRequired, keepInternalDelivery, needsHttpCreate, newRoutinePayload, PausedCreateUnsupported, repeatableSchedule,
  RoutineBusy, RoutineCreatePartial, RoutinePausedConflict, toRoutine, type NewRoutineAdvanced, type RoutineClient,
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
assert.deepEqual(FREQS.map((x) => x.value), ['once', 'hourly', 'daily', 'weekdays', 'weekly', 'monthly', 'interval', 'advanced']);
const basics: NewRoutineAdvanced = {
  profile: 'haru', title: ' 朝の予定 ', prompt: ' まとめて ', schedule: ' 0 7 * * * ', repeat: null,
  deliver: '', continuity: false, failureDeliver: null, timezone: '', catchUp: null, graceMinutes: null, model: '', provider: '',
};
{
  assert.equal(needsHttpCreate(basics), false);
  assert.equal(needsHttpCreate({ ...basics, continuity: true }), false, 'continuity alone rides cron.manage add');
  assert.deepEqual(newRoutinePayload(basics), {
    name: '[bot:haru] 朝の予定', prompt: 'まとめて', schedule: '0 7 * * *', deliver: 'local',
  });
  for (const patch of [
    { failureDeliver: 'local' }, { timezone: 'Asia/Tokyo' }, { catchUp: false }, { graceMinutes: 0 },
    { model: 'gpt-x' }, { provider: 'openrouter' }, { contextFrom: ['other'] }, { enabledToolsets: [] },
    { enabledToolsets: ['read'] },
  ] satisfies Partial<NewRoutineAdvanced>[]) {
    assert.equal(needsHttpCreate({ ...basics, ...patch }), true, JSON.stringify(patch));
  }
  assert.equal(needsHttpCreate({ ...basics, contextFrom: ['self'] }), false, 'self alone is not an extra context ref');

  const full = newRoutinePayload({
    ...basics,
    continuity: true, failureDeliver: 'inbox', timezone: ' Asia/Tokyo ', catchUp: false, graceMinutes: 0,
    model: ' gpt-x ', provider: ' openrouter ', repeat: 3, deliver: 'bot-chat', contextFrom: ['other', 'self'],
    enabledToolsets: [' read ', '', 'web'],
  });
  assert.deepEqual(full, {
    name: '[bot:haru] 朝の予定', prompt: 'まとめて', schedule: '0 7 * * *', deliver: 'bot-chat', repeat: 3,
    context_from: ['other', 'self'], timezone: 'Asia/Tokyo', catch_up: false, grace_minutes: 0, model: 'gpt-x', provider: 'openrouter',
    enabled_toolsets: ['read', 'web'],
  });
  assert.equal('failure_deliver' in full, false, 'failure_deliver is never part of the create POST body');
  assert.deepEqual(newRoutinePayload({ ...basics, enabledToolsets: [] }).enabled_toolsets, [], '[] is kept, not dropped');
  assert.equal('enabled_toolsets' in newRoutinePayload(basics), false, 'no allowlist key when unrestricted');
  assert.deepEqual(newRoutinePayload({ ...basics, contextFrom: ['other'] }).context_from, ['other']);
  assert.equal(newRoutinePayload({ ...basics, repeat: 1 }).repeat, 1);

  // continuity alone can be created by cron.manage add: only the RPC goes out
  const rpcOnly = fake({ 'cron.manage add': { success: true, job_id: 'r1' } });
  await createRoutine(rpcOnly.client, {
    profile: 'haru', title: '朝の予定', prompt: 'まとめて', schedule: '0 7 * * *', repeat: null, deliver: 'local', continuity: true,
  });
  assert.deepEqual(rpcOnly.calls, []);
  assert.deepEqual(rpcOnly.rpcCalls.map(([m, p]) => [m, p.action]), [['cron.manage', 'add']]);
  assert.deepEqual(rpcOnly.rpcCalls[0][1], {
    action: 'add', name: '[bot:haru] 朝の予定', schedule: '0 7 * * *', prompt: 'まとめて', continuity: true, deliver: 'local', profile: 'haru',
  });
}
{
  // advanced cron keeps a run limit; non-cron advanced text and one-offs do not offer one
  assert.equal(repeatableSchedule('advanced', '*/15 * * * *'), true);
  assert.equal(repeatableSchedule('advanced', '0 9 * * 1,3,5'), true);
  assert.equal(repeatableSchedule('advanced', 'every monday 9am'), false);
  assert.equal(repeatableSchedule('once', 'in 30m'), false);
  assert.equal(repeatableSchedule('daily', '0 7 * * *'), true);

  // switching the assignee drops external success / failure targets but keeps chat / inbox / local
  assert.equal(keepInternalDelivery('bot-chat,telegram,inbox', ''), 'bot-chat,inbox');
  assert.equal(keepInternalDelivery('telegram', ''), '', 'an external-only success target clears');
  assert.equal(keepInternalDelivery('telegram:123,inbox', null), 'inbox');
  assert.equal(keepInternalDelivery('telegram', null), null, 'an external-only failure target falls back to same-as-success');
  assert.equal(keepInternalDelivery('local,discord', null), 'local');
  assert.equal(keepInternalDelivery('bot-chat:haru,discord', null), 'bot-chat:haru');
  assert.equal(keepInternalDelivery(null, null), null);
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

// ---------------------------------------------------------------- parsed allowlists / copy guard / constant PUT rules
const draftId = '11111111-1111-4111-8111-111111111111';
const PREFLIGHT = `GET /api/cron/jobs/paused/${draftId}?profile=haru`;
const PAUSED_POST = `POST /api/cron/jobs/paused/${draftId}?profile=haru&expected_install=inst-1&expected_profile=haru`;
const pausedNew = { ...pausedRaw, id: 'j1' };
const PUT_NEW = 'PUT /api/cron/jobs/j1?profile=haru';
const RESUME = 'cron.manage resume';
{
  assert.equal(toRoutine(planned)!.enabledToolsets, null);
  assert.deepEqual(toRoutine({ ...planned, enabled_toolsets: [] })!.enabledToolsets, []);
  assert.deepEqual(toRoutine({ ...planned, enabled_toolsets: ['read', ' web '] })!.enabledToolsets, ['read', 'web']);
  assert.equal(toRoutine({ ...planned, enabled_toolsets: [] })!.copyBlocked, null, 'an allowlist is carried, not a copy block');
  for (const over of [
    { enabled_toolsets: 'unexpected' }, { script: '/tmp/job.py' }, { no_agent: true }, { skills: ['research'] }, { skill: 'research' },
    { workdir: '/tmp/work' }, { base_url: 'https://api.example.test' }, { monitor_script: 'mon.py' },
    { monitor_url: 'https://example.test/hook' }, { origin: { platform: 'telegram', chat_id: '1' } },
    { attach_to_session: false }, { reasoning_effort: 'high' }, { wrap_response: false }, { interpreter: 'python3' },
  ]) {
    const source = toRoutine({ ...planned, ...over })!;
    assert(source.copyBlocked, `copy guard: ${JSON.stringify(over)}`);
  }
  assert.equal(toRoutine({ ...planned, script: null, no_agent: false, skills: [], skill: null, origin: null })!.copyBlocked, null);
}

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
  // failure_deliver on a NEW routine: paused create -> prove paused -> PUT failure_deliver -> prove it -> resume
  const resumed = { success: true, job: { job_id: 'j1', name: '[bot:haru] 朝の予定', enabled: true, state: 'scheduled', schedule: '0 7 * * *' } };
  const { client, calls, rpcCalls } = fake({
    [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' },
    [PAUSED_POST]: pausedNew,
    [LIST]: [pausedNew],
    [PUT_NEW]: { ...pausedNew, failure_deliver: 'inbox' },
    [RESUME]: resumed,
  });
  const made = await createRoutineAdvanced(client, { ...basics, failureDeliver: 'inbox', catchUp: true }, draftId);
  assert.deepEqual(calls.map((c) => `${c[0]} ${c[1]}`), [PREFLIGHT, PAUSED_POST, LIST, PUT_NEW]);
  assert.deepEqual(rpcCalls.map(([m, p]) => [m, p.action]), [['cron.manage', 'resume']]);
  assert.deepEqual(rpcCalls[0][1], { action: 'resume', name: 'j1', profile: 'haru' });
  assert.equal(bodyOf(calls[1]).paused, true);
  assert.equal(bodyOf(calls[1]).catch_up, true);
  assert.equal('failure_deliver' in bodyOf(calls[1]), false);
  assert.deepEqual(bodyOf(calls[3]), { updates: { failure_deliver: 'inbox' } });
  assert.equal(new Headers(calls[3][2]?.headers).get('content-type'), 'application/json');
  assert.equal(made.failureDeliver, 'inbox');
  assert.equal(made.enabled, true);
  assert.equal(made.id, 'j1');
}
{
  // the failure_deliver PUT must answer with the job still paused and carrying the requested target
  for (const bad of [
    pausedNew,
    { ...pausedNew, failure_deliver: 'local' },
    { ...pausedNew, failure_deliver: 'inbox', enabled: true, state: 'scheduled', next_run_at: '2026-12-10T07:00:00+09:00' },
    { ...pausedNew, failure_deliver: 'inbox', profile: 'other' },
  ]) {
    const { client, calls, rpcCalls } = fake({
      [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' }, [PAUSED_POST]: pausedNew, [LIST]: [pausedNew], [PUT_NEW]: bad,
    });
    const err = await createRoutineAdvanced(client, { ...basics, failureDeliver: 'inbox' }, draftId).catch((e: unknown) => e);
    assert(err instanceof RoutineCreatePartial);
    assert.equal(err.stage, 'failure_deliver');
    assert.deepEqual(calls.map((c) => `${c[0]} ${c[1]}`), [PREFLIGHT, PAUSED_POST, LIST, PUT_NEW]);
    assert.deepEqual(rpcCalls, [], 'resume only after the PUT is verified');
  }
}
{
  // a failed failure_deliver PUT is a partial create: never recreated or resumed
  const { client, calls, rpcCalls } = fake({
    [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' }, [PAUSED_POST]: pausedNew, [LIST]: [pausedNew],
    [PUT_NEW]: () => { throw httpError(500); },
  });
  const err = await createRoutineAdvanced(client, { ...basics, failureDeliver: 'inbox' }, draftId).catch((e: unknown) => e);
  assert(err instanceof RoutineCreatePartial);
  assert.equal(err.stage, 'failure_deliver');
  assert.deepEqual(err.job, { id: 'j1', profile: 'haru' });
  assert.deepEqual(calls.map((c) => c[0]), ['GET', 'POST', 'GET', 'PUT'], 'no second create');
  assert.deepEqual(rpcCalls, []);
}
{
  // ownership / profile / id / paused must be proven before the PUT
  for (const listed of [
    [],
    [{ ...pausedNew, id: 'other' }],
    [{ ...pausedNew, profile: 'other' }],
    [{ ...pausedNew, enabled: true, state: 'scheduled' }],
    [{ ...pausedNew, next_run_at: '2026-12-10T07:00:00+09:00' }],
  ]) {
    const { client, calls, rpcCalls } = fake({
      [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' }, [PAUSED_POST]: pausedNew, [LIST]: listed, [PUT_NEW]: pausedNew,
    });
    const err = await createRoutineAdvanced(client, { ...basics, failureDeliver: 'local' }, draftId).catch((e: unknown) => e);
    assert(err instanceof RoutineCreatePartial && err.stage === 'failure_deliver');
    assert.deepEqual(calls.map((c) => c[0]), ['GET', 'POST', 'GET'], 'no PUT without ownership and paused proof');
    assert.deepEqual(rpcCalls, []);
  }
}
{
  // old server without the paused route: unsupported, never a normal armed POST
  const noRoute = fake({});
  await assert.rejects(createRoutineAdvanced(noRoute.client, { ...basics, failureDeliver: 'inbox' }, draftId), PausedCreateUnsupported);
  assert.deepEqual(noRoute.calls.map((c) => `${c[0]} ${c[1]}`), [PREFLIGHT]);
  assert.deepEqual(noRoute.rpcCalls, []);
  const oldPost = fake({
    [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' },
    [PAUSED_POST]: () => { throw httpError(404); },
  });
  await assert.rejects(createRoutineAdvanced(oldPost.client, { ...basics, failureDeliver: 'inbox' }, draftId), PausedCreateUnsupported);
  assert.deepEqual(oldPost.calls.map((c) => c[0]), ['GET', 'POST'], 'no fallback create or resume');
  assert(oldPost.calls.every((c) => c[1].includes('/paused/')));
  assert.deepEqual(oldPost.rpcCalls, []);
}
{
  // paused POST status mapping and unknown answers (never retried, never resumed)
  const answer = (status: number) => fake({
    [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' }, [PAUSED_POST]: () => { throw httpError(status); },
  });
  for (const status of [400, 422, 409, 424, 503]) {
    const f = answer(status);
    const err = await createRoutineAdvanced(f.client, { ...basics, failureDeliver: 'inbox' }, draftId).catch((e: unknown) => e);
    if (status === 400 || status === 422) assert(err instanceof CronRefused);
    else if (status === 409) assert(err instanceof RoutinePausedConflict);
    else if (status === 424) assert(err instanceof RoutineCreatePartial && err.stage === 'scheduler');
    else assert(err instanceof RoutineCreatePartial && err.stage === 'unknown');
    assert.deepEqual(f.calls.map((c) => c[0]), ['GET', 'POST']);
    assert.deepEqual(f.rpcCalls, []);
  }
  const transport = fake({
    [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' },
    [PAUSED_POST]: () => { throw TypeError('Network request failed'); },
  });
  const unknown = await createRoutineAdvanced(transport.client, { ...basics, failureDeliver: 'inbox' }, draftId).catch((e: unknown) => e);
  assert(unknown instanceof RoutineCreatePartial && unknown.stage === 'unknown');
  assert.deepEqual(transport.calls.map((c) => c[0]), ['GET', 'POST'], 'one paused POST only');
  assert.deepEqual(transport.rpcCalls, []);
  for (const bad of [
    { ...pausedNew, enabled: true, state: 'scheduled' },
    { ...pausedNew, next_run_at: '2026-12-10T07:00:00+09:00' },
    { ...pausedNew, profile: 'other' },
  ]) {
    const f = fake({ [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' }, [PAUSED_POST]: bad });
    const err = await createRoutineAdvanced(f.client, { ...basics, failureDeliver: 'inbox' }, draftId).catch((e: unknown) => e);
    assert(err instanceof RoutineCreatePartial && err.stage === 'unconfirmed');
    assert.deepEqual(f.calls.map((c) => c[0]), ['GET', 'POST']);
    assert.deepEqual(f.rpcCalls, []);
  }
}
{
  // resume is only attempted after failure_deliver is saved; a failed/unconfirmed resume is a partial, never retried
  const base = {
    [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' }, [PAUSED_POST]: pausedNew, [LIST]: [pausedNew],
    [PUT_NEW]: { ...pausedNew, failure_deliver: 'inbox' },
  };
  for (const resume of [
    { success: false, error: 'busy' },
    { success: true, job: { job_id: 'j1', name: '[bot:haru] 朝の予定', enabled: false, state: 'paused' } },
    { success: true, job: { job_id: 'other', name: '[bot:haru] 朝の予定', enabled: true, state: 'scheduled' } },
  ]) {
    const f = fake({ ...base, [RESUME]: resume });
    const err = await createRoutineAdvanced(f.client, { ...basics, failureDeliver: 'inbox' }, draftId).catch((e: unknown) => e);
    assert(err instanceof RoutineCreatePartial && err.stage === 'resume');
    assert.deepEqual(f.calls.map((c) => c[0]), ['GET', 'POST', 'GET', 'PUT'], 'no recreate after an attempted resume');
    assert.deepEqual(f.rpcCalls.map(([m, p]) => [m, p.action]), [['cron.manage', 'resume']]);
  }
  const transport = fake({ ...base, [RESUME]: () => { throw TypeError('Network request failed'); } });
  const lost = await createRoutineAdvanced(transport.client, { ...basics, failureDeliver: 'inbox' }, draftId).catch((e: unknown) => e);
  assert(lost instanceof RoutineCreatePartial && lost.stage === 'resume');
  assert.equal(transport.calls.filter((c) => c[0] === 'POST').length, 1);
  assert.deepEqual(transport.rpcCalls.map(([m, p]) => [m, p.action]), [['cron.manage', 'resume']]);
  const ack = fake({ ...base, [RESUME]: { success: true } });
  const made = await createRoutineAdvanced(ack.client, { ...basics, failureDeliver: 'inbox' }, draftId);
  assert.equal(made.enabled, true);
  assert.equal(made.failureDeliver, 'inbox');
}
{
  const answer = (status: number) => fake({ [POST_CREATE]: () => { throw httpError(status); } }).client;
  await assert.rejects(createRoutineAdvanced(answer(400), basics), CronRefused);
  await assert.rejects(createRoutineAdvanced(answer(422), basics), CronRefused);
  await assert.rejects(createRoutineAdvanced(answer(404), basics), CreateUnsupported);
  await assert.rejects(createRoutineAdvanced(answer(409), basics), RoutineBusy);
  const scheduler = await createRoutineAdvanced(answer(424), basics).catch((e: unknown) => e);
  assert(scheduler instanceof RoutineCreatePartial && scheduler.stage === 'scheduler');
  const lostFake = fake({ [POST_CREATE]: () => { throw TypeError('Network request failed'); } });
  const lost = await createRoutineAdvanced(lostFake.client, basics).catch((e: unknown) => e);
  assert(lost instanceof RoutineCreatePartial && lost.stage === 'unknown');
  assert.deepEqual(lostFake.calls.map((c) => c[0]), ['POST'], 'one unconfirmed POST, never retried');
  assert.deepEqual(lostFake.rpcCalls, []);
  const dev = fake({}, { devAttach: true });
  await assert.rejects(createRoutineAdvanced(dev.client, basics), HttpRequired);
  await assert.rejects(createRoutineAdvanced(dev.client, { ...basics, failureDeliver: 'inbox' }), HttpRequired);
  assert.deepEqual(dev.calls, []);
}

// ---------------------------------------------------------------- paused duplicate (HTTP)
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
  // a source allowlist (including []) is passed on the create POST and must come back unchanged; still no resume
  for (const tools of [[], ['read', 'web']]) {
    const source = toRoutine({ ...planned, id: 'src1', profile: 'haru', enabled_toolsets: tools })!;
    const { client, calls, rpcCalls } = fake({
      [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' },
      [PAUSED_POST]: { ...pausedRaw, enabled_toolsets: tools },
    });
    const made = await duplicateRoutine(client, { ...copySpec, enabledToolsets: undefined }, draftId, source);
    assert.deepEqual(made, { id: 'copy1', profile: 'haru' });
    assert.deepEqual(bodyOf(calls[1]).enabled_toolsets, tools);
    assert.equal(bodyOf(calls[1]).paused, true);
    assert.deepEqual(calls.map((c) => c[0]), ['GET', 'POST']);
    assert.deepEqual(rpcCalls, [], 'duplicates are never resumed');
  }
  // response missing or widening/altering the allowlist is a partial unconfirmed copy: no PUT / failure step / resume
  for (const [expected, returned] of [
    [[], undefined],
    [[], ['web']],
    [['read'], null],
    [['read'], ['read', 'web']],
  ] as const) {
    const source = toRoutine({ ...planned, id: 'src1', profile: 'haru', enabled_toolsets: [...expected] })!;
    const { client, calls, rpcCalls } = fake({
      [PREFLIGHT]: { install_id: 'inst-1', profile: 'haru' },
      [PAUSED_POST]: { ...pausedRaw, ...(returned === undefined ? {} : { enabled_toolsets: returned }) },
    });
    const err = await duplicateRoutine(client, { ...copySpec, failureDeliver: 'inbox' }, draftId, source).catch((e: unknown) => e);
    assert(err instanceof RoutineCreatePartial);
    assert.equal(err.stage, 'enabled_toolsets');
    assert.deepEqual(calls.map((c) => c[0]), ['GET', 'POST'], 'one paused POST only');
    assert.deepEqual(rpcCalls, []);
  }
  // special modes / constraints guard the copy before any create request
  for (const over of [
    { script: '/tmp/job.py' }, { no_agent: true }, { skills: ['research'] }, { workdir: '/tmp/work' },
    { base_url: 'https://api.example.test' }, { monitor_script: 'mon.py' }, { monitor_url: 'https://example.test/hook' },
  ]) {
    const source = toRoutine({ ...planned, id: 'src1', profile: 'haru', ...over })!;
    const { client, calls, rpcCalls } = fake({});
    await assert.rejects(duplicateRoutine(client, copySpec, draftId, source), CopyUnsupported);
    assert.deepEqual(calls, []);
    assert.deepEqual(rpcCalls, []);
  }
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

  // a demo copy cannot preserve an allowlist over the RPC, so it is refused instead of widening permissions
  const toolsSource = toRoutine({ ...planned, id: 'src1', profile: 'haru', enabled_toolsets: [] })!;
  const before = rpcCalls.length;
  await assert.rejects(duplicateRoutine(client, copySpec, draftId, toolsSource), CopyUnsupported);
  assert.equal(rpcCalls.length, before);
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

console.log('today editor: hourly cron/legacy, advanced payload, paused create/failure_deliver, toolsets copy guard, paused duplicate, demo RPC, focusAt: ok');
