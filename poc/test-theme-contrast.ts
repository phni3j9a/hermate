// bun poc/test-theme-contrast.ts — every TEXT_PAIRS entry reaches WCAG 4.5:1 in Light and Dark.
import assert from 'node:assert/strict';
import { TEXT_PAIRS, THEMES, contrast, mix } from '../src/theme/tokens';

// mix() matches build.py: blue 14% over the light background, red 22% over the dark one.
assert.equal(mix('#0184BC', '#FAFAFA', 0.14), '#D7E9F1');
assert.equal(THEMES.light.bg0, 'rgba(250, 250, 250, 0)');

for (const [name, theme] of Object.entries(THEMES)) {
  for (const [fg, bg] of TEXT_PAIRS) {
    const ratio = contrast(String(theme[fg]), String(theme[bg]));
    assert.ok(ratio >= 4.5, `${name}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
  }
}
console.log(`test-theme-contrast: ${TEXT_PAIRS.length} pairs × ${Object.keys(THEMES).length} themes pass 4.5:1`);
