// Team-screen weights, jostling, instant settling (initial/reduced motion),
// hit testing and the row helper used by future list/chat scenes.
import { clamp, weight } from './constants';
import type { Mate } from './mate';
import type { Region } from './types';

/** Pointer-down state; jostle() reads .m/.x/.y/.moved while dragging. */
export interface HeldMate { m: Mate; x: number; y: number; sx: number; sy: number; moved: boolean; }

export interface JostleOptions {
  asking?: boolean;
  picked?: Mate | null;
  /** Use the instant layout path (default: world's reducedMotion flag). */
  reducedMotion?: boolean;
  /** Place bodies on the initial mock spots first. */
  reset?: boolean;
  width?: number;
}

const SPOTS: readonly (readonly [number, number])[] = [
  [0.42, -0.1], [-0.55, 0.62], [0.6, 0.6], [-0.62, -0.62],
  [0.05, 0.95], [0.75, -0.75], [-0.8, 0], [0.8, 0.1],
];

/** Initial mock spots relative to the region centre. */
function homeSpots(L: readonly Mate[], g: Region, width: number): void {
  const cx = width / 2, cy = (g.y0 + g.y1) / 2, h = g.y1 - g.y0;
  for (let i = 0; i < L.length; i++) {
    const m = L[i], p = SPOTS[i % SPOTS.length];
    m.x = cx + p[0] * width * 0.4;
    m.y = cy + p[1] * h * 0.4;
    m.vx = m.vy = 0;
    m.R.set(20);
    m.r.fill(20);
    m.rv.fill(0);
  }
}

/** Radii from area density: .87 for ≤9 bodies, .8 for more; capped at 40% of the short side. */
function scaleOf(L: readonly Mate[], g: Region): { k: number; cap: number } {
  const width = g.x1 - g.x0, height = g.y1 - g.y0;
  const area = Math.max(2e4, width * height);
  let sum = 0;
  for (const m of L) sum += m.w * m.w;
  const k = Math.sqrt((area * (L.length > 9 ? 0.8 : 0.87)) / Math.PI / (sum || 1));
  return { k, cap: Math.min(width, height) * 0.4 };
}

/** Positional relaxation used by first paint and reduced motion. */
function relax(L: readonly Mate[], g: Region, hold: Mate | null, pull: number): void {
  const n = L.length;
  if (!n) return;
  const cx = (g.x0 + g.x1) / 2, cy = (g.y0 + g.y1) / 2;
  const minX = g.x0 + 10, maxX = g.x1 - 10, minY = g.y0 + 10, maxY = g.y1 - 10;
  // Two separation passes per pull keep dense crowds from collapsing into the centre.
  for (let it = 0; it < 100; it++) {
    if (pull) {
      for (let i = 0; i < n; i++) {
        const m = L[i];
        if (m === hold) continue;
        m.x += (cx - m.x) * pull;
        m.y += (cy - m.y) * pull;
      }
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        const a = L[i], ra = a.R.x;
        for (let j = i + 1; j < n; j++) {
          const b = L[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 1e-12) {
            dx = Math.cos(i * 2.4 + j);
            dy = Math.sin(i * 2.4 + j);
            d2 = 1;
          }
          const D = Math.sqrt(d2), min = (ra + b.R.x) * 0.965;
          if (D >= min) continue;
          const push = min - D, ma = ra * ra, mb = b.R.x * b.R.x, denom = ma + mb || 1;
          const nx = dx / D, ny = dy / D;
          let wa = mb / denom, wb = ma / denom;
          if (a === hold) { wa = 0; wb = 1; }
          else if (b === hold) { wa = 1; wb = 0; }
          a.x -= nx * push * wa; a.y -= ny * push * wa;
          b.x += nx * push * wb; b.y += ny * push * wb;
        }
      }
    }
    for (let i = 0; i < n; i++) {
      const m = L[i];
      m.x = clamp(m.x, minX, maxX);
      m.y = clamp(m.y, minY, maxY);
    }
  }
}

/**
 * Push bodies apart inside g. Normal frames follow home.js dynamics; `reducedMotion`
 * (or opts.reset) uses the same jostle function with the instant relaxation path.
 * Returns true when reduced-mode layout/radii changed and poses need an update.
 */
