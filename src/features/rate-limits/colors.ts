import type { RateWindow } from './logic';
import { legible } from '../../theme/brand-icons';
import { AGENT_PALETTE, mix, type Theme } from '../../theme/tokens';

export function compactBarColors(theme: Theme, remaining: number) {
  return {
    track: mix(theme.fg, theme.fill2, theme.dark ? 0.14 : 0.10),
    fill: remaining < 20 ? theme.warn : mix(theme.fg, theme.fill2, 0.72),
    pace: theme.fg,
  };
}

/** Key colours by provider and window, not by the current sort or filter. */
export function meterColorIndex(slug: string, window: Pick<RateWindow, 'scope' | 'label'>): number {
  const key = `${slug.trim()}:${window.scope}:${window.label.trim()}`.toLowerCase();
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = Math.imul(31, hash) + key.charCodeAt(i);
  return (hash >>> 0) % AGENT_PALETTE.length;
}

export function richBarColors(theme: Theme, remaining: number, colorIndex: number) {
  const fill = remaining < 20 ? theme.warn : AGENT_PALETTE[colorIndex][theme.scheme];
  const onFill = remaining < 20 ? theme.invfg : theme.inv;
  return { fill, onFill: theme.dark ? theme.bg : onFill, track: theme.fill2 };
}

export function stateText(theme: Theme, sev: 'normal' | 'warning' | 'danger', ...backgrounds: [string, ...string[]]) {
  const color = sev === 'normal' ? theme.fg : theme.warn;
  return backgrounds.reduce((fg, bg) => legible(fg, bg, 4.5), color);
}
