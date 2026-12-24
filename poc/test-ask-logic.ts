// bun poc/test-ask-logic.ts — pure Ask-mode inference: name, role / description, SOUL & skills, keywords, manual pick.
import assert from 'node:assert/strict';
import {
  ASK_MIN_SCORE, askFallbackId, inferAskAgent, resolveAskPick, type AskCandidate,
} from '../src/features/bots/ask-logic';

const candidates: AskCandidate[] = [
  {
    id: 'luna', name: 'ルナ', role: '月面図書館の案内役',
    description: '訪れる人に本と星空の楽しみ方をやさしく伝えます。',
    soul: '# ルナの役割\n本の紹介は、内容と届く気持ちが伝わるように添える。図書館の司書に確認する。',
    skills: [{ name: 'library-guide', description: '館内案内と読書会の朗読' }],
  },
  {
    id: 'research', name: 'リサーチ係', role: '星の観測記録を整理',
    description: '観測した事実と推測を分けて、あとから見返せる記録にします。',
    soul: '彗星の尾の長さと色の変化、月夜のオーロラの明るさを観測時刻とともに記録する。',
    skills: [{ name: 'observation-log', description: '観測記録を読み返しやすく整理する手順' }],
  },
  {
    id: 'garden', name: '温室管理', role: '温室の散水と温度の管理',
    description: '植物の葉と土の状態を見て、必要な分だけ水を与えます。',
    soul: '葉と土の状態を確認してから散水する。変更した内容は翌日に確認する。',
    skills: [{ name: 'watering', description: '時間帯ごとの散水と葉の色の見分け方' }],
  },
  {
    id: 'money', name: '経理', role: '備品の購入と予算の管理',
    description: '備品の購入と予算の残りを管理します。',
    soul: '金額は必ず合計と内訳を併記する。購入の前に残りの予算を知らせる。',
    skills: [{ name: 'receipt', description: 'レシートの読み取りと月次の締め作業' }],
    keywords: ['お金', '経費', '経理'],
  },
  {
    id: 'room', name: '観測会準備室', role: 'グループ', group: true,
  },
];

// --- name: an explicit agent name wins, including in a sentence
assert.equal(inferAskAgent('ルナに聞いてみたい', candidates), 'luna');
assert.equal(inferAskAgent('リサーチ係へお願い', candidates), 'research');
assert.equal(inferAskAgent('ルナ', candidates), 'luna');

// --- role / description: everyday words match through profile prose and synonyms
assert.equal(inferAskAgent('図書館でおすすめの本を教えて', candidates), 'luna');
assert.equal(inferAskAgent('温室の植物に水をまきたい', candidates), 'garden');
assert.equal(inferAskAgent('トマトの水やりをお願いします', candidates), 'garden');
assert.equal(inferAskAgent('経費を計算して', candidates), 'money');
assert.equal(inferAskAgent('経理で予算を確認したい', candidates), 'money');

// --- description only (name and role carry no matching words)
const descCandidates: AskCandidate[] = [
  { id: 'a', name: 'アシスタントA', role: '汎用', description: '観測した写真の露出をそろえて比較します。' },
  { id: 'b', name: 'アシスタントB', role: '汎用', description: '文章を短く整えます。' },
];
assert.equal(inferAskAgent('写真の露出をそろえて', descCandidates), 'a');

// --- SOUL.md and skills are part of the match even when the title is generic
const soulCandidates: AskCandidate[] = [
  { id: 'x', name: 'サポート', role: '汎用', soul: 'オーロラの明るさを長秒露光で記録し、月齢と並べて残します。' },
  { id: 'y', name: 'アシスタント', role: '汎用', soul: '丁寧に短く答えます。' },
];
assert.equal(inferAskAgent('オーロラの明るさを記録して', soulCandidates), 'x');
assert.equal(inferAskAgent('月齢と並べて残したい', soulCandidates), 'x');
const skillCandidates: AskCandidate[] = [
  { id: 's1', name: 'ツール1', role: '汎用', skills: [{ name: 'watering', description: 'トマトの散水と葉の確認' }] },
  { id: 's2', name: 'ツール2', role: '汎用', skills: ['文章校正'] },
];
assert.equal(inferAskAgent('植物の水やり', skillCandidates), 's1');

// --- keywords and markdown in SOUL.md
const keywordCandidates: AskCandidate[] = [
  { id: 'k1', name: '窓口', role: '案内', keywords: ['経費精算', '予算'] },
  { id: 'k2', name: '別窓口', role: '案内' },
];
assert.equal(inferAskAgent('経費精算をお願いします', keywordCandidates), 'k1');
assert.equal(inferAskAgent('**予算**を見て', keywordCandidates), 'k1');
assert.equal(inferAskAgent('本の**おすすめ**を教えて', [{
  id: 'md', name: '案内係', role: '窓口', soul: '# 仕事\n- **おすすめ**の本を紹介する',
}]), 'md');

// --- manual tap always beats automatic inference
assert.equal(resolveAskPick('ルナに聞いてみたい', candidates, { pickedByHand: true, pickId: 'research' }), 'research');
assert.equal(resolveAskPick('経費を計算して', candidates, { pickedByHand: true, pickId: 'room' }), 'room');
assert.equal(resolveAskPick('ルナに聞いてみたい', candidates, { pickedByHand: false, pickId: 'research' }), 'luna');
assert.equal(resolveAskPick('ルナに聞いてみたい', candidates, { pickedByHand: true, pickId: 'gone' }), null);
assert.equal(resolveAskPick('', candidates, { pickedByHand: true, pickId: 'luna' }), 'luna');
// manual pick state with no explicit manual flag still infers
assert.equal(resolveAskPick('経費を計算して', candidates, { pickedByHand: false, pickId: null }), 'money');

// --- groups auto-pick only by full name; manual tap still selects them
assert.equal(inferAskAgent('観測会準備室に連絡して', candidates), 'room');
assert.equal(inferAskAgent('観測', candidates), 'research');
assert.equal(inferAskAgent('観測', [candidates[4]]), null);
assert.equal(inferAskAgent('見積を共有', [{ id: 'g', group: true, name: '共' }]), null);
assert.equal(inferAskAgent('観測をまとめて', candidates), 'research');
assert.equal(inferAskAgent('観測会の準備', candidates), 'research');

// --- no meaningful match stays unselected (headline asks 誰に依頼しますか？)
assert.equal(inferAskAgent('こんにちは', candidates), null);
assert.equal(inferAskAgent('   ', candidates), null);
assert.equal(inferAskAgent('お願いします', candidates), null);
assert.ok(ASK_MIN_SCORE > 0);

// --- fallback: first direct agent; never a group
assert.equal(askFallbackId(candidates), 'luna');
assert.equal(askFallbackId([candidates[4]]), null);
assert.equal(askFallbackId([]), null);

// role-only generic test: every candidate with no matching fields stays null
assert.equal(inferAskAgent('宇宙船の操縦', [
  { id: 'a', name: 'A', role: '受付' }, { id: 'b', name: 'B', role: '経理' },
]), null);

console.log('OK: Ask の自動推定（名前・役割・説明・SOUL・スキル・キーワード・手動優先）');
