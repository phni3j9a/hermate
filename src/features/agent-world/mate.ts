// One agent's body: 96-point ring, springs, centroid, gaze and expression state.
// Ported from mock engine.js (Mate). Colours are resolved by the UI via tokens.ts
// agentColor(light, dark) and passed in; there is no palette in this core.
import { clamp, ease, lerp, TAU, weight } from './constants';
import { COS, RING_POINTS, SHAPES, SIN, customRing, isShapeName, shapeOf, type ShapeName } from './outline';
import { Spring } from './spring';
import type { FaceAnchor, MateState, MateWorld, Point, RGB } from './types';

const N = RING_POINTS;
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

export class Mate {
  id: string; name: string; role: string; face: string;
  day: RGB; night: RGB; tint: RGB;
  goal: Float32Array; s: Float32Array;
  state: MateState; line: string; doing?: string | null; members?: string[];
  away: boolean; dozing: boolean; awake: boolean; stuck: boolean; look: Point | null;
  w: number; z: number; x: number; y: number; vx: number; vy: number;
  world: MateWorld | null = null;

  R: Spring; e: Spring; gx: Spring; gy: Spring; rot: Spring;
  sleep: Spring; happy: Spring; wide: Spring; worry: Spring;
  mouth: Spring; eyeUp: Spring; eyeK: Spring;

  r: Float32Array; rv: Float32Array; tr: Float32Array; px: Float32Array; py: Float32Array;
  ph: number; nextBlink: number; blink: number; glance: { t: number; x: number; y: number };
  contacts: Contact[]; happyUntil: number; ox: number; oy: number; vis: number; crewUp: number;

  constructor(init: MateInit = {}) {
    this.id = init.id ?? '';
    this.name = init.name ?? '';
    this.role = init.role ?? '';
    const shape = initialGoal(init);
    this.face = shape.face;
    this.goal = shape.goal;
    this.s = this.goal.slice();
    this.day = rgbOf(init.color ?? '#7ABADC');
    this.night = rgbOf(init.darkColor ?? init.color ?? '#7ABADC');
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
    this.blink = 0;
    this.glance = { t: 0, x: 0, y: 0 };
    this.contacts = [];
    this.happyUntil = 0;
    this.ox = 0; this.oy = 0; this.vis = 10; this.crewUp = 0.16;
  }

  /** Current colour for the active theme (world.dark.t). */
  get rgb(): RGB {
    return this.world && this.world.dark.t ? this.night : this.day;
  }

  /** Set the day/night colour pair; returns true when it changed (tint settles in update). */
  setColors(dayHex?: string, nightHex?: string): boolean {
    if (dayHex === undefined && nightHex === undefined) return false;
    const day = dayHex !== undefined ? rgbOf(dayHex) : this.day;
    const night = nightHex !== undefined ? rgbOf(nightHex) : (dayHex !== undefined ? rgbOf(dayHex) : this.night);
    if (day[0] === this.day[0] && day[1] === this.day[1] && day[2] === this.day[2] &&
        night[0] === this.night[0] && night[1] === this.night[1] && night[2] === this.night[2]) return false;
    this.day = day;
    this.night = night;
    return true;
  }

  /** Set the face / custom outline goal without snapping the current shape; returns true if changed. */
  setShape(face?: string, outline?: readonly number[]): boolean {
    if (face === undefined && outline === undefined) return false;
    const ring = outline !== undefined ? customRing(outline) : undefined;
    let nextFace = this.face;
    let nextGoal = this.goal;
    if (ring) {
      nextFace = face ?? 'custom';
      nextGoal = ring;
    } else if (outline !== undefined) {
      // Invalid / removed custom outline falls back to the named face (constructor rule).
      const f = face && isShapeName(face) ? face : 'sora';
      nextFace = f;
      nextGoal = shapeOf(SHAPES[f]);
    } else if (face !== undefined) {
      const f = isShapeName(face) ? face : 'sora';
      nextFace = f;
      nextGoal = shapeOf(SHAPES[f]);
    }
    let same = nextFace === this.face && nextGoal.length === this.goal.length;
    if (same) for (let i = 0; i < nextGoal.length; i++) if (nextGoal[i] !== this.goal[i]) { same = false; break; }
    if (same) return false;
    this.face = nextFace;
    this.goal = nextGoal;
    return true;
  }

