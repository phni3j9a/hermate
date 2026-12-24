// Pure view model for the new-Agent look picker (#227): the mock's LINE order, circular spacing,
// initial unused shape/colour, freehand insertion and the release target. No React Native imports
// so `bun poc/test-bot-create.ts` can drive it.
import { FACES } from '../../components/faces';
import {
  FORM_NAMES, SHAPES, normalizeOutline, outlineToSvgPath, type ShapeName,
} from '../../components/face-shapes';
import { faceKeyOf, readBotMeta } from '../../hermes/bots/bot-meta';
import type { ProfileRow } from '../../hermes/transport/client';
import { AGENT_PALETTE, normalizeAgentColor } from '../../theme/tokens';

/** The 12 candidates in design/mock/js/create.js LINE order (minato is the draw guide's outline). */
export const LOOK_LINE = [
  'sora', 'masu', 'kumo', 'haru', 'ren', 'hana', 'tsumugi', 'yui', 'mitsu', 'tomo', 'mebae', 'test',
] as const satisfies readonly ShapeName[];

export type LookForm = (typeof LOOK_LINE)[number] | 'mine';
export type LookColor = (typeof AGENT_PALETTE)[number];

export interface LookEntry {
  /** Stable React key (`form` for presets, `mine` for the single freehand entry). */
  key: string;
  /** A built-in shape, or `mine` with an `outline` of 48 radial points. */
  form: LookForm;
  /** 48 radial multipliers for a drawn shape (BotMeta.outline). */
  outline?: number[];
  /** Palette light hex (BotMeta.color stores the light value regardless of theme). */
  color: string;
}

export interface LookStageMetrics {
  /** Base radius of the centre face in dp (the mock's mk.R). */
  radius: number;
  /** Centre-to-centre distance between neighbours in dp (the mock's gapX). */
  gap: number;
  /** Rendered square size of a face at scale 1; the SVG path uses radius 30 inside 100×100. */
  baseSize: number;
}

export const LOOK_SHAPE_SVG_RADIUS = 30;
export const LOOK_FACES_SVG_RADIUS = 38;

export function normalizeLookColor(color: unknown): string | undefined {
  return normalizeAgentColor(color);
}

/** Palette entry for a stored light/dark hex, or the first colour when unknown. */
export function lookColorEntry(color: string): LookColor {
  const light = normalizeAgentColor(color);
  return AGENT_PALETTE.find((c) => c.light === light) ?? AGENT_PALETTE[0]!;
}

/** The mock's wrapAt(): an index modulo the ring length (negative values wrap). */
export function wrapLookIndex(index: number, count: number = LOOK_LINE.length): number {
  if (!(count > 0)) return 0;
  return ((Math.round(index) % count) + count) % count;
}

/** The mock's apart(): signed shortest distance on the ring from `position` to `index`. */
export function lookApart(index: number, position: number, count: number = LOOK_LINE.length): number {
  if (!(count > 0)) return 0;
  const d = (((index - position) % count) + count) % count;
  return d > count / 2 ? d - count : d;
}

/** The spoken name (FORM_NAMES) or 描いた形 for a freehand outline. */
export function lookFormLabel(form: LookForm | string): string {
  return typeof form === 'string' && Object.prototype.hasOwnProperty.call(FORM_NAMES, form)
    ? FORM_NAMES[form as ShapeName]
    : '描いた形';
}

/** A valid outline for an entry: the freehand outline when drawn, else the built-in shape. */
export function lookOutline(entry: Pick<LookEntry, 'form' | 'outline'>): readonly number[] {
  if (entry.form === 'mine') {
    const custom = normalizeOutline(entry.outline);
    if (custom) return custom;
    return SHAPES.sora;
  }
  return Object.prototype.hasOwnProperty.call(SHAPES, entry.form) ? SHAPES[entry.form as ShapeName] : SHAPES.sora;
}

/** SVG path for an entry (radius 30 keeps 0.55–1.5 peaks inside the 100×100 viewBox). */
export function lookPath(entry: Pick<LookEntry, 'form' | 'outline'>, radius = LOOK_SHAPE_SVG_RADIUS): string {
  return outlineToSvgPath(lookOutline(entry), radius);
}

/** The mock's broad factor: keeps very tall shapes from overflowing the stage's vertical gap. */
export function lookBroad(entry: Pick<LookEntry, 'form' | 'outline'>): number {
  const outline = lookOutline(entry);
  const largest = Math.max(outline[0] ?? 1, outline[24] ?? 1, 1e-6);
  return Math.min(1, 1.17 / largest);
}

/** The mock's stage sizing: R = clamp(min(h·.37, w·.285), 30, 116), gap = min(w·.49, R·2.35). */
export function lookStageMetrics(width: number, height: number): LookStageMetrics {
  if (!(width > 0) || !(height > 0)) return { radius: 30, gap: 0, baseSize: 0 };
  const radius = Math.max(30, Math.min(116, Math.min(height * 0.37, width * 0.285)));
  return { radius, gap: Math.min(width * 0.49, radius * 2.35), baseSize: radius * (100 / LOOK_SHAPE_SVG_RADIUS) };
}

