// bun poc/test-face-shapes.ts — no React Native or server.
import assert from 'node:assert/strict';
import { FORM_NAMES, SHAPES, isValidOutline, normalizeOutline, outlineToSvgPath, type ShapeName } from '../src/components/face-shapes';
import { FACES, type FaceName } from '../src/components/faces';
import { faceColors, faceOf } from '../src/components/face-colors';
import { AGENT_PALETTE, THEMES } from '../src/theme/tokens';
import { BOT_META_KEY, faceKeyOf, readBotMeta, saveBotMeta, type BotMetaDeps } from '../src/hermes/bots/bot-meta';

const row = (meta: Record<string, unknown>) => ({ name: 'luna', path: 'luna', ui_meta: { [BOT_META_KEY]: meta } });
const shapes = Object.keys(SHAPES) as ShapeName[];
assert.deepEqual(FORM_NAMES, {
  sora: '小石', tomo: '六角', ren: 'カプセル', haru: 'つぼみ', tsumugi: 'しずく', yui: '丸', minato: '細いカプセル',
  test: '丸い石', masu: '四角', mitsu: '三角', kumo: '雲', hana: '花', mebae: '芽',
});
assert.deepEqual(shapes, Object.keys(FORM_NAMES));
for (const shape of shapes) {
  assert.equal(SHAPES[shape].length, 48);
  assert.ok(isValidOutline(SHAPES[shape]));
  assert.equal(faceOf(shape), shape);
  assert.equal(faceKeyOf(row({ custom: true, shape })), shape);
  assert.equal(faceKeyOf(row({ custom: false, shape })), faceOf('luna'));
}
assert.equal(faceKeyOf(row({ custom: true, shape: 'constructor' })), faceOf('luna'));
for (const key of ['masu', 'mitsu', 'kumo', 'hana', 'mebae'] as const) {
  assert.deepEqual(FACES[key].head, [outlineToSvgPath(SHAPES[key])]);
}

// Check the 32 smoothed samples of each static SVG, including the largest possible freehand peaks.
for (const outline of [...Object.values(SHAPES), Array(48).fill(1.5)]) {
  const path = outlineToSvgPath(outline);
  assert.match(path, /^M[Q\d. -]+Z$/);
  assert.equal(path.match(/Q/g)?.length, 32);
  const coords = path.match(/-?[\d.]+/g)!.map(Number);
  assert.ok(coords.every(n => n >= 0 && n <= 100));
}
assert.equal(new Set(shapes.map(k => outlineToSvgPath(SHAPES[k]))).size, 13);
const circle = Array(48).fill(1);
assert.match(outlineToSvgPath(circle), /^M87\.6 46\.3Q88\.0 50\.0/);
const sparse = [...circle];
delete sparse[12];
for (const bad of [[], sparse, circle.slice(1), [...circle, 1], ...[0.549, 1.501, NaN, Infinity, -Infinity, '1', null, undefined]
  .map(v => [v, ...circle.slice(1)])]) {
  assert.equal(isValidOutline(bad), false);
  assert.equal(normalizeOutline(bad), undefined);
  assert.equal(outlineToSvgPath(bad), '');
  assert.deepEqual(readBotMeta(row({ outline: bad, extra: 7 })), { extra: 7 });
}

for (const theme of Object.values(THEMES)) {
  const colors = AGENT_PALETTE.map(c => c[theme.scheme]);
  const defaults = (Object.keys(FACES) as FaceName[]).map(k => faceColors(k, theme).head);
  assert.deepEqual(new Set(defaults), new Set(colors));
  assert.deepEqual(faceColors('ren-thinking', theme), faceColors('ren', theme));
  assert.deepEqual(faceColors('haru', theme, 'invalid'), faceColors('haru', theme));
  assert.equal(faceColors(faceOf('luna'), theme).head, faceColors(faceOf('LUNA'), theme).head);
  for (const entry of AGENT_PALETTE) {
    const expected = { head: entry[theme.scheme], eyes: theme.dark ? theme.bg : theme.fg };
    assert.deepEqual(faceColors('haru', theme, entry.light), expected);
    assert.deepEqual(faceColors('haru', theme, entry.dark.toLowerCase()), expected);
  }
}

const outline = [...SHAPES.kumo];
const meta = readBotMeta(row({ color: '#6aa8da', outline, extra: { keep: 1 } }));
assert.deepEqual(meta, { color: '#7ABADC', outline, extra: { keep: 1 } });
assert.notEqual(meta.outline, outline);
for (const color of ['#123456', 42, null, {}, 'red']) {
  assert.deepEqual(readBotMeta(row({ color, extra: 2 })), { extra: 2 });
}

// Inspect what actually crosses the RPC boundary, not just the return value.
let stored: Record<string, unknown> = { extra: 'keep' };
const deps: BotMetaDeps = {
  async listProfiles() { return [row(stored)]; },
  async configure(params) {
    stored = (params.ui_meta as Record<string, Record<string, unknown>>)[BOT_META_KEY];
    return { ok: true, applied: { ui_meta: true } };
  },
};
await saveBotMeta(deps, 'luna', { shape: 'kumo', custom: true, color: '#98a5de', outline });
await saveBotMeta(deps, 'luna', { title: '新しい名前', imageKind: 'photo' });
assert.deepEqual(stored, { extra: 'keep', shape: 'kumo', custom: true, color: '#BAC4EE', outline, title: '新しい名前', imageKind: 'photo' });
await saveBotMeta(deps, 'luna', { shape: 'hana', outline: undefined });
assert.ok(!('outline' in stored));
assert.equal(stored.color, '#BAC4EE');
await saveBotMeta(deps, 'luna', { color: '#123456', outline: [1] });
assert.ok(!('color' in stored) && !('outline' in stored));
assert.equal(stored.extra, 'keep');

// An unsupported look is invisible here, but an unrelated update must not delete another client's data.
stored = { color: '#123456', outline: [1, 2], custom: true, extra: 'keep' };
const pinned = await saveBotMeta(deps, 'luna', { pinned: true });
assert.deepEqual(pinned, { pinned: true, custom: true, extra: 'keep' });
assert.deepEqual(stored, { color: '#123456', outline: [1, 2], pinned: true, custom: true, extra: 'keep' });
await saveBotMeta(deps, 'luna', { custom: false, outline: undefined });
assert.deepEqual(stored, { color: '#123456', pinned: true, custom: false, extra: 'keep' });
console.log('test-face-shapes: 13 shapes, paths, validation, colours and BotMeta passed');
