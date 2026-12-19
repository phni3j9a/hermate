import assert from 'node:assert/strict';
import { turnText } from '../src/features/bots/turn-text';
import { buildChatItems } from '../src/hermes/bots/canonical-chat';

const first = '🔎 API を確認します。';
const second = '次に履歴を調べます。';
const answer = '完了しました。\n\n| 項目 | 状態 |\n|---|---|\n| 履歴 | 正常 |';
const bot = buildChatItems([
  { role: 'user', text: '調べて', timestamp: 100 },
  { role: 'assistant', text: first, timestamp: 105 },
  { role: 'tool', text: 'private' },
  { role: 'assistant', text: second, timestamp: 200 },
  { role: 'assistant', text: answer, timestamp: 283 },
], new Date(283_000)).find(x => x.kind === 'bot');
assert(bot);

// The answer is also what the copy action receives. Its internal paragraphs and tables survive.
assert.deepEqual(turnText(bot), {
  answer, answerHit: false,
  progress: { text: first + '\n\n' + second, label: '作業時間 3 分 3 秒 · 途中経過 2件', hit: false },
});
assert.equal(turnText(bot, ' api ').progress?.hit, true);
assert.equal(turnText(bot, ' api ').answerHit, false);
assert.equal(turnText(bot, '完了').progress?.hit, false);
assert.equal(turnText(bot, '完了').answerHit, true);
assert.equal(turnText(bot, '履歴').progress?.hit, true);
assert.equal(turnText(bot, '履歴').answerHit, true);
assert(bot.progress);
assert.equal(turnText({ ...bot, progress: { ...bot.progress, seconds: undefined } }).progress?.label, '途中経過 2件');

const plain = { kind: 'bot' as const, key: '1', text: answer };
assert.deepEqual(turnText(plain), { answer, answerHit: false });
assert.deepEqual(turnText({ ...plain, live: true, text: bot.text }, 'api'), { answer: bot.text, answerHit: true });
