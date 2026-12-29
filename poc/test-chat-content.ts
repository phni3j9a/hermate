// bun poc/test-chat-content.ts — #229 Phase 5a conversation content helpers: approval scopes/hold duration,
// clarify wire answers, transcript tool steps (folded 途中経過), and answer-branch boundaries.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import {
  APPROVAL_HOLD_MS, APPROVAL_SCOPE_LABELS, approvalAllowsDeny, approvalChoiceAllowed, approvalScopes,
  buildConversationItems, clarifyAnswerValue, clarifyChoices, defaultApprovalScope, offeredApprovalChoices,
  transcriptToolSteps,
} from '../src/features/chat/logic/conversation-content';
import { answerBranchTarget } from '../src/features/chat/logic/branch';
import { parseMarkdown } from '../src/features/chat/logic/markdown';
import { THEMES } from '../src/theme/tokens';
import { buildChatItems } from '../src/hermes/bots/canonical-chat';
import type { TranscriptMessage } from '../src/hermes/vendor/gateway-contract.generated';

// --- approval: hold duration, offered-only scopes, default, deny ---
assert.equal(APPROVAL_HOLD_MS, 720);
assert.deepEqual(APPROVAL_SCOPE_LABELS, { once: '今回だけ', session: 'この会話中', always: '常に' });
assert.deepEqual(offeredApprovalChoices(['once', 'session', 'always', 'deny', 'unknown']), ['once', 'session', 'always', 'deny']);
assert.deepEqual(approvalScopes(['once', 'deny']), ['once']);
assert.equal(defaultApprovalScope(['once', 'deny']), 'once');
assert.equal(approvalAllowsDeny(['once', 'deny']), true);
assert.deepEqual(approvalScopes(['session', 'always']), ['session', 'always']);
assert.equal(defaultApprovalScope(['session', 'always']), 'session');
assert.equal(approvalAllowsDeny(['session', 'always']), false);
// Do not turn an explicitly empty or malformed approval into permission.
assert.deepEqual(approvalScopes([]), []);
assert.equal(defaultApprovalScope([]), undefined);
assert.equal(approvalAllowsDeny([]), false);
assert.equal(approvalChoiceAllowed(undefined, 'once'), false);
assert.equal(approvalChoiceAllowed([], 'once'), false);
assert.deepEqual(approvalScopes(['deny']), []);
assert.equal(defaultApprovalScope(['deny']), undefined);
assert.equal(approvalAllowsDeny(['deny']), true);
assert.equal(approvalChoiceAllowed(['once', 'deny'], 'once'), true);
assert.equal(approvalChoiceAllowed(['once', 'deny'], 'always'), false);
assert.equal(approvalChoiceAllowed(['once', 'deny'], 'session'), false);
assert.equal(approvalChoiceAllowed(['always'], 'always'), true);

// --- clarify: single / multi / other / skip wire format ---
assert.deepEqual(clarifyChoices(['A (Recommended)', 'B']), [
  { raw: 'A (Recommended)', label: 'A', recommended: true },
  { raw: 'B', label: 'B', recommended: false },
]);
assert.equal(clarifyAnswerValue(['A (Recommended)', 'B'], [0], '', false), 'A');
assert.equal(clarifyAnswerValue(['A', 'B'], [], ' その他 ', false), 'その他');
assert.equal(clarifyAnswerValue(['A (Recommended)', 'B', 'C'], [2, 0], ' メモ ', true),
  JSON.stringify(['C', 'A', 'メモ']));
assert.equal(clarifyAnswerValue([], [], '文字だけ', true), JSON.stringify(['文字だけ']));
assert.equal(clarifyAnswerValue(['A'], [], '   ', false), null);
assert.equal(clarifyAnswerValue([], [], '', true), null);

