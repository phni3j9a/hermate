// bun poc/test-brand-motion.ts
import assert from 'node:assert/strict';
import { faceOf } from '../src/components/face-colors';
import { BRANDS, BRAND_ALIASES, brandColours, brandKey, legible, monogram } from '../src/theme/brand-icons';
import { contrast, THEMES } from '../src/theme/tokens';

// Reference outputs from design/mock/build.py legible(), including both far ends and the 25-step cap.
assert.equal(legible('#FFCC00', '#F0F0F0'), '#A38300');
assert.equal(legible('#4A154B', '#353B45'), '#9A7C9A');
assert.equal(legible('#101112', '#3E4451', 4.5), '#B3B3B3');
assert.equal(legible('#999999', '#666666', 30), '#FFFFFF');
assert.equal(legible('#010203', '#FFFFFF'), '#010203');

for (const theme of Object.values(THEMES)) for (const onCard of [false, true]) {
  for (const key of [...Object.keys(BRANDS), null]) {
    const { fg, bg, known } = brandColours(key, theme, onCard);
    assert.equal(known, key !== null);
    assert.equal(bg, onCard ? theme.fill2 : theme.fill);
    assert.notEqual(bg, theme.inv);
    assert.ok(fg === theme.fg || contrast(fg, bg) >= 3, `${key} ${theme.scheme} ${bg}`);
  }
}
assert.equal(brandColours('figma', THEMES.light).fg, '#F24E1E');
assert.equal(brandColours('github', THEMES.light).fg, THEMES.light.fg);
assert.equal(brandColours(null, THEMES.dark).fg, THEMES.dark.fg);
const mock = 'gmail gcal gdrive gsheets notion slack github todoist linear sentry figma supabase cloudflare onepassword bitwarden anthropic gemini openrouter ollama';
for (const key of mock.split(' ')) assert.ok(BRANDS[key].paths.length, key);
for (const [alias, key] of Object.entries(BRAND_ALIASES)) {
  assert.ok(BRANDS[key], alias);
  assert.equal(brandKey(alias), key);
}
for (const [key, brand] of Object.entries(BRANDS)) assert.equal(brandKey(brand.name), key);
assert.equal(brandKey('OpenAI_Co-DeX'), 'openai');
assert.equal(brandKey(' GOOGLE-Calendar '), 'gcal');
for (const unknown of [undefined, 'unknown!', 'constructor', '__proto__']) assert.equal(brandKey(unknown), null);
assert.equal(monogram(' 😀 example'), '😀');
assert.equal(monogram(''), '?');

const pool = ['haru', 'ren', 'yui', 'tomo', 'tsumugi', 'sora'];
const names = Array.from({ length: 500 }, (_, i) => `unknown-${Math.imul(i, 2654435761).toString(36)}`);
assert.deepEqual(new Set([...names, '__proto__', 'constructor'].map(faceOf)), new Set(pool));
for (const key of [...pool, 'koharu', 'minato', 'test', 'ren-thinking']) assert.equal(faceOf(key), key);
console.log('test-brand-motion: OK');
