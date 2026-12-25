// Dedicated world scene for the 7-step first-run Intro (#262, mock design/mock/js/intro.js).
// Pure TS (no React Native / Skia imports): `IntroScreen` drives it through the shared host.
import {
  AgentWorld, Spring, ease, jostle, lerp, toward,
  type HeldMate, type Mate, type Region, type WorldScene,
} from '../agent-world';
import {
  INTRO_BIG_LABEL_DELAY, INTRO_BIG_LABEL_MIN_RADIUS, INTRO_COVER_OUT_SECONDS, INTRO_COVER_SHIFT_AT,
  INTRO_GHOST_DELAY, INTRO_GHOST_PERIOD, introFaceTarget, introHeroIndex, introSwipeAction, type IntroPhase,
} from './intro-logic';

export interface IntroSceneOptions {
  /** Current stage box in world dp (from measured bottom copy + bars). */
  box: () => Region;
  /** Cover finished expanding, or a phase change requested by the scene. */
  onPhase?: (phase: IntroPhase) => void;
  /** Mutable current point for the Ask feed pill (from useTeamFeed). */
  feedLook?: { current: { x: number; y: number } | null } | null;
}

export interface IntroLabelState { x: number; y: number; width: number; opacity: number; }
export interface IntroTapState { x: number; y: number; size: number; }
export type IntroPointerResult = 'cover' | 'held' | null;

export class IntroScene implements WorldScene {
  phase: IntroPhase = 'cover';
  t0 = 0;
  ghost = 0;
  held: HeldMate | null = null;
  out = 0;
  press = 0;
  tip = new Spring(0, 150, 13);
  edge = new Spring(0, 110, 17);
  up = new Spring(0, 260, 14);
  dn = new Spring(0, 260, 14);
  holdProgress = 0;
  eating = false;
  mouthOpen = false;
  working = false;
  askLook: { x: number; y: number } | null = null;
  label: IntroLabelState | null = null;
  tap: IntroTapState | null = null;
  feedLook: { current: { x: number; y: number } | null } | null = null;
  private swipe: { x: number; y: number } | null = null;
  private coverDone = false;
  private bigSettled = false;
  private boxOf: () => Region;
  private onPhase?: (phase: IntroPhase) => void;

  constructor(options: IntroSceneOptions) {
    this.boxOf = options.box;
    this.onPhase = options.onPhase;
    this.feedLook = options.feedLook ?? null;
  }

  setFeedLook(source: { current: { x: number; y: number } | null } | null): void {
    this.feedLook = source;
  }

  box(): Region { return this.boxOf(); }

  /** Mock openIntro + inGo: reset the dedicated bodies for a phase. */
  enter(world: AgentWorld, phase: IntroPhase, was: IntroPhase | null, initial = false): void {
    const L = world.mates, m = L[0], c = L[5];
    if (initial) {
      if (phase === 'cover') {
        m.e.set(1);
        this.tip.set(0); this.edge.set(0);
        world.face.y = world.H / 2;
      } else {
        const q = phase === 'allow' || phase === 'done' ? c : m;
        q.x = world.W / 2; q.y = world.H * 0.4;
        q.R.set(60); q.r.fill(60);
      }
      this.out = 0; this.press = 0;
    }
    if (phase === 'cover') {
      this.out = 0; this.press = 0;
      this.tip.set(0); this.edge.set(0);
      L[0].e.set(1);
    }
    const open = phase === 'cover' || phase === 'ask' || phase === 'work' ? m
      : phase === 'allow' || phase === 'done' ? c : null;
    for (const q of L) {
      q.e.t = q === open ? 1 : 0;
      q.z = q === open ? 9 : 0;
      q.wide.t = 0;
      q.mouth.t = 0;
      q.state = 'idle';
      q.eyeInk = null;
    }
    if (phase === 'big' && was !== 'allow' && was !== 'done') {
      L.forEach((q, i) => {
        if (!i) return;
        q.x = i % 2 ? -70 : world.W + 70;
        q.y = world.H * (0.12 + 0.09 * i);
        q.R.set(40); q.vx = 0; q.vy = 0;
      });
    }
    this.phase = phase;
    this.t0 = world.t;
    this.ghost = 0;
    this.held = null;
    this.swipe = null;
    this.coverDone = false;
    this.bigSettled = false;
    this.holdProgress = 0;
    this.eating = false;
    this.mouthOpen = false;
    this.working = false;
    this.askLook = null;
    this.label = null;
    this.tap = null;
  }

