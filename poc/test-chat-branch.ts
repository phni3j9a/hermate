import assert from 'node:assert/strict';
import { branchSession, chatProfile, readChatSnapshot, type ChatTransport } from '../src/features/chat/logic/api';
import { branchError, branchTarget } from '../src/features/chat/logic/branch';
import { transcript, type ChatSnapshot, type ThreadItem, type Wire } from '../src/features/chat/logic/thread';
import {
  branchAction, branchBlockReason, branchItems, branchRowId, branchTitleFor, branchWithUniqueTitle, editAction,
  isDuplicateTitleError, uniqueBranchTitle,
} from '../src/features/bots/branch-logic';
import { buildChatItems } from '../src/hermes/bots/canonical-chat';

const fresh: ChatSnapshot = { session_id: 'parent', execution_generation: 5, messages: [
  { role: 'user', content: '旧', row_id: 1, archived: true },
  { role: 'user', content: '最初', row_id: 2 },
  { role: 'assistant', tool_calls: [{ id: 'call', function: { name: 'read_file' } }], row_id: 3 },
  { role: 'tool', content: '結果', tool_call_id: 'call', row_id: 4 },
  { role: 'assistant', content: '回答', row_id: 5 },
  { role: 'user', content: '完了', display_kind: 'async_delegation_complete', row_id: 7 },
  { role: 'user', content: '同じ入力\n[image]', row_id: 8 },
  { role: 'tool', content: '中断', row_id: 13 },
  { role: 'user', content: [{ type: 'text', text: '次の入力' }], row_id: 14 },
] };
const target = (id: string, items: ThreadItem[] = []) => branchTarget(items, id, fresh).target;
assert.deepEqual(target('row:2'), { rowId: 2, editText: '最初', editThrough: undefined, branchThrough: 5, generation: 5 });
assert.deepEqual(target('row:8'), { rowId: 8, editText: '同じ入力', editThrough: 7, branchThrough: 13, generation: 5 });
assert.deepEqual(target('row:14'), { rowId: 14, editText: '次の入力', editThrough: 13, branchThrough: 14, generation: 5 });
assert.equal(target('row:7'), undefined);
for (const id of ['row:1', 'row:99']) {
  assert.equal(target(id), undefined);
  assert.match(branchTarget([], id, fresh).reason!, /圧縮済み/);
}
const live: ThreadItem[] = ['a', 'b'].map((id) => ({ type: 'user', id, submissionId: id, status: 'sent', text: id === 'a' ? '同じ入力' : '次の入力' }));
const edge = transcript([{ role: 'user', row_id: 7, text: '完了' }], 'page');
assert.deepEqual(target('a', [...edge, ...live]), target('row:8'));
assert.deepEqual(target('b', [...edge, ...live]), target('row:14'));
assert.equal(target('b', [...edge, live[1]]), undefined);
assert.equal(target('b', [...edge, { type: 'user', id: 'a', text: '違う', status: 'sent' }, live[1]]), undefined);
assert.equal(target('b', [{ ...edge[0], id: 'row:99' }, ...live]), undefined);
assert.equal(branchTarget(live, 'a', { ...fresh, messages: fresh.messages!.slice(-3) }).target?.branchThrough, 13);
assert.equal(branchTarget([], 'row:2', { ...fresh, messages: fresh.messages!.slice(0, 3) }).target?.branchThrough, 3);

