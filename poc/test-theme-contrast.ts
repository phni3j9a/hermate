// bun poc/test-theme-contrast.ts — the theme matches design/mock/build.py and every TEXT_PAIRS entry reaches 4.5:1.
import assert from 'node:assert/strict';
import { faceColors } from '../src/components/face-colors';
import { ACCENTS, TEXT_PAIRS, THEMES, contrast } from '../src/theme/tokens';

// Values printed by design/mock/build.py (python3 -c "import build; ..."): tints and Bot face colours.
const EXPECTED = {
  light: {
    tints: ['#F7E3E1', '#F2E9D7', '#E2EEE2', '#D8ECF0', '#D7E9F1', '#EEDCEE'],
    faces: { haru: '#84CBD9', ren: '#A8D0A7', yui: '#F2AAA4', tomo: '#E0C280', tsumugi: '#D292D2', sora: '#80C2DE' },
    eyes: '#383A42',
    bg0: 'rgba(250, 250, 250, 0)',
  },
  dark: {
    tints: ['#503A42', '#524D44', '#414D43', '#324A53', '#35495D', '#4B3D59'],
    faces: { haru: '#50A5B1', ren: '#8BB171', yui: '#CA646D', tomo: '#CEAE72', tsumugi: '#B36FC9', sora: '#5A9FD9' },
    eyes: '#282C34',
    bg0: 'rgba(40, 44, 52, 0)',
  },
} as const;

for (const [name, theme] of Object.entries(THEMES)) {
  const want = EXPECTED[name as keyof typeof EXPECTED];
  assert.deepEqual(ACCENTS.map((a) => theme[`${a}_t`]), [...want.tints], `${name}: tints`);
  assert.equal(theme.bg0, want.bg0);
  for (const [face, head] of Object.entries(want.faces))
    assert.deepEqual(faceColors(face as never, theme), { head, eyes: want.eyes }, `${name}: face ${face}`);
  for (const [fg, bg] of TEXT_PAIRS) {
    const ratio = contrast(String(theme[fg]), String(theme[bg]));
    assert.ok(ratio >= 4.5, `${name}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
  }
}
console.log(`test-theme-contrast: ${TEXT_PAIRS.length} pairs × ${Object.keys(THEMES).length} themes pass 4.5:1; tints and faces match build.py`);
