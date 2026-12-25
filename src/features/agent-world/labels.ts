// Team label placement: a one-line name, up to two preview lines, and the optional reply pill.
import { clamp, lerp } from './constants';
import { RING_POINTS } from './outline';
import type { LabelTier, ViewState } from './types';
import type { Mate } from './mate';

export const LABEL_REPLY_TEXT = '返信する';
export const LABEL_NAME_SIZE: Record<LabelTier, number> = { big: 24, mid: 18, small: 14 };
export const LABEL_LINE_SIZE: Record<LabelTier, number> = { big: 15, mid: 13, small: 13 };

/** Candidate tiers by visible radius: >96 big/mid/small; >68 and not group mid/small; else small. */
export function labelTiersFor(visRadius: number, isGroup = false): LabelTier[] {
  if (visRadius > 96) return ['big', 'mid', 'small'];
  if (visRadius > 68 && !isGroup) return ['mid', 'small'];
  return ['small'];
}

export const LABEL_LINE_HEIGHT: Record<LabelTier, number> = { big: 21.75, mid: 18.85, small: 18.85 };

/** Mock lens()/needH(): stop counting as soon as the first line is full. */
export function labelLineCount(line: string, tier: LabelTier, width: number): number {
  if (tier === 'small' || !line) return 0;
  const size = LABEL_LINE_SIZE[tier];
  let space = width - size;
  for (const ch of line) {
    space -= size * (ch.charCodeAt(0) < 256 ? 0.6 : 1);
    if (space < 0 || ch === '\n') return 2;
  }
  return 1;
}

export function labelHeight(tier: LabelTier, reply = false, lines = 1): number {
  if (tier === 'small') return 23;
  const name = tier === 'big' ? 31 : 23;
  const preview = lines ? 3 + lines * LABEL_LINE_HEIGHT[tier] : 0;
  return name + preview + (tier === 'big' && reply ? 51 : 0);
}

/** Mock lineOf(): hidden offline/loading, '作業中' while working without live detail. */
export function lineOf(m: Pick<Mate, 'state' | 'doing'> & { line?: string }, view: ViewState = 'ok'): string {
  if (view === 'offline' || view === 'loading') return '';
  if (m.state === 'work' && !m.doing) return '作業中';
  return m.line ?? '';
}

const replyShown = (m: Pick<Mate, 'state'>, tier: LabelTier, view: ViewState, asking: boolean): boolean =>
  tier === 'big' && m.state === 'wait' && !asking && view === 'ok';

function fits(m: Mate, height: number): boolean {
  const R = m.vis, eye = R * (m.members ? 0.52 : 0.36), top = eye + R * 0.11;
  const floor = Math.min(m.r[RING_POINTS / 4], m.r[RING_POINTS / 4 - 6], m.r[RING_POINTS / 4 + 6]) - m.oy;
  return (top + height) / 2 <= floor * 0.93;
}

/** First fitting tier; asking without pick forces others to small. */
export function selectLabelTier(
  m: Mate, view: ViewState = 'ok', asking = false, picked: Mate | null = null,
): LabelTier {
  if (asking && picked && m !== picked) return 'small';
  for (const tier of labelTiersFor(m.vis, !!m.members)) {
    if (tier === 'small' || fits(m, labelHeight(tier, replyShown(m, tier, view, asking)))) return tier;
  }
  return 'small';
}

/** Left/right edge of the body at height y, sampled from the 96 deformed points. */
export function spanAt(m: Pick<Mate, 'px' | 'py' | 'x' | 'vis'>, y: number): [number, number] {
  let l = 1e9, r = -1e9;
  for (let i = 0; i < RING_POINTS; i++) {
    const j = i + 1 === RING_POINTS ? 0 : i + 1;
    const a = m.py[i], b = m.py[j];
    if ((a <= y) === (b <= y)) continue;
    const x = lerp(m.px[i], m.px[j], (y - a) / (b - a));
    if (x < l) l = x;
    if (x > r) r = x;
  }
  return r > l ? [l, r] : [m.x - m.vis * 0.7, m.x + m.vis * 0.7];
}

