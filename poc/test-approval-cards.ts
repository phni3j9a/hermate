// bun poc/test-approval-cards.ts — #282 approval cards / Inbox: parsing of snapshot, live and pending
// prompts, readable presentation, multi-job selection (default all, clear-all never allows) and the
// approval.respond include payload built at the shared send boundary.
import assert from 'node:assert/strict';
import {
  approvalDeadlineText, approvalFacts, approvalFileDiffPresentation, approvalHeading, approvalNotices,
  approvalPresentation, approvalRespondParams, approvalSelectionSummary, defaultApprovalSelection,
  normalizeApprovalSelection, normalizeCanonicalPrompt, normalizeCanonicalPrompts, parseApprovalDiff,
  pickApprovalDetails, toggleApprovalJob,
  type ApprovalBoundary,
} from '../src/features/approvals/approval-card';
import { answerApproval, fetchApprovals, locatePrompt, type InboxClient } from '../src/features/notifications/inbox-api';
import type { ApprovalCard } from '../src/features/notifications/inbox-model';
import { TEST_PROFILE } from '../src/hermes/transport/client';
import * as T from '../src/features/chat/logic/thread';

const jobs = [
  { index: 3, name: '三番目のジョブ', summary: 'C を実行する' },
  { index: 1, name: '一番目のジョブ', summary: 'A を実行する' },
  { index: 2, name: '二番目のジョブ', summary: '' },
];
const boundary: ApprovalBoundary = {
  host: 'device',
  availability: 'verified',
  mounts: { scope: 'listed', source: 'configured', paths: ['/work', '/tmp/作業'], host_access: true },
  network: { policy: 'on', source: 'configured' },
};
const effect = {
  action: 'send' as const,
  recipients: ['a@example.com', 'b@example.com'],
  account: 'me@example.com',
  reversible: false,
  unreadable: ['添付の中身'],
};
const fileDiff = {
  path: '/repo/README.md',
  diff: '@@ -1,2 +1,3 @@\n line one\n-old\n+new\n+extra\n',
  partial: true,
};
const deadlineAt = 1_700_000_300;
const nowMs = 1_700_000_000_000;

const canonicalRaw = {
  kind: 'approval' as const,
  prompt_id: 'ap-1',
  execution_generation: 7,
  choices: ['once', 'session', 'deny'],
  command: '<cronjob_manage> (schedule jobs)',
  description: '夜のジョブを登録します',
  approval_kind: 'schedule' as const,
  jobs,
  optional: true,
  why: '保存済みの許可とは別に確認が必要です',
  effect,
  file_diff: fileDiff,
  runs_on: 'device',
  boundary,
  deadline_at: deadlineAt,
  remaining_s: 300,
  restored: true,
};

