// bun poc/test-intro-logic.ts — behavioural checks for the #262 Intro's pure flow, layout and timing rules.
import assert from 'node:assert/strict';
import {
  INTRO_APPROVAL, INTRO_BODIES, INTRO_CAST, INTRO_DONE_DENIED, INTRO_DONE_SENT, INTRO_HEADINGS, INTRO_HOLD_MS,
  INTRO_TRIES, coverGeometry, introBackAction, introBox, introCoverScale, introDoneButtonLabel, introDoneText,
  introFaceTarget, introGhostFrame, introHeroIndex, introLead, introMouth, introNextAction, introOutcomeTiming,
  introSkipAction, introSkipLabel, introStepIndex, introStepLabel, introSwipeAction, introTalkTop, introTapLabel,
  introTextTop, introWorkDelay, introWorkFaceHeight,
} from '../src/features/auth/intro-logic';
import { HERMATE_WORDMARK, WORDMARK_VIEWBOX } from '../src/features/auth/intro-wordmark';
import { AGENT_PALETTE } from '../src/theme/tokens';
import { EAT_MS, EAT_MOUTH_OPEN_MS, TOSS_MS } from '../src/features/chat/logic/chat-motion';
import { APPROVAL_HOLD_MS } from '../src/features/chat/logic/conversation-content';