  /** Apply roster fields without moving the body or resetting its springs. Returns true if changed. */
  updateFrom(init: MateInit): boolean {
    let changed = false;
    const set = <K extends 'name' | 'role' | 'state' | 'line' | 'doing' | 'dozing' | 'awake' | 'stuck' | 'away'>(
      key: K, next: this[K],
    ) => {
      if (this[key] !== next) { this[key] = next; changed = true; }
    };
    if (init.name !== undefined) set('name', init.name);
    set('role', init.role ?? '');
    if (init.state !== undefined) set('state', init.state);
    set('line', init.line ?? '');
    const nextDoing = init.doing ?? null;
    if ((this.doing ?? null) !== nextDoing) { this.doing = nextDoing; changed = true; }
    set('away', init.away ?? false);
    if (init.dozing !== undefined) set('dozing', init.dozing);
    if (init.awake !== undefined) set('awake', init.awake);
    if (init.stuck !== undefined) set('stuck', init.stuck);
    const nextMembers = init.members ? [...init.members] : undefined;
    const sameMembers = nextMembers === undefined
      ? this.members === undefined
      : this.members !== undefined && nextMembers.length === this.members.length &&
        nextMembers.every((id, i) => id === this.members![i]);
    if (!sameMembers) { this.members = nextMembers; changed = true; }
    if (this.setColors(init.color, init.darkColor)) changed = true;
    if (this.setShape(init.face, init.outline)) changed = true;
    return changed;
  }

  /** Bring a filtered-out / newly shown mate back near (x, y) (mock sift() reset). */
  revive(x: number, y: number): this {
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
    if (this.world?.reducedMotion) return;
    this.happyUntil = (this.world?.t ?? 0) + sec;
  }

  /** Advance one body: springs, soft contact deformation, centroid, expansion, face/gaze. */
  update(dt: number, t: number, world: MateWorld, reducedMotion = world.reducedMotion): void {
    const still = reducedMotion;
    const R = this.R.step(dt, still);
    const e = this.e.step(dt, still);
    const shapeM = still ? 1 : ease(9, dt);
    const tintM = still ? 1 : ease(9, dt);
    const target = this.rgb;
    for (let k = 0; k < 3; k++) this.tint[k] += (target[k] - this.tint[k]) * tintM;

    const pace = this.state === 'sleep' ? 1.1 : this.state === 'work' ? 2.6 : 1.7;
    const br = still ? 1 : 1 + 0.014 * Math.sin(t * pace + this.ph);
    const fill = lerp(1, 1.34, world.press.x);
    const turn = (this.rot.step(dt, still) / TAU) * N;
    const s = this.s, goal = this.goal, tr = this.tr, r = this.r, rv = this.rv;
    for (let i = 0; i < N; i++) s[i] += (goal[i] - s[i]) * shapeM;

    for (let i = 0; i < N; i++) {
      const f = ((i - turn) % N + N) % N, a = Math.floor(f);
      const sv = lerp(s[a % N], s[(a + 1) % N], f - a);
      const wob = still ? 0 : 0.012 * Math.sin(t * 1.3 + this.ph + (i / N) * TAU * 3);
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
          tr[i] = -Math.log(Math.exp(-kContact * tr[i]) + Math.exp(-kContact * lim)) / kContact;
        }
      }
    }

    if (still) {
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
    let A = 0, gx0 = 0, gy0 = 0;
    for (let i = 0; i < N; i++) {
      const j = i + 1 === N ? 0 : i + 1;
      const x0 = COS[i] * r[i], y0 = SIN[i] * r[i];
      const x1 = COS[j] * r[j], y1 = SIN[j] * r[j];
      const q = x0 * y1 - x1 * y0;
      A += q; gx0 += (x0 + x1) * q; gy0 += (y0 + y1) * q;
    }
    const mo = still ? 1 : ease(12, dt);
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

    // Expressions.
    const hap = t < this.happyUntil;
    this.sleep.t = ((this.dozing && !hap) || (!hap && this.state === 'sleep' && !this.awake)) ? 1 : 0;
    this.happy.t = hap ? 1 : 0;
    this.worry.t = this.stuck && !hap ? 1 : 0;
    for (const s of [this.sleep, this.happy, this.worry, this.wide, this.mouth, this.eyeUp, this.eyeK]) {
      s.step(dt, still);
    }

    // Blink schedule freezes under reduced motion.
    if (!still && t > this.nextBlink) {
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
      if (t > this.glance.t) {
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