// ---------------------------------------------------------------- parsing: snapshot / live / pending
{
  const snapshot = normalizeCanonicalPrompt(canonicalRaw);
  assert.ok(snapshot);
  assert.equal(snapshot.kind, 'approval');
  assert.equal(snapshot.approval_kind, 'schedule');
  assert.deepEqual(snapshot.jobs, jobs, 'jobs keep their original order and 1-based index numbers');
  assert.equal(snapshot.optional, true);
  assert.equal(snapshot.why, canonicalRaw.why);
  assert.deepEqual(snapshot.effect, effect);
  assert.deepEqual(snapshot.file_diff, fileDiff);
  assert.equal(snapshot.runs_on, 'device');
  assert.deepEqual(snapshot.boundary, boundary);
  assert.equal(snapshot.deadline_at, deadlineAt);
  assert.equal(snapshot.remaining_s, 300);
  assert.equal(snapshot.restored, true);

  // Live approval.request events may omit execution_generation on the payload (the frame carries it), and
  // legacy events omitted choices; both normalize to the same card fields.
  const live = normalizeCanonicalPrompt({ ...canonicalRaw, execution_generation: undefined }, {
    kind: 'approval', generation: 7, legacyApprovalChoices: true,
  });
  assert.ok(live);
  assert.equal(live.execution_generation, 7);
  assert.equal(live.approval_kind, 'schedule');
  assert.deepEqual(live.jobs, jobs);
  assert.equal(live.optional, true);
  assert.equal(live.why, canonicalRaw.why);
  assert.deepEqual(live.runs_on, 'device');
  assert.deepEqual(live.boundary, boundary);
  assert.equal(live.deadline_at, deadlineAt);
  assert.equal(live.remaining_s, 300);
  assert.equal(live.restored, true);

  const legacy = normalizeCanonicalPrompt({ prompt_id: 'legacy', command: 'ls' }, {
    kind: 'approval', generation: 2, legacyApprovalChoices: true,
  });
  assert.deepEqual(legacy?.choices, ['once', 'deny']);
  const noLegacy = normalizeCanonicalPrompt({ prompt_id: 'legacy', command: 'ls' }, { kind: 'approval', generation: 2 });
  assert.deepEqual(noLegacy?.choices, []);

  // Clarify snapshots carry the restoration state and deadline (approvals are never restored by Hermes).
  const restoredQuestion = normalizeCanonicalPrompt({
    kind: 'clarify', prompt_id: 'q-1', execution_generation: 4, choices: ['A', 'B'], question: 'どれ？',
    multi_select: true, restored: true, deadline_at: deadlineAt, remaining_s: 42, optional: false,
  });
  assert.ok(restoredQuestion);
  assert.equal(restoredQuestion.kind, 'clarify');
  assert.equal(restoredQuestion.restored, true);
  assert.equal(restoredQuestion.deadline_at, deadlineAt);
  assert.equal(restoredQuestion.remaining_s, 42);
  assert.equal(restoredQuestion.question, 'どれ？');
  assert.equal(restoredQuestion.multi_select, true);

  assert.deepEqual(normalizeCanonicalPrompts([canonicalRaw, { kind: 'unknown' }, null]).map((c) => c.prompt_id), ['ap-1']);

  // approval.pending / ApprovalRequestParams name the approval kind `kind`; malformed entries are dropped.
  const pending = pickApprovalDetails({
    kind: 'access',
    jobs: [{ index: 2, name: 'b' }, { name: 'no index' }, { index: 'x' }],
    boundary: { host: 'tool_host' },
  });
  assert.equal(pending.approval_kind, 'access');
  assert.deepEqual(pending.jobs, [{ index: 2, name: 'b', summary: '' }]);
  assert.equal(pending.boundary, undefined, 'a half-read boundary is dropped');
  const commandPending = pickApprovalDetails({ kind: 'command', runs_on: 'device', boundary });
  assert.equal(commandPending.approval_kind, 'command');
  assert.equal(commandPending.runs_on, 'device');
  assert.deepEqual(commandPending.boundary, boundary);
}

// Chat reducer: snapshot and live event both keep every new field.
{
  const snapshotState = T.threadReducer(T.initialThread, {
    type: 'snapshot', snapshot: { session_id: 's-1', prompts: [canonicalRaw] } as never,
  });
  const snapPrompt = snapshotState.prompts[0];
  assert.ok(snapPrompt);
  assert.equal(snapPrompt.kind, 'approval');
  assert.equal(snapPrompt.approval_kind, 'schedule');
  assert.deepEqual(snapPrompt.jobs, jobs);
  assert.equal(snapPrompt.optional, true);
  assert.equal(snapPrompt.why, canonicalRaw.why);
  assert.deepEqual(snapPrompt.effect, effect);
  assert.deepEqual(snapPrompt.file_diff, fileDiff);
  assert.equal(snapPrompt.runs_on, 'device');
  assert.deepEqual(snapPrompt.boundary, boundary);
  assert.equal(snapPrompt.deadline_at, deadlineAt);
  assert.equal(snapPrompt.remaining_s, 300);
  assert.equal(snapPrompt.restored, true);

  const liveState = T.threadReducer(snapshotState, {
    type: 'event',
    event: {
      type: 'approval.request', session_id: 's-1', execution_generation: 8,
      payload: { ...canonicalRaw, prompt_id: 'ap-live', execution_generation: undefined },
    } as never,
  });
  const livePrompt = liveState.prompts.find((p) => p.prompt_id === 'ap-live');
  assert.ok(livePrompt);
  assert.equal(livePrompt.execution_generation, 8);
  assert.equal(livePrompt.approval_kind, 'schedule');
  assert.deepEqual(livePrompt.jobs, jobs);
  assert.equal(livePrompt.optional, true);
  assert.equal(livePrompt.deadline_at, deadlineAt);
  assert.equal(livePrompt.remaining_s, 300);
  assert.equal(livePrompt.restored, true);
}

