// One Half Light / Dark and Hermate's derived colours.
// Pure TS (no React Native imports) so `bun poc/test-theme-contrast.ts` can check it.
// Palette: One Half by Son A. Pham (MIT).
// The three materials (design/mock/README.md): 色 = agent, 紙 = surface, 墨 = fg / inv.
// Warning red (#B5352A / #F0A0A5) is the warning/destructive colour; `red` / `red_t` stay as compatibility aliases.

const BASE = {
  light: {
    bg: '#FAFAFA',
    surface: '#FFFFFF',
    fill: '#F0F0F0',
    fill2: '#F0F0F0',
    seg: '#F0F0F0',
    seg0: '#F0F0F0',
    segon: '#FFFFFF',
    codebg: '#F4F4F5',
    codebg0: '#F4F4F5',
    navpill: '#EBEBEC',
    line: 'rgba(56, 58, 66, 0.09)',
    fg: '#383A42',
    fg2: '#5D606B',
    inv: '#383A42',
    invfg: '#FAFAFA',
    invfg2: '#C5C8D0',
    blue: '#0184BC',
    yellow: '#C18401',
    green: '#50A14F',
    magenta: '#A626A4',
    cyan: '#0997B3',
    warn: '#B5352A',
    badge: '#BFCEFF',
    elevSoft: '0 0 0 1px rgba(56,58,66,0.07), 0 2px 8px rgba(56,58,66,0.05)',
    elev: '0 0 0 1px rgba(56, 58, 66, 0.07), 0 1px 2px rgba(56, 58, 66, 0.05), 0 6px 20px rgba(56, 58, 66, 0.09)',
    elev2: '0 0 0 1px rgba(56, 58, 66, 0.07), 0 2px 6px rgba(56, 58, 66, 0.06), 0 18px 44px rgba(56, 58, 66, 0.18)',
    scrim: 'rgba(40, 44, 52, 0.34)',
  },
  dark: {
    bg: '#282C34',
    surface: '#313640',
    fill: '#353B45',
    fill2: '#3E4451',
    seg: '#282C34',
    seg0: '#21252B',
    segon: '#3E4451',
    codebg: '#282C34',
    codebg0: '#21252B',
    navpill: '#3A404B',
    line: '#3E4451',
    fg: '#DCDFE4',
    fg2: '#BFC5D0',
    inv: '#DCDFE4',
    invfg: '#282C34',
    invfg2: '#4B5263',
    blue: '#61AFEF',
    yellow: '#E5C07B',
    green: '#98C379',
    magenta: '#C678DD',
    cyan: '#56B6C2',
    warn: '#F0A0A5',
    badge: '#3A5670',
    elevSoft: '0 0 0 1px #3E4451, 0 2px 8px rgba(0,0,0,0.16)',
    elev: '0 0 0 1px #3E4451, 0 1px 2px rgba(0, 0, 0, 0.24), 0 8px 24px rgba(0, 0, 0, 0.28)',
    elev2: '0 0 0 1px #474E5D, 0 2px 6px rgba(0, 0, 0, 0.30), 0 18px 44px rgba(0, 0, 0, 0.48)',
    scrim: 'rgba(0, 0, 0, 0.50)',
  },
} as const;

const TINT = { light: 0.14, dark: 0.22 } as const;
export const ACCENTS = ['red', 'yellow', 'green', 'cyan', 'blue', 'magenta'] as const;
export type Accent = (typeof ACCENTS)[number];
export type ColorScheme = keyof typeof BASE;
export type ThemeMode = 'system' | ColorScheme;

export type Theme = { [K in keyof (typeof BASE)['light']]: string } & { [K in `${Accent}_t`]: string } & {
  red: string;
  dockActive: string;
  warnfg: string;
  warnbg: string;
  bg0: string;
  scheme: ColorScheme;
  dark: boolean;
};

function rgb(value: string): [number, number, number] {
  const v = value.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16)) as [number, number, number];
}

/** `top` at `alpha` over `base`, as a hex colour (round-half-to-even). */
export function mix(top: string, base: string, alpha: number): string {
  const t = rgb(top);
  const b = rgb(base);
  return (
    '#' +
    b
      .map((c, i) => {
        const x = c + (t[i] - c) * alpha;
        const r = Math.round(x);
        return (x % 1 === 0.5 && r % 2 ? r - 1 : r).toString(16).toUpperCase().padStart(2, '0');
      })
      .join('')
  );
}