  /** はじめる: expand the white face into the blue agent (mock inStart). */
  startCover(world: AgentWorld): boolean {
    if (this.out > 0) return false;
    const m = world.mates[0];
    this.out = 0.001;
    this.tip.t = 0; this.edge.t = 0; this.up.t = 0; this.dn.t = 0;
    m.nextBlink = world.t + 0.1;
    this.coverDone = false;
    if (world.reducedMotion) {
      this.out = 1;
      this.coverDone = true;
      this.onPhase?.('touch');
    }
    return true;
  }

  /** WorldScene region: only the big screen keeps bodies inside the text box. */
  region(): Region | null {
    return this.phase === 'big' ? this.boxOf() : null;
  }

  /** Keep frames live only while an entrance, the finger guide or its ripple is moving. */
  activity(world: AgentWorld): 'active' | 'idle' | undefined {
    const k = this.phase;
    if (world.reducedMotion) return undefined;
    const age = world.t - this.t0;
    if (k === 'cover') {
      if (this.out > 0) return 'active';
      const moving = (s: Spring) => Math.abs(s.x - s.t) > 0.002 || Math.abs(s.v) > 0.02;
      if (age < INTRO_COVER_SHIFT_AT + 0.2 || moving(this.tip) || moving(this.edge) || moving(this.up) || moving(this.dn)) return 'active';
      if (this.press && world.t - this.press < 0.25) return 'active';
      return undefined;
    }
    if (k === 'touch' || k === 'big') {
      const start = k === 'big' ? 1.4 : 0;
      if (age < Math.max(INTRO_GHOST_DELAY + 0.15, start + 1.6)) return 'active';
      const q = (age - INTRO_GHOST_DELAY) % INTRO_GHOST_PERIOD;
      return q < 1.6 ? 'active' : 'idle';
    }
    return undefined;
  }

  tick(dt: number, world: AgentWorld): void {
    const k = this.phase, L = world.mates, W = world.W, H = world.H;
    const b = this.boxOf(), cx = W / 2, cy = (b.y0 + b.y1) / 2;
    const m = L[0], c = L[5];
    const age = world.t - this.t0;
    const still = world.reducedMotion;

    if (!(world.face.x === cx)) world.face.x = cx;
    const target = introFaceTarget(k, W, H, b, age, this.out, still);
    const targetGap = target[1] * target[2];
    if (still) {
      world.face.y = target[0]; world.face.h = target[1]; world.face.gap = targetGap;
    } else {
      const f = ease(9, dt);
      world.face.y += (target[0] - world.face.y) * f;
      world.face.h += (target[1] - world.face.h) * f;
      world.face.gap += (targetGap - world.face.gap) * f;
    }
    world.press.t = k === 'big' ? 1 : 0;
    for (const q of [this.tip, this.edge, this.up, this.dn]) q.step(dt, still);
    const eyeTarget = k === 'cover' && this.out === 0 ? 1.19 : 1;
    m.eyeB = still ? eyeTarget : lerp(m.eyeB, eyeTarget, ease(6, dt));

    if (k === 'cover') {
      m.x = cx; m.y = cy; m.R.t = 120;
      if (this.out > 0) {
        if (this.coverDone) return;
        this.out = still ? 1 : Math.min(1, this.out + dt / INTRO_COVER_OUT_SECONDS);
        if (this.out >= 1) {
          this.coverDone = true;
          this.onPhase?.('touch');
        }
        return;
      }
      if (still) {
        // Reduced motion: show the finished H logo immediately, no breathing/press sequence.
        this.press = world.t;
        this.tip.set(1); this.edge.set(1);
        return;
      }
      if (age < 0.5) m.nextBlink = this.t0 + 0.62;
      if (age > 0.66 && !this.press) this.press = world.t;
      if (age > 0.72) this.tip.t = 1;
      if (age > 0.84) this.edge.t = 1;
      return;
    }

    if (k === 'big') {
      L.forEach((q, j) => {
        const small = [1.12, 1, 1.06, 0.92, 0.96][j] ?? 1;
        q.w = q === c ? (still || age >= 0.9 ? 2.05 : 0.95) : small;
        q.eyeUp.t = 0.1;
        q.eyeK.t = 1.05;
        q.look = q === c || age < 1.2 ? null : { x: c.x, y: c.y };
        q.awake = true;
      });
      c.wide.t = still || age > 0.9 ? 0.7 : 0;
      const opts = { weightOf: (q: Mate) => q.w, reducedMotion: still, ...(still && !this.bigSettled ? { reset: true, width: W } : {}) };
      jostle(L, b, dt, this.held, opts);
      this.bigSettled = true;
      c.eyeUp.t = still || age > 1 ? 1.15 : 0.1;
      this.ghostStep(world, c, 0.64, 0, 1.4);
      return;
    }

    const hero = L[introHeroIndex(k)] ?? m;
    const targetR = Math.min(W * 0.3, (b.y1 - b.y0) * 0.36, 128);
    for (const q of L) {
      if (q === hero) toward(q, cx, cy, targetR, dt, 120, 14);
      else toward(q, q.x < cx ? -110 : W + 110, q.y, 44, dt, 46, 13);
    }
    hero.eyeUp.t = 0.1;
    hero.eyeK.t = 1.05;

    if (k === 'ask') {
      const fl = this.feedLook?.current;
      if (fl) m.look = { x: fl.x, y: fl.y };
      else if (this.askLook) m.look = { ...this.askLook };
      else m.look = null;
    } else if (k === 'work') {
      m.look = null;
      m.state = this.working ? 'work' : 'idle';
    }
    if (k === 'allow' || k === 'done') {
      c.wide.t = k === 'allow' ? (this.eating ? 1 : this.holdProgress * 1.4) : 0;
      c.mouth.t = k === 'allow' && this.mouthOpen ? 1 : 0;
    }
    if (k === 'touch') this.ghostStep(world, m, 0.34, 0.46, 0);
  }