// ---------------------------------------------------------------- UI presentation (pure helpers)
{
  const card = normalizeCanonicalPrompt(canonicalRaw)!;
  const presentation = approvalPresentation(card, nowMs);
  assert.equal(presentation.heading, '夜のジョブを登録します');
  assert.equal(presentation.kindLabel, 'ジョブのスケジュール');
  assert.equal(presentation.why, `理由: ${canonicalRaw.why}`);
  assert.ok(presentation.effect?.lines.some((line) => line.includes('送信先: a@example.com、b@example.com')));
  assert.ok(presentation.effect?.lines.some((line) => line.includes('実行アカウント: me@example.com')));
  assert.ok(presentation.effect?.lines.some((line) => line.includes('元に戻せません。')));
  assert.ok(presentation.effect?.lines.some((line) => line.includes('確認できていない項目: 添付の中身')));
  assert.match(presentation.runsOn ?? '', /^実行先: あなたのコンピューターで実行/);
  assert.ok(presentation.boundaryLines.some((line) => line === '実行場所: このコンピューター'));
  assert.ok(presentation.boundaryLines.some((line) => line.includes('利用可否: 今確認済み')));
  assert.ok(presentation.boundaryLines.some((line) => line.includes('ファイル: /work、/tmp/作業・ホストアクセス有効（設定値）')));
  assert.ok(presentation.boundaryLines.some((line) => line.includes('ネットワーク: オン（設定値）')));
  assert.ok(presentation.notices.some((n) => n.text === '復元された依頼です'));
  assert.ok(presentation.notices.some((n) => n.text.includes('任意の提案です。次のメッセージを送るか、拒否すると見送れます')));
  assert.ok(presentation.notices.some((n) => n.text.includes('期限') && n.text.includes('残り 5 分')));
  assert.equal(presentation.commandText, null, 'file_diff replaces the command body');
  assert.equal(presentation.diff?.path, '/repo/README.md');
  assert.equal(presentation.diff?.summary, '追加 2 行・削除 1 行');
  assert.equal(presentation.diff?.partialNote, '長い変更のため、中間を省略しています');
  assert.deepEqual(presentation.diff?.lines, [
    { kind: 'context', text: 'line one' },
    { kind: 'remove', text: 'old' },
    { kind: 'add', text: 'new' },
    { kind: 'add', text: 'extra' },
  ]);

  // Without file_diff the command is the body; without description the title falls back by kind.
  const commandCard = normalizeCanonicalPrompt({
    kind: 'approval', prompt_id: 'c-1', execution_generation: 1, choices: ['once', 'deny'],
    command: 'rm -rf build', approval_kind: 'command',
  })!;
  const commandView = approvalPresentation(commandCard, nowMs);
  assert.equal(commandView.heading, 'コマンドの実行を許可しますか？');
  assert.equal(commandView.commandText, 'rm -rf build');
  assert.equal(commandView.diff, null);
  assert.equal(commandView.kindLabel, null);
  assert.equal(approvalHeading({ approval_kind: 'access' }), 'フォルダーへのアクセスを許可しますか？');
  assert.equal(approvalHeading({ approval_kind: 'network' }), 'サイトへのアクセスを許可しますか？');
  assert.equal(approvalHeading({ approval_kind: 'schedule_edit' }), 'ジョブの変更を許可しますか？');
  assert.equal(approvalHeading({ approval_kind: 'schedule', jobs }), 'これらのジョブをスケジュールしますか？');

  // Drafts / deletes and unknown reversibility read naturally; an unavailable boundary is an alert notice.
  const draftFacts = approvalFacts({
    effect: { action: 'draft', recipients: [], account: null, reversible: null, unreadable: [] },
  });
  assert.ok(draftFacts.effect?.lines.some((line) => line.startsWith('下書き先: 受信者は確認できていません')));
  assert.ok(draftFacts.effect?.lines.includes('下書きとして保存され、送信はされません。'));
  assert.ok(draftFacts.effect?.lines.some((line) => line.includes('元に戻せるかは不明です。')));
  const unavailable = approvalNotices({ boundary: { ...boundary, availability: 'unavailable' } });
  assert.ok(unavailable.some((n) => n.tone === 'warn' && n.text.includes('現在利用できません')));
  assert.deepEqual(approvalNotices({ restored: true }, 'clarify').map((n) => n.text), ['復元された質問です']);
  assert.equal(approvalDeadlineText({ deadline_at: deadlineAt }, nowMs + 400_000), `期限 ${approvalDeadlineText({ deadline_at: deadlineAt }, nowMs)!.slice(3, 8)}（期限切れ）`);
  assert.equal(approvalDeadlineText({ remaining_s: 5 }, nowMs), '残り 5 秒');
  assert.equal(approvalDeadlineText({ remaining_s: 0 }, nowMs), '期限切れ');

  const parsedDiff = parseApprovalDiff('--- a/file\n+++ b/file\n@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file');
  assert.equal(parsedDiff.additions, 1);
  assert.equal(parsedDiff.removals, 1);
  assert.deepEqual(parsedDiff.lines, [{ kind: 'remove', text: 'a' }, { kind: 'add', text: 'b' }]);
  const longDiff = approvalFileDiffPresentation({ path: 'x', diff: `${Array.from({ length: 20 }, (_, i) => `+line ${i}`).join('\n')}` });
  assert.equal(longDiff.lines.length, 20);
  assert.equal(longDiff.summary, '追加 20 行・削除 0 行');
  assert.equal(longDiff.partialNote, null);
}

