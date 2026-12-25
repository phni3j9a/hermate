// bun poc/test-agent-world.ts — pure TS core of the shared agent canvas (#224 Phase 3).
import assert from 'node:assert/strict';
import {
  AgentWorld, COS, LABEL_REPLY_TEXT, Mate, OUTLINE_POINTS, RING_POINTS, SHAPES, SHAPE_NAMES, SIN, Spring, TAU,
  TeamScene, clamp, customRing, headline, hitTest, jostle, labelHeight, labelLayout, labelTiersFor,
  selectLabelTier, shapeOf, spanAt, toward, weight, type MateState, type Region,
} from '../src/features/agent-world';
import { LABEL_LINE_HEIGHT, labelLineCount } from '../src/features/agent-world/labels';
const W = 390, H = 780, REGION: Region = { x0: 7, y0: 150, x1: 383, y1: 672 };
const PALETTE = ['#7ABADC', '#E5C98B', '#B3D6A9', '#C59CD4', '#8CD0C5', '#EFA29B', '#BAC4EE', '#D5CAC0'];
const near = (a: number, b: number, eps = 1e-4, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≈ ${b}`);
// outlines: 13 shapes + custom 48 interpolation → 96 ring
assert.equal(RING_POINTS, 96); assert.equal(OUTLINE_POINTS, 48); assert.equal(COS.length, 96); assert.equal(SIN.length, 96); assert.equal(SHAPE_NAMES.length, 13); assert.equal(new Set(SHAPE_NAMES).size, 13);
for (const name of SHAPE_NAMES) {
  const src = SHAPES[name], ring = shapeOf(src);
  assert.equal(src.length, 48); assert.equal(ring.length, 96);
  near(ring[0], src[0], 1e-6, name); near(ring[1], (src[0] + src[1]) / 2, 1e-5, name); near(ring[95], (src[47] + src[0]) / 2, 1e-5, name);
}
const custom48 = Array.from({ length: 48 }, (_, i) => 1 + (i % 5) * 0.05), custom = shapeOf(custom48);
near(custom[0], custom48[0]); near(custom[10], custom48[5]); near(custom[95], (custom48[47] + custom48[0]) / 2);
assert.ok(customRing(custom48)); assert.equal(customRing(Array(47).fill(1)), undefined);
assert.throws(() => shapeOf([]), /outline/); assert.throws(() => shapeOf([1, NaN]), /finite/);
// Spring, Mate ring/centroid/expansion/expressions/gaze/poke/boing, soft-min contacts
{
  const s = new Spring(0, 130, 17); s.t = 10; for (let i = 0; i < 240; i++) s.step(1 / 60);
  near(s.x, 10, 0.01); s.set(4); s.t = 9; s.step(1 / 60); assert.ok(s.x > 4 && s.x < 9); s.t = 42;
  assert.equal(s.step(0, true), 42); assert.equal(s.step(0), 42);
}
{
  const world = new AgentWorld({ width: W, height: H, reducedMotion: true }); world.press.set(0);
  const m = world.addMate({ name: 'テスト', role: '役割', color: '#7ABADC', darkColor: '#6AA8DA', face: 'sora', state: 'wait', line: '短い行', outline: Array(48).fill(1) });
  const cm = world.addMate({ name: '独自', outline: custom48 }); near(cm.goal[10], custom[10]); world.removeMate(cm);
  m.x = 100; m.y = 200; m.R.set(50); m.snap(); m.update(0, 0, world, true);
  assert.equal(m.r.length, 96); assert.equal(m.px.length, 96); near(m.r[8], 50, 0.01); near(m.ox, 0, 1e-3);
  near(m.vis, 50 * Math.sqrt((96 * Math.sin(TAU / 96)) / TAU), 0.02);
  const [sl, sr] = spanAt(m, 200); near(sl, 50, 0.5); near(sr, 150, 0.5);
  const [fl, fr] = spanAt(m, 5000); near(fl, m.x - m.vis * 0.7, 0.05); near(fr, m.x + m.vis * 0.7, 0.05);
  m.e.set(1); m.update(0, 0, world, true);
  assert.ok(Math.min(...m.px) < -50 && Math.max(...m.px) > W + 50 && Math.min(...m.py) < 0 && Math.max(...m.py) > H);
  assert.deepEqual(m.eyeAt(world), [world.face.x, world.face.y]); assert.ok(m.mouthAt(world)[1] > world.face.y);
  m.e.set(0); m.update(0, 0, world, true); assert.ok(m.px.every((x) => x > 0 && x < W));
  world.setDark(true); assert.deepEqual(m.rgb, [106, 168, 218]); world.setDark(false); assert.deepEqual(m.rgb, [122, 186, 220]);
  m.rv.fill(0); m.poke(0, 400, false); assert.ok(m.rv[0] < -100 && m.rv[48] > 0);
  m.rv.fill(0); m.boing(160, false); near(m.rv[0], -112); near(m.rv[24], 160);
  m.rv.fill(0); m.poke(0, 400, true); m.boing(160, true); assert.ok(m.rv.every((v) => v === 0));
}
{
  const world = new AgentWorld({ width: W, height: H, reducedMotion: true }); world.press.set(1);
  const a = world.addMate({ name: 'A', face: 'sora', color: '#7ABADC', outline: Array(48).fill(1) });
  const b = world.addMate({ name: 'B', face: 'tomo', color: '#E5C98B', outline: Array(48).fill(1) });
  a.x = 150; a.y = 300; b.x = 220; b.y = 300; a.R.set(40); b.R.set(40);
  world.contacts(); assert.equal(a.contacts.length, 1); near(a.contacts[0].d, 32.5);
  a.update(0, 0, world, true); b.update(0, 0, world, true);
  const k = 11 / 40, soft = -Math.log(Math.exp(-k * 40 * 1.34) + Math.exp(-k * 32.5)) / k;
  near(a.r[0], soft, 1e-3); near(b.r[48], soft, 1e-3); assert.ok(a.r[0] < 32.5 && a.r[0] > 31.5);
  assert.ok(a.r[0] + b.r[48] < 70 && a.r[48] < 70 && a.ox < -1 && b.ox > 1);
}
// weights, label tiers/heights, spanAt, 3-tier selection, headline
for (const [state, exp] of [['wait', 1.62], ['news', 1.2], ['work', 1.14], ['idle', 0.9], ['sleep', 0.8]] as const) assert.equal(weight({ state }), exp, state);
const plain = { state: 'idle' as MateState };
assert.equal(weight({ state: 'idle', members: ['a'] }), 1.02); assert.equal(weight(plain, true, plain), 1.7); assert.equal(weight(plain, true, {}), 0.84);
assert.deepEqual(labelTiersFor(96), ['mid', 'small']); assert.deepEqual(labelTiersFor(96.0001), ['big', 'mid', 'small']);
assert.deepEqual(labelTiersFor(68.0001), ['mid', 'small']); assert.deepEqual(labelTiersFor(68.0001, true), ['small']);
assert.equal(labelHeight('big'), 55.75); assert.equal(labelHeight('big', true), 106.75);
assert.equal(labelHeight('mid'), 44.85); assert.equal(labelHeight('small'), 23); assert.equal(LABEL_REPLY_TEXT, '返信する');
// Up to 2 preview lines for big/mid; small hides the preview; 0 lines is name-only.
assert.equal(labelHeight('big', true, 2), 128.5); assert.equal(labelHeight('big', false, 2), 77.5);
assert.equal(labelHeight('mid', false, 2), 63.7); assert.equal(labelHeight('mid', false, 0), 23);
assert.equal(labelHeight('small', true, 2), 23);
assert.equal(LABEL_LINE_HEIGHT.big, 21.75); assert.equal(LABEL_LINE_HEIGHT.mid, 18.85);
assert.equal(labelLineCount('一行目\n次', 'big', 200), 2);
assert.equal(labelLineCount('', 'big', 100), 0); assert.equal(labelLineCount('長い文', 'small', 100), 0);
assert.equal(labelLineCount('短い行', 'big', 200), 1);
assert.equal(labelLineCount('とても長いプレビュー'.repeat(12), 'big', 180), 2);
assert.equal(labelLineCount('とても長いプレビュー'.repeat(12), 'mid', 120), 2);
{
  const px = new Float32Array(96), py = new Float32Array(96);
  for (let i = 0; i < 96; i++) { const a = (i / 96) * TAU; px[i] = 100 + Math.cos(a) * 30; py[i] = 200 + Math.sin(a) * 60; }
  const [l, r] = spanAt({ px, py, x: 100, y: 200, vis: 50 }, 200), [lf, rf] = spanAt({ px, py, x: 100, y: 200, vis: 50 }, 1000);
  near(l, 70, 0.2); near(r, 130, 0.2); near(lf, 65); near(rf, 135);
}
function circleMate(radius: number, extra: Record<string, unknown> = {}) {
  const world = new AgentWorld({ width: W, height: H, reducedMotion: true }); world.press.set(0);
  const mate = world.addMate({ name: 'テスト', role: '役割', state: 'idle', face: 'sora', line: '短い行', outline: Array(48).fill(1), ...extra });
  mate.x = 195; mate.y = 400; mate.R.set(radius); mate.snap(); mate.update(0, 0, world, true);
  return { world, mate };
}
{
  const m60 = circleMate(60).mate, m80 = circleMate(80).mate, m120 = circleMate(120).mate;
  assert.equal(labelLayout(m60).tier, 'small');
  const mid = labelLayout(m80), big = labelLayout(m120);
  assert.equal(mid.tier, 'mid'); assert.equal(mid.nameSize, 18); assert.equal(mid.showLine, true); assert.equal(mid.showReply, false); assert.equal(mid.height, 44.85);
  assert.equal(big.tier, 'big'); assert.equal(big.height, 55.75); assert.equal(big.showReply, false);
  const waiting = circleMate(120, { state: 'wait', line: 'とても長いプレビュー'.repeat(12) }).mate, wait = labelLayout(waiting);
  assert.equal(wait.tier, 'big'); assert.equal(wait.showReply, true); assert.equal(wait.height, 128.5); assert.equal(wait.line, waiting.line);
  assert.equal(wait.lineCount, 2); assert.equal(wait.showLine, true);
  const shortWait = circleMate(120, { state: 'wait', line: '短い行' }).mate, shortLayout = labelLayout(shortWait);
  assert.equal(shortLayout.tier, 'big'); assert.equal(shortLayout.lineCount, 1); assert.equal(shortLayout.height, 106.75);
  // More preview lines lift the eyes/crew and label box higher to stay balanced around the body.
  assert.ok(wait.eyeUp > shortLayout.eyeUp && wait.crewUp >= shortLayout.crewUp);
  assert.ok(wait.y < shortLayout.y);
  // Empty preview reserves no line space, while a roomy mid face still wraps to 2 lines.
  const noLine = labelLayout(circleMate(120, { state: 'wait', line: '' }).mate);
  assert.equal(noLine.height, 82); assert.equal(noLine.showLine, false); assert.equal(noLine.lineCount, 0);
  const blankIdle = labelLayout(circleMate(120, { state: 'idle', line: '' }).mate);
  assert.equal(blankIdle.height, 31); assert.equal(blankIdle.showLine, false); assert.equal(blankIdle.ariaLabel, 'テスト');
  assert.equal(labelLayout(circleMate(120, { state: 'wait', line: '返信待ち' }).mate).ariaLabel, 'テスト、返信待ち');
  assert.equal(labelLayout(circleMate(120, { state: 'news', line: '新しい返信' }).mate).ariaLabel, 'テスト、新しい返信');
  assert.equal(labelLayout(circleMate(120, { state: 'work', line: '作業中' }).mate).ariaLabel, 'テスト、作業中');
  {
    const { mate: tightWait } = circleMate(100, { state: 'wait', line: '' });
    tightWait.r[18] = tightWait.r[24] = tightWait.r[30] = 70;
    assert.equal(selectLabelTier(tightWait), 'big');
    tightWait.line = '短い行';
    assert.equal(selectLabelTier(tightWait), 'mid');
  }
  const midLong = labelLayout(circleMate(80, { line: '今日の予定と献立を、時刻の早い順にまとめて全員に届けます。' }).mate);
  assert.equal(midLong.tier, 'mid'); assert.equal(midLong.lineCount, 2); assert.equal(midLong.height, 63.7);
  assert.equal(midLong.showReply, false);
  // A deformed face retains its original tier and reply button when only one line fits.
  const tight = circleMate(110, { state: 'wait', line: '長い文'.repeat(12) }).mate;
  tight.r.fill(90);
  const narrow = labelLayout(tight);
  assert.equal(narrow.showReply, true); assert.equal(narrow.lineCount, 1);
  assert.equal(labelLayout(waiting, { asking: true, picked: waiting }).showReply, false);
  assert.equal(labelLayout(waiting, { view: 'offline' }).line, '');
  const offline = labelLayout(waiting, { view: 'offline' }); assert.equal(offline.showLine, false); assert.equal(offline.showReply, false);
  assert.equal(labelLayout(waiting, { view: 'loading' }).showReply, false);
  const [sl, sr] = spanAt(waiting, wait.y + wait.height * 0.84); near(wait.width, clamp(sr - sl - 20, 60, 250), 1e-9);
  assert.equal(labelLayout(m120, { asking: true, picked: waiting }).tier, 'small');
}
{
  const L = (name: string, state: MateState, extra: Record<string, unknown> = {}) => ({ name, state, ...extra });
  assert.equal(headline({ mates: [] }), '全員が待機中です');
  assert.equal(headline({ mates: [], view: 'loading' }), '読み込んでいます'); assert.equal(headline({ mates: [], view: 'offline' }), '接続していません');
  assert.equal(headline({ mates: [], view: 'empty' }), 'エージェントがいません'); assert.equal(headline({ mates: [], view: 'error' }), '読み込めませんでした');
  assert.equal(headline({ mates: [], asking: true }), '誰に依頼しますか？'); assert.equal(headline({ mates: [], asking: true, pick: { name: 'ルナ' }, view: 'error' }), 'ルナに依頼します');
  assert.equal(headline({ mates: [L('ルナ', 'wait'), L('リサーチ', 'wait'), L('G', 'wait', { members: ['a'] }), L('休', 'wait', { away: true })] }), '2人が返信を待っています');
  assert.equal(headline({ mates: [L('ルナ', 'wait'), L('広報', 'news')] }), 'ルナが返信を待っています');
  assert.equal(headline({ mates: [L('広報', 'news'), L('整備士', 'work')] }), '広報から新着があります');
  assert.equal(headline({ mates: [L('リサーチ', 'work'), L('整備士', 'work'), L('写真', 'work')] }), '対応待ちはありません。3人が作業中です');
  assert.equal(headline({ mates: [L('温室', 'idle'), L('経理', 'sleep'), L('G', 'work', { members: ['a'] })] }), '全員が待機中です');
}
// 6 and 18+ body layouts: bounds, wait max, COM, deformed contours, spanAt width, tiers, reduced motion
const DEFS_6 = [
  { id: 'luna', name: 'ルナ', role: '月面図書館の案内役', color: PALETTE[0], face: 'sora', state: 'wait' as const, line: '観測会を予定表に登録してよいですか？' },
  { id: 'research', name: 'リサーチ', role: '星の観測記録の整理', color: PALETTE[1], face: 'tomo', state: 'work' as const, line: '彗星の尾を計測中' },
  { id: 'letter', name: '広報', role: '基地の朝の予定のとりまとめ', color: PALETTE[2], face: 'ren', state: 'news' as const, line: '今朝の連絡をまとめました' },
  { id: 'mech', name: '整備士', role: '月面車と望遠鏡の保守', color: PALETTE[4], face: 'haru', state: 'work' as const, line: 'ファンの回転を確認中' },
  { id: 'garden', name: '温室管理', role: '温室の散水と温度の管理', color: PALETTE[3], face: 'tsumugi', state: 'idle' as const, line: '明日の朝、葉の写真を撮っておしらせします' },
  { id: 'money', name: '経理', role: '備品の購入と予算の管理', color: PALETTE[5], face: 'yui', state: 'sleep' as const, line: '残りは12,400円です' },
];
const CROWD = [
  ['気象', 6, 'ren', 'idle', '今夜は快晴です'], ['航路', 1, 'haru', 'idle', '次の便は14時です'], ['通信士', 2, 'sora', 'news', '地上から返信が来ました'], ['翻訳', 4, 'tsumugi', 'idle', '3章まで訳しました'],
  ['倉庫', 7, 'tomo', 'idle', '電池を20本補充しました'], ['医務室', 5, 'yui', 'idle', '健診は来週です'], ['写真', 0, 'haru', 'work', '写真を並べています'], ['音楽', 3, 'minato', 'idle', '夜の曲を選びました'],
  ['工作室', 6, 'sora', 'sleep', '休止中'], ['宿直', 1, 'ren', 'idle', '異常ありません'], ['天文台', 5, 'tomo', 'wait', 'ドームを開けてよいですか？'], ['配送', 2, 'minato', 'idle', '9件届けました'],
] as const;
function report(mates: readonly Mate[]): void {
  for (const m of mates) {
    assert.ok(m.R.t > 0 && m.x >= REGION.x0 + 10 - 1e-3 && m.x <= REGION.x1 - 10 + 1e-3 && m.y >= REGION.y0 + 10 - 1e-3 && m.y <= REGION.y1 - 10 + 1e-3);
    for (let i = 0; i < RING_POINTS; i++) assert.ok(Number.isFinite(m.px[i]) && Number.isFinite(m.py[i]) && m.px[i] >= REGION.x0 - 0.75 && m.px[i] <= REGION.x1 + 0.75 && m.py[i] >= REGION.y0 - 0.75 && m.py[i] <= REGION.y1 + 0.75, `outside ${m.id} at ${i}: ${m.px[i]},${m.py[i]} (centre=${m.x},${m.y})`);
  }
  for (let i = 0; i < mates.length; i++) for (let j = i + 1; j < mates.length; j++) {
    const a = mates[i], b = mates[j], dx = b.x - a.x, dy = b.y - a.y, D = Math.hypot(dx, dy);
    assert.ok(D > 1e-6); const nx = dx / D, ny = dy / D; let ea = -Infinity, eb = -Infinity;
    for (let k = 0; k < RING_POINTS; k++) { ea = Math.max(ea, (a.px[k] - a.x) * nx + (a.py[k] - a.y) * ny); eb = Math.max(eb, -((b.px[k] - b.x) * nx + (b.py[k] - b.y) * ny)); }
    assert.ok(ea + eb - D <= 0.75, `${a.id}-${b.id} overlap ${ea + eb - D}`);
  }
}
const center = (mates: readonly Mate[]): [number, number] => { let sx = 0, sy = 0, sw = 0; for (const m of mates) { const w = m.R.x * m.R.x; sx += m.x * w; sy += m.y * w; sw += w; } return [sx / sw, sy / sw]; };
const snap = (world: AgentWorld, scene: TeamScene): string => JSON.stringify(world.mates.map((m) => [m.x, m.y, m.R.x, m.R.t, m.r[0], m.r[24], m.px[0], m.py[48], m.vis, m.ox, m.oy, m.tint, m.gx.x, m.gy.x, m.sleep.x, m.happy.x, m.wide.x, m.worry.x, m.mouth.x, m.eyeUp.x, m.eyeK.x, m.look, m.blink, m.nextBlink, scene.labelFor(m)]));
function makeTeam(reducedMotion = true): { world: AgentWorld; scene: TeamScene } {
  const world = new AgentWorld({ width: W, height: H, reducedMotion }), scene = new TeamScene({ region: REGION });
  for (const d of DEFS_6) world.addMate(d);
  world.setScene(scene); return { world, scene };
}
function makeCrowd(reducedMotion = true): { world: AgentWorld; scene: TeamScene } {
  const { world, scene } = makeTeam(reducedMotion);
  world.addMate({ id: 'room', name: '観測会準備室', role: 'グループ', members: ['luna', 'letter', 'mech'], color: '#E2E4E9', face: 'minato', state: 'idle', line: '広報: 招待状の下書きを作成しました' });
  CROWD.forEach(([name, c, face, state, line], i) => world.addMate({ id: `x${i}`, name, role: line, color: PALETTE[c], face, state, line }));
  return { world, scene };
}
{
  const { world, scene } = makeTeam(); world.frame(1 / 60);
  const [luna, research, letter, , garden, money] = world.mates;
  const cap = Math.min(REGION.x1 - REGION.x0, REGION.y1 - REGION.y0) * 0.4;
  for (const m of world.mates) { assert.ok(m.R.t > 0 && m.R.t <= cap + 1e-9); if (m !== luna) assert.ok(luna.R.t > m.R.t, `wait max vs ${m.id}`); }
  near(luna.R.t / research.R.t, 1.62 / 1.14, 1e-9); near(letter.R.t / research.R.t, 1.2 / 1.14, 1e-9); near(garden.R.t / money.R.t, 0.9 / 0.8, 1e-9);
  report(world.mates);
  const [cx, cy] = center(world.mates); assert.ok(Math.hypot(cx - 195, cy - 411) < 12, `6 COM ${cx},${cy}`);
  const lab = scene.labelFor(luna)!, [spl, spr] = spanAt(luna, lab.y + lab.height * 0.84);
  assert.equal(lab.tier, 'big'); assert.equal(lab.showReply, true); assert.equal(lab.height, 128.5); assert.equal(lab.lineCount, 2); near(lab.width, clamp(spr - spl - 20, 60, 250), 1e-9);
  assert.equal(lab.ariaLabel, 'ルナ、返信待ち、観測会を予定表に登録してよいですか？'); assert.equal(scene.headline(world), 'ルナが返信を待っています');
  world.frame(1 / 60); const still = snap(world, scene);
  for (let f = 0; f < 8; f++) world.frame(1 / 60);
  assert.equal(snap(world, scene), still, '6 reduced static');
}
{
  const { world, scene } = makeCrowd(); world.frame(1 / 60);
  assert.equal(world.mates.length, 19);
  const luna = world.mates[0], obs = world.mates.find((m) => m.id === 'x10')!;
  const room = world.mates.find((m) => m.id === 'room')!, garden = world.mates.find((m) => m.id === 'garden')!;
  assert.equal(obs.state, 'wait'); assert.equal(room.w, 1.02); assert.equal(luna.R.t, obs.R.t);
  for (const m of world.mates) if (m.state !== 'wait') assert.ok(luna.R.t > m.R.t, `19 wait max vs ${m.id}`);
  assert.ok(room.R.t > garden.R.t); near(room.R.t / garden.R.t, 1.02 / 0.9, 1e-9);
  report(world.mates);
  const [cx, cy] = center(world.mates); assert.ok(Math.hypot(cx - 195, cy - 411) < 12, `19 COM ${cx},${cy}`);
  for (const m of world.mates) { const layout = scene.labelFor(m)!; assert.ok(layout.width >= 40 && layout.width <= 250); }
  assert.equal(scene.headline(world), '2人が返信を待っています');
  world.frame(1 / 60); const still = snap(world, scene);
  for (let f = 0; f < 10; f++) world.frame(1 / 60);
  assert.equal(snap(world, scene), still, '19 reduced static');
  luna.rv.fill(0); luna.poke(0, 500); luna.boing(200); assert.ok(luna.rv.every((v) => v === 0));
  const direct = makeTeam().world.mates; jostle(direct, REGION, 1 / 60, null, { reducedMotion: true, reset: true, width: W });
  const first = JSON.stringify(direct.map((m) => [m.x, m.y, m.R.x])); jostle(direct, REGION, 1 / 60, null, { reducedMotion: true });
  assert.equal(JSON.stringify(direct.map((m) => [m.x, m.y, m.R.x])), first, 'reduced jostle idempotent');
}
// List handoff keeps the same instances; changing target rows can settle on the very next frame.
for (const reduced of [false, true]) {
  const { world, scene } = makeCrowd(reduced);
  const advance = () => {
    for (let n = 0; n < (reduced ? 1 : 180); n++) world.frame(1 / 60);
  };
  advance();
  report(world.mates);
  const luna = world.mates[0];
  scene.setRows(new Map([[luna.id, { x: 36, y: 92 }]]));
  advance();
  assert.ok(scene.resting(world));
  near(luna.x, 36); near(luna.y, 92); near(luna.R.x, 24);
  scene.setRows(new Map([[luna.id, { x: 36, y: 164 }]]));
  assert.ok(!scene.resting(world));
  advance();
  assert.ok(scene.resting(world));
  near(luna.y, 164);
  scene.setRows(null);
  advance();
  assert.ok(!scene.resting(world));
  assert.ok(world.mates[0] === luna);
  report(world.mates);
}
// hit test, drag, reduced drag, toward, world drives
{
  const world = new AgentWorld({ width: W, height: H });
  const a = world.addMate({ name: 'A', face: 'sora', outline: Array(48).fill(1) });
  const b = world.addMate({ id: 'b', name: 'B', face: 'sora', outline: Array(48).fill(1) });
  a.x = 100; a.y = 100; a.R.set(50); b.x = 150; b.y = 100; b.R.set(30);
  world.setReducedMotion(true);
  world.frame(1 / 60);
  assert.equal(hitTest(world.mates, 100, 100), a);
  assert.equal(hitTest(world.mates, 40, 100), a); // outside the original circle, inside the expanded ring
  assert.equal(hitTest(world.mates, 141, 100), null); // gap between the flattened edges
  assert.equal(hitTest(world.mates, 145, 100), b);
  assert.equal(hitTest(world.mates, 202, 100), null);
  world.setReducedMotion(false);
  world.resize(430, 900); assert.equal(world.face.x, 215); world.setDark(true); assert.equal(world.dark.t, 1); assert.equal(world.removeMate('b'), b); assert.equal(b.world, null);
  const { world: team, scene } = makeTeam(false); team.frame(1 / 60);
  const target = team.mates[0], sx = target.x, sy = target.y; target.rv.fill(0);
  const held = scene.dragStart(team, sx, sy)!;
  assert.equal(held.m, target); assert.ok(target.rv.some((v) => Math.abs(v) > 10)); scene.dragMove(sx + 4, sy + 2);
  assert.equal(held.moved, false); scene.dragMove(sx + 25, sy + 12); assert.equal(held.moved, true);
  for (let f = 0; f < 20; f++) team.frame(1 / 60);
  assert.ok(Math.hypot(target.x - held.x, target.y - held.y) < 80);
  assert.deepEqual(scene.dragEnd(), { m: target, tapped: false }); assert.equal(scene.drag, null); assert.ok(target.happyUntil > team.t);
  const tap = team.mates[4]; scene.dragStart(team, tap.x, tap.y); scene.dragMove(tap.x + 2, tap.y + 2);
  assert.deepEqual(scene.dragEnd(), { m: tap, tapped: true }); scene.dragStart(team, tap.x, tap.y); assert.deepEqual(scene.dragEnd(true), { m: tap, tapped: false });
  const { world: reduced, scene: rScene } = makeTeam(); reduced.frame(1 / 60);
  const idle = reduced.mates[4]; assert.ok(rScene.dragStart(reduced, idle.x, idle.y));
  rScene.dragMove(195, 380); reduced.frame(1 / 60);
  near(idle.x, 195, 1e-4); near(idle.y, 380, 1e-4); report(reduced.mates);
  rScene.dragEnd(); for (let f = 0; f < 3; f++) reduced.frame(1 / 60);
  const dragStill = snap(reduced, rScene);
  for (let f = 0; f < 5; f++) reduced.frame(1 / 60);
  assert.equal(snap(reduced, rScene), dragStill, 'reduced drag release static');
  const rw = new AgentWorld({ width: W, height: H, reducedMotion: true }), mover = rw.addMate({ name: '移動', outline: Array(48).fill(1) });
  toward(mover, 100, 200, 40, 1 / 60); near(mover.x, 100); near(mover.y, 200); near(mover.R.x, 40);
  const lw = new AgentWorld({ width: W, height: H }), lm = lw.addMate({ name: '移動', outline: Array(48).fill(1) });
  for (let i = 0; i < 200; i++) { toward(lm, 100, 200, 40, 1 / 60); lm.update(1 / 60, i / 60, lw); }
  near(lm.x, 100, 1.5); near(lm.y, 200, 1.5); near(lm.R.x, 40, 1);
  lm.R.t = 123; lm.e.t = 1; lw.setReducedMotion(true);
  assert.equal(lm.R.x, 123); assert.equal(lm.e.x, 1); assert.equal(lw.press.x, lw.press.t);
}
console.log('test-agent-world: outlines, springs, Mate, contacts, jostle, 6/19 bodies, labels, headline, hit test, drag and reduced motion passed');
