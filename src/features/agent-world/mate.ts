// One agent's body: 96-point ring, springs, centroid, gaze and expression state.
// Ported from mock engine.js (Mate). Colours are resolved by the UI via tokens.ts
// agentColor(light, dark) and passed in; there is no palette in this core.
import { clamp, ease, lerp, TAU, weight } from './constants';
import { COS, RING_POINTS, SHAPES, SIN, customRing, isShapeName, shapeOf, type ShapeName } from './outline';
import { Spring } from './spring';
import type { FaceAnchor, MateState, MateWorld, Point, Region, RGB } from './types';

const N = RING_POINTS;
// Three fixed waves around the ring; only their common phase changes per frame.
const WOB_COS = COS.map((_, i) => COS[(i * 3) % N]);
const WOB_SIN = SIN.map((_, i) => SIN[(i * 3) % N]);
const DEFAULT_DAY: RGB = [122, 186, 220];
const DEFAULT_FACE: FaceAnchor = { x: 195, y: 90, h: 42, gap: 31 };

/** A soft contact: direction from the body centre and allowed distance along it. */
export interface Contact { cx: number; cy: number; d: number; }

export interface MateInit {
  id?: string; name?: string; role?: string;
  /** Light/dark colours resolved by the UI with agentColor(); darkColor defaults to color. */
  color?: string; darkColor?: string;
  /** Built-in face key (sora, tomo, ren, …). */
  face?: ShapeName;
  /** Saved custom 48-point outline (BotMeta.outline); takes precedence over face. */
  outline?: readonly number[];
  state?: MateState; line?: string; doing?: string | null; members?: readonly string[];
  away?: boolean; dozing?: boolean; awake?: boolean; stuck?: boolean; look?: Point | null;
  z?: number; x?: number; y?: number; vx?: number; vy?: number;
}

