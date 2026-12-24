// 48-point radial outlines and their spoken names, copied from design/mock/js/shapes.js.
// Pure TS (no React Native imports) so `bun poc/test-face-shapes.ts` can check it.
// The 8 original shapes were converted from src/components/faces.ts; masu, mitsu, kumo, hana and
// mebae were added in the mock so the shapes are easy to tell apart.

export const OUTLINE_POINTS = 48;
/** The radial multiplier range shapeFromStroke() in the mock keeps (engine.js). */
export const OUTLINE_MIN = 0.55;
export const OUTLINE_MAX = 1.5;

/** A freehand stroke point in canvas dp: `[x, y]` (the mock's shape) or a touch event object. */
export type StrokePoint = readonly [number, number];
export type StrokeInput = StrokePoint | { readonly x: number; readonly y: number };
export type StrokeShape = { shape: number[]; cx: number; cy: number; R: number };

/** endStroke() in the mock refuses a stroke shorter than this or narrower / lower than 60 dp. */
export const STROKE_MIN_POINTS = 8;
export const STROKE_MIN_EXTENT = 60;
export const STROKE_TOO_SMALL_MESSAGE = 'もう少し大きく描いてください';

const TAU = Math.PI * 2;
function isStrokeTuple(point: StrokeInput): point is StrokePoint {
  return Array.isArray(point);
}
function strokeXY(point: StrokeInput): StrokePoint {
  return isStrokeTuple(point) ? [point[0], point[1]] : [point.x, point.y];
}

