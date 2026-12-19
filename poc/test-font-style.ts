// bun poc/test-font-style.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FONT, fontStyle, type FontWeight } from '../src/theme/tokens';

// usWeightClass of the file App.tsx loads under a family name (assets/fonts/<family>.ttf).
function fileWeight(family: string): string {
  const d = readFileSync(new URL(`../assets/fonts/${family}.ttf`, import.meta.url));
  const tables = d.readUInt16BE(4);
  for (let i = 0; i < tables; i++) {
    if (d.toString('latin1', 12 + 16 * i, 16 + 16 * i) === 'OS/2') return String(d.readUInt16BE(d.readUInt32BE(20 + 16 * i) + 4));
  }
  throw new Error(`no OS/2 in ${family}`);
}

const expected: [FontWeight, boolean, string, FontWeight][] = [
  ['400', false, FONT.regular, '400'], ['500', false, FONT.medium, '500'],
  ['600', false, FONT.semibold, '600'], ['700', false, FONT.bold, '700'],
  ['400', true, FONT.mono, '400'], ['500', true, FONT.monoMedium, '500'],
  ['600', true, FONT.monoMedium, '500'], ['700', true, FONT.monoMedium, '500'],
];
for (const [weight, mono, fontFamily, fontWeight] of expected) {
  const style = fontStyle(weight, mono);
  assert.deepEqual(style, { fontFamily, fontWeight, includeFontPadding: false }, `${weight} mono=${mono}`);
  // Android fakes bold on Geist itself if fontWeight is 200+ heavier than the file it names.
  assert.equal(fileWeight(style.fontFamily), style.fontWeight, style.fontFamily);
}
assert.deepEqual(fontStyle(), fontStyle('400'));
assert.deepEqual(fontStyle('600', false), fontStyle('600'));

console.log('font style: ok');