{
  const repeated = { ...fresh, messages: [fresh.messages![6], { role: 'user', row_id: 14, content: '同じ入力' }] };
  const duplicate = branchTarget([live[0], { ...live[0], id: 'b' }], 'b', repeated);
  assert.equal(duplicate.target, undefined);
  assert.match(duplicate.reason!, /会話を開き直して/);
  const skill = { type: 'user', id: 's', status: 'sent', text: '/work 問題' } as const;
  const snapshot = { ...fresh, messages: [
    { role: 'user', row_id: 2, content: '[IMPORTANT: The user has invoked the "work" skill. ...]' },
    ...fresh.messages!.slice(5),
  ] };
  const wires = new Map([['s', 'expanded']]);
  assert.deepEqual(branchTarget([skill, ...live], 'a', snapshot, wires).target, target('row:8'));
  assert.equal(branchTarget([skill, ...live], 's', snapshot, wires).target, undefined);
  assert.equal(branchTarget([], 'row:2', snapshot).target, undefined);
  assert.equal(target('row:2', [{ ...skill, id: 'row:2', skill: true }]), undefined);
  const full = '長い本文'.repeat(5000);
  const display = transcript([{ role: 'user', row_id: 2, text: '長い…', truncated: true }], 'page');
  const stored = (content: unknown) => branchTarget(display, 'row:2', { ...fresh, messages: [{ role: 'user', row_id: 2, content }] }).target;
  assert.equal(stored(full)?.editText, full);
  const media = stored([{ type: 'text', text: '一部' }, { type: 'image_url', image_url: 'img' }]);
  assert.equal(media?.branchThrough, 2);
  assert.equal(media?.editText, undefined);
  // a compaction carrier (summary folded into the prompt) may be branched through, never edited as a prompt
  const row = (r: Wire) => branchTarget([], 'row:2', { ...fresh, messages: [{ role: 'user', row_id: 2, ...r }, fresh.messages![4]] }).target;
  const carrier = row({ content: '[PRIOR CONTEXT — for reference only; not a new message]\n質問\n[END OF PRIOR CONTEXT — COMPACTION SUMMARY BELOW]\n[CONTEXT COMPACTION — REFERENCE ONLY] ...' });
  assert.equal(carrier?.branchThrough, 5);
  assert.equal(carrier?.editText, undefined);
  assert.equal(row({ content: '質問', _compressed_summary: true })?.editText, undefined);
  assert.equal(row({ content: '[Message withheld: a pre_llm_call policy hook blocked it.]', display_metadata: { withheld_prompt: '元の入力' } })?.editText, '元の入力');
}

// --- #156 Bot Chat long-press: item adapter + edit/branch actions ---
{
  // buildChatItems gives transcript rows their numeric row id as key; the adapter maps them back to `row:<id>`
  // so the shared branchTarget boundary logic (incl. skill rejection and archived rows) is reused unchanged.
  const botItems = buildChatItems(fresh.messages!, new Date(0));
  const adapted = branchItems(botItems);
  assert.equal(branchRowId('2'), 'row:2');
  assert.equal(branchRowId('mine:s1'), null);
  assert.equal(branchRowId('day:2'), null);
  assert.equal(branchRowId('0'), null);
  const t2 = branchTarget(adapted, 'row:2', fresh).target;
  assert.deepEqual(t2, target('row:2'));
  assert.equal(t2!.editThrough, undefined); // first message: edit-resend starts a fresh draft
  assert.deepEqual(editAction(true, '最初の案を修正', t2!), { kind: 'edit-draft', initialPrompt: '最初の案を修正' });
  assert.deepEqual(editAction(false, '最初の案を修正', t2!), { kind: 'edit-draft', initialPrompt: '最初の案を修正' });
  const t8 = branchTarget(adapted, 'row:8', fresh).target;
  assert.deepEqual(t8, target('row:8'));
  assert.deepEqual(editAction(true, '修正案\n二行目', t8!), {
    kind: 'edit-branch', through: 7, generation: 5, title: '修正案', initialPrompt: '修正案\n二行目',
  });
  assert.deepEqual(editAction(false, '修正案', t8!), {
    kind: 'edit-branch', through: 7, generation: 5, initialPrompt: '修正案',
  });
  assert(!('title' in editAction(false, '修正案', t8!)));
  // branch-from-sheet titles: main names the branch after the user's text, side chats omit it
  assert.deepEqual(branchAction(true, '別案\n説明', t8!), { kind: 'branch', through: 13, generation: 5, title: '別案' });
  assert.deepEqual(branchAction(false, '別案', t8!), { kind: 'branch', through: 13, generation: 5 });
  assert.equal(branchTitleFor(true, '題'), '題');
  assert.equal(branchTitleFor(true, '  \n '), undefined);
  assert.equal(branchTitleFor(false, '題'), undefined);
  // a stored skill invocation is rejected by branchTarget through the adapter, as in the normal chat
  const skillRow = { role: 'user', content: '/work 問題', display_kind: 'skill_invocation', row_id: 20 };
  const skillItems = buildChatItems([...fresh.messages!, skillRow] as never, new Date(0));
  assert.equal(branchTarget(branchItems(skillItems), 'row:20', { ...fresh, messages: [...fresh.messages!, skillRow] as never }).target, undefined);
  // optimistic `mine:` tail rows are local-only: not persisted, and never treated as sent rows by the adapter
  const mine = [{ kind: 'user', key: 'mine:s1', text: '送信中' }] as never;
  const mineItems = branchItems(mine);
  assert.deepEqual(mineItems, [{ type: 'user', id: 'local:mine:s1', text: '送信中', status: 'sending' }]);
}
{
  const state = { draftWithoutSession: false, archived: false, canWrite: true, online: true, running: false };
  assert.equal(branchBlockReason(state, true), null);
  assert.equal(branchBlockReason({ ...state, draftWithoutSession: true }, true), '最初のメッセージを送信してから使えます');
  assert.equal(branchBlockReason({ ...state, archived: true }, true), 'アーカイブ済みの会話では使えません');
  assert.equal(branchBlockReason({ ...state, canWrite: false }, true), 'テストモードでは使えません');
  assert.equal(branchBlockReason({ ...state, online: false }, true), '接続していません');
  assert.equal(branchBlockReason(state, false), '未保存の発言');
  assert.equal(branchBlockReason({ ...state, running: true }, true), '実行中');
  assert.equal(branchBlockReason({ ...state, busy: true }, true), '実行中');
  assert.equal(branchBlockReason({ ...state, editing: true }, true), '入力を修正中');
  assert.equal(branchBlockReason({ ...state, draftWithoutSession: true }, false), '最初のメッセージを送信してから使えます');
}