// --- transcript tools: merged call/result, errors, labels, anchor and orphan steps ---
const rows: TranscriptMessage[] = [
  { row_id: 1, role: 'user', text: '調べて', timestamp: 100 },
  { row_id: 2, role: 'assistant', text: '', tool_calls: [{ id: 'c1', function: { name: 'terminal', arguments: '{"command":"ls"}' } }], timestamp: 101 },
  { row_id: 3, role: 'tool', tool_call_id: 'c1', name: 'terminal', text: JSON.stringify({ output: 'file.txt', exit_code: 0 }), timestamp: 103 },
  { row_id: 4, role: 'assistant', text: '途中', timestamp: 104 },
  { row_id: 5, role: 'assistant', text: '', tool_calls: [{ id: 'c2', function: { name: 'web_search', arguments: '{"query":"x"}' } }], timestamp: 105 },
  { row_id: 6, role: 'tool', tool_call_id: 'c2', name: 'web_search', text: '結果', labels: [{ text: '検索' }], is_error: true, timestamp: 106 },
  { row_id: 7, role: 'assistant', text: '最終回答', timestamp: 108 },
  { row_id: 8, role: 'user', text: '次', timestamp: 109 },
  { row_id: 9, role: 'assistant', text: '', tool_calls: [{ id: 'c3', function: { name: 'read_file', arguments: { path: 'a.txt' } } }], timestamp: 110 },
  { row_id: 10, role: 'tool', tool_call_id: 'c3', name: 'read_file', text: 'abc', timestamp: 112 },
];
const now = new Date(112_000);
const scan = transcriptToolSteps(rows);
const steps = scan.byAnchor.get('4');
assert.ok(steps && steps.length === 2);
const [first, second] = steps;
assert.equal(first.toolId, 'c1');
assert.equal(first.name, 'terminal');
assert.equal(first.args, '{"command":"ls"}');
assert.equal(first.output, JSON.stringify({ output: 'file.txt', exit_code: 0 }));
assert.equal(first.exitCode, 0);
assert.equal(first.status, 'done');
assert.equal(first.startedAt, 101_000);
assert.equal(first.endedAt, 103_000);
assert.equal(second.toolId, 'c2');
assert.equal(second.name, 'web_search');
assert.equal(second.output, '結果');
assert.equal(second.preview, '検索');
assert.equal(second.status, 'error');
assert.equal(second.startedAt, 105_000);
assert.equal(second.endedAt, 106_000);
// the tool-only turn becomes an orphan steps row while buildChatItems' own output stays unchanged
assert.deepEqual(scan.orphans.map((o) => o.key), ['steps:9']);
assert.equal(scan.orphans[0].steps[0].name, 'read_file');
assert.equal(scan.orphans[0].steps[0].output, 'abc');
assert.deepEqual(scan.orphans[0].steps[0].args, { path: 'a.txt' });
assert.deepEqual(buildChatItems(rows.slice(8), now), []);
const content = buildConversationItems(rows, now);
const bot = content.items.find((x) => x.kind === 'bot');
assert.ok(bot?.kind === 'bot' && bot.key === '4');
assert.equal((bot as Extract<typeof content.items[number], { kind: 'bot' }>).text, '途中\n\n最終回答');
const last = content.items.at(-1);
assert.ok(last?.kind === 'steps' && last.key === 'steps:9' && last.steps[0].name === 'read_file');
// an orphan between visible turns stays between them (not glued to the end of the conversation)
const mixed: TranscriptMessage[] = [
  { row_id: 1, role: 'user', text: 'a', timestamp: 200 },
  { row_id: 2, role: 'assistant', text: '回答a', timestamp: 201 },
  { row_id: 3, role: 'user', text: 'b', timestamp: 202 },
  { row_id: 4, role: 'tool', tool_call_id: 'm1', name: 'terminal', text: 'x', timestamp: 203 },
  { row_id: 5, role: 'user', text: 'c', timestamp: 204 },
  { row_id: 6, role: 'assistant', text: '回答c', timestamp: 205 },
];
const mixedItems = buildConversationItems(mixed, new Date(206_000)).items;
const kinds = mixedItems.map((x) => (x.kind === 'steps' ? x.key : `${x.kind}:${x.key}`));
assert.ok(kinds.indexOf('steps:4') > kinds.indexOf('user:3'), 'orphan after its user');
assert.ok(kinds.indexOf('steps:4') < kinds.indexOf('user:5'), 'orphan before the next user');
// a tool before the first visible assistant row still anchors to that turn (even across midnight)
const across = transcriptToolSteps([
  { row_id: 20, role: 'tool', tool_call_id: 'x', name: 'terminal', text: 'ok', timestamp: 86_399 },
  { row_id: 42, role: 'assistant', text: 'ok', timestamp: 86_400 },
]);
assert.equal(across.byAnchor.get('42')?.length, 1);
assert.equal(across.orphans.length, 0);

