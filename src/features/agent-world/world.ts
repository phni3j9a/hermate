// Shared simulation world: springs, contacts, frame step and scene tick.
// Ported from design/mock/js/engine.js world object. Pure TS: the host draws
// from mate.px/py, mate.tint and the label layouts.
import { clamp, MAX_FRAME_STEP } from './constants';
import { Spring } from './spring';
import { Mate, type MateInit, type MateAppearance } from './mate';
import { hitTest } from './jostle';
import type { FaceAnchor, MateWorld, Pointer, Region, ViewState } from './types';

/** A scene supplies per-frame logic, its active region and an optional covers flag. */
export interface WorldScene {
  tick?(dt: number, world: AgentWorld, elapsed: number): void;
  /** Place overlays only after all contacts and deformed outlines are current. */
  afterUpdate?(world: AgentWorld): void;
  /** Full-rate gaze and a faster breathing cadence on the Team heap. */
  idleFps?: 30 | 60;
  region?: Region | (() => Region | null) | null;
  covers?: boolean;
  draft?: { id: string; look: MateAppearance };
  /** Only the Team and Welcome heaps apply contact pressure. */
  heap?: boolean;
  /** Chat shrinks the unselected outlines in place; they no longer press against one another. */
  shrinkingCast?: boolean;
  /** Motion outside the Mate springs, e.g. a gesture or the moving sky. */
  activity?(world: AgentWorld): 'active' | 'idle' | undefined;
  /** Explicit handoff: hide the surface, unlike sleeping with a retained picture. */
  resting?(world: AgentWorld): boolean;
}

export interface AgentWorldOptions {
  width?: number;
  height?: number;
  dark?: boolean;
  reducedMotion?: boolean;
  face?: Partial<FaceAnchor>;
  scene?: WorldScene | null;
}

/**
 * Shared world. The host calls frame(dt) once per animation frame, then draws
 * every mate. Public fields (W/H, face, view, ptr) follow the mock's style.
 */
export class AgentWorld implements MateWorld {
  W: number; H: number;
  private time = 0;
  private parkedAt: number | null = null;

  // Touch and smile handlers also read t between frames. While parked their
  // timestamps must not be backdated to the beginning of the sleep interval.
  get t() {
    return this.time + (this.parkedAt === null ? 0 : (performance.now() - this.parkedAt) / 1000);
  }
  set t(value: number) { this.time = value; this.parkedAt = null; }
  parkClock() { this.parkedAt = performance.now(); }
  pauseClock() { this.time = this.t; this.parkedAt = null; }

  ptr: Pointer = { x: 0, y: 0, t: -9 };
  press: Spring; dark: Spring;
  face: FaceAnchor;
  mates: Mate[] = [];
  readonly matesById = new Map<string, Mate>();
  scene: WorldScene | null;
  reducedMotion: boolean;
  view: ViewState = 'ok';

  constructor(options: AgentWorldOptions = {}) {
    this.W = options.width ?? 390;
    this.H = options.height ?? 780;
    this.reducedMotion = options.reducedMotion ?? false;
    this.press = new Spring(1, 90, 18);
    this.dark = new Spring(options.dark ? 1 : 0, 90, 19);
    this.face = { x: this.W / 2, y: 90, h: 42, gap: 31, ...options.face };
    this.scene = options.scene ?? null;
  }

  resize(W: number, H: number): this {
    if (!(W > 0) || !(H > 0) || !Number.isFinite(W) || !Number.isFinite(H)) return this;
    this.W = W; this.H = H; this.face.x = W / 2;
    return this;
  }

  setDark(on: boolean): this {
    const value = on ? 1 : 0;
    if (this.reducedMotion) this.dark.set(value);
    else this.dark.t = value;
    return this;
  }

  setReducedMotion(on: boolean): this {
    this.reducedMotion = on;
    if (on) this.snap();
    return this;
  }

  setScene(scene: WorldScene | null): this {
    if (scene && this.scene !== scene) {
      this.press.t = scene.heap ? 1 : 0;
      // Reset scene-specific targets, not the live springs, contour or momentum.
      for (const m of this.mates) {
        m.rot.t = 0; m.eyeK.t = 1; m.wide.t = 0; m.z = 0;
      }
    }
    this.scene = scene;
    return this;
  }