export const SHAPES = {
  sora: [1.018,0.968,0.909,0.855,0.812,0.782,0.764,0.759,0.768,0.791,0.828,0.879,0.944,1.015,1.074,1.09,1.078,1.061,1.047,1.039,1.037,1.041,1.041,1.037,1.033,1.032,1.035,1.038,1.037,1.027,1.015,1.003,0.996,0.992,0.992,1,1.016,1.041,1.074,1.108,1.133,1.129,1.108,1.086,1.069,1.057,1.05,1.042],
  tomo: [0.999,0.98,0.978,0.993,1.026,1.054,1.045,1.003,0.965,0.946,0.944,0.958,0.989,1.024,1.031,1.005,0.972,0.957,0.959,0.977,1.014,1.058,1.068,1.037,0.999,0.98,0.978,0.993,1.026,1.054,1.044,1.002,0.965,0.946,0.944,0.958,0.989,1.024,1.031,1.005,0.972,0.957,0.959,0.977,1.014,1.058,1.068,1.037],
  ren: [1.279,1.27,1.242,1.197,1.136,1.061,0.972,0.876,0.803,0.752,0.72,0.701,0.695,0.701,0.72,0.752,0.803,0.876,0.972,1.061,1.137,1.197,1.242,1.27,1.279,1.27,1.242,1.197,1.137,1.061,0.972,0.877,0.803,0.753,0.72,0.701,0.695,0.701,0.72,0.753,0.803,0.877,0.972,1.061,1.137,1.197,1.242,1.27],
  haru: [0.968,0.974,0.98,0.989,1.002,1.017,1.032,1.041,1.049,1.061,1.076,1.093,1.105,1.098,1.079,1.058,1.041,1.029,1.02,1.009,0.997,0.988,0.98,0.975,0.966,0.95,0.931,0.914,0.902,0.897,0.901,0.918,0.948,0.99,1.04,1.087,1.104,1.08,1.041,1.004,0.974,0.954,0.942,0.937,0.935,0.939,0.947,0.957],
  tsumugi: [0.878,0.912,0.948,0.986,1.026,1.067,1.107,1.145,1.18,1.21,1.232,1.246,1.251,1.246,1.232,1.21,1.18,1.145,1.107,1.067,1.026,0.986,0.948,0.912,0.878,0.847,0.82,0.795,0.778,0.774,0.784,0.808,0.848,0.909,0.998,1.127,1.251,1.127,0.998,0.909,0.848,0.808,0.784,0.774,0.778,0.795,0.82,0.847],
  yui: [0.989,0.991,0.994,0.998,1.001,1.005,1.006,1.007,1.005,1.003,1,0.998,0.997,0.998,1,1.003,1.005,1.007,1.006,1.005,1.002,0.998,0.994,0.991,0.989,0.991,0.994,0.998,1.002,1.005,1.007,1.007,1.005,1.003,1,0.998,0.997,0.998,1,1.003,1.005,1.007,1.006,1.005,1.002,0.998,0.994,0.991],
  minato: [1.245,1.238,1.214,1.177,1.125,1.062,0.989,0.907,0.831,0.779,0.745,0.726,0.72,0.726,0.745,0.779,0.831,0.907,0.989,1.062,1.125,1.177,1.215,1.238,1.245,1.238,1.214,1.177,1.125,1.062,0.989,0.907,0.831,0.779,0.745,0.726,0.72,0.726,0.745,0.779,0.831,0.907,0.988,1.062,1.125,1.176,1.214,1.237],
  test: [1.072,1.049,1.023,1,0.982,0.969,0.96,0.95,0.939,0.931,0.929,0.933,0.943,0.957,0.97,0.976,0.972,0.968,0.966,0.97,0.979,0.994,1.011,1.029,1.053,1.082,1.113,1.137,1.137,1.106,1.067,1.031,1.002,0.98,0.966,0.955,0.947,0.944,0.945,0.95,0.957,0.962,0.97,0.983,1.003,1.029,1.057,1.077],
  masu: [0.915,0.923,0.947,0.986,1.036,1.084,1.106,1.084,1.036,0.986,0.947,0.923,0.915,0.923,0.947,0.986,1.036,1.084,1.106,1.084,1.036,0.986,0.947,0.923,0.915,0.923,0.947,0.986,1.036,1.084,1.106,1.084,1.036,0.986,0.947,0.923,0.915,0.923,0.947,0.986,1.036,1.084,1.106,1.084,1.036,0.986,0.947,0.923],
  mitsu: [0.941,1.025,1.129,1.226,1.267,1.226,1.129,1.025,0.941,0.881,0.842,0.82,0.812,0.82,0.842,0.881,0.941,1.025,1.129,1.226,1.267,1.226,1.129,1.025,0.941,0.881,0.842,0.82,0.812,0.82,0.842,0.881,0.941,1.025,1.129,1.226,1.267,1.226,1.129,1.025,0.941,0.881,0.842,0.82,0.812,0.82,0.842,0.881],
  kumo: [1.25,1.28,1.275,1.235,1.159,1.042,0.861,0.787,0.797,0.814,0.828,0.837,0.841,0.84,0.835,0.825,0.81,0.791,0.875,1.044,1.158,1.231,1.27,1.274,1.244,1.179,1.074,0.951,0.964,0.993,1.004,0.999,0.976,0.936,0.88,0.809,0.737,0.77,0.847,0.91,0.957,0.988,1.001,0.998,0.977,0.944,1.08,1.185],
  hana: [0.902,0.944,1.013,1.053,1.066,1.053,1.013,0.944,0.902,0.944,1.013,1.053,1.066,1.053,1.013,0.944,0.902,0.944,1.013,1.053,1.066,1.053,1.013,0.944,0.902,0.944,1.013,1.053,1.066,1.053,1.013,0.944,0.902,0.944,1.013,1.053,1.066,1.053,1.013,0.944,0.902,0.944,1.013,1.053,1.066,1.053,1.013,0.944],
  mebae: [0.942,0.95,0.959,0.968,0.976,0.985,0.993,1.001,1.009,1.016,1.022,1.027,1.031,1.034,1.036,1.036,1.036,1.034,1.031,1.027,1.022,1.016,1.009,1.001,0.993,0.985,0.976,0.967,0.958,0.949,0.941,0.933,0.926,0.919,0.914,0.917,0.97,1.088,1.198,1.238,1.201,1.083,0.956,0.91,0.915,0.92,0.927,0.934],
} as const satisfies Record<string, readonly number[]>;

export type ShapeName = keyof typeof SHAPES;

/** Spoken shape names (FORM_N in the mock). */
export const FORM_NAMES = {
  sora: '小石', tomo: '六角', ren: 'カプセル', haru: 'つぼみ', tsumugi: 'しずく',
  yui: '丸', minato: '細いカプセル', test: '丸い石', masu: '四角', mitsu: '三角',
  kumo: '雲', hana: '花', mebae: '芽',
} as const satisfies Record<ShapeName, string>;

/** The mock's name for the same table. */
export const FORM_N = FORM_NAMES;

/**
 * True only for 48 own, finite radial multipliers in the mock's range (0.55–1.5).
 * Sparse arrays and holes fail.
 */
export function isValidOutline(raw: unknown): raw is number[] {
  if (!Array.isArray(raw) || raw.length !== OUTLINE_POINTS) return false;
  for (let i = 0; i < OUTLINE_POINTS; i++) {
    if (!Object.prototype.hasOwnProperty.call(raw, i)) return false;
    const v = raw[i];
    if (!Number.isFinite(v) || v < OUTLINE_MIN || v > OUTLINE_MAX) return false;
  }
  return true;
}