const refusal = (reason: string) => Object.assign(Error('refused'), { data: { reason } });
function fake({ errors = [], generation = 5, response = { branched_session_id: 'child' }, dev = false, missing = false, resumeGeneration = 5 }:
  { errors?: string[]; generation?: number; response?: Wire; dev?: boolean; missing?: boolean; resumeGeneration?: number } = {}) {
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
      if (method === 'session.resume') {
        assert.deepEqual(p, { profile: chatProfile(), session_id: 'parent' });
        return { ...fresh, subscription_id: 'sub', revision: 8, execution_generation: missing && calls.includes('snapshot') ? null : resumeGeneration };
      }
      if (method === 'session.detach') return assert.equal(p.subscription_id, 'sub');
      assert.equal(method, 'session.mutate');
      mutations.push(p);
      const reason = errors.shift();
      if (reason === 'timeout') throw Error(reason);
      if (reason) throw refusal(reason);
      return response;
    },
  } as unknown as ChatTransport;
  async function run() {
    const snapshot = await readChatSnapshot(t, 'parent');
    const { target } = branchTarget([...edge, ...live], 'a', snapshot);
    assert.ok(target);
    return branchSession(t, 'parent', target.branchThrough, { generation: target.generation });
  }
  return { calls, mutations, run };
}
const read = ['session.resume', 'session.detach'];
{
  const { run, calls, mutations } = fake();
  assert.equal(await run(), 'child');
  assert.deepEqual(calls, [...read, 'snapshot', 'session.mutate']);
  assert.ok(mutations[0].request_id);
  assert.deepEqual(mutations[0], { session_id: 'parent', profile: chatProfile(), operation: 'branch', payload: { through_message_id: 13 },
    expected_revision: 9, expected_generation: 5, request_id: mutations[0].request_id });
  const stale = fake({ resumeGeneration: 4 });
  await assert.rejects(stale.run(), /セッションが更新されました/);
  assert.deepEqual(stale.calls, [...read, 'snapshot']);
}
{
  const { run, calls, mutations } = fake({ errors: ['revision_conflict'] });
  assert.equal(await run(), 'child');
  assert.deepEqual(calls, [...read, 'snapshot', 'session.mutate', 'snapshot', 'session.mutate']);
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
{
  const { run, mutations, calls } = fake({ errors: ['timeout'] });
  await assert.rejects(run(), /timeout/);
  assert.equal(await run(), 'child');
  assert.deepEqual(mutations[1], mutations[0]);
  assert.equal(calls.filter((c) => c === 'snapshot').length, 1);
  await run();
  assert.notEqual(mutations[2].request_id, mutations[0].request_id);
}
{
  // storage_unavailable can follow the commit: keep the request for an exact replay
  const { run, mutations } = fake({ errors: ['storage_unavailable'] });
  await assert.rejects(run(), refusal('storage_unavailable'));
  assert.equal(await run(), 'child');
  assert.deepEqual(mutations[1], mutations[0]);
}
for (const reason of ['session_busy', 'revision_conflict', 'stale_generation']) {
  const { run, mutations } = fake({ errors: ['timeout', reason] });
  await assert.rejects(run(), /timeout/);
  if (reason === 'session_busy') await assert.rejects(run(), refusal(reason));
  assert.equal(await run(), 'child');
  assert.deepEqual(mutations[1], mutations[0]);
  assert.notEqual(mutations[2].request_id, mutations[0].request_id);
  assert.equal(mutations[2].expected_revision, 11);
}
for (const reason of ['stale_generation', 'session_busy', 'invalid_params']) {
  const { run, calls } = fake({ errors: [reason] });
  await assert.rejects(run(), refusal(reason));
  assert.deepEqual(calls, [...read, 'snapshot', 'session.mutate']);
  assert.match(branchError(refusal(reason)), /読み込み直して|実行中|圧縮済み/);
}
for (const response of [{}, { branched_session_id: 3 }, { branched_session_id: '  ' }, { branched_session_id: 'parent' }])
  await assert.rejects(fake({ response }).run(), /分岐先/);
{
  const { run, calls, mutations } = fake({ dev: true, resumeGeneration: 2 });
  assert.equal(await run(), 'child');
  assert.deepEqual(calls, [...read, 'snapshot', ...read, 'session.mutate']);
  assert.equal(mutations[0].expected_revision, 8);
  assert.equal(mutations[0].expected_generation, 2);
  const missing = fake({ dev: true, missing: true });
  await assert.rejects(missing.run(), /セッション情報を取得できません/);
  assert.deepEqual(missing.calls, [...read, 'snapshot', ...read]);
}
{
  // #156: branchSession forwards an explicit profile and optional title in the exact payload.
  const writes: Wire[] = [];
  const t = {
    async writeRpc(method: string, p: Wire) {
      assert.equal(method, 'session.mutate');
      writes.push(p);
      return { branched_session_id: 'child' };
    },
  } as unknown as ChatTransport;
  assert.equal(await branchSession(t, 'parent', 13, { revision: 4, generation: 2 }, 'work-bot', ' 改善案 '), 'child');
  assert.deepEqual(writes[0], {
    session_id: 'parent', profile: 'work-bot', operation: 'branch',
    payload: { through_message_id: 13, title: '改善案' }, expected_revision: 4, expected_generation: 2,
    request_id: writes[0].request_id,
  });
  await branchSession(t, 'parent', 13, { revision: 4, generation: 2 }, 'work-bot');
  assert.deepEqual(writes[1].payload, { through_message_id: 13 });
  assert(!('title' in writes[1].payload));
  assert.equal(writes[1].profile, 'work-bot');
}
console.log('chat branch: ok');

// --- #156 review: unique branch titles (explicit duplicate titles are refused by the gateway) ---
{
  assert.equal(uniqueBranchTitle('案', []), '案');
  assert.equal(uniqueBranchTitle('案', ['別']), '案');
  assert.equal(uniqueBranchTitle('案', ['案']), '案 (2)');
  assert.equal(uniqueBranchTitle('案', ['案', '案 (2)']), '案 (3)');
  assert.equal(isDuplicateTitleError(new Error("handler error: Title '案' is already in use by session child")), true);
  assert.equal(isDuplicateTitleError(Object.assign(Error('refused'), { data: { reason: 'title_conflict' } })), true);
  assert.equal(isDuplicateTitleError(Object.assign(Error('refused'), { data: { reason: 'revision_conflict' } })), false);
  {
    const seen: string[] = [];
    const result = await branchWithUniqueTitle('案', ['案'], async (title) => { seen.push(title); return title; });
    assert.equal(result, '案 (2)');
    assert.deepEqual(seen, ['案 (2)']);
  }
  {
    const seen: string[] = [];
    const result = await branchWithUniqueTitle('案', [], async (title) => {
      seen.push(title);
      if (title === '案') throw new Error("Title '案' is already in use by session old");
      return title;
    });
    assert.equal(result, '案 (2)');
    assert.deepEqual(seen, ['案', '案 (2)']);
  }
  {
    // a known suffix is skipped and a hidden archived duplicate advances to the next free suffix
    const seen: string[] = [];
    const result = await branchWithUniqueTitle('案', ['案 (2)'], async (title) => {
      seen.push(title);
      if (title !== '案 (3)') throw new Error('Title is already in use');
      return title;
    });
    assert.equal(result, '案 (3)');
    assert.deepEqual(seen, ['案', '案 (3)']);
  }
  {
    let calls = 0;
    await assert.rejects(branchWithUniqueTitle('案', [], async () => {
      calls++;
      throw Object.assign(Error('busy'), { data: { reason: 'session_busy' } });
    }), /busy/);
    assert.equal(calls, 1, 'non-title failures are not retried');
    calls = 0;
    await assert.rejects(branchWithUniqueTitle('案', [], async () => { calls++; throw new Error('already in use'); }, 2), /already in use/);
    assert.equal(calls, 3, 'gives up after the retry budget');
  }
}
console.log('chat branch: unique title retries passed');
