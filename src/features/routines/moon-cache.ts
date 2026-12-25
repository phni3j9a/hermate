// Pure precomputation and a tiny keyed Picture cache for MoonRing's underlay.
// Kept free of Skia/React imports so `bun poc/test-moon-cache.ts` can drive it.
import { mixRgb, type MoonRGB } from './moon-scene';

export interface MoonCrater {
  /** Unit-circle offset in moon radius units, already rotated to angle 0. */
  ox: number;
  oy: number;
  /** Radius as a fraction of the moon radius. */
  size: number;
}

/** 26 craters with polar coordinates fixed once; only the ring rotation is applied per draw. */
export const MOON_CRATERS: readonly MoonCrater[] = Array.from({ length: 26 }, (_, i) => {
  const a = i * 2.4;
  const r = (96 + (i * 67) % 128) / 292;
  return { ox: Math.sin(a) * r, oy: -Math.cos(a) * r, size: (7 + (i * 13) % 22) / 292 };
});

export interface MoonPalette {
  moon: MoonRGB;
  moonLight: MoonRGB;
  crater: MoonRGB;
  craterLight: MoonRGB;
}

/** Moon/crater colours derived from the eased sky ground; recomputed only when the ground changes. */
export function moonPalette(ground: MoonRGB): MoonPalette {
  return {
    moon: mixRgb([200, 203, 210], ground, 0.28),
    moonLight: mixRgb([246, 246, 248], ground, 0.1),
    crater: mixRgb([224, 226, 231], ground, 0.1),
    craterLight: mixRgb([233, 235, 239], ground, 0.1),
  };
}

/** Display-scale ground key (8-bit RGB), shared by the palette cache and the Picture key. */
export function moonGroundKey(ground: MoonRGB): string {
  return `${Math.round(ground[0])},${Math.round(ground[1])},${Math.round(ground[2])}`;
}

const objectIds = new WeakMap<object, number>();
let nextObjectId = 1;

/** Stable O(1) identity for immutable arrays/maps used in cache keys. */
export function objectId(value: object): number {
  let id = objectIds.get(value);
  if (id === undefined) {
    id = nextObjectId++;
    objectIds.set(value, id);
  }
  return id;
}

export interface MoonOverlayKeyInput {
  width: number;
  height: number;
  cx: number;
  cy: number;
  R: number;
  clearBottom: number;
  rot: number;
  ground: MoonRGB;
  lineWhite: boolean;
  selectedIndex: number;
  nowHour: number;
  nowMs: number;
  events: object;
  looks: object;
}

/** Everything the cached moon overlay draws depends on. */
export function moonOverlayKey(k: MoonOverlayKeyInput): string {
  // Rotation below ~0.0015° (0.005px at the largest ring radius) is invisible; quantizing
  // lets the cache settle while the spring/ground ease out their final tiny deltas.
  const rot = Math.round(k.rot * 4096) / 4096;
  return [
    k.width, k.height, k.cx, k.cy, k.R, k.clearBottom, rot, moonGroundKey(k.ground),
    k.lineWhite ? 1 : 0, k.selectedIndex, k.nowHour, k.nowMs, objectId(k.events), objectId(k.looks),
  ].join('|');
}

type Disposable = { dispose?: () => void };

/** Dispose only when the JSI object really exposes dispose() (Skia 2.14 Paragraph/Picture may not). */
export function safeDispose(obj: Disposable | null | undefined): void {
  if (typeof obj?.dispose === 'function') obj.dispose();
}

/**
 * Frame-stable Picture cache: a key change immediately disposes the old picture, and a new
 * picture is only recorded after the same key was observed on two consecutive frames.
 */
export class StablePictureCache<T extends Disposable> {
  private entry: { key: string; picture: T } | null = null;
  private previousKey: string | null = null;

  lookup(key: string): T | null {
    if (!this.entry) return null;
    if (this.entry.key === key) return this.entry.picture;
    this.disposeEntry();
    return null;
  }

  isStable(key: string): boolean {
    return this.previousKey === key;
  }

  observe(key: string): void {
    this.previousKey = key;
  }

  store(key: string, picture: T): void {
    this.disposeEntry();
    this.entry = { key, picture };
    this.previousKey = key;
  }

  dispose(): void {
    this.disposeEntry();
    this.previousKey = null;
  }

  private disposeEntry(): void {
    const old = this.entry;
    this.entry = null;
    safeDispose(old?.picture);
  }
}
