// bun poc/test-theme-contrast.ts — palette, derived colours, warnings and every TEXT_PAIRS entry reach 4.5:1.
import assert from 'node:assert/strict';
import {
  AGENT_PALETTE, ACCENTS, TEXT_PAIRS, THEMES, agentBackdrop, agentColor, agentSurface, contrast,
} from '../src/theme/tokens';

// Reference values from design/mock (README.md, js/data.js PALETTE / NIGHTLY).
const EXPECTED_PALETTE = [
  { name: '青', light: '#7ABADC', dark: '#6AA8DA' },
  { name: '砂', light: '#E5C98B', dark: '#D9BC82' },
  { name: '若葉', light: '#B3D6A9', dark: '#9CC384' },
  { name: '藤', light: '#C59CD4', dark: '#B28EC8' },
  { name: '青磁', light: '#8CD0C5', dark: '#5BB5AA' },
  { name: '珊瑚', light: '#EFA29B', dark: '#DB8086' },
  { name: 'すみれ', light: '#BAC4EE', dark: '#98A5DE' },
  { name: 'グレージュ', light: '#D5CAC0', dark: '#ADA49B' },
] as const;

// Agent surface (pale) and backdrop (around) references: light surface is 70% paper #FFFFFF, light backdrop 50% #FAFAFA;
// dark surface is 16% night colour in #282C34, dark backdrop 18%.
const EXPECTED_AGENT = [
  { surface: ['#D7EAF4', '#33404F'], backdrop: ['#BADAEB', '#344252'] },
  { surface: ['#F7EFDC', '#444340'], backdrop: ['#F0E2C2', '#484642'] },
  { surface: ['#E8F3E5', '#3B4441'], backdrop: ['#D6E8D2', '#3D4742'] },
  { surface: ['#EEE1F2', '#3E3C4C'], backdrop: ['#E0CBE7', '#413E4F'] },
  { surface: ['#DCF1EE', '#304247'], backdrop: ['#C3E5E0', '#314549'] },
  { surface: ['#FAE3E1', '#453941'], backdrop: ['#F4CECA', '#483B43'] },
  { surface: ['#EAEDFA', '#3A3F4F'], backdrop: ['#DADFF4', '#3C4253'] },
  { surface: ['#F2EFEC', '#3D3F44'], backdrop: ['#E8E2DD', '#404247'] },
] as const;

const EXPECTED_TINTS = {
  light: ['#F2E2E1', '#F2E9D7', '#E2EEE2', '#D8ECF0', '#D7E9F1', '#EEDCEE'],
  dark: ['#403A42', '#524D44', '#414D43', '#324A53', '#35495D', '#4B3D59'],
} as const;

assert.deepEqual(AGENT_PALETTE, EXPECTED_PALETTE);

for (const [name, theme] of Object.entries(THEMES)) {
  const dark = name === 'dark';
  const scheme = name as keyof typeof THEMES;

  assert.equal(theme.scheme, scheme);
  assert.equal(theme.dark, dark);
  assert.equal(theme.bg, dark ? '#282C34' : '#FAFAFA');
  assert.equal(theme.surface, dark ? '#313640' : '#FFFFFF');
  assert.equal(theme.fg, dark ? '#DCDFE4' : '#383A42');
  assert.equal(theme.inv, theme.fg);
  assert.equal(theme.fg2, dark ? '#BFC5D0' : '#5D606B');
  assert.equal(theme.warn, dark ? '#F0A0A5' : '#B5352A');
  assert.equal(theme.red, theme.warn);
  assert.equal(theme.warnfg, theme.warn);
  assert.equal(theme.red_t, theme.warnbg);
  assert.equal(theme.bg0, dark ? 'rgba(40, 44, 52, 0)' : 'rgba(250, 250, 250, 0)');

  // Reference values for the legacy accent tints.
  assert.deepEqual(ACCENTS.map((a) => theme[`${a}_t`]), [...EXPECTED_TINTS[scheme]], `${name}: tints`);

  // Every TEXT_PAIRS entry reaches 4.5:1.
  for (const [fg, bg] of TEXT_PAIRS) {
    const ratio = contrast(String(theme[fg]), String(theme[bg]));
    assert.ok(ratio >= 4.5, `${name}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
  }

  // 8 agent colours: light colour carries light fg, dark colour carries dark bg; pale surface carries fg.
  EXPECTED_PALETTE.forEach((entry, i) => {
    const ref = EXPECTED_AGENT[i];
    const surface = agentSurface(entry.light, theme);
    const backdrop = agentBackdrop(entry.light, theme);
    assert.equal(agentColor(entry.light, dark), dark ? entry.dark : entry.light, `${name}: agentColor ${entry.name}`);
    assert.equal(agentColor(entry.dark, dark), dark ? entry.dark : entry.light, `${name}: agentColor reverse ${entry.name}`);
    assert.equal(surface, ref.surface[dark ? 1 : 0], `${name}: agentSurface ${entry.name}`);
    assert.equal(backdrop, ref.backdrop[dark ? 1 : 0], `${name}: agentBackdrop ${entry.name}`);

    for (const ink of [theme.fg2, theme.warn]) {
      assert.ok(contrast(ink, surface) >= 4.5, `${name}: ${ink} on agent surface ${entry.name}`);
    }
    const onColor = contrast(dark ? theme.bg : theme.fg, dark ? entry.dark : entry.light);
    assert.ok(onColor >= 4.5, `${name}: text on agent colour ${entry.name} is ${onColor.toFixed(2)}:1`);
    for (const [label, bg] of [['surface', surface], ['backdrop', backdrop]] as const) {
      const ratio = contrast(theme.fg, bg);
      assert.ok(ratio >= 4.5, `${name}: fg on agent ${label} ${entry.name} (${bg}) is ${ratio.toFixed(2)}:1`);
    }
  });
}
assert.equal(agentColor('#123456', true), '#123456');
assert.equal(agentColor('#123456', false), '#123456');

console.log(
  `test-theme-contrast: ${TEXT_PAIRS.length} pairs × 2 themes, warning colours and 8 agent colours (on-colour + pale surface/backdrop) pass 4.5:1`,
);
