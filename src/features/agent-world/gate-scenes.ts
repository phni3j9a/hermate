// Gate screens' scenes for the shared Skia world (#240 Phase 7):
// Welcome (drop + jostle + poke/drag), SignIn (peeking face that watches inputs/blinks/dozes/smiles),
// SetupGuide (helper face at the page header), AppLock (one large sleeping face) and Offline (faces along the bottom).
// Pure TS (no React Native / Skia imports) so focused Bun tests can drive them.
import { AGENT_PALETTE } from '../../theme/tokens';
import { clamp } from './constants';
import { hitTest, jostle, toward, type HeldMate } from './jostle';
import type { Mate } from './mate';
import type { Point, Region } from './types';
import type { AgentWorld, WorldScene } from './world';

const PALETTE = AGENT_PALETTE;
const WELCOME_WEIGHTS = [1.3, 1.1, 1, 1.2, 0.9, 0.95] as const;
const GROUP_COLOR = { light: '#E2E4E9', dark: '#9AA1AF' } as const;

/** The decorative faces shared by the gate screens (no server data). Ids are only for selection. */
export const GATE_CAST: readonly {
  id: string; name: string; role: string; color: string; darkColor: string;
  face: 'sora' | 'tomo' | 'ren' | 'haru' | 'tsumugi' | 'yui' | 'minato';
  state: 'wait' | 'work' | 'news' | 'idle' | 'sleep';
  members?: readonly string[];
}[] = [
  { id: 'gate-0', name: '', role: '', color: PALETTE[0].light, darkColor: PALETTE[0].dark, face: 'sora', state: 'wait' },
  { id: 'gate-1', name: '', role: '', color: PALETTE[1].light, darkColor: PALETTE[1].dark, face: 'tomo', state: 'work' },
  { id: 'gate-2', name: '', role: '', color: PALETTE[2].light, darkColor: PALETTE[2].dark, face: 'ren', state: 'news' },
  { id: 'gate-3', name: '', role: '', color: PALETTE[4].light, darkColor: PALETTE[4].dark, face: 'haru', state: 'work' },
  { id: 'gate-4', name: '', role: '', color: PALETTE[3].light, darkColor: PALETTE[3].dark, face: 'tsumugi', state: 'idle' },
  { id: 'gate-5', name: '', role: '', color: PALETTE[5].light, darkColor: PALETTE[5].dark, face: 'yui', state: 'sleep' },
  {
    id: 'gate-group', name: '', role: '', color: GROUP_COLOR.light, darkColor: GROUP_COLOR.dark,
    face: 'minato', state: 'idle', members: ['gate-0', 'gate-2', 'gate-3'],
  },
];

/** Welcome uses the mech colour (青磁) as its SetupGuide face; gate-3 is that face. */
export const GUIDE_FACE_ID = 'gate-3';
export const LEAD_FACE_ID = 'gate-0';

/** First visible individual face, preferring the given id then the design lead. */
export function gateLead(mates: readonly Mate[], preferId: string = LEAD_FACE_ID): Mate | undefined {
  const visible = mates.filter((m) => !m.away);
  return visible.find((m) => m.id === preferId)
    ?? visible.find((m) => !m.members)
    ?? visible[0]
    ?? mates.find((m) => !m.members)
    ?? mates[0];
}