export function jostle(
  L: readonly Mate[],
  g: Region,
  dt: number,
  held: HeldMate | null = null,
  opts: JostleOptions = {},
): boolean {
  const asking = !!opts.asking, picked = opts.picked ?? null;
  for (const m of L) m.w = weight(m, asking, picked);
  const { k, cap } = scaleOf(L, g);
  if (opts.reset) homeSpots(L, g, opts.width ?? 390);

  const still = opts.reducedMotion ?? L.some((m) => m.world?.reducedMotion);
  if (still) {
    let dirty = !!opts.reset;
    for (const m of L) {
      const target = Math.min(cap, m.w * k);
      if (Math.abs(m.R.x - target) > 0.01) dirty = true;
      m.R.set(target);
      m.vx = m.vy = 0;
    }
    const moveHeld = held && held.moved;
    if (moveHeld) {
      held.m.x = clamp(held.x, g.x0 + 10, g.x1 - 10);
      held.m.y = clamp(held.y, g.y0 + 10, g.y1 - 10);
      dirty = true;
    }
    if (!dirty) {
      const minX = g.x0 + 10, maxX = g.x1 - 10, minY = g.y0 + 10, maxY = g.y1 - 10;
      for (const m of L) {
        if (m.x < minX - 1e-4 || m.x > maxX + 1e-4 || m.y < minY - 1e-4 || m.y > maxY + 1e-4) {
          dirty = true;
          break;
        }
      }
      // Settled poses stay still; only external changes above (reset/radius/drag/bounds)
      // re-run relaxation, so reduced-motion frames do not repeat the settle loop.
    }
    if (!dirty) return false;
    relax(L, g, moveHeld ? held.m : null, moveHeld ? 0.01 : 0.03);
    for (const m of L) m.vx = m.vy = 0;
    return true;
  }

  for (const m of L) m.R.t = Math.min(cap, m.w * k);
  if (!(dt > 0) || !Number.isFinite(dt)) return false;

  const cx = (g.x0 + g.x1) / 2, cy = (g.y0 + g.y1) / 2, h = dt / 3;
  for (let q = 0; q < 3; q++) {
    for (let i = 0; i < L.length; i++) {
      const a = L[i];
      if (a.e.x > 0.6) continue;
      const r = a.R.x * 0.94, pull = 1.6 + a.w * a.w * 2.2;
      a.vx += (cx - a.x) * pull * h;
      a.vy += (cy - a.y) * pull * h;
      let d = g.x0 + r - a.x;
      if (d > 0) a.vx += d * 130 * h;
      d = a.x + r - g.x1;
      if (d > 0) a.vx -= d * 130 * h;
      d = g.y0 + r - a.y;
      if (d > 0) a.vy += d * 130 * h;
      d = a.y + r - g.y1;
      if (d > 0) a.vy -= d * 130 * h;
      for (let j = i + 1; j < L.length; j++) {
        const b = L[j];
        let dx = b.x - a.x, dy = b.y - a.y;
        if (dx * dx + dy * dy < 0.5) {
          dx = Math.cos(i * 2.4 + j);
          dy = Math.sin(i * 2.4 + j);
        }
        const D = Math.hypot(dx, dy), o = (a.R.x + b.R.x) * 0.965 - D;
        if (o <= 0) continue;
        const ma = a.R.x * a.R.x, mb = b.R.x * b.R.x, f = o * 150 * h, denom = ma + mb || 1;
        const nx = dx / D, ny = dy / D;
        a.vx -= nx * f * 2 * mb / denom; a.vy -= ny * f * 2 * mb / denom;
        b.vx += nx * f * 2 * ma / denom; b.vy += ny * f * 2 * ma / denom;
      }
    }
    for (const m of L) {
      const f = Math.exp(-5.5 * h);
      m.vx *= f;
      m.vy *= f;
      if (held && held.m === m && held.moved) {
        m.vx = (held.x - m.x) * 16;
        m.vy = (held.y - m.y) * 16;
      }
      m.x = clamp(m.x + m.vx * h, g.x0 + 10, g.x1 - 10);
      m.y = clamp(m.y + m.vy * h, g.y0 + 10, g.y1 - 10);
    }
  }
  return true;
}

/** Spring a body toward (x, y) with radius R; used by future row/list scenes. */
export function toward(m: Mate, x: number, y: number, R: number, dt: number, k = 78, c = 13): void {
  if (m.world?.reducedMotion) {
    m.x = x; m.y = y; m.vx = m.vy = 0;
    m.R.set(R);
    return;
  }
  for (let i = 0; i < 2; i++) {
    m.vx += ((x - m.x) * k - m.vx * c) * dt / 2;
    m.vy += ((y - m.y) * k - m.vy * c) * dt / 2;
    m.x += m.vx * dt / 2;
    m.y += m.vy * dt / 2;
  }
  m.R.t = R;
}

/** Hit the rendered contour, not a circle that can extend into a neighbour's button. */
export function hitTest(mates: readonly Mate[], x: number, y: number): Mate | null {
  for (let k = mates.length - 1; k >= 0; k--) {
    const { away, px, py } = mates[k];
    if (away) continue;
    let inside = false;
    for (let i = 0, j = px.length - 1; i < px.length; j = i++) {
      if ((py[i] > y) !== (py[j] > y) &&
          x < px[i] + (px[j] - px[i]) * (y - py[i]) / (py[j] - py[i])) inside = !inside;
    }
    if (inside) return mates[k];
  }
  return null;
}
