import assert from 'node:assert/strict';
import { branchSession, chatProfile, type ChatTransport } from '../src/features/chat/logic/api';
import { branchError, branchTargets, liveTarget } from '../src/features/chat/logic/branch';
import { transcript, type ThreadItem, type Wire } from '../src/features/chat/logic/thread';

const saved = transcript([
  { role: 'user', text: '同じ入力', row_id: 1 },
  { role: 'assistant', text: '確認します', row_id: 3 },
  { role: 'tool', text: '結果', row_id: 4 },
  { role: 'user', text: '同じ入力', row_id: 7 },
  { role: 'assistant', text: '回答', row_id: 11 },
  { role: 'assistant', text: '追記', row_id: 13 },
], 'page');
const live: ThreadItem[] = ['a', 'b'].map((id) => ({ type: 'user', id, submissionId: id, status: 'sent', text: '同じ入力' }));
const targets = branchTargets([...saved, ...live,
  { type: 'user', id: 'row:20', status: 'uncertain', text: '未保存' },
  ...transcript([
    { role: 'user', text: '/skill', row_id: 21, display_kind: 'skill_invocation' },
    { role: 'user', text: '省略', row_id: 22, content: '全文' },
    { role: 'user', text: '旧', row_id: 23, archived: true },
  ], 'page'),
], false);
assert.equal(targets.size, 2);
assert.deepEqual(targets.get('row:1'), { rowId: 1, first: true, editThrough: undefined, branchThrough: 4 });
assert.deepEqual(targets.get('row:7'), { rowId: 7, first: false, editThrough: 4, branchThrough: 13 });
const partial = branchTargets(saved.slice(3), true).get('row:7');
assert.equal(partial?.first, false);
assert.equal(partial?.editThrough, undefined);
assert.equal(partial?.branchThrough, 13);
assert.deepEqual(liveTarget(live, 'a', saved), targets.get('row:1'));
assert.deepEqual(liveTarget([...saved.slice(0, 3), live[1]], 'b', saved), targets.get('row:7'));
assert.equal(liveTarget(live.slice(1), 'b', saved), undefined);
assert.equal(liveTarget([...saved.slice(0, 3), live[1]], 'b', saved.slice(3)), undefined);
const blocked = branchTargets(transcript([
  { role: 'user', text: '前', row_id: 2 }, { role: 'system', text: '要約', row_id: 3, row_kind: 'compaction' },
  { role: 'user', text: '後', row_id: 4 },
], 'page'), false);
assert.equal(blocked.get('row:2')?.branchThrough, undefined);
assert.equal(blocked.get('row:4')?.editThrough, undefined);
assert.equal(blocked.get('row:4')?.first, false);

const refusal = (reason: string) => Object.assign(Error('refused'), { data: { reason } });
function fake({ errors = [], generation = 5, response = { branched_session_id: 'child' }, dev = false, missing = false }:
  { errors?: string[]; generation?: number; response?: Wire; dev?: boolean; missing?: boolean } = {}) {
  const calls: string[] = [], mutations: Wire[] = [];
  const t = {
    async requestJson(path: string) {
      calls.push('snapshot');
      assert.equal(path, `/api/sessions/parent/mutation-snapshot?profile=${encodeURIComponent(chatProfile())}`);
      if (dev) throw Error('No HTTP session');
      return { runtime_revision: 9 + mutations.length, runtime_generation: mutations.length ? generation : 5 };
    },
    async writeRpc(method: string, p: Wire) {
      calls.push(method);
      assert.equal(p.profile, chatProfile());
      assert.equal(p.session_id, 'parent');
      if (method === 'session.resume') return { session_id: 'parent', subscription_id: 'sub', revision: 8, execution_generation: missing ? null : 2 };
      if (method === 'session.detach') return assert.equal(p.subscription_id, 'sub');
      assert.equal(method, 'session.mutate');
      mutations.push(p);
      const reason = errors.shift();
      if (reason) throw refusal(reason);
      return response;
    },
  } as unknown as ChatTransport;
  return { calls, mutations, run: () => branchSession(t, 'parent', 13) };
}
{
  const { run, calls, mutations } = fake();
  assert.equal(await run(), 'child');
  assert.deepEqual(calls, ['snapshot', 'session.mutate']);
  assert.ok(mutations[0].request_id);
  assert.deepEqual(mutations[0], { session_id: 'parent', profile: chatProfile(), operation: 'branch', payload: { through_message_id: 13 },
    expected_revision: 9, expected_generation: 5, request_id: mutations[0].request_id });
}
{
  const { run, calls, mutations } = fake({ errors: ['revision_conflict'] });
  assert.equal(await run(), 'child');
  assert.deepEqual(calls, ['snapshot', 'session.mutate', 'snapshot', 'session.mutate']);
  assert.notEqual(mutations[0].request_id, mutations[1].request_id);
  assert.equal(mutations[1].expected_revision, 10);
  assert.equal(mutations[1].expected_generation, 5);
  const twice = fake({ errors: ['revision_conflict', 'revision_conflict'] });
  await assert.rejects(twice.run());
  assert.equal(twice.mutations.length, 2);
  const changed = fake({ errors: ['revision_conflict'], generation: 6 });
  await assert.rejects(changed.run(), /セッションが更新されました/);
  assert.equal(changed.mutations.length, 1);
}
for (const reason of ['stale_generation', 'session_busy', 'invalid_params']) {
  const { run, calls } = fake({ errors: [reason] });
  await assert.rejects(run(), refusal(reason));
  assert.deepEqual(calls, ['snapshot', 'session.mutate']);
  assert.match(branchError(refusal(reason)), /読み込み直して|実行中|圧縮済み/);
}
for (const response of [{}, { branched_session_id: 3 }, { branched_session_id: '  ' }, { branched_session_id: 'parent' }])
  await assert.rejects(fake({ response }).run(), /分岐先/);
{
  const { run, calls, mutations } = fake({ dev: true });
  assert.equal(await run(), 'child');
  assert.deepEqual(calls, ['snapshot', 'session.resume', 'session.detach', 'session.mutate']);
  assert.equal(mutations[0].expected_revision, 8);
  assert.equal(mutations[0].expected_generation, 2);
  const missing = fake({ dev: true, missing: true });
  await assert.rejects(missing.run(), /セッション情報を取得できません/);
  assert.deepEqual(missing.calls, ['snapshot', 'session.resume', 'session.detach']);
}
console.log('chat branch: ok');
