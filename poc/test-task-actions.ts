// bun poc/test-task-actions.ts — task detail actions (#258): the top-right menu
// owns copy/archive/delete, model settings live in one row, reply uses its own
// sheet, assignee pickers are horizontal crew faces (incl. 未割当), the worker
// log renders inline and polls only while open, and stage destinations share
// one heading row. Runs pure source-contract assertions plus a tiny React-free
// render of TaskCrewPicker and a stateful TaskReplySheet flow.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';
import { THEMES } from '../src/theme/tokens';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const screen = read('../src/features/kanban/KanbanTaskScreen.tsx');
const replySheet = read('../src/features/kanban/TaskReplySheet.tsx');
const reassign = read('../src/features/kanban/TaskReassignSheet.tsx');
const bulk = read('../src/features/kanban/BulkActionSheet.tsx');
const stageMove = read('../src/features/kanban/StageMoveSheet.tsx');
const workerLog = read('../src/features/kanban/TaskWorkerLog.tsx');
const crewPicker = read('../src/features/kanban/TaskCrewPicker.tsx');
const detailParts = read('../src/features/kanban/detail-parts.tsx');

// ---------------------------------------------------------------- task detail menu + model row
assert.match(screen, /import \{[\s\S]*\bFloatingPopover\b[\s\S]*\bHeaderCircleButton\b[\s\S]*\} from '\.\.\/\.\.\/components'/);
assert.match(screen, /<HeaderCircleButton\s+icon="ellipsis"\s+label="このタスクの操作"[\s\S]*onPress=\{openMore\}/);
assert.match(screen, /<FloatingPopover[\s\S]*accessibilityLabel="このタスクの操作"/);
assert.ok(screen.indexOf('タイトルをコピー') < screen.indexOf('タスク ID をコピー'));
assert.ok(screen.indexOf('タスク ID をコピー') < screen.indexOf('アーカイブから戻す'));
assert.match(screen, /<TaskMenuRow icon="archive" label="アーカイブ"/);
assert.match(screen, /label="アーカイブから戻す"/);
assert.match(screen, /<TaskMenuRow icon="trash-2" label="削除" danger/);
assert.match(screen, /visible=\{deleteAsk && canWrite\}/);
assert.match(screen, /title="タスクを削除しますか？"/);
assert.match(screen, /confirmLabel="削除する"/);
assert.match(screen, /if \(deleting \|\| readOnly\) \{ setDeleteAsk\(false\); return; \}/);
assert.ok(!screen.includes('<CopyTap'), 'copy buttons left the title row');
assert.ok(!screen.includes('QuietAction'), 'archive/delete left the bottom of the slab');
assert.ok(!screen.includes('このタスクを削除'), 'old bottom delete action removed');
assert.match(screen, /openMore[\s\S]*measureInWindow/);
assert.match(screen, /right=\{task \? \(/);

// model + reasoning depth consolidate into the モデル row; provider stays auxiliary
assert.equal((screen.match(/<PaperRow title="モデル"/g) ?? []).length, 1);
assert.ok(!screen.includes('<PaperRow title="思考の深さ"'), 'no standalone reasoning row');
assert.match(screen, /const modelSubtitle = \[[\s\S]*`思考の深さ: \$\{effortValue\}`[\s\S]*providerValue \? `プロバイダー: \$\{providerValue\}`/);
assert.match(screen, /<PaperRow title="モデル" icon="brain" value=\{modelValue\}[\s\S]*subtitle=\{modelSubtitle\}/);
assert.match(screen, /title="このタスクのモデル"/);

// ---------------------------------------------------------------- reply-only sheet
assert.match(screen, /import \{ TaskReplySheet \} from '\.\/TaskReplySheet'/);
assert.match(screen, /<TaskReplySheet[\s\S]*visible=\{replyOpen && replyAvailable\}/);
assert.match(screen, /onPress=\{replyAvailable \? \(\) => setReplyOpen\(true\) : \(\) => setMoveOpen\(true\)\}/);
assert.ok(!screen.includes('focusReply'), 'dock reply no longer focuses the comment box');
assert.match(replySheet, /title="返信する"/);
assert.match(replySheet, /label="返信"/);
assert.match(replySheet, /placeholder="返信を入力"/);
assert.match(replySheet, /コメントに記録し、タスクを Ready に戻します。/);
assert.match(replySheet, /'返信して再開'/);
assert.match(replySheet, /'返信を入力してください'/);
assert.match(replySheet, /const allowed = !!task && !readOnly && canCommentAndRequeue\(task\.status, workflow\)/);
assert.match(replySheet, /visible=\{visible && allowed\}/);
assert.match(replySheet, /api\.commentAndRequeue\(task\.id, text, \{ status: task\.status \}\)/);
assert.match(replySheet, /if \(visible && !allowed\) onClose\(\)/);
assert.match(replySheet, /if \(result\.error\) \{[\s\S]*setDraft\(''\)[\s\S]*setPendingRetry\(true\)/);
assert.match(replySheet, /再試行/);
assert.ok(!replySheet.includes('addComment('), 'reply must not post via a second comment path');

// ---------------------------------------------------------------- crew pickers
for (const [name, src] of [['TaskReassignSheet', reassign], ['BulkActionSheet', bulk], ['KanbanTaskScreen', screen]] as const) {
  assert.match(src, /from '\.\/use-crew-profiles'/, `${name} resolves live profiles`);
  assert.match(src, /from '\.\/TaskCrewPicker'/, `${name} uses the horizontal crew picker`);
  assert.match(src, /useCrewProfiles\(/, `${name} calls useCrewProfiles`);
  assert.match(src, /<TaskCrewPicker[\s\S]*profiles=/, `${name} keeps 未割当`);
}
assert.match(crewPicker, /<CrewPicker profiles=/);
assert.match(crewPicker, /未割当/);
assert.match(reassign, /title="先に実行権を回収"/);
assert.match(reassign, /if \(running && !reclaimFirst\) \{[\s\S]*先に実行権を回収すると、変更できます/);
assert.match(reassign, /api\.reassignTask\(target\.id, selected\.trim\(\), \{[\s\S]*reclaimFirst/);
assert.match(reassign, /担当を外すと、既定の担当が割り当てられる場合があります。/);
assert.match(bulk, /実行中のタスクは、実行権を回収してから変更します。/);

// ---------------------------------------------------------------- worker log inline + poll lifecycle
assert.match(screen, /<TaskWorkerLog[\s\S]*taskId=\{task\.id\}/);
assert.ok(!screen.includes('<FoldSection title="ワーカーログ"'), 'worker log owns its inline fold');
assert.ok(!workerLog.includes('BottomSheet'), 'worker log is not a modal sheet');
assert.ok(!workerLog.includes('PaperRow'), 'no extra open-sheet row');
assert.match(workerLog, /enabled: open && connected/);
assert.match(workerLog, /accessibilityState=\{\{ expanded: open \}\}/);
assert.match(workerLog, /onPress=\{\(\) => setOpen\(\(value\) => !value\)\}/);
assert.match(workerLog, /\{open \? \(/);
assert.match(workerLog, /nestedScrollEnabled/);
assert.match(workerLog, /useWorkerLogPoll\(/);
assert.match(workerLog, /\{log\.content\}/);
assert.match(workerLog, /useEffect\(\(\) => \{ setOpen\(false\); \}, \[taskId\]\)/);
assert.match(screen, /useKanbanSync\(/);

// ---------------------------------------------------------------- shared stage heading rows
for (const title of ['移動先を選択', '開始日時', 'ブロックの理由', '完了メモ']) assert.ok(stageMove.includes(title));
assert.ok(bulk.includes("doneOpen ? '完了メモ' : '移動先'"));
assert.match(stageMove, /import \{ StageGlyphTile, StageOptionRow \} from '\.\/detail-parts'/);
assert.ok(!stageMove.includes('function StageIconTile'), 'old move row tile removed');
assert.match(stageMove, /<StageOptionRow[\s\S]*stage=\{to\}/);
assert.match(bulk, /import \{ StageOptionRow \} from '\.\/detail-parts'/);
assert.ok(!bulk.includes('PaperRow'), 'bulk status/assignee rows no longer use PaperRow');
assert.match(bulk, /<StageOptionRow[\s\S]*stage=\{status\}/);
assert.match(detailParts, /export function StageOptionRow/);
assert.match(detailParts, /fontSize: 16, lineHeight: 23/);
assert.match(detailParts, /fontSize: 13\.5, lineHeight: 20/);

// ---------------------------------------------------------------- render checks (no native renderer)
const noop = () => {};
const react = await import('react');
let slots: unknown[] = [];
let cursor = 0;
const resolveState = (value: any, prev?: unknown) => typeof value === 'function' ? value(prev) : value;
mock.module('react', () => ({
  ...react,
  useRef(current: unknown) {
    const i = cursor++;
    if (!(i in slots)) slots[i] = { current };
    return slots[i];
  },
  useCallback: (fn: Function) => fn,
  useMemo: (fn: Function) => fn(),
  useEffect: noop,
  useState(initial: unknown) {
    const i = cursor++;
    if (!(i in slots)) slots[i] = resolveState(initial);
    return [slots[i], (next: unknown) => { slots[i] = resolveState(next, slots[i]); }];
  },
}));
mock.module('react-native', () => ({
  View: 'View', Text: 'Text', ScrollView: 'ScrollView',
  StyleSheet: { absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 } },
  useWindowDimensions: () => ({ width: 400, height: 800 }),
}));
mock.module('../src/theme', () => ({
  useTheme: () => ({ theme: THEMES.light }),
  fontStyle: () => ({}),
  TABULAR_NUMS: {},
}));
mock.module('../src/features/bots/BotAvatar', () => ({ BotAvatar: 'BotAvatar' }));
mock.module('../src/components/Tap', () => ({ Tap: 'Tap' }));
const { CrewPicker } = await import('../src/components/CrewPicker');
mock.module('../src/components', () => ({
  CrewPicker, AppIcon: 'AppIcon', Tap: 'Tap', PrimaryButton: 'PrimaryButton', SecondaryButton: 'SecondaryButton',
  useKeyboardHeight: () => 0,
}));
mock.module('../src/features/connectors/parts', () => ({ Note: 'Note', Notice: 'Notice' }));
mock.module('../src/features/vault/parts', () => ({ KeyboardSheet: 'KeyboardSheet' }));
mock.module('../src/features/kanban/parts', () => ({ BriefField: 'BriefField' }));
mock.module('../src/hermes/kanban/workflow', () => ({ canCommentAndRequeue: (status: string) => status === 'blocked' }));
mock.module('../src/features/kanban/kanban-logic', () => ({
  describeKanbanFailure: (e: any) => e?.message ?? '失敗',
  requeueOutcomeMessage: (_status: unknown, _workflow: unknown, opts?: { commented?: boolean }) =>
    opts?.commented ? 'コメントを投稿して再キューしました' : '再キューしました',
}));

type El = { type: any; props: any };
const collect = (node: any, out: El[] = []): El[] => {
  if (Array.isArray(node)) { for (const n of node) collect(n, out); return out; }
  if (!node || typeof node !== 'object' || !('props' in node)) return out;
  out.push(node);
  if (typeof node.type === 'function') { collect(node.type(node.props), out); return out; }
  if (node.props?.children != null) collect(node.props.children, out);
  return out;
};
const textNode = (tree: any, text: string) => collect(tree).find((e) => e.type === 'Text' && e.props.children === text);

const { TaskCrewPicker } = await import('../src/features/kanban/TaskCrewPicker');
const { TaskReplySheet } = await import('../src/features/kanban/TaskReplySheet');

// TaskCrewPicker: horizontal radiogroup with 未割当 first plus live faces, selection + disabled guards.
{
  const profiles = [
    { name: 'alpha', path: '/p/alpha', display_name: 'アルファ' },
    { name: 'beta', path: '/p/beta', display_name: '' },
  ] as any;
  const picked: string[] = [];
  const tree = (TaskCrewPicker as any)({
    profiles, value: 'alpha', onChange: (name: string) => picked.push(name), label: '担当',
  });
  const scroll = collect(tree).find((e) => e.type === 'ScrollView');
  assert.equal(scroll?.props.horizontal, true);
  assert.equal(scroll?.props.accessibilityRole, 'radiogroup');
  assert.equal(scroll?.props.accessibilityLabel, '担当');
  const radios = collect(tree).filter((e) => e.type === 'Tap');
  assert.equal(radios.length, 3, '未割当 + two profiles');
  assert.deepEqual(radios.map((r) => r.props.accessibilityLabel), ['担当: 未割当', 'アルファ', 'beta']);
  assert.deepEqual(radios.map((r) => r.props.accessibilityState.checked), [false, true, false]);
  assert.equal(collect(tree).filter((e) => e.type === 'BotAvatar').length, 2);
  assert.ok(collect(tree).some((e) => e.type === 'AppIcon' && e.props.name === 'plus'), '未割当 has the no-face plus');
  radios.forEach((r) => r.props.onPress());
  assert.deepEqual(picked, ['', 'alpha', 'beta']);

  const offPicked: string[] = [];
  const off = (TaskCrewPicker as any)({
    profiles, value: '', onChange: (name: string) => offPicked.push(name), disabled: true,
  });
  const offRadios = collect(off).filter((e) => e.type === 'Tap');
  assert.deepEqual(offRadios.map((r) => r.props.accessibilityState), [
    { checked: true, disabled: true }, { checked: false, disabled: true }, { checked: false, disabled: true },
  ]);
  offRadios.forEach((r) => r.props.onPress());
  assert.deepEqual(offPicked, [], 'disabled crew picker ignores presses');

}

// TaskReplySheet: empty validation, successful reply+requeue, readOnly guard, and a single retry after the comment posted.
const task = { id: 't_1', title: '確認待ち', status: 'blocked', body: '', assignee: 'alpha' } as any;
const workflow = {} as any;
const resetHarness = () => { slots = []; cursor = 0; };
let toast = '';
let closed = 0;
let changed = 0;
const runtimeProps = {
  visible: true, task, workflow, readOnly: false, blockedReason: '会場を確認してください',
  onClose: () => { closed++; }, onChanged: async () => { changed++; },
  onWriteError: noop, onToast: (m: string) => { toast = m; },
};
const renderReply = (api: any, extra: Record<string, unknown> = {}) => {
  cursor = 0;
  return (TaskReplySheet as any)({ ...runtimeProps, api, ...extra });
};

{
  // Empty draft is refused locally without hitting the API.
  resetHarness(); toast = ''; closed = 0; changed = 0;
  let calls = 0;
  const api = { commentAndRequeue: async () => { calls++; return { commentPosted: true, task: { status: 'ready' } }; } };
  let tree = renderReply(api);
  const button = collect(tree).find((e) => e.type === 'PrimaryButton')!;
  assert.equal(button.props.label, '返信して再開');
  assert.equal(collect(tree).some((e) => e.type === 'Notice'), false);
  button.props.onPress();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls, 0, 'empty reply does not call the API');
  tree = renderReply(api);
  assert.match(collect(tree).find((e) => e.type === 'Notice')!.props.text, /返信を入力してください/);
}

{
  // A reply posts once through commentAndRequeue, closes, toasts and refreshes.
  resetHarness(); toast = ''; closed = 0; changed = 0;
  const calls: unknown[][] = [];
  const api = {
    commentAndRequeue: async (...args: unknown[]) => {
      calls.push(args);
      return { commentPosted: true, task: { status: 'ready' } };
    },
  };
  let tree = renderReply(api);
  const field = collect(tree).find((e) => e.type === 'BriefField')!;
  assert.equal(field.props.accessibilityLabel, '返信');
  assert.ok(collect(tree).some((e) => e.type === 'Text' && e.props.children === '返信する' ) || collect(tree).some((e) => e.type === 'KeyboardSheet' && e.props.title === '返信する'));
  assert.ok(collect(tree).some((e) => e.type === 'Note' && e.props.children === 'コメントに記録し、タスクを Ready に戻します。'));
  field.props.onChangeText('  会場は10時から使えます  ');
  tree = renderReply(api);
  const send = collect(tree).find((e) => e.type === 'PrimaryButton')!;
  send.props.onPress();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['t_1', '会場は10時から使えます', { status: 'blocked' }]);
  assert.equal(toast, 'コメントを投稿して再キューしました');
  assert.equal(closed, 1);
  assert.equal(changed, 1);
}

{
  // readOnly keeps the sheet hidden and the submit path guarded.
  resetHarness(); closed = 0; changed = 0;
  let calls = 0;
  const api = { commentAndRequeue: async () => { calls++; return { commentPosted: true }; } };
  const tree = renderReply(api, { readOnly: true });
  const sheet = collect(tree).find((e) => e.type === 'KeyboardSheet');
  assert.equal(sheet?.props.visible, false);
  collect(tree).find((e) => e.type === 'PrimaryButton')!.props.onPress();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls, 0, 'readOnly refuses to post or requeue');
}

{
  // Comment posts but the move fails: one retry moves the task without posting a second comment.
  resetHarness(); toast = ''; closed = 0; changed = 0;
  let posts = 0, retries = 0;
  const api = {
    commentAndRequeue: async () => {
      posts++;
      return {
        commentPosted: true,
        error: { message: '409 blocker' },
        retry: async () => { retries++; return { status: 'todo' }; },
      };
    },
  };
  let tree = renderReply(api);
  collect(tree).find((e) => e.type === 'BriefField')!.props.onChangeText('返信します');
  tree = renderReply(api);
  collect(tree).find((e) => e.type === 'PrimaryButton')!.props.onPress();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(posts, 1);
  tree = renderReply(api);
  assert.ok(collect(tree).some((e) => e.type === 'Notice' && /コメントは投稿しましたが、再キューできませんでした/.test(e.props.text)));
  assert.equal(collect(tree).some((e) => e.type === 'BriefField'), false, 'posted comment hides the duplicate input');
  const retryButton = collect(tree).find((e) => e.type === 'PrimaryButton')!;
  assert.equal(retryButton.props.label, '再試行');
  retryButton.props.onPress();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(posts, 1, 'retry does not post a second comment');
  assert.equal(retries, 1);
  assert.equal(changed, 2, 'refreshed after the posted-comment error and again after the retry');
  assert.equal(closed, 1);
}

console.log('task actions: menu/model consolidation, reply sheet, crew pickers, inline worker log, stage rows: ok');