  addMate(input: Mate | MateInit): Mate {
    const m = input instanceof Mate ? input : new Mate(input);
    m.world = this;
    if (!this.mates.includes(m)) {
      this.mates.push(m);
      this.matesById.set(m.id, m);
    }
    return m;
  }

  removeMate(target: Mate | string): Mate | null {
    const i = typeof target === 'string' ? this.mates.findIndex((m) => m.id === target) : this.mates.indexOf(target);
    if (i < 0) return null;
    const [m] = this.mates.splice(i, 1);
    this.matesById.delete(m.id);
    m.world = null;
    return m;
  }

  /** Jump all springs/velocities to rest (also used when reduced motion turns on). */
  snap(): this {
    this.press.snap();
    this.dark.snap();
    for (const m of this.mates) m.snap();
    return this;
  }

  /**
   * Touch contacts: body–body separation planes and region walls. Mate.update
   * combines them with the target ring using log-sum-exp soft-min smoothing.
   */
  contacts(region?: Region | null): void {
    const M = this.mates;
    for (const m of M) m.contacts.length = 0;
    if (this.press.x < 0.02) return;
    for (let i = 0; i < M.length; i++) {
      for (let j = i + 1; j < M.length; j++) {
        const a = M[i], b = M[j];
        if (a.e.x > 0.02 || b.e.x > 0.02 || a.away || b.away) continue;
        const dx = b.x - a.x, dy = b.y - a.y, D = Math.hypot(dx, dy) || 1;
        const ra = a.R.x, rb = b.R.x;
        if (D > (ra + rb) * 1.5) continue;
        const f = clamp((D * D + ra * ra - rb * rb) / (2 * D), D * 0.12, D * 0.88);
        const nx = dx / D, ny = dy / D;
        a.contacts.push({ cx: nx, cy: ny, d: f - 2.5 });
        b.contacts.push({ cx: -nx, cy: -ny, d: D - f - 2.5 });
      }
    }
    if (!region) return;
    for (const m of M) {
      if (m.e.x > 0.02 || m.away) continue;
      // Even a 1.5× custom outline can expand to 2.1R with pressure and breathing.
      const reach = m.R.x * 2.1;
      let d = m.x - region.x0;
      if (d < reach) m.contacts.push({ cx: -1, cy: 0, d: Math.max(8, d - 3) });
      d = region.x1 - m.x;
      if (d < reach) m.contacts.push({ cx: 1, cy: 0, d: Math.max(8, d - 3) });
      d = m.y - region.y0;
      if (d < reach) m.contacts.push({ cx: 0, cy: -1, d: Math.max(8, d - 3) });
      d = region.y1 - m.y;
      if (d < reach) m.contacts.push({ cx: 0, cy: 1, d: Math.max(8, d - 3) });
    }
  }

  /** The renderer owns z order. Hidden bodies stop integrating once shrunk. */
  frame(dt: number, elapsed?: number): void {
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    dt = Math.min(dt, MAX_FRAME_STEP);
    // Only pass a separate elapsed time when resuming a parked clock.
    if (elapsed === undefined || !Number.isFinite(elapsed) || elapsed < 0) elapsed = dt;
    this.t = this.time + elapsed;
    const S = this.scene, still = this.reducedMotion;
    this.press.step(dt, still);
    this.dark.step(dt, still);
    S?.tick?.(dt, this, elapsed);
    if (S?.covers) return;
    const r = S?.region;
    const region = typeof r === 'function' ? r.call(S) : r;
    if (S?.shrinkingCast) {
      for (const m of this.mates) m.contacts.length = 0;
    } else this.contacts(region ?? null);
    for (const m of this.mates) {
      if (!m.away || m.R.x >= 3 || m.e.x > 0.01) {
        m.update(dt, this.t, this, still, S?.draft?.id === m.id ? S.draft.look : undefined);
      }
    }
    S?.afterUpdate?.(this);
  }

  hitTest(x: number, y: number): Mate | null {
    return hitTest(this.mates, x, y);
  }
}
