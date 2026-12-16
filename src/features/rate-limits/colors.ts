import { brandColours, brandKey, legible } from '../../theme/brand-icons';
import { mix, type Theme } from '../../theme/tokens';

export function compactBarColors(theme: Theme, remaining: number) {
  return {
    track: mix(theme.fg, theme.fill2, theme.dark ? 0.14 : 0.10),
    fill: remaining <= 10 ? theme.red : remaining <= 20 ? theme.yellow : mix(theme.fg, theme.fill2, 0.72),
    pace: theme.fg,
  };
}

export function richBarColors(theme: Theme, remaining: number, slug = '', name = '') {
  const brand = brandColours(brandKey(slug) ?? brandKey(name), theme, true);
  const state = remaining <= 10 ? theme.red : remaining <= 20 ? theme.yellow : null;
  const alpha = remaining <= 10 ? (theme.dark ? 0.30 : 0.26) : remaining <= 20 ? (theme.dark ? 0.20 : 0.26)
    : brand.known ? (theme.dark ? 0.16 : 0.22) : 0.14;
  return {
    fill: mix(state ?? brand.fg, theme.fill2, alpha), edge: state ?? (brand.known ? brand.fg : theme.fg2),
    track: theme.fill2, border: theme.line, pace: mix(theme.fg, theme.surface, 0.72),
  };
}

export function stateText(theme: Theme, sev: 'normal' | 'warning' | 'danger', ...backgrounds: [string, ...string[]]) {
  const color = sev === 'normal' ? theme.fg : sev === 'warning' ? theme.yellow : theme.red;
  return backgrounds.reduce((fg, bg) => legible(fg, bg, 4.5), color);
}