/** A Mate's day/night RGB as `#RRGGBB` (for lock/sheet backgrounds outside the canvas). */
export function hexOf(rgb: readonly number[]): string {
  return '#' + rgb.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** The main face's light hex from the gate cast (for agentSurface/backgrounds). */
export const LEAD_FACE_LIGHT = GATE_CAST[0].color;
export const GUIDE_FACE_LIGHT = GATE_CAST[3].color;

/** Reset a mate's face to a calm awake pose without touching placement. */
function calmFace(m: Mate): void {
  m.dozing = false; m.awake = true; m.stuck = false; m.look = null;
  m.eyeUp.t = 0.1; m.eyeK.t = 1.05; m.crewUp = 0; m.wide.t = 0; m.happyUntil = 0;
}

/** Instantly sleep a body (used on lock start and on re-lock so no happy timer can leak through). */
export function sleepNow(m: Mate): void {
  m.dozing = true; m.awake = false; m.stuck = false; m.look = null;
  m.happyUntil = 0;
  m.happy.t = 0; m.happy.snap();
  m.wide.t = 0; m.wide.snap();
  m.sleep.t = 1; m.sleep.snap();
  m.eyeUp.t = 0; m.eyeUp.snap();
  m.eyeK.t = 1; m.eyeK.snap();
  m.rot.t = 0; m.rot.snap();
  m.crewUp = 0;
}

/** Only geometry crosses over from the six practice faces, never their world or live Mate objects. */
export interface WelcomePose { x: number; y: number; radius: number; expansion: number; ring: number[]; }

export interface WelcomeSceneOptions {
  region: Region | (() => Region);
  poses?: WelcomePose[];
}

/**
 * Welcome: faces drop from above and jostle inside `region`. Tapping pokes and smiles; dragging moves the
 * held body. Reduced motion lays them out once and keeps every frame static.
 */
export class WelcomeScene implements WorldScene {
  readonly heap = true;
  regionSource: Region | (() => Region);
  drag: HeldMate | null = null;
  protected t0 = 0;
  protected readonly named: boolean = false;
  private entered = false;
  private firstReduced = true;
  private poses?: WelcomePose[];

  constructor(options: WelcomeSceneOptions) {
    this.regionSource = options.region;
    this.poses = options.poses;
  }

  private resolveRegion(): Region {
    return typeof this.regionSource === 'function' ? this.regionSource() : this.regionSource;
  }

  /** WorldScene region hook: wall contacts use the same bounds as the jostle. */
  region(): Region {
    return this.resolveRegion();
  }

  activity(world: AgentWorld) {
    if (this.drag || world.t - this.t0 < 1.5) return 'active' as const;
  }

  /** Mock gateSc.under() drop-in offset for the PC frame when arriving from Intro (0 under reduced motion). */
  dropOffset(world: AgentWorld, fromIntro: boolean): number {
    if (!fromIntro || world.reducedMotion) return 0;
    const u = clamp((world.t - this.t0) / 0.55, 0, 1);
    return (1 - u) ** 3 * 260;
  }

  /** Reset positions for a fresh Welcome visit (mock openGate('welcome')). */
  enter(world: AgentWorld): void {
    this.entered = true;
    this.firstReduced = true;
    this.drag = null;
    this.t0 = world.t;
    world.press.t = 1;
    world.mates.forEach((m, i) => {
      m.away = false;
      m.e.t = 0; m.z = 0;
      calmFace(m);
      const pose = this.poses?.[i];
      if (!world.reducedMotion && pose) {
        m.x = pose.x; m.y = pose.y; m.vx = m.vy = 0;
        m.R.set(pose.radius); m.r.set(pose.ring); m.rv.fill(0);
        m.e.set(pose.expansion); m.e.t = 0;
      } else if (!world.reducedMotion) {
        m.x = world.W * (0.2 + 0.6 * ((i * 37) % 10) / 10);
        m.y = -90 - i * 74;
        m.vx = 0; m.vy = 240;
        m.R.set(46);
      }
    });
    this.poses = undefined;
  }

  leave(_world: AgentWorld): void {
    this.entered = false;
    this.drag = null;
  }

  private weights(world: AgentWorld): (m: Mate) => number {
    return (m) => m.members ? 1.05 : WELCOME_WEIGHTS[Math.max(0, world.mates.indexOf(m)) % WELCOME_WEIGHTS.length];
  }

  tick(dt: number, world: AgentWorld): void {
    if (!this.entered) this.enter(world);
    const region = this.resolveRegion();
    const L = world.mates.filter((m) => !m.away);
    for (const m of L) {
      m.awake = true;
      m.dozing = false;
      m.stuck = false;
      m.eyeUp.t = this.named ? 0.6 : 0.1;
      m.crewUp = this.named ? 0.22 : 0;
      m.eyeK.t = 1.05;
      m.look = null;
    }
    if (world.reducedMotion) {
      // One instant arrangement (non-overlapping, inside the region), then frozen frames.
      if (this.firstReduced) {
        jostle(L, region, 0, this.drag, { reducedMotion: true, reset: true, width: world.W, weightOf: this.weights(world) });
        this.firstReduced = false;
      } else {
        jostle(L, region, dt, this.drag, { reducedMotion: true, weightOf: this.weights(world) });
      }
      world.press.set(1);
      return;
    }
    if (world.t - this.t0 < 1.5) {
      for (const m of L) if (m.y < 0) m.vy += 1500 * dt;
    }
    jostle(L, region, dt, this.drag, { weightOf: this.weights(world) });
    world.press.t = 1;
  }

  /** Pointer down on a body: poke and smile, starting a drag. */
  dragStart(world: AgentWorld, x: number, y: number, target?: Mate | null): HeldMate | null {
    const m = target === undefined ? hitTest(world.mates.filter((q) => !q.away), x, y) : target;
    if (!m || m.away) return null;
    if (world.reducedMotion) {
      // Static: no deformation or dragging, but tapping still shows a calm smile.
      m.smile(1.1);
      return null;
    }
    m.poke(Math.atan2(y - m.y, x - m.x), 460);
    m.smile(1.1);
    const held: HeldMate = { m, x, y, sx: x, sy: y, moved: false };
    this.drag = held;
    return held;
  }

  dragMove(x: number, y: number): HeldMate | null {
    const d = this.drag;
    if (!d) return null;
    d.x = x; d.y = y;
    if (!d.moved && Math.hypot(x - d.sx, y - d.sy) > 9) d.moved = true;
    return d;
  }

  dragEnd(cancelled = false): { m: Mate; tapped: boolean } | null {
    const d = this.drag;
    if (!d) return null;
    if (d.moved && !cancelled) {
      d.m.boing(140);
      if (d.m.state !== 'sleep') d.m.smile(0.8);
    }
    this.drag = null;
    return { m: d.m, tapped: !d.moved && !cancelled };
  }
}

/** Same heap and drag physics as Welcome. Stagger name reveals in drop order. */
export class ReadyScene extends WelcomeScene {
  protected readonly named = true;
  private dropAt = new Map<string, number>();

  enter(world: AgentWorld): void {
    super.enter(world);
    this.dropAt.clear();
    world.mates.forEach((m, i) => this.dropAt.set(m.id, this.t0 + i * 0.13));
  }

  dropStartOf(id: string): number {
    return this.dropAt.get(id) ?? this.t0;
  }

  activity(world: AgentWorld) {
    if (world.t - this.t0 < (this.dropAt.size - 1) * 0.13 + 1.25) return 'active' as const;
    return super.activity(world);
  }
}

export type SignInLookMode = 'input' | 'scan' | null;

export interface SignInSceneCue {
  dozing: boolean;
  lookMode: SignInLookMode;
  worry: boolean;
  wide: number;
  eyeUp: number;
  eyeK: number;
}

/** SignIn: one face peeks from behind the paper slab; the rest wait off screen. */
export class SignInScene implements WorldScene {
  private slabTop = 222;
  private lookPoint: Point | null = null;
  private smileUntil = -Infinity;
  private pendingSmile = 0;
  cue: SignInSceneCue = { dozing: false, lookMode: null, worry: false, wide: 0, eyeUp: 0.3, eyeK: 1 };

  setSlabTop(y: number): this { this.slabTop = y; return this; }
  setLookPoint(point: Point | null): this { this.lookPoint = point; return this; }
  setCue(cue: Partial<SignInSceneCue>): this { this.cue = { ...this.cue, ...cue }; return this; }
  /** One-shot happy eyes for a URL check or completed sign-in. */
  smile(sec = 1.2): this { this.pendingSmile = sec; return this; }

  tick(dt: number, world: AgentWorld): void {
    if (this.pendingSmile > 0) {
      this.smileUntil = Math.max(this.smileUntil, world.t + this.pendingSmile);
      this.pendingSmile = 0;
    }
    const lead = gateLead(world.mates, LEAD_FACE_ID);
    const y = this.slabTop;
    for (const q of world.mates) {
      if (q === lead) continue;
      q.e.t = 0; q.z = 0; q.dozing = false; q.awake = true; q.stuck = false; q.look = null; q.happyUntil = 0;
      toward(q, q.x < world.W / 2 ? -100 : world.W + 100, clamp(q.y, 120, world.H - 60), 40, dt, 40, 12);
    }
    if (!lead) return;
    const c = this.cue;
    lead.away = false;
    lead.e.t = 0; lead.z = 9;
    lead.eyeUp.t = c.eyeUp; lead.eyeK.t = c.eyeK; lead.wide.t = c.wide;
    lead.dozing = c.dozing;
    lead.awake = !c.dozing;
    lead.stuck = c.worry;
    // A hidden field or an error takes precedence over an in-flight success smile.
    if (c.dozing || c.worry) {
      this.smileUntil = -Infinity;
      lead.happyUntil = 0;
    } else if (world.t < this.smileUntil) lead.happyUntil = this.smileUntil;
    if (c.dozing) sleepNow(lead);
    else if (c.lookMode === 'input' && this.lookPoint) lead.look = this.lookPoint;
    else if (c.lookMode === 'scan') lead.look = { x: world.W / 2 + Math.sin(world.t * 2.6) * 140, y: y + 80 };
    else lead.look = null;
    toward(lead, world.W / 2, y - 62, 82, dt, 130, 15);
  }
}

/** SetupGuide: the 青磁 helper face sits at the top-right of the page header. */
export class GuideScene implements WorldScene {
  private slabTop = 222;
  private lookPoint: Point | null = null;
  private worry = false;
  targetId = GUIDE_FACE_ID;

  setSlabTop(y: number): this { this.slabTop = y; return this; }
  setLookPoint(point: Point | null): this { this.lookPoint = point; return this; }
  setWorry(on: boolean): this { this.worry = on; return this; }

  tick(_dt: number, world: AgentWorld): void {
    const lead = gateLead(world.mates, this.targetId);
    for (const q of world.mates) {
      if (q === lead) continue;
      q.e.t = 0; q.z = 0; q.dozing = false; q.awake = true; q.stuck = false; q.look = null; q.happyUntil = 0;
      toward(q, q.x < world.W / 2 ? -110 : world.W + 110, clamp(q.y, 120, world.H - 60), 36, _dt, 60, 14);
    }
    if (!lead) return;
    lead.away = false;
    lead.e.t = 0; lead.z = 9;
    toward(lead, world.W - 52, this.slabTop - 13, 42, _dt, 170, 19);
    lead.eyeUp.t = 1; lead.eyeK.t = 1;
    lead.awake = true; lead.dozing = false; lead.stuck = this.worry; lead.look = this.lookPoint;
  }
}

/** AppLock: one large face filling the screen; asleep while locked, happy for the short unlock celebration. */
export class LockGateScene implements WorldScene {
  private unlocked = false;
  private celebrate = false;
  private targetId: string | null = null;
  private lockedAgain = false;

  enter(world: AgentWorld, unlocked = false): void {
    this.unlocked = unlocked;
    this.lockedAgain = !unlocked;
    this.targetId = gateLead(world.mates, LEAD_FACE_ID)?.id ?? null;
    const lead = this.lead(world);
    const y = world.H * 0.42;
    world.press.set(0);
    for (const m of world.mates) {
      // A chat can still be fully expanded when Android enters the lock window.
      m.e.set(0); m.mouth.set(0); m.z = 0; m.look = null; m.stuck = false; m.vx = 0; m.vy = 0;
      if (m !== lead) {
        m.R.t = 0; m.R.set(0); m.r.fill(0);
        m.dozing = true; m.awake = false; m.happyUntil = 0;
      }
    }
    if (lead) {
      // Reset interpolated tint and contour too: an editor draft must never reach the lock window.
      lead.snap();
      lead.away = false;
      lead.x = world.W / 2; lead.y = y;
      lead.R.set(120); lead.r.fill(120); lead.R.t = 120;
      if (unlocked) {
        lead.dozing = false; lead.awake = true; lead.wide.t = 1; this.celebrate = true;
      } else {
        sleepNow(lead);
      }
    }
  }

  leave(world: AgentWorld): void {
    for (const m of world.mates) {
      m.e.t = 0; m.z = 0;
      m.R.set(24); m.r.fill(24); m.R.t = 24;
      m.dozing = false; m.awake = true; m.stuck = false; m.look = null; m.wide.t = 0;
      m.happyUntil = 0;
      m.happy.t = 0; m.happy.snap();
      m.sleep.t = 0; m.sleep.snap();
      m.wide.t = 0; m.wide.snap();
    }
  }

  setUnlocked(on: boolean): this {
    if (on === this.unlocked) return this;
    this.unlocked = on;
    if (on) this.celebrate = true;
    else {
      this.celebrate = false;
      this.lockedAgain = true;
    }
    return this;
  }

  private lead(world: AgentWorld): Mate | undefined {
    const matches = this.targetId
      ? world.mates.find((m) => m.id === this.targetId && !m.away)
      : undefined;
    return matches ?? gateLead(world.mates, LEAD_FACE_ID);
  }

  tick(_dt: number, world: AgentWorld): void {
    const lead = this.lead(world);
    if (!lead) return;
    if (this.targetId == null) this.targetId = lead.id;
    const y = world.H * 0.42;
    for (const m of world.mates) {
      if (m === lead) continue;
      m.e.t = 0; m.z = 0; m.happyUntil = 0; m.look = null; m.stuck = false;
      m.dozing = true; m.awake = false;
      m.R.t = 0;
      m.vx = 0; m.vy = 0;
    }
    lead.away = false;
    lead.e.t = 0; lead.z = 9;
    toward(lead, world.W / 2, y, 120, _dt, 130, 18);
    lead.eyeUp.t = 0; lead.eyeK.t = 1; lead.crewUp = 0; lead.rot.t = 0;
    if (this.unlocked) {
      if (this.lockedAgain) {
        // Re-locked before/without a fresh tick: clear the previous celebration immediately.
        this.lockedAgain = false;
      }
      lead.dozing = false; lead.awake = true; lead.stuck = false; lead.look = null;
      lead.wide.t = 1;
      if (this.celebrate) {
        this.celebrate = false;
        lead.smile(1.6);
      }
    } else {
      // Asleep — clear any leftover smile immediately, even if it was just set above.
      if (this.lockedAgain || !lead.dozing || lead.happyUntil > world.t) {
        this.lockedAgain = false;
        sleepNow(lead);
      }
      lead.dozing = true; lead.awake = false; lead.stuck = false; lead.look = null;
      lead.wide.t = 0;
    }
  }
}

export type OfflinePhase = 'down' | 'trying' | 'back' | 'auth';

/** Offline: faces line the bottom edge; asleep offline, watching upward while reconnecting, happy when back. */
export class OfflineScene implements WorldScene {
  phase: OfflinePhase = 'down';
  private lastPhase: OfflinePhase | null = null;

  setPhase(phase: OfflinePhase): this {
    this.phase = phase;
    return this;
  }

  tick(dt: number, world: AgentWorld): void {
    const L = world.mates.filter((m) => !m.away);
    const n = L.length;
    const y = world.H - 8;
    const phase = this.phase;
    const firstBack = phase === 'back' && this.lastPhase !== 'back';
    L.forEach((m, i) => {
      const R = n > 9 ? 34 : 40 + (i % 3) * 6;
      const x = 34 + (world.W - 68) * (n > 1 ? i / (n - 1) : 0.5);
      toward(m, x, y - R * 0.55 - (i % 2) * 12, R, dt, 90, 13);
      m.e.t = 0; m.z = 0;
      m.eyeUp.t = 0.4; m.eyeK.t = 1;
      m.crewUp = 0;
      const sleeping = phase === 'down' || phase === 'auth';
      m.dozing = sleeping;
      m.awake = !sleeping;
      m.stuck = false;
      m.look = phase === 'trying' ? { x: world.W / 2 + Math.sin(world.t * 2.4) * 160, y: 60 } : null;
      if (sleeping) {
        m.happyUntil = 0;
        m.wide.t = 0;
      } else if (phase === 'trying') {
        m.happyUntil = 0;
        m.wide.t = 0.4;
      } else if (phase === 'back') {
        m.wide.t = 0;
        if (firstBack) m.smile(1.6);
      }
    });
    this.lastPhase = phase;
  }
}