// ---------------------------------------------------------------- selection: default all, preserve order/numbers
{
  assert.deepEqual(defaultApprovalSelection(jobs), [3, 1, 2]);
  assert.deepEqual(normalizeApprovalSelection(jobs, [2, 9, 2, 3]), [3, 2]);
  assert.deepEqual(toggleApprovalJob(jobs, [3, 1, 2], 1), [3, 2]);
  assert.deepEqual(toggleApprovalJob(jobs, [3, 2], 1), [3, 1, 2], 're-toggle restores the original position');
  assert.deepEqual(toggleApprovalJob(jobs, [3, 1, 2], 99), [3, 1, 2], 'unknown indices are ignored');
  assert.deepEqual(toggleApprovalJob(jobs, [], 2), [2], 'selecting from cleared keeps job-number order');

  assert.deepEqual(approvalSelectionSummary(jobs, [3, 2]), {
    total: 3, selected: 2, all: false, none: false, canAllow: true, text: '3 件中 2 件を選択', hint: null,
  });
  const cleared = approvalSelectionSummary(jobs, []);
  assert.equal(cleared.selected, 0);
  assert.equal(cleared.none, true);
  assert.equal(cleared.all, false);
  assert.equal(cleared.canAllow, false, 'no selected job means Allow must stay disabled');
  assert.equal(cleared.text, '3 件中 0 件を選択');
  assert.equal(cleared.hint, '許可するジョブを 1 つ以上選択してください');
  assert.equal(approvalSelectionSummary(jobs, undefined).all, true, 'absent selection means the default all');
  assert.equal(approvalSelectionSummary(undefined, []).canAllow, true, 'a card without jobs has no selection gate');
}