function rgbOf(hex: string): RGB {
  const s = hex.trim().replace(/^#/, '');
  if (s.length === 3) return [0, 1, 2].map((i) => parseInt(s[i] + s[i], 16)) as RGB;
  if (!/^[0-9a-f]{6}$/i.test(s)) return [...DEFAULT_DAY] as RGB;
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

function initialGoal(init: MateInit): { face: string; goal: Float32Array } {
  if (init.outline) {
    const ring = customRing(init.outline);
    if (ring) return { face: init.face ?? 'custom', goal: ring };
  }
  const face = init.face && isShapeName(init.face) ? init.face : 'sora';
  return { face, goal: shapeOf(SHAPES[face]) };
}

/** Resolve a draft without writing the shared roster or its lock-screen colours. */
export function mateAppearance(init: MateInit) {
  return {
    ...initialGoal(init), day: rgbOf(init.color ?? '#7ABADC'), night: rgbOf(init.darkColor ?? init.color ?? '#7ABADC'),
  };
}
export type MateAppearance = ReturnType<typeof mateAppearance>;

export class Mate {
  id: string; name: string; role: string; face: string;
  day: RGB; night: RGB; tint: RGB;
  goal: Float32Array; s: Float32Array;
  state: MateState; line: string; doing?: string | null; members?: string[];
  away: boolean; dozing: boolean; awake: boolean; stuck: boolean; look: Point | null;
  w: number; z: number; x: number; y: number; vx: number; vy: number;
  world: MateWorld | null = null;
  offstage = false;
  deforming = false;
  private extent = 10;

  R: Spring; e: Spring; gx: Spring; gy: Spring; rot: Spring;
  sleep: Spring; happy: Spring; wide: Spring; worry: Spring;
  mouth: Spring; eyeUp: Spring; eyeK: Spring;

  r: Float32Array; rv: Float32Array; tr: Float32Array; px: Float32Array; py: Float32Array;
  ph: number; nextBlink: number; blink: number; glance: { t: number; x: number; y: number };
  /** Eye width multiplier used by the intro cover (mock Mate.eyeB); 1 for every normal frame. */
  eyeB = 1;
  /** Fixed eye ink (mock Mate.eyeInk) for the intro cover; null uses the normal tinted ink. */
  eyeInk: RGB | null = null;
  contacts: Contact[]; happyUntil: number; ox: number; oy: number; vis: number; crewUp: number;

  constructor(init: MateInit = {}) {
    this.id = init.id ?? '';
    this.name = init.name ?? '';
    this.role = init.role ?? '';
    const shape = mateAppearance(init);
    this.face = shape.face;
    this.goal = shape.goal;
    this.s = this.goal.slice();
    this.day = shape.day;
    this.night = shape.night;
    this.tint = [...this.day] as RGB;
    this.state = init.state ?? 'idle';
    this.line = init.line ?? '';
    this.doing = init.doing;
    this.members = init.members ? [...init.members] : undefined;
    this.away = init.away ?? false;
    this.dozing = init.dozing ?? false;
    this.awake = init.awake ?? false;
    this.stuck = init.stuck ?? false;
    this.look = init.look ?? null;
    this.w = weight(this);
    this.z = init.z ?? 0;
    this.x = init.x ?? 0; this.y = init.y ?? 0;
    this.vx = init.vx ?? 0; this.vy = init.vy ?? 0;

    this.R = new Spring(10, 130, 17);
    this.e = new Spring(0, 120, 21);
    this.r = new Float32Array(N).fill(10);
    this.rv = new Float32Array(N);
    this.tr = new Float32Array(N);
    this.px = new Float32Array(N);
    this.py = new Float32Array(N);
    this.gx = new Spring(0, 160, 20); this.gy = new Spring(0, 160, 20);
    this.rot = new Spring(0, 120, 18);
    this.sleep = new Spring(this.state === 'sleep' ? 1 : 0, 120, 18);
    this.happy = new Spring(0, 260, 20);
    this.wide = new Spring(0, 220, 16);
    this.worry = new Spring(0, 140, 18);
    this.mouth = new Spring(0, 320, 24);
    this.eyeUp = new Spring(0, 120, 18);
    this.eyeK = new Spring(1, 120, 18);

    this.ph = Math.random() * 9;
    this.nextBlink = 1 + Math.random() * 3;
    this.blink = -1;
    this.glance = { t: 0, x: 0, y: 0 };
    this.contacts = [];
    this.happyUntil = 0;
    this.ox = 0; this.oy = 0; this.vis = 10; this.crewUp = 0.16;
  }

  /** Current colour for the active theme (world.dark.t). */
  get rgb(): RGB {
    return this.world && this.world.dark.t ? this.night : this.day;
  }

  /** Update roster data without replacing the body's springs or position. */
  updateFrom(init: MateInit): void {
    this.name = init.name ?? '';
    this.role = init.role ?? '';
    this.state = init.state ?? 'idle';
    this.line = init.line ?? '';
    this.doing = init.doing;
    this.away = !!init.away;
    this.dozing = !!init.dozing;
    this.awake = !!init.awake;
    this.stuck = !!init.stuck;
    this.members = init.members ? [...init.members] : undefined;
    Object.assign(this, mateAppearance(init));
  }

  /** Bring a filtered-out / newly shown mate back near (x, y) (mock sift() reset). */
  revive(x: number, y: number): this {
    this.offstage = false;
    this.R.set(4);
    this.r.fill(6);
    this.rv.fill(0);
    this.x = x;
    this.y = y;
    this.vx = this.vy = 0;
    return this;
  }

  /** Jump own springs/velocities to rest without touching positions or contacts. */
  snap(): this {
    this.vx = this.vy = 0;
    this.happyUntil = 0;
    this.happy.t = 0; this.wide.t = 0; this.mouth.t = 0;
    for (const s of [this.R, this.e, this.gx, this.gy, this.rot, this.sleep,
      this.happy, this.wide, this.worry, this.mouth, this.eyeUp, this.eyeK]) s.snap();
    this.s.set(this.goal);
    this.rv.fill(0);
    const c = this.rgb;
    this.tint = [c[0], c[1], c[2]];
    this.ox = this.oy = 0;
    return this;
  }

  /** Push the ring toward angle a and let it spring back. */
  poke(a: number, amp: number, reducedMotion = this.world?.reducedMotion ?? false): void {
    if (reducedMotion) return;
    const cx = Math.cos(a), cy = Math.sin(a);
    for (let i = 0; i < N; i++) {
      const c = COS[i] * cx + SIN[i] * cy;
      this.rv[i] -= amp * (c > 0 ? c * c * c : -0.25 * c * c);
    }
  }

  boing(amp = 160, reducedMotion = this.world?.reducedMotion ?? false): void {
    if (reducedMotion) return;
    for (let i = 0; i < N; i++) {
      this.rv[i] += amp * Math.abs(SIN[i]) - amp * 0.7 * Math.abs(COS[i]);
    }
  }

  smile(sec = 1.6): void {
    // Expression only (no movement); reduced motion snaps to the happy eyes in update().
    this.happyUntil = (this.world?.t ?? 0) + sec;
  }

  /** Cull only if the entire deformed outline lies beyond one side of the viewport. */
  outside(clip: Region): boolean {
    if (this.offstage) return true;
    if (this.e.x > 0.001) return false;
    return (this.y < clip.y0 && this.py.every(y => y < clip.y0))
      || (this.y > clip.y1 && this.py.every(y => y > clip.y1))
      || (this.x < clip.x0 && this.px.every(x => x < clip.x0))
      || (this.x > clip.x1 && this.px.every(x => x > clip.x1));
  }

  /** Advance one body: springs, soft contact deformation, centroid, expansion, face/gaze. */
  update(dt: number, t: number, world: MateWorld, reducedMotion = world.reducedMotion, look: MateAppearance = this): void {
    const still = reducedMotion;
    const previousR = this.R.x;
    const R = this.R.step(dt, still);
    const e = this.e.step(dt, still);
    // Match the renderer's visibility threshold. A chat may have dozens of
    // collapsed bystanders; keep their size springs alive without rebuilding 96 points.
    if (R < 3 && e < 0.01 && this.R.t === 0 && this.e.t === 0) return;
    // Chat bystanders keep their last silhouette. Scale it down instead of solving the ring again.
    if (world.scene?.shrinkingCast && !this.offstage && this.R.t === 0 && previousR >= 3 && e <= 0.001 && !still) {
      const scale = R / previousR;
      this.ox *= scale; this.oy *= scale; this.vis *= scale; this.extent *= scale;
      for (let i = 0; i < N; i++) {
        this.r[i] *= scale;
        this.rv[i] = 0;
        this.px[i] = this.x + COS[i] * this.r[i];
        this.py[i] = this.y + SIN[i] * this.r[i];
      }
      return;
    }
    // Keep translation and size live. Include both the last deformed outline
    // and a fully stretched 1.5x custom shape; never cull an expanding face.
    const reach = Math.max(this.extent, R * 2.1) *
      (1 + Math.min(0.2, (Math.abs(this.vx) + Math.abs(this.vy)) / 2600)) + 4;
    const returning = this.offstage;
    this.offstage = e <= 0.001 && this.e.t === 0 &&
      (this.x < -reach || this.x > world.W + reach || this.y < -reach || this.y > world.H + reach);
    this.rot.step(dt, still);
    if (!this.offstage) this.updateOutline(dt, t, world, still, look, returning);
    this.updateFace(dt, t, world, still);
  }

  private updateOutline(dt: number, t: number, world: MateWorld, still: boolean, look: MateAppearance, returning: boolean) {
    const R = this.R.x, e = this.e.x;
    const shapeM = still || returning ? 1 : ease(9, dt);
    const target = world.dark.t ? look.night : look.day;
    this.deforming = false;
    for (let k = 0; k < 3; k++) {
      this.tint[k] += (target[k] - this.tint[k]) * shapeM;
      if (Math.abs(target[k] - this.tint[k]) > 0.4) this.deforming = true;
    }

    const pace = this.state === 'sleep' ? 1.1 : this.state === 'work' ? 2.6 : 1.7;
    const br = still ? 1 : 1 + 0.014 * Math.sin(t * pace + this.ph);
    const fill = lerp(1, 1.34, world.press.x);
    const turn = ((-this.rot.x / TAU * N) % N + N) % N;
    let a = Math.floor(turn);
    const fraction = turn - a;
    const phase = t * 1.3 + this.ph;
    const waveX = still ? 0 : 0.012 * Math.sin(phase);
    const waveY = still ? 0 : 0.012 * Math.cos(phase);
    const s = this.s, goal = look.goal, tr = this.tr, r = this.r, rv = this.rv;
    for (let i = 0; i < N; i++) s[i] += (goal[i] - s[i]) * shapeM;

    for (let i = 0; i < N; i++) {
      const next = a + 1 === N ? 0 : a + 1;
      const sv = fraction ? lerp(s[a], s[next], fraction) : s[a];
      a = next;
      const wob = waveX * WOB_COS[i] + waveY * WOB_SIN[i];
      tr[i] = Math.max(4, R * sv * (br + wob) * fill);
    }

    // Contacts flatten the target; log-sum-exp rounds corners softly.
    const kContact = 11 / Math.max(24, R);
    for (const c of this.contacts) {
      for (let i = 0; i < N; i++) {
        const q = COS[i] * c.cx + SIN[i] * c.cy;
        if (q < 0.04) continue;
        const lim = Math.max(6, c.d / q);
        if (tr[i] - lim > -40) {
          const soft = Math.log1p(Math.exp(-kContact * Math.abs(tr[i] - lim))) / kContact;
          tr[i] = Math.max(3, Math.min(tr[i], lim) - soft);
        }
      }
    }

    if (still || returning) {
      r.set(tr);
      rv.fill(0);
    } else {
      const h = dt / 2, K = 330, D = 17;
      for (let q = 0; q < 2; q++) {
        for (let i = 0; i < N; i++) {
          const next = i + 1 === N ? 0 : i + 1;
          const prev = i === 0 ? N - 1 : i - 1;
          const lap = r[next] + r[prev] - 2 * r[i];
          rv[i] += ((tr[i] - r[i]) * K + lap * 420 - rv[i] * D) * h;
          r[i] = Math.max(3, r[i] + rv[i] * h);
        }
      }
    }

    // Keep the face at the visual centroid even when contacts squash one side.
    let A = 0, gx0 = 0, gy0 = 0, speed = 0, extent = 0;
    let x0 = COS[N - 1] * r[N - 1], y0 = SIN[N - 1] * r[N - 1];
    for (let i = 0; i < N; i++) {
      extent = Math.max(extent, r[i]);
      speed = Math.max(speed, Math.abs(rv[i]));
      const x1 = COS[i] * r[i], y1 = SIN[i] * r[i];
      const q = x0 * y1 - x1 * y0;
      A += q; gx0 += (x0 + x1) * q; gy0 += (y0 + y1) * q;
      x0 = x1; y0 = y1;
    }
    this.extent = extent;
    if (speed > Math.max(10, R * 0.12)) this.deforming = true;
    const mo = still || returning ? 1 : ease(12, dt);
    if (Math.abs(A) > 1e-12) {
      this.ox = lerp(this.ox, gx0 / (3 * A), mo);
      this.oy = lerp(this.oy, gy0 / (3 * A), mo);
    } else {
      this.ox = lerp(this.ox, 0, mo);
      this.oy = lerp(this.oy, 0, mo);
    }
    this.vis = Math.sqrt(Math.max(0, A) / TAU);

    // Stretch along momentum (not in reduced motion).
    const sp = Math.hypot(this.vx, this.vy);
    const stretch = still ? 0 : Math.min(sp / 2600, 0.2) * (1 - e);
    const ux = sp ? this.vx / sp : 0, uy = sp ? this.vy / sp : 0;
    const W2 = world.W / 2 + 70, H2 = world.H / 2 + 70;
    const cx = world.W / 2, cy = world.H / 2;
    for (let i = 0; i < N; i++) {
      let x = COS[i] * r[i], y = SIN[i] * r[i];
      if (stretch > 0.004) {
        const a = x * ux + y * uy;
        x += ux * a * stretch - (x - ux * a) * stretch * 0.5;
        y += uy * a * stretch - (y - uy * a) * stretch * 0.5;
      }
      x += this.x; y += this.y;
      if (e > 0.001) {
        const b = Math.min(W2 / Math.max(1e-4, Math.abs(COS[i])), H2 / Math.max(1e-4, Math.abs(SIN[i])));
        const q = clamp(e * 1.25 - 0.25 * (0.5 - 0.5 * SIN[i]), 0, 1.2);
        x = lerp(x, cx + COS[i] * b, q);
        y = lerp(y, cy + SIN[i] * b, q);
      }
      this.px[i] = x;
      this.py[i] = y;
    }
  }

  private updateFace(dt: number, t: number, world: MateWorld, still: boolean) {
    // Expressions.
    const hap = t < this.happyUntil;
    this.sleep.t = ((this.dozing && !hap) || (!hap && this.state === 'sleep' && !this.awake)) ? 1 : 0;
    this.happy.t = hap ? 1 : 0;
    this.worry.t = this.stuck && !hap ? 1 : 0;
    for (const s of [this.sleep, this.happy, this.worry, this.wide, this.mouth, this.eyeUp, this.eyeK]) {
      s.step(dt, still);
    }

    // Blink schedule freezes under reduced motion.
    if (!still && t >= this.nextBlink) {
      this.blink = t;
      this.nextBlink = t + (Math.random() < 0.18 ? 0.28 : 1.8 + Math.random() * 3.6);
    }

    // Gaze.
    let gx = 0, gy = 0;
    const [ex, ey] = this.eyeAt(world);
    const visible = still ? (this.dozing ? null : this.look)
      : this.dozing ? null
        : this.look || (world.ptr.t > t - 1.4 && this.state !== 'sleep' ? world.ptr : null);
    if (visible) {
      const dx = visible.x - ex, dy = visible.y - ey;
      const l = Math.hypot(dx, dy) || 1, q = l / (l + 90);
      gx = (dx / l) * q; gy = (dy / l) * q;
    } else if (!still && this.state === 'work') {
      gx = Math.sin(t * 1.9 + this.ph) * 0.75;
      gy = 0.55 + 0.15 * Math.sin(t * 3.1);
    } else if (!still && this.state !== 'sleep') {
      if (t >= this.glance.t) {
        this.glance = {
          t: t + 1.2 + Math.random() * 3,
          x: this.state === 'wait' ? 0 : Math.random() * 1.4 - 0.7,
          y: Math.random() * 0.7 - 0.35,
        };
      }
      gx = this.glance.x; gy = this.glance.y;
    }
    this.gx.t = still ? gx * 0.4 : gx;
    this.gy.t = still ? gy * 0.4 : gy;
    this.gx.step(dt, still);
    this.gy.step(dt, still);
  }

  /** Eye centre including expansion toward world.face. */
  eyeAt(world: Pick<MateWorld, 'face'> | null = this.world): [number, number] {
    const f = world?.face ?? DEFAULT_FACE;
    const e = clamp(this.e.x, 0, 1.1), R = this.R.x;
    const up = R * 0.34 * this.eyeUp.x, a = this.rot.x;
    return [
      lerp(this.x + this.ox + Math.sin(a) * up, f.x, e),
      lerp(this.y + this.oy - Math.cos(a) * up, f.y, e),
    ];
  }

  /** Mouth centre (used by the feeding-a-message animation). */
  mouthAt(world: Pick<MateWorld, 'face'> | null = this.world): [number, number] {
    const f = world?.face ?? DEFAULT_FACE;
    const [x, y] = this.eyeAt(world);
    return [x, y + lerp(this.R.x * 0.5, f.h * 1.5, clamp(this.e.x, 0, 1))];
  }
}