/** A clean copy of a valid outline, or undefined for missing / malformed data. */
export function normalizeOutline(raw: unknown): number[] | undefined {
  return isValidOutline(raw) ? raw.slice() : undefined;
}

/** The mock's static SVG (engine.js outline): sample the polar ring at 32 angles, then join
 * adjacent midpoints with quadratic curves. Interpolate directly without the physics ring. */
export function outlineToSvgPath(outline: readonly number[], radius = 38): string {
  if (!isValidOutline(outline) || !Number.isFinite(radius) || radius <= 0) return '';
  const n = 32, points: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const angle = i / n * Math.PI * 2;
    const at = i / n * OUTLINE_POINTS, j = Math.floor(at);
    const sample = outline[j] + (outline[(j + 1) % OUTLINE_POINTS] - outline[j]) * (at - j);
    // Keep even the longest hand-drawn peaks inside the 100×100 viewBox.
    const r = Math.min(radius * Math.fround(sample), 49.5);
    points.push([50 + Math.cos(angle) * r, 50 + Math.sin(angle) * r]);
  }
  function midpoint(i: number) {
    const [x, y] = points[i], [nx, ny] = points[(i + 1) % n];
    return `${((x + nx) / 2).toFixed(1)} ${((y + ny) / 2).toFixed(1)}`;
  }
  let path = `M${midpoint(n - 1)}`;
  points.forEach(([x, y], i) => { path += `Q${x.toFixed(1)} ${y.toFixed(1)} ${midpoint(i)}`; });
  return path + 'Z';
}

/**
 * Convert a freehand stroke into the 48-point radial outline used by the mock and BotMeta.outline.
 * Exact engine.js shapeFromStroke(): centre on the stroke bounds, intersect each of 48 rays with the
 * closed polygon to get radii, normalise by their RMS, clamp to 0.55–1.5, then smooth three times
 * with (prev + 2·v + next) / 4. `R` is the RMS radius (the mock's base radius).
 */
export function shapeFromStroke(points: readonly StrokeInput[]): StrokeShape {
  if (!points.length) return { shape: new Array<number>(OUTLINE_POINTS).fill(1), cx: 0, cy: 0, R: 0 };
  const pts = points.map(strokeXY);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const n = OUTLINE_POINTS;
  const r = new Array<number>(n).fill(0);
  const q = [...pts, pts[0]];
  for (let i = 0; i < n; i++) {
    const c = Math.cos((i / n) * TAU);
    const s = Math.sin((i / n) * TAU);
    for (let j = 0; j + 1 < q.length; j++) {
      const ax = q[j][0] - cx, ay = q[j][1] - cy;
      const bx = q[j + 1][0] - cx, by = q[j + 1][1] - cy;
      const da = -s * ax + c * ay;
      const db = -s * bx + c * by;
      if ((da <= 0) === (db <= 0)) continue;
      const u = da / (da - db);
      const d = c * (ax + (bx - ax) * u) + s * (ay + (by - ay) * u);
      if (d > r[i]) r[i] = d;
    }
  }
  const mean = Math.sqrt(r.reduce((sum, v) => sum + v * v, 0) / n) || 1;
  let outline = r.map((v) => Math.max(OUTLINE_MIN, Math.min(OUTLINE_MAX, v / mean)));
  for (let pass = 0; pass < 3; pass++) {
    outline = outline.map((v, i) => (outline[(i + n - 1) % n] + v * 2 + outline[(i + 1) % n]) / 4);
  }
  return { shape: outline, cx, cy, R: mean };
}

/** Bounding-box size of the stroke in dp (the mock's wide(xs) / wide(ys)). */
export function strokeExtent(points: readonly StrokeInput[]): { width: number; height: number } {
  if (!points.length) return { width: 0, height: 0 };
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const point of points) {
    const [x, y] = strokeXY(point);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { width: maxX - minX, height: maxY - minY };
}

/** Why the mock's endStroke() rejects a stroke, or null when it can become a shape. */
export function strokeProblem(points: readonly StrokeInput[]): string | null {
  if (points.length < STROKE_MIN_POINTS) return STROKE_TOO_SMALL_MESSAGE;
  const { width, height } = strokeExtent(points);
  if (width < STROKE_MIN_EXTENT || height < STROKE_MIN_EXTENT) return STROKE_TOO_SMALL_MESSAGE;
  return null;
}

export function isStrokeDrawable(points: readonly StrokeInput[]): boolean {
  return strokeProblem(points) === null;
}