export function luminance(value: string): number {
  const [r, g, b] = rgb(value).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Opaque surfaces such as the sky or custom board colours can fall between both theme inks. */
export function readableInk(bg: string): string {
  return [BASE.light.fg, BASE.dark.fg, '#000000', BASE.light.surface].find(ink => contrast(bg, ink) >= 4.5) ?? BASE.light.fg;
}

function build(scheme: ColorScheme): Theme {
  const t = { ...BASE[scheme] } as Record<string, string>;
  t.red = t.warnfg = t.warn;
  t.dockActive = mix(t.invfg, t.inv, 0.12);
  // A shallower warning tint keeps small text at 4.5:1 in both themes.
  for (const a of ACCENTS) t[a + '_t'] = mix(t[a], t.bg, a === 'red' ? 0.12 : TINT[scheme]);
  t.warnbg = t.red_t;
  const [r, g, b] = rgb(t.bg);
  t.bg0 = `rgba(${r}, ${g}, ${b}, 0)`;
  return { ...(t as Omit<Theme, 'scheme' | 'dark'>), scheme, dark: scheme === 'dark' };
}

export const THEMES: Record<ColorScheme, Theme> = { light: build('light'), dark: build('dark') };

// ---- Agent colours: 8 colours from design/mock (js/data.js PALETTE / NIGHTLY, README.md) ----
/** The 8 selectable agent colours, in mock order, with their Japanese names and light/dark values. */
export const AGENT_PALETTE = [
  { name: '青', light: '#7ABADC', dark: '#6AA8DA' },
  { name: '砂', light: '#E5C98B', dark: '#D9BC82' },
  { name: '若葉', light: '#B3D6A9', dark: '#9CC384' },
  { name: '藤', light: '#C59CD4', dark: '#B28EC8' },
  { name: '青磁', light: '#8CD0C5', dark: '#5BB5AA' },
  { name: '珊瑚', light: '#EFA29B', dark: '#DB8086' },
  { name: 'すみれ', light: '#BAC4EE', dark: '#98A5DE' },
  { name: 'グレージュ', light: '#D5CAC0', dark: '#ADA49B' },
] as const;

const AGENT_BY_HEX = new Map<string, (typeof AGENT_PALETTE)[number]>();
for (const entry of AGENT_PALETTE) {
  AGENT_BY_HEX.set(entry.light, entry);
  AGENT_BY_HEX.set(entry.dark, entry);
}

/** Metadata stores the day colour, regardless of the active theme. */
export function normalizeAgentColor(raw: unknown): string | undefined {
  return typeof raw === 'string' ? AGENT_BY_HEX.get(raw.toUpperCase())?.light : undefined;
}

/** The light or dark colour for an agent colour. Unknown colours are returned unchanged. */
export function agentColor(lightHex: string, dark: boolean): string {
  const entry = AGENT_BY_HEX.get(lightHex.toUpperCase());
  if (!entry) return lightHex;
  return dark ? entry.dark : entry.light;
}

/**
 * The pale agent colour for conversation/settings backgrounds: 70% paper (#FFFFFF) in light,
 * 16% of the night colour in #282C34 in dark (design/mock `tinted()` / README).
 */
export function agentSurface(lightHex: string, theme: Theme): string {
  const color = agentColor(lightHex, theme.dark);
  return theme.dark ? mix(color, theme.bg, 0.16) : mix(theme.surface, color, 0.7);
}

/**
 * The surrounding colour (`around()` in design/mock): 50% agent colour in #FAFAFA in light,
 * 18% of the night colour in #282C34 in dark.
 */
export function agentBackdrop(lightHex: string, theme: Theme): string {
  return mix(agentColor(lightHex, theme.dark), theme.bg, theme.dark ? 0.18 : 0.5);
}

// ---- Type: LINE Seed JP / Geist Mono (SIL OFL 1.1, assets/fonts) ----
/** Family names = the keys App.tsx loads the files under, one static file per weight. Use fontStyle() rather than
 * setting fontFamily or fontWeight alone, so the two always name the same weight. */
export const FONT = {
  regular: 'LINESeedJP-Regular',
  bold: 'LINESeedJP-Bold',
  extraBold: 'LINESeedJP-ExtraBold',
  mono: 'GeistMono-Regular',
  monoMedium: 'GeistMono-Medium',
} as const;
export const MONO = FONT.mono;

export type FontWeight = '400' | '500' | '600' | '700' | '800';
const JP_WEIGHT = { 400: '400', 500: '400', 600: '700', 700: '700', 800: '800' } as const;
const BY_WEIGHT = { 400: FONT.regular, 700: FONT.bold, 800: FONT.extraBold } as const;

/** Match the static file's OS/2 weight so Android never synthesizes bold. Use 700 for headings,
 * 800 only for names on colour, times and numbers. Geist Mono has just 400 and 500. */
export function fontStyle(weight: FontWeight = '400', mono = false) {
  if (mono) {
    const fontWeight = weight === '400' ? '400' : '500';
    return { fontFamily: fontWeight === '400' ? FONT.mono : FONT.monoMedium, fontWeight, includeFontPadding: false } as const;
  }
  const fontWeight = JP_WEIGHT[weight];
  return { fontFamily: BY_WEIGHT[fontWeight], fontWeight, includeFontPadding: false } as const;
}

/** Figures of equal width (counts, times, versions that update in place). */
export const TABULAR_NUMS = { fontVariant: ['tabular-nums'] as ['tabular-nums'] };

/** Text pairs that must reach 4.5:1 (foreground token, background token). */
export const TEXT_PAIRS: [keyof Theme, keyof Theme][] = [
  ['fg', 'bg'], ['fg', 'surface'], ['fg', 'fill'], ['fg', 'fill2'], ['fg', 'codebg'], ['fg', 'navpill'],
  ['fg', 'segon'], ['fg2', 'seg'], ['fg2', 'seg0'],
  ['fg2', 'bg'], ['fg2', 'surface'], ['fg2', 'fill'], ['fg2', 'fill2'], ['fg2', 'navpill'], ['fg2', 'segon'], ['fg2', 'codebg'], ['fg', 'codebg0'], ['fg2', 'codebg0'],
  ['invfg', 'inv'], ['inv', 'invfg'], ['invfg', 'dockActive'], ['invfg2', 'inv'], ['invfg2', 'dockActive'], ['fg', 'badge'], ['warnfg', 'warnbg'], ['fg', 'blue_t'], ['fg2', 'blue_t'], ['fg2', 'warnbg'],
  ['fg', 'red_t'], ['fg', 'warnbg'], ['warn', 'bg'], ['warn', 'surface'], ['warn', 'fill'], ['warn', 'fill2'],
  ['warn', 'red_t'], ['warn', 'warnbg'], ['invfg', 'warn'],
];
