// 48-point radial outlines → the 96-point polar ring of the shared canvas.
import { OUTLINE_POINTS, SHAPES, normalizeOutline, type ShapeName } from '../../components/face-shapes';
import { TAU, lerp } from './constants';

export const RING_POINTS = 96;
export { OUTLINE_POINTS, SHAPES };
export type { ShapeName };

export const COS = Float32Array.from({ length: RING_POINTS }, (_, i) => Math.cos((i / RING_POINTS) * TAU));
export const SIN = Float32Array.from({ length: RING_POINTS }, (_, i) => Math.sin((i / RING_POINTS) * TAU));
export const SHAPE_NAMES = Object.keys(SHAPES) as ShapeName[];

export function isShapeName(name: string): name is ShapeName {
  return Object.prototype.hasOwnProperty.call(SHAPES, name);
}

/** Stretch a radial outline (48 built-in/custom points) around the 96-point ring. */
export function shapeOf(src: ArrayLike<number>): Float32Array {
  const n = src.length;
  if (!n) throw new RangeError('shapeOf: outline needs points');
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(src[i])) throw new RangeError('shapeOf: outline values must be finite');
  }
  const out = new Float32Array(RING_POINTS);
  for (let i = 0; i < RING_POINTS; i++) {
    const f = (i / RING_POINTS) * n, a = Math.floor(f);
    out[i] = lerp(src[a % n], src[(a + 1) % n], f - a);
  }
  return out;
}

/** A valid custom 48-point outline as a 96-point ring, or undefined. */
export function customRing(outline: readonly number[] | null | undefined): Float32Array | undefined {
  const valid = normalizeOutline(outline);
  return valid ? shapeOf(valid) : undefined;
}