// --- answer branch: through the end of the answer's turn, keeping earlier history untouched ---
const snapshot = {
  session_id: 's1',
  execution_generation: 5,
  revision: 9,
  messages: [
    { row_id: 1, role: 'user', content: '最初の依頼' },
    { row_id: 2, role: 'assistant', content: '回答A' },
    { row_id: 3, role: 'tool', tool_call_id: 't', name: 'terminal', content: 'out' },
    { row_id: 4, role: 'assistant', content: '回答Aの続き' },
    { row_id: 5, role: 'user', content: '次の依頼' },
    { row_id: 6, role: 'assistant', content: '回答B' },
  ] as TranscriptMessage[],
};
const target = answerBranchTarget(snapshot, '2');
assert.equal(target.target?.branchThrough, 4, 'includes the tool and continuation rows of the answer');
assert.equal(target.target?.rowId, 2);
assert.equal(target.target?.generation, 5);
assert.equal(target.userText, '最初の依頼');
assert.equal(answerBranchTarget(snapshot, '6').target?.branchThrough, 6);
assert.equal(answerBranchTarget({ ...snapshot, running: true }, '2').reason, '実行中');
assert.equal(answerBranchTarget({ ...snapshot, execution_generation: null }, '2').reason, 'セッション情報を取得できません');
assert.equal(answerBranchTarget(snapshot, '5').reason, 'この回答は分岐できません');
assert.equal(answerBranchTarget(snapshot, 'live:abc').reason, '未保存の回答');
assert.equal(answerBranchTarget(snapshot, '999').reason, '圧縮済み・無効な履歴です');
const archived = {
  ...snapshot,
  messages: snapshot.messages.map((r) => (r.row_id === 2 ? { ...r, archived: true } : r)),
};
assert.equal(answerBranchTarget(archived, '2').reason, '圧縮済み・無効な履歴です');

// Exercise the actual table with native layout and scroll events. Keep hook values across width/theme changes.
const react = await import('react');
const slots: any[] = [];
let cursor = 0, theme = THEMES.light;
mock.module('react', () => ({
  ...react,
  useId: () => 'table1',
  useState(initial: unknown) {
    const i = cursor++;
    return [slots[i] ??= initial, (next: unknown) => { slots[i] = next; }];
  },
  useRef: (current: unknown) => slots[cursor++] ??= { current },
  useLayoutEffect: (fn: Function) => fn(),
}));
mock.module('react-native', () => ({ Linking: {}, View: 'View', ScrollView: 'ScrollView', Text: 'Text', useWindowDimensions: () => ({ width: 360 }) }));
mock.module('react-native-svg', () => ({ default: 'Svg', Defs: 'Defs', Rect: 'Rect', LinearGradient: 'LinearGradient', Stop: 'Stop' }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme }), fontStyle: () => ({}), TABULAR_NUMS: {} }));
mock.module('../src/components', () => ({ CopyButton: 'CopyButton' }));
mock.module('../src/storage/account-data', () => ({ currentAccount: () => ({ demo: true }) }));
const { Blocks } = await import('../src/features/chat/thread/Markdown');
function renderTable(value = 'a', variant: 'chat' | 'document' = 'chat') {
  const blocks = parseMarkdown(`| A | B |
| --- | --- |
| ${value} | b |`);
  const base = { fontSize: 16, lineHeight: 26, color: theme.fg };
  const [block] = Blocks({ blocks, base, variant }).props.children;
  const table = block.type(block.props);
  cursor = 0;
  table.type(table.props); // layout effect
  cursor = 0;
  const [scroll, fade] = table.type(table.props).props.children;
  return { scroll: scroll.props, fade: fade && fade.type(fade.props) };
}
const { scroll } = renderTable();
const resize = (width: number) => scroll.onLayout({ nativeEvent: { layout: { width } } });
const move = (x: number) => renderTable().scroll.onScroll({ nativeEvent: { contentOffset: { x } } });
const width = 14 + 2 * (64 + 14); // two minimum-width columns
assert.equal(renderTable().fade, false);
resize(width - 1);
assert.equal(renderTable().fade, false, 'one dp of rounding does not fade');
resize(width - 20);
assert.ok(renderTable().fade);
move(18);
assert.ok(renderTable().fade);
move(19);
assert.equal(renderTable().fade, false, 'one dp from the right edge');
move(20);
assert.equal(renderTable().fade, false);
assert.ok(renderTable('a wider streamed cell').fade, 'streaming growth at the previous edge');
resize(width + 10);
assert.equal(renderTable().fade, false, 'rotation now fits');
resize(width - 20);
const header = renderTable().scroll.children.props.children[0];
header.props.onLayout({ nativeEvent: { layout: { height: 58 } } });
for (theme of [THEMES.light, THEMES.dark]) {
  for (const variant of ['chat', 'document'] as const) {
    const { fade } = renderTable('a', variant);
    assert.equal(fade.props.pointerEvents, 'none');
    assert.equal(fade.props.style.right, 0);
    assert.ok(fade.props.style.width >= 24 && fade.props.style.width <= 32);
    const [defs, body, head] = fade.props.children.props.children;
    assert.equal(body.props.y, 58);
    assert.equal(head.props.height, 58);
    const [bodyColor, headerColor] = defs.props.children.map((gradient: any) => gradient.props.children[1].props.stopColor);
    assert.equal(bodyColor, variant === 'chat' ? theme.surface : theme.bg);
    assert.equal(headerColor, theme.fill);
  }
}

console.log('chat content helpers: approval, clarify, transcript steps, answer branch, table fade passed');