// ---------------------------------------------------------------- approval.respond payload guard
{
  const base = { sessionId: 's-1', profile: 'p', promptId: 'ap-1', generation: 7 };
  const allowed = approvalRespondParams({ ...base, choice: 'once', jobs, selection: [2] });
  assert.deepEqual(allowed, {
    ok: true,
    params: { session_id: 's-1', execution_generation: 7, prompt_id: 'ap-1', choice: 'once', include: [2], profile: 'p' },
  });
  const reordered = approvalRespondParams({ ...base, choice: 'session', jobs, selection: [2, 3] });
  assert.deepEqual(reordered.ok && reordered.params.include, [3, 2], 'include keeps the card job order and 1-based indices');

  for (const selection of [undefined, []]) {
    assert.deepEqual(approvalRespondParams({ ...base, choice: 'once', jobs, selection }), {
      ok: false, reason: 'selection_required',
    });
    assert.deepEqual(approvalRespondParams({ ...base, choice: 'always', jobs, selection }), {
      ok: false, reason: 'selection_required',
    });
  }
  assert.deepEqual(approvalRespondParams({ ...base, choice: 'once', jobs, selection: [9] }), {
    ok: false, reason: 'invalid_selection',
  });
  assert.deepEqual(approvalRespondParams({ ...base, choice: 'once', jobs, selection: [1, 9] }), {
    ok: false, reason: 'invalid_selection',
  });

  const denied = approvalRespondParams({ ...base, choice: 'deny', jobs, selection: [] });
  assert.equal(denied.ok, true);
  assert.ok(denied.ok && !('include' in denied.params), 'deny never carries include and works with all cleared');
  const deniedSelected = approvalRespondParams({ ...base, choice: 'deny', jobs, selection: [1, 2] });
  assert.ok(deniedSelected.ok && !('include' in deniedSelected.params));

  const plain = approvalRespondParams({ ...base, choice: 'once', jobs: undefined, selection: [] });
  assert.deepEqual(plain, {
    ok: true,
    params: { session_id: 's-1', execution_generation: 7, prompt_id: 'ap-1', choice: 'once', profile: 'p' },
  });
}