/**
 * Build the 12 candidates (mock openNew): the first shape not used by an existing Agent starts in the
 * centre and gets the first colour nobody wears; neighbours rotate through the 8 palette colours.
 */
export function initialLook(rows: readonly ProfileRow[] = []): { entries: LookEntry[]; startIndex: number } {
  const usedForms = new Set<string>();
  const worn = new Set<string>();
  for (const row of rows) {
    const meta = readBotMeta(row);
    const face = faceKeyOf(row, meta);
    if ((LOOK_LINE as readonly string[]).includes(face)) usedForms.add(face);
    const explicit = normalizeAgentColor(meta.color);
    if (explicit) {
      worn.add(explicit);
    } else {
      const faceColorName = Object.prototype.hasOwnProperty.call(FACES, face) ? FACES[face as keyof typeof FACES].color : undefined;
      const fallback = AGENT_PALETTE.find((c) => c.name === faceColorName);
      if (fallback) worn.add(fallback.light);
    }
  }
  const first = Math.max(0, LOOK_LINE.findIndex((key) => !usedForms.has(key)));
  const paletteStart = Math.max(0, AGENT_PALETTE.findIndex((c) => !worn.has(c.light)));
  const entries: LookEntry[] = LOOK_LINE.map((form, i) => ({
    key: form,
    form,
    color: AGENT_PALETTE[wrapLookIndex(paletteStart + i - first, AGENT_PALETTE.length)]!.light,
  }));
  return { entries, startIndex: first };
}

/** Recolour every candidate when the user picks one of the 8 colours. */
export function applyLookColor(entries: readonly LookEntry[], color: string): LookEntry[] {
  const light = normalizeAgentColor(color) ?? color;
  return entries.map((entry) => (entry.color === light ? entry : { ...entry, color: light }));
}

/** Colour of a newly drawn shape: the chosen hue, else the centre colour's palette opposite (mock +4). */
export function drawnLookColor(centerColor: string, hue: string | null = null): string {
  if (hue) return normalizeAgentColor(hue) ?? hue;
  const center = lookColorEntry(centerColor);
  const index = AGENT_PALETTE.findIndex((c) => c.light === center.light);
  return AGENT_PALETTE[wrapLookIndex(index + 4, AGENT_PALETTE.length)]!.light;
}

/**
 * Add the drawn outline to the ring (mock drawn()): replace the existing freehand entry in place,
 * otherwise insert it right after the current centre candidate. The returned index is its position
 * in `entries` and the new centre.
 */
export function addDrawnLook(
  entries: readonly LookEntry[],
  centerIndex: number,
  outline: readonly number[],
  hue: string | null = null,
): { entries: LookEntry[]; index: number; entry: LookEntry } {
  const shape = normalizeOutline(outline);
  if (!shape) throw Error('描いた形を読み取れませんでした');
  const existingIndex = entries.findIndex((entry) => entry.form === 'mine');
  if (existingIndex >= 0) {
    const entriesNext = entries.map((entry, i) => (i === existingIndex ? { ...entry, outline: shape.slice() } : entry));
    return { entries: entriesNext, index: existingIndex, entry: entriesNext[existingIndex]! };
  }
  const center = entries[Math.max(0, Math.min(entries.length - 1, centerIndex))];
  const color = drawnLookColor(center?.color ?? AGENT_PALETTE[0]!.light, hue);
  const entry: LookEntry = { key: 'mine', form: 'mine', outline: shape.slice(), color };
  const insertAt = Math.max(0, Math.min(entries.length, centerIndex + 1));
  const entriesNext = [...entries.slice(0, insertAt), entry, ...entries.slice(insertAt)];
  return { entries: entriesNext, index: insertAt, entry };
}

/** Next target for the left/right step buttons (mock goForm(round(target) + n)). */
export function stepLookTarget(target: number, direction: number): number {
  return Math.round(target) + Math.sign(direction);
}

/** Target for a thumbnail tap: the shortest way around the ring to `index`. */
export function goToLookTarget(target: number, index: number, count: number): number {
  const base = Math.round(target);
  return base + lookApart(index, base, count);
}

/**
 * Where a released swipe snaps (mock letGo): project by the release velocity, clamp the carry to
 * ±2.4 positions, and if it would land back on the starting shape after a real drag, advance one.
 */
export function lookReleaseTarget(startPosition: number, position: number, velocityPerSecond: number): number {
  const carry = Math.max(-2.4, Math.min(2.4, velocityPerSecond * 0.16));
  let target = Math.round(position + carry);
  const moved = position - startPosition;
  if (target === Math.round(startPosition) && Math.abs(moved) > 0.16) target += Math.sign(moved);
  return target;
}

export { isValidOutline, normalizeOutline, outlineToSvgPath } from '../../components/face-shapes';