export interface LabelOptions { view?: ViewState; asking?: boolean; picked?: Mate | null; many?: boolean; }
export interface LabelLayout {
  tier: LabelTier; name: string; line: string;
  width: number;
  lineCount: number;
  height: number;
  x: number; y: number;
  eyeUp: number; crewUp: number;
  opacity: 0 | 1;
  showLine: boolean; showReply: boolean;
  nameSize: number; lineSize: number;
  ariaLabel: string;
}

/** Compute one label box: tier, actual spanAt width, placement, reply visibility and a11y label. */
export function labelLayout(m: Mate, opts: LabelOptions = {}): LabelLayout {
  const view = opts.view ?? 'ok', asking = opts.asking ?? false, many = opts.many ?? false;
  const tier = selectLabelTier(m, view, asking, opts.picked ?? null);
  const showReply = replyShown(m, tier, view, asking);
  const R = m.vis, X = m.x + m.ox, Y = m.y + m.oy;
  const eye = R * (m.members ? 0.52 : 0.36), top = eye + R * 0.11;
  const line = asking ? (m.role ?? '') : lineOf(m, view);
  let lineCount = tier !== 'small' && line ? 1 : 0;
  let height = labelHeight(tier, showReply, lineCount);
  let y = Y + (top - height) / 2;
  let [l, r] = spanAt(m, y + height * 0.84);
  const pad = many ? 8 : 20, min = many ? 40 : 60;
  // A second line may reach a narrower part of the face. Keep one line if it would displace the reply pill.
  if (lineCount && labelLineCount(line, tier, clamp(r - l - pad, min, 250)) === 2 && fits(m, labelHeight(tier, showReply, 2))) {
    lineCount = 2;
    height = labelHeight(tier, showReply, lineCount);
    y = Y + (top - height) / 2;
    [l, r] = spanAt(m, y + height * 0.84);
  }
  const width = clamp(r - l - pad, min, 250);
  const x = lerp(X, (l + r) / 2, 0.85) - width / 2;
  const opacity: 0 | 1 = m.e.x > 0.06 || m.mouth.x > 0.1 || R < 26 || m.away ? 0 : 1;
  const eyeUp = R > 0 ? clamp((top + height - eye) / 2 / (R * 0.34), 0.3, 1.8) : 0.3;
  const crewUp = R > 0 ? clamp((top + height - eye) / 2 / R + 0.02, 0.12, 0.5) : 0.12;
  const status = m.state === 'wait' ? '返信待ち、' : m.state === 'news' ? '新着、' : '';
  return {
    tier, name: m.name, line, width, height, x, y, eyeUp, crewUp, opacity,
    lineCount, showLine: lineCount > 0, showReply,
    nameSize: LABEL_NAME_SIZE[tier], lineSize: LABEL_LINE_SIZE[tier],
    ariaLabel: `${m.name}、${status}${line}`,
  };
}

/** Team label geometry is written back to SharedValues in 2 dp width steps and only on visible changes. */
export const LABEL_WIDTH_QUANTUM = 2;
export const LABEL_POSITION_EPS = 0.5;
export const LABEL_WIDTH_EPS = 0.5;
export const LABEL_OPACITY_EPS = 0.01;

export interface LabelPosition {
  x: number; y: number; width: number; opacity: number;
}

export function quantizeLabelWidth(width: number): number {
  if (!Number.isFinite(width)) return 0;
  return Math.max(0, Math.round(Math.max(0, width) / LABEL_WIDTH_QUANTUM) * LABEL_WIDTH_QUANTUM);
}

/** Next SharedValue value for a label, or null when no field moved beyond its visible threshold. */
export function nextLabelPosition(
  previous: LabelPosition,
  layout: Pick<LabelLayout, 'x' | 'y' | 'width' | 'opacity'>,
): LabelPosition | null {
  const width = quantizeLabelWidth(layout.width);
  if (
    Math.abs(layout.x - previous.x) < LABEL_POSITION_EPS
    && Math.abs(layout.y - previous.y) < LABEL_POSITION_EPS
    && Math.abs(width - previous.width) < LABEL_WIDTH_EPS
    && Math.abs(layout.opacity - previous.opacity) < LABEL_OPACITY_EPS
  ) return null;
  return { x: layout.x, y: layout.y, width, opacity: layout.opacity };
}
