// Pure timing, trajectory and one-shot gate for the Team Ask feed (mock home.js feed()).
// No React Native / Skia imports so Bun tests can drive it directly.
import type { Point as FeedPoint } from './types';
import { clamp, lerp } from './constants';

/** Pill flight time in ms (mock: 620). */
export const FEED_DURATION_MS = 620;
/** Landing boing amplitude / smile length (mock: 420, 1.2). */
export const FEED_IMPACT_BOING = 420;
export const FEED_IMPACT_SMILE = 1.2;
/** Arc rise above the higher of the start/mouth points (mock keyframe: min(y) - 40). */
export const FEED_ARC_LIFT = 40;
/** Final pill scale (mock: .08). */
export const FEED_END_SCALE = 0.08;
/** Mock truncates longer requests to 21 chars + ellipsis (22 chars kept as-is). */
export const FEED_TEXT_MAX = 22;
export const FEED_MID_ROTATION = -7;
export const FEED_END_ROTATION = 6;

/** Mock cubic-bezier(.5, 0, .6, 1) applied per keyframe segment. */
const FEED_BEZIER = { x1: 0.5, y1: 0, x2: 0.6, y2: 1 } as const;

export type { Point as FeedPoint } from './types';
export interface FeedFrame { x: number; y: number; scale: number; rotation: number; }
/** World-local point and id the Team scene should make the feeding Mate watch. */
export interface FeedLook { id: string; x: number; y: number; }
/** Mutable source read by TeamScene.tick each frame. */
export interface FeedLookSource { current: FeedLook | null; }

export interface FeedEligibility {
  reducedMotion: boolean;
  listing: boolean;
  targetVisible: boolean;
  origin?: FeedPoint | null;
}

export function isFinitePoint(point: FeedPoint | null | undefined): point is FeedPoint {
  return !!point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

/** Immediate when reduced motion, list view, no visible target or no measured origin. */
export function canFeed(input: FeedEligibility): boolean {
  if (input.reducedMotion || input.listing || !input.targetVisible) return false;
  return isFinitePoint(input.origin);
}

/** Request text on the pill (mock: text.length > 22 ? text.slice(0, 21) + '…' : text). */
export function feedText(text: string): string {
  const chars = Array.from(text.slice(0, FEED_TEXT_MAX * 2 + 1)); // avoid splitting surrogate pairs
  return chars.length > FEED_TEXT_MAX ? chars.slice(0, FEED_TEXT_MAX - 1).join('') + '…' : text;
}

/** Solve y for x on a cubic-bezier(x1, y1, x2, y2) curve with x(0)=0, x(1)=1. */
function cubicBezierAt(x: number, x1: number, y1: number, x2: number, y2: number): number {
  const target = clamp(x, 0, 1);
  if (target <= 0) return 0;
  if (target >= 1) return 1;
  let lo = 0, hi = 1, t = target;
  for (let i = 0; i < 24; i++) {
    const u = 1 - t;
    const xt = 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t;
    if (Math.abs(xt - target) < 1e-7) break;
    if (xt < target) lo = t; else hi = t;
    t = (lo + hi) / 2;
  }
  const u = 1 - t;
  return 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t;
}

function segmentEase(progress: number): number {
  return cubicBezierAt(progress, FEED_BEZIER.x1, FEED_BEZIER.y1, FEED_BEZIER.x2, FEED_BEZIER.y2);
}

/**
 * Pill centre/scale/rotation for progress 0..1, matching the mock keyframes: the pill starts
 * at `from`, rises 40dp above the higher endpoint at the half-way point, then shrinks to
 * scale .08 while turning to +6deg at the Mate's mouth (`to`).
 */
export function feedFrame(progress: number, from: FeedPoint, to: FeedPoint): FeedFrame {
  const p = clamp(progress, 0, 1);
  const mid: FeedPoint = { x: lerp(from.x, to.x, 0.5), y: Math.min(from.y, to.y) - FEED_ARC_LIFT };
  if (p <= 0.5) {
    const q = segmentEase(p / 0.5);
    return {
      x: lerp(from.x, mid.x, q),
      y: lerp(from.y, mid.y, q),
      scale: 1,
      rotation: lerp(0, FEED_MID_ROTATION, q),
    };
  }
  const q = segmentEase((p - 0.5) / 0.5);
  return {
    x: lerp(mid.x, to.x, q),
    y: lerp(mid.y, to.y, q),
    scale: lerp(1, FEED_END_SCALE, q),
    rotation: lerp(FEED_MID_ROTATION, FEED_END_ROTATION, q),
  };
}

export function pointInView(point: FeedPoint, viewOrigin: FeedPoint): FeedPoint {
  return { x: point.x - viewOrigin.x, y: point.y - viewOrigin.y };
}

/** Exactly-once completion gate: finish and cleanup races cannot drop or double the send. */
export interface FeedGate {
  /** Complete the flight once; later calls are no-ops. */
  complete(): boolean;
  /** Drop the flight without completing (account change / unmount safety). */
  abort(): boolean;
  readonly settled: boolean;
}

export function createFeedGate(done: () => void): FeedGate {
  let state: 'pending' | 'done' | 'aborted' = 'pending';
  return {
    complete() {
      if (state !== 'pending') return false;
      state = 'done';
      done();
      return true;
    },
    abort() {
      if (state !== 'pending') return false;
      state = 'aborted';
      return true;
    },
    get settled() { return state !== 'pending'; },
  };
}