// ---------------------------------------------------------------- Inbox parsing + send boundary
{
  const card: ApprovalCard = {
    kind: 'approval', profile: TEST_PROFILE, sessionId: 's-1', requestId: 'req-1',
    command: '<cronjob_manage>', description: '夜のジョブを登録します', choices: ['once', 'deny'],
    routine: false, bot: TEST_PROFILE, title: 'チャット', since: 0,
    ...pickApprovalDetails(canonicalRaw),
  };

  const calls: [string, string, Record<string, unknown>][] = [];
  const rpc = async (m: string, p: Record<string, unknown>) => {
    calls.push(['write', m, p]);
    if (m === 'session.active_list') return { sessions: [{ id: 's-1', source: 'gui', status: 'waiting', title: 'Bot Chat' }] };
    if (m === 'approval.pending') {
      return { approvals: [{ ...canonicalRaw, request_id: 'req-1', kind: canonicalRaw.approval_kind }] };
    }
    if (m === 'session.resume') {
      return {
        session_id: 's-1', subscription_id: 'sub',
        prompts: [{ kind: 'approval', prompt_id: 'req-1', execution_generation: 5, choices: ['once', 'deny', 'session'], jobs }],
      };
    }
    if (m === 'approval.respond') return { status: 'resolved', prompt_id: 'req-1' };
    if (m === 'session.detach') return {};
    throw Error(m);
  };
  const client = {
    readRpc: (m: string, p: Record<string, unknown>) => rpc(m, p),
    writeRpc: (m: string, p: Record<string, unknown>) => rpc(m, p),
  } as unknown as InboxClient;

  const [polled] = await fetchApprovals(client, [TEST_PROFILE]);
  assert.equal(polled.requestId, 'req-1');
  assert.equal(polled.approval_kind, 'schedule');
  assert.deepEqual(polled.jobs, jobs);
  assert.equal(polled.optional, true);
  assert.equal(polled.why, canonicalRaw.why);
  assert.deepEqual(polled.effect, effect);
  assert.deepEqual(polled.file_diff, fileDiff);
  assert.equal(polled.runs_on, 'device');
  assert.deepEqual(polled.boundary, boundary);
  assert.equal(polled.deadline_at, deadlineAt);
  assert.equal(polled.remaining_s, 300);
  assert.equal(polled.restored, true);

  // Push from an Inbox card resumes the owner (generation/snapshot guard) and sends only kept jobs.
  calls.length = 0;
  assert.equal(await answerApproval(client, card, 'once', undefined, [2]), 'resolved');
  const respondCalls = () => calls.filter(([, m]) => m === 'approval.respond');
  assert.deepEqual(respondCalls()[0][2], {
    session_id: 's-1', execution_generation: 5, prompt_id: 'req-1', choice: 'once', include: [2], profile: TEST_PROFILE,
  });
  assert.deepEqual(calls.map(([, m]) => m), ['session.resume', 'approval.respond', 'session.detach']);

  // Empty / missing / stale selections must not reach approval.respond as an allow.
  for (const selection of [undefined, [], [9]] as const) {
    calls.length = 0;
    const status = await answerApproval(client, card, 'once', undefined, selection);
    assert.equal(status, selection?.length ? 'invalid_selection' : 'selection_required');
    assert.equal(respondCalls().length, 0, 'no approval.respond for a refused selection');
    assert.deepEqual(calls.map(([, m]) => m), ['session.resume', 'session.detach']);
  }

  // Deny stays possible with every job cleared and sends no include.
  calls.length = 0;
  assert.equal(await answerApproval(client, card, 'deny', undefined, []), 'resolved');
  assert.deepEqual(respondCalls()[0][2], {
    session_id: 's-1', execution_generation: 5, prompt_id: 'req-1', choice: 'deny', profile: TEST_PROFILE,
  });
  assert.equal('include' in respondCalls()[0][2], false);

  // Generation guard is unchanged: a stale card never sends approval.respond.
  calls.length = 0;
  assert.equal(await answerApproval(client, { ...card, generation: 4 }, 'once', undefined, [1]), 'already_resolved');
  assert.equal(respondCalls().length, 0);
  assert.deepEqual(calls.map(([, m]) => m), ['session.resume', 'session.detach']);

  // Clarify snapshots keep restored / deadline / remaining in the Inbox card too.
  const clarifyCalls: string[] = [];
  const clarifyClient = {
    readRpc: async (m: string) => { clarifyCalls.push(m); throw Error(m); },
    writeRpc: async (m: string) => {
      clarifyCalls.push(m);
      if (m === 'session.active_list') return { sessions: [{ id: 's-q', status: 'waiting', title: '質問のチャット' }] };
      if (m === 'session.resume') return {
        session_id: 's-q', subscription_id: 'sub-q',
        prompts: [{
          kind: 'clarify', prompt_id: 'q-1', execution_generation: 4, choices: ['A', 'B'], question: 'どれ？',
          multi_select: true, restored: true, deadline_at: deadlineAt, remaining_s: 42,
        }],
      };
      if (m === 'session.detach') return {};
      throw Error(m);
    },
  } as unknown as InboxClient;
  const located = await locatePrompt(clarifyClient, {
    kind: 'clarify', session_id: 's-q', request_id: 'q-1',
  }, [TEST_PROFILE]);
  assert.equal(located.status, 'found');
  if (located.status === 'found') {
    assert.equal(located.card.kind, 'clarify');
    assert.equal(located.card.restored, true);
    assert.equal(located.card.deadline_at, deadlineAt);
    assert.equal(located.card.remaining_s, 42);
    assert.equal(located.card.question, 'どれ？');
    assert.equal(located.card.multiSelect, true);
  }
}

console.log('approval cards and inbox: parsing, presentation, selection and include payload passed');