  /** One recurring finger hint: pokes the body when the ring would appear (mock drawGhost). */
  private ghostStep(world: AgentWorld, m: Mate, dx: number, dy: number, minAge: number): void {
    if (world.reducedMotion) return;
    const age = world.t - this.t0;
    if (age < minAge) return;
    const u = age - INTRO_GHOST_DELAY;
    if (u < 0) return;
    const q = u % INTRO_GHOST_PERIOD, i = Math.floor(u / INTRO_GHOST_PERIOD);
    if (q > 0.5 && this.ghost <= i) {
      this.ghost = i + 1;
      const R = m.R.x;
      const x = m.x + m.ox + R * dx, y = m.y + m.oy + R * dy;
      m.poke(Math.atan2(y - m.y, x - m.x), 300, false);
    }
  }

  /** Post-update overlay geometry for the big name label and hero tap target (mock tick/over). */
  refreshOverlay(world: AgentWorld): void {
    const k = this.phase, L = world.mates;
    if (k === 'big') {
      const c = L[5], age = world.t - this.t0, R = c.vis, w = Math.min(R * 1.5, 210);
      const visible = (world.reducedMotion || age > INTRO_BIG_LABEL_DELAY) && R > INTRO_BIG_LABEL_MIN_RADIUS && c.e.x < 0.05;
      this.label = { x: c.x + c.ox - w / 2, y: c.y + c.oy + R * 0.02, width: w, opacity: visible ? 1 : 0 };
    } else this.label = null;
    if (k === 'touch' || k === 'big') {
      const q = k === 'big' ? L[5] : L[0];
      const R = q.vis * 1.04;
      this.tap = { x: q.x + q.ox - R, y: q.y + q.oy - R, size: R * 2 };
    } else this.tap = null;
  }

  hitsHero(world: AgentWorld, x: number, y: number): boolean {
    if (this.phase !== 'touch' && this.phase !== 'big') return false;
    const hero = world.mates[introHeroIndex(this.phase)];
    return Math.hypot(x - hero.x - hero.ox, y - hero.y - hero.oy) <= hero.vis * 1.04;
  }

  /** Pointer down on the canvas/body (mock inS pointerdown). */
  pointerDown(world: AgentWorld, x: number, y: number): IntroPointerResult {
    this.swipe = { x, y };
    if (this.phase === 'cover' && this.out === 0) {
      (y < world.face.y ? this.up : this.dn).t = 1;
      world.mates[0].wide.t = 0.6;
      return 'cover';
    }
    if (this.phase === 'big') {
      if (this.hitsHero(world, x, y)) return null;
      const m = world.mates.find((q) => !q.away && Math.hypot(x - q.x, y - q.y) < q.R.x * 1.05);
      if (m) {
        m.smile(0.9);
        if (world.reducedMotion) return null; // static: smile only, no drag or deformation
        m.poke(Math.atan2(y - m.y, x - m.x), 460, false);
        this.held = { m, x, y, sx: x, sy: y, moved: true };
        this.swipe = null;
        return 'held';
      }
    }
    return null;
  }

  pointerMove(_world: AgentWorld, x: number, y: number): void {
    if (this.held) { this.held.x = x; this.held.y = y; }
  }

  /** Pointer up: release cover press or decide a horizontal swipe. */
  pointerUp(world: AgentWorld, x: number, y: number, cancelled = false): 'next' | 'back' | null {
    this.held = null;
    const m = world.mates[0];
    if (this.up.t || this.dn.t) {
      this.up.t = 0; this.dn.t = 0;
      m.wide.t = 0;
      m.smile(0.7);
    }
    const s = this.swipe;
    this.swipe = null;
    if (!s || cancelled) return null;
    return introSwipeAction(x - s.x, y - s.y);
  }
}
