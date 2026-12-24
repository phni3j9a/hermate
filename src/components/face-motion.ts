import type { FaceName } from './faces';

// Midpoint of each eye pair's control bounds, local to the group (before the face's dy).
export const EYE_Y = {
  haru: 48.46, ren: 49.49, yui: 51.18, tomo: 44.975, tsumugi: 57.075,
  sora: 48.385, test: 50.025, koharu: 45.145, minato: 46.83, 'ren-thinking': 49.615,
  masu: 49.5, mitsu: 49.5, kumo: 49.5, hana: 49.5, mebae: 49.5,
} satisfies Record<FaceName, number>;

export const LOOP_MS = 12000;

export function bodyMotion(t: number, amplitude: number, size: number) {
  'worklet';
  const p = t * 2 * Math.PI;
  const squash = amplitude * (0.043 * Math.sin(9 * p) + 0.015 * Math.sin(14 * p + 1));
  return {
    scaleX: 1 + squash,
    scaleY: 1 - squash + amplitude * 0.006 * Math.sin(7 * p + 2),
    float: amplitude * Math.min(size / 30, 2) * Math.sin(6 * p + 0.5),
    tilt: amplitude * (3 * Math.sin(5 * p + 1) + Math.sin(11 * p)),
  };
}

export function eyeMatrix(t: number, amplitude: number, centerY: number) {
  'worklet';
  const p = t * 2 * Math.PI, ms = t * LOOP_MS;
  const x = amplitude * (1.8 * Math.sin(3 * p + 2) + 0.6 * Math.sin(7 * p));
  const y = amplitude * 1.5 * Math.sin(4 * p + 1);
  const distance = Math.min(Math.abs(ms - 2100), Math.abs(ms - 6200), Math.abs(ms - 6480), Math.abs(ms - 9900));
  const blink = distance < 90 ? amplitude * 0.45 * (1 + Math.cos(Math.PI * distance / 90)) : 0;
  // Native SVG affine matrix: translate back by the height lost above the pivot.
  return [1, 0, 0, 1 - blink, x, y + centerY * blink];
}
