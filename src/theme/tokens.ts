// One Half Light / Dark and Hermate's derived colours.
// Pure TS (no React Native imports) so `bun poc/test-theme-contrast.ts` can check it.
// Palette: One Half by Son A. Pham (MIT).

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
    fg2: '#666974',
    inv: '#383A42',
    invfg: '#FAFAFA',
    invfg2: '#C5C8D0',
    blue: '#0184BC',
    yellow: '#C18401',
    green: '#50A14F',
    red: '#E45649',
    magenta: '#A626A4',
    cyan: '#0997B3',
    badge: '#BFCEFF',
    warnbg: '#F3EAD7',
    warnfg: '#383A42',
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
    fg2: '#ABB2BF',
    inv: '#DCDFE4',
    invfg: '#282C34',
    invfg2: '#4B5263',
    blue: '#61AFEF',
    yellow: '#E5C07B',
    green: '#98C379',
    red: '#E06C75',
    magenta: '#C678DD',
    cyan: '#56B6C2',
    badge: '#3A5670',
    warnbg: '#4E4A42',
    warnfg: '#E5C07B',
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
  bg0: string;
  /** Damp chart colours for symbols whose labels use them (MEMORY.md / USER.md nodes). */
  graphBlue: string;
  graphGold: string;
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

/** Hue in degrees (HLS). */
export function hue(value: string): number {
  const [r, g, b] = rgb(value).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return ((h * 60) + 360) % 360;
}

function build(scheme: ColorScheme): Theme {
  const t = { ...BASE[scheme] } as Record<string, string>;
  for (const a of ACCENTS) t[a + '_t'] = mix(t[a], t.bg, TINT[scheme]);
  const [r, g, b] = rgb(t.bg);
  t.bg0 = `rgba(${r}, ${g}, ${b}, 0)`;
  t.graphBlue = mix(t.blue, t.fg, 0.60);
  t.graphGold = mix(t.yellow, t.fg, 0.60);
  return { ...(t as Omit<Theme, 'scheme' | 'dark'>), scheme, dark: scheme === 'dark' };
}

export const THEMES: Record<ColorScheme, Theme> = { light: build('light'), dark: build('dark') };

// ---- Type: Geist / Geist Mono (SIL OFL 1.1, assets/fonts) ----
/** Family names = the keys App.tsx loads the files under, one static file per weight. Use fontStyle() rather than
 * setting fontFamily or fontWeight alone, so the two always name the same weight. */
export const FONT = {
  regular: 'Geist-Regular',
  medium: 'Geist-Medium',
  semibold: 'Geist-SemiBold',
  bold: 'Geist-Bold',
  mono: 'GeistMono-Regular',
  monoMedium: 'GeistMono-Medium',
} as const;
export const MONO = FONT.mono;

export type FontWeight = '400' | '500' | '600' | '700';
const BY_WEIGHT: Record<FontWeight, string> = { 400: FONT.regular, 500: FONT.medium, 600: FONT.semibold, 700: FONT.bold };

/** Spread into a Text style in place of fontWeight: the Geist file of that weight, the same weight as fontWeight, and
 * no extra Android font padding. Geist has no Japanese, so Android draws it with a system font picked by fontWeight:
 * without it Japanese stays Regular. fontWeight must match the file, or Android fakes bold on the Latin too.
 * Geist Mono has 400 and 500 only, so mono 600/700 use 500. */
export function fontStyle(weight: FontWeight = '400', mono = false): { fontFamily: string; fontWeight: FontWeight; includeFontPadding: false } {
  const fontWeight: FontWeight = mono && weight !== '400' ? '500' : weight;
  const fontFamily = mono ? (fontWeight === '400' ? FONT.mono : FONT.monoMedium) : BY_WEIGHT[fontWeight];
  return { fontFamily, fontWeight, includeFontPadding: false };
}

/** Figures of equal width (counts, times, versions that update in place). */
export const TABULAR_NUMS = { fontVariant: ['tabular-nums'] as ['tabular-nums'] };

/** Text pairs that must reach 4.5:1 (foreground token, background token). */
export const TEXT_PAIRS: [keyof Theme, keyof Theme][] = [
  ['fg', 'bg'], ['fg', 'surface'], ['fg', 'fill'], ['fg', 'fill2'], ['fg', 'codebg'], ['fg', 'navpill'],
  ['fg', 'segon'], ['fg2', 'seg'], ['fg2', 'seg0'],
  ['fg2', 'bg'], ['fg2', 'surface'], ['fg2', 'fill'], ['fg2', 'codebg'], ['fg', 'codebg0'], ['fg2', 'codebg0'],
  ['invfg', 'inv'], ['invfg2', 'inv'], ['fg', 'badge'], ['warnfg', 'warnbg'], ['fg', 'blue_t'],
  ['bg', 'graphBlue'], ['bg', 'graphGold'],
];