const near = (a: number, b: number, eps = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} ≈ ${b}`);

// The six practice bodies are the mock's dedicated cast (name / face / palette), never a group.
assert.deepEqual(INTRO_CAST.map((m) => m.id), ['luna', 'research', 'letter', 'mech', 'garden', 'money']);
assert.deepEqual(INTRO_CAST.map((m) => m.name), ['ルナ', 'リサーチ', '広報', '整備士', '温室管理', '経理']);
assert.deepEqual(INTRO_CAST.map((m) => m.face), ['sora', 'tomo', 'ren', 'haru', 'tsumugi', 'yui']);
[0, 1, 2, 4, 3, 5].forEach((idx, i) => {
  assert.equal(INTRO_CAST[i]!.color, AGENT_PALETTE[idx]!.light);
  assert.equal(INTRO_CAST[i]!.darkColor, AGENT_PALETTE[idx]!.dark);
});
assert.ok(INTRO_CAST.every((m) => m.state === 'idle' && !('members' in m)));

// Practice requests: only prewritten answers, no real send.
assert.equal(INTRO_TRIES.length, 3);
assert.deepEqual(INTRO_TRIES.map((t) => t.s.length), [2, 2, 1]);
assert.ok(INTRO_TRIES.every((t) => t.q && t.a));
assert.match(INTRO_BODIES.ask!, /実際には送信しません/);
assert.equal(INTRO_HEADINGS.big, '待っている相手ほど、大きくなります');
assert.equal(INTRO_APPROVAL.holding, '押し続けてください');
assert.equal(introDoneText(true), INTRO_DONE_SENT);
assert.equal(introDoneText(false), INTRO_DONE_DENIED);
assert.equal(introDoneButtonLabel(false), 'PC につなぐ');
assert.equal(introDoneButtonLabel(true), '使い方を閉じる');
assert.equal(introSkipLabel(true), '閉じる');
assert.equal(introTapLabel('touch'), 'エージェントに触れて、会話を始める');
assert.equal(introTapLabel('big'), '経理に触れて、用件を確認する');
assert.equal(introTapLabel('allow'), null);
assert.ok(HERMATE_WORDMARK.length > 4000 && WORDMARK_VIEWBOX === '0 0 4350 744');

// Navigation: ORDER, back overrides (big→ask, done→big), replay closes at touch.
assert.equal(introNextAction('cover'), 'start');
assert.equal(introNextAction('touch'), 'ask');
assert.equal(introNextAction('work'), 'big');
assert.equal(introNextAction('big'), 'allow');
assert.equal(introNextAction('allow'), 'end'); assert.equal(introNextAction('done'), 'end');
assert.equal(introBackAction('cover', false), null);
assert.equal(introBackAction('touch', false), 'cover');
assert.equal(introBackAction('ask', false), 'touch');
assert.equal(introBackAction('work', false), 'ask');
assert.equal(introBackAction('big', false), 'ask');
assert.equal(introBackAction('allow', false), 'big');
assert.equal(introBackAction('done', false), 'big');
assert.equal(introBackAction('touch', true), 'close');
assert.equal(introBackAction('ask', true), 'touch');
assert.equal(introSkipAction(false), 'welcome'); assert.equal(introSkipAction(true), 'close');
assert.equal(introSwipeAction(-65, 10), 'next'); assert.equal(introSwipeAction(65, 10), 'back');
assert.equal(introSwipeAction(-64, 0), null);
assert.equal(introSwipeAction(-100, 56), null, 'more than 1.8x vertical');
assert.equal(introSwipeAction(-115, 60), 'next');

// Progress marks and hero choice.
assert.deepEqual(['cover', 'touch', 'ask', 'work', 'big', 'allow', 'done'].map(introStepIndex), [0, 0, 0, 0, 1, 2, 2]);
assert.equal(introStepLabel('done'), '3つのうち3つ目');
assert.equal(introHeroIndex('work'), 0); assert.equal(introHeroIndex('big'), 5);
assert.equal(introHeroIndex('allow'), 5); assert.equal(introHeroIndex('done'), 5);

// Layout: box, cover scale, lead, face targets (including reduced cover settling at mid) and talk placement.
const W = 390, H = 780, BAR = 34;
const textTop = introTextTop(H, 24, 180);
assert.equal(textTop, 576);
const bCover = introBox(W, BAR, textTop, 'cover');
const bNormal = introBox(W, BAR, textTop, 'touch');
assert.deepEqual(bCover, { x0: 7, y0: 38, x1: 383, y1: 564 });
assert.deepEqual(bNormal, { x0: 7, y0: 88, x1: 383, y1: 564 });
assert.equal(introBox(W, 500, 560, 'ask').y1, 644, 'y0+90 floor');
assert.equal(introCoverScale(2000, { x0: 7, y0: 0, x1: 1993, y1: 2000 }), 0.46);
assert.equal(introLead({ x0: 0, y0: 0, x1: 390, y1: 2000 }, 'touch', H), 150);
assert.equal(introLead({ x0: 0, y0: 0, x1: 390, y1: 200 }, 'done', 500), Math.max(4, 80 * 0.46));
const midCover = (bCover.y0 + bCover.y1) / 2;
const coverStart = introFaceTarget('cover', W, H, bCover, 0, 0);
assert.deepEqual(coverStart, [H / 2, 200 * introCoverScale(W, bCover), 0.69]);
assert.equal(introFaceTarget('cover', W, H, bCover, 0.8, 0)[0], midCover);
assert.equal(introFaceTarget('cover', W, H, bCover, 0, 0, true)[0], midCover, 'reduced motion starts at the finished logo centre');
assert.deepEqual(introFaceTarget('cover', W, H, bCover, 0.1, 0.5), [midCover, 62, 0.72]);
const midNormal = (bNormal.y0 + bNormal.y1) / 2;
assert.deepEqual(introFaceTarget('touch', W, H, bNormal, 0, 0), [midNormal, 62, 31 / 42]);
assert.equal(introFaceTarget('big', W, H, { x0: 7, y0: 88, x1: 383, y1: 230 }, 0, 0)[1], 38);
for (const p of ['work', 'done'] as const) {
  assert.equal(introWorkFaceHeight(H), 56); assert.equal(introWorkFaceHeight(600), 42);
  const t = introFaceTarget(p, W, H, bNormal, 0, 0);
  assert.equal(t[0], bNormal.y0 + introLead(bNormal, p, H) + 28);
  assert.equal(introTalkTop(bNormal, p, H), bNormal.y0 + introLead(bNormal, p, H) + 56 + 34);
  assert.equal(introTalkTop(bNormal, p, 600), bNormal.y0 + introLead(bNormal, p, 600) + 42 + 14);
}
assert.deepEqual(introMouth({ x: 195, y: 300, h: 56 }), { x: 195, y: 384 });
const geo = coverGeometry(W, H, bCover, { x: 195, y: 300 }, 1, 1, 0, 0, true, 0, 0);
near(geo.hw, 400 * geo.s); near(geo.hh, 372 * geo.s); near(geo.bt, 148 * geo.s); assert.equal(geo.br, 0);

// Timing matches the conversation motion constants; reduced motion skips waiting.
assert.equal(INTRO_HOLD_MS, 720); assert.equal(INTRO_HOLD_MS, APPROVAL_HOLD_MS);
const t = introOutcomeTiming(false);
assert.deepEqual(t, { mouthOpenMs: EAT_MOUTH_OPEN_MS, landMs: EAT_MS, doneMs: EAT_MS + 340, tossMs: TOSS_MS });
assert.deepEqual(introOutcomeTiming(true), { mouthOpenMs: 0, landMs: 0, doneMs: 0, tossMs: 0 });
assert.equal(introWorkDelay('step', false), 620); assert.equal(introWorkDelay('answer', false), 760);
assert.equal(introWorkDelay('step', true), 0); assert.equal(introWorkDelay('answer', true), 0);

// Ghost finger curve: hidden until fade-in, ripple during .5–1.5, poke decided after .5, fade out by 1.25.
assert.equal(introGhostFrame(0, false).alpha, 0);
const g = introGhostFrame(0.51, false);
assert.equal(g.alpha, 1); assert.equal(g.pokeDue, true); assert.ok(g.ripple); near(g.ripple!.radius, 20.34);
const g2 = introGhostFrame(1.2, true);
near(g2.alpha, 1 - 0.25 / 0.3); assert.ok(g2.ripple); near(g2.ripple!.radius, 20 + 0.7 * 34);
assert.equal(introGhostFrame(1.3, false).alpha, 0);
assert.equal(introGhostFrame(1.5, false).ripple, null);
assert.equal(introGhostFrame(2.7, true).cycle, 1);

console.log('intro logic: cast, flow, layout, timing and ghost curve passed');
