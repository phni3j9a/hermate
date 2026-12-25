// Team screen scene: initial settlement, jostle, labels, looks and drag handling.
// Implements WorldScene so AgentWorld.frame(dt) drives it; drawing stays in the host.
import { headline as headlineText } from './headline';
import { labelLayout, measureLabel, type LabelLayout } from './labels';
import { RING_POINTS } from './outline';
import { hitTest, jostle, toward, type HeldMate } from './jostle';
import type { AgentWorld } from './world';
import type { Mate } from './mate';
import type { Point, Region, ViewState } from './types';
import type { FeedLookSource } from './team-feed';

export interface TeamSceneOptions {
  region: Region | (() => Region);
  asking?: boolean;
  picked?: Mate | null;
}

/** A list-row centre in the same coordinates as the Team view (mock home.rows). */
export interface RowTarget { x: number; y: number; radius?: number; }
export type RowTargets = ReadonlyMap<string, RowTarget>;

/** Skip the 96-point label scan while a mate's label inputs stay within a sub-pixel band. */
const LABEL_GEOM_EPS = 0.08;
const LABEL_SAMPLE_STRIDE = 6;

interface LabelOptionsSnapshot {
  view: ViewState; asking: boolean; picked: Mate | null; many: boolean; flying: boolean; dragging: boolean;
}

interface LabelMemo {
  layout: LabelLayout;
  name: string; role: string; state: Mate['state']; doing: string | null | undefined; line: string;
  members: boolean; dragging: boolean;
  view: ViewState; asking: boolean; hasPicked: boolean; picked: boolean; many: boolean; flying: boolean;
  x: number; y: number; ox: number; oy: number; vis: number; R: number;
  e: boolean; mouth: boolean; small: boolean;
  r18: number; r24: number; r30: number;
  points: Float32Array;
}

function labelMemoOf(m: Mate, layout: LabelLayout, opts: LabelOptionsSnapshot,
  points: Float32Array = new Float32Array(2 * RING_POINTS / LABEL_SAMPLE_STRIDE)): LabelMemo {
  for (let i = 0, k = 0; i < RING_POINTS; i += LABEL_SAMPLE_STRIDE) {
    points[k++] = m.px[i]; points[k++] = m.py[i];
  }
  return {
    layout, name: m.name, role: m.role, state: m.state, doing: m.doing, line: m.line,
    members: !!m.members, dragging: opts.dragging,
    view: opts.view, asking: opts.asking, hasPicked: !!opts.picked, picked: opts.picked === m,
    many: opts.many, flying: opts.flying,
    x: m.x, y: m.y, ox: m.ox, oy: m.oy, vis: m.vis, R: m.R.x,
    e: m.e.x > 0.06, mouth: m.mouth.x > 0.1, small: m.vis < 26,
    r18: m.r[18]!, r24: m.r[24]!, r30: m.r[30]!, points,
  };
}

function labelMemoChanged(memo: LabelMemo, m: Mate, opts: LabelOptionsSnapshot): boolean {
  if (memo.name !== m.name || memo.role !== m.role || memo.state !== m.state
    || memo.doing !== m.doing || memo.line !== m.line || memo.members !== !!m.members || memo.dragging !== opts.dragging
    || memo.view !== opts.view || memo.asking !== opts.asking || memo.hasPicked !== !!opts.picked
    || memo.picked !== (opts.picked === m) || memo.many !== opts.many || memo.flying !== opts.flying
    || memo.e !== (m.e.x > 0.06) || memo.mouth !== (m.mouth.x > 0.1) || memo.small !== (m.vis < 26)) return true;
  if (Math.abs(m.x - memo.x) >= LABEL_GEOM_EPS || Math.abs(m.y - memo.y) >= LABEL_GEOM_EPS
    || Math.abs(m.ox - memo.ox) >= LABEL_GEOM_EPS || Math.abs(m.oy - memo.oy) >= LABEL_GEOM_EPS
    || Math.abs(m.vis - memo.vis) >= LABEL_GEOM_EPS || Math.abs(m.R.x - memo.R) >= LABEL_GEOM_EPS
    || Math.abs(m.r[18]! - memo.r18) >= LABEL_GEOM_EPS || Math.abs(m.r[24]! - memo.r24) >= LABEL_GEOM_EPS
    || Math.abs(m.r[30]! - memo.r30) >= LABEL_GEOM_EPS) return true;
  for (let i = 0, k = 0; i < RING_POINTS; i += LABEL_SAMPLE_STRIDE) {
    if (Math.abs(m.px[i] - memo.points[k++]) >= LABEL_GEOM_EPS || Math.abs(m.py[i] - memo.points[k++]) >= LABEL_GEOM_EPS) return true;
  }
  return false;
}

/**
 * Pure Team-screen scene helper.
 *   const scene = new TeamScene({ region });
 *   world.setScene(scene);
 *   // each frame: world.frame(dt); draw mates + scene.labelFor(m)
 *   // pointer: scene.dragStart(world, x, y) → scene.dragMove(x, y) → scene.dragEnd()
 * The first tick settles bodies with the same jostle() used by reduced motion.
 */
export class TeamScene {
  readonly heap = true;
  readonly idleFps = 60;
  regionSource: Region | (() => Region);
  asking = false;
  picked: Mate | null = null;
  drag: HeldMate | null = null;
  /** When set, bodies walk to the list rows instead of jostling in the team region. */
  rows: RowTargets | null = null;
  rowsSettled = true;
  /** Ask feed flight: the target Mate watches the flying pill instead of the Ask dock. */
  feedLook: FeedLookSource | null = null;
  private ready = false;
  private wasStill = false;
  private count = -1;
  private regionSig = '';
  private labelMemos = new WeakMap<Mate, LabelMemo>();

  activity() {
    if (this.drag || this.feedLook?.current || (this.rows && !this.rowsSettled)) return 'active' as const;
  }

  constructor(options: TeamSceneOptions) {
    this.regionSource = options.region;
    this.asking = options.asking ?? false;
    this.picked = options.picked ?? null;
  }

  /** Resolved region for the current frame (null while the list rows scene is active). */
  region(): Region | null {
    if (this.rows) return null;
    return typeof this.regionSource === 'function' ? this.regionSource() : this.regionSource;
  }

  /** Switch between the all-view and list-row handoff (null resumes the all-view). */
  setRows(targets: RowTargets | null): void {
    this.rows = targets;
    this.rowsSettled = targets == null;
  }

  /** The host may stop its rAF once the row handoff has settled. */
  resting(_world: AgentWorld): boolean {
    return this.rows != null && this.rowsSettled;
  }

  private sourceRegion(): Region {
    return typeof this.regionSource === 'function' ? this.regionSource() : this.regionSource;
  }

  private tickRows(dt: number, world: AgentWorld): void {
    const still = world.reducedMotion;
    if (still) world.press.set(0); else world.press.t = 0;
    let settled = true;
    for (const m of world.mates) {
      const target = m.away ? undefined : this.rows?.get(m.id);
      if (!target) {
        m.R.t = 0;
        m.vx *= 0.8; m.vy *= 0.8;
        if (!still && m.R.x > 3) settled = false;
        continue;
      }
      const R = target.radius ?? 24;
      toward(m, target.x, target.y, R, dt, 320, 32);
      m.eyeUp.t = 0.1; m.crewUp = 0; m.eyeK.t = 1.15; m.wide.t = 0; m.look = null;
      if (still) {
        m.x = target.x; m.y = target.y; m.vx = m.vy = 0;
        m.R.set(R);
      } else if (
        Math.abs(m.x - target.x) > 0.5 || Math.abs(m.y - target.y) > 0.5 ||
        Math.hypot(m.vx, m.vy) > 1.2 || Math.abs(m.R.x - R) > 0.4 || Math.abs(m.R.t - R) > 0.01
      ) settled = false;
    }
    this.rowsSettled = settled;
    this.wasStill = still;
  }

  labelFor(m: Mate): LabelLayout | undefined {
    return this.labelMemos.get(m)?.layout;
  }

  headline(world: AgentWorld): string {
    return headlineText({ mates: world.mates, view: world.view, asking: this.asking, pick: this.picked });
  }

  tick(dt: number, world: AgentWorld): void {
    const shown = world.mates.filter((m) => !m.away);
    for (const m of world.mates) if (m.away) { m.R.t = 0; m.vx *= 0.8; m.vy *= 0.8; }
    if (this.rows) {
      if (!this.ready) {
        const r = this.sourceRegion();
        this.ready = true;
        this.regionSig = `${r.x0},${r.y0},${r.x1},${r.y1}`;
        this.count = shown.length;
      }
      this.tickRows(dt, world);
      return;
    }

    const region = this.sourceRegion();
    const { asking, picked } = this;
    const still = world.reducedMotion;
    const sig = `${region.x0},${region.y0},${region.x1},${region.y1}`;
    const first = !this.ready, resized = !first && sig !== this.regionSig;
    const countChanged = !first && !resized && shown.length !== this.count;
    let settle = false;

    if (first || resized || countChanged) {
      // A newly mounted Team can inherit a live cast from Today, Board or a deep link.
      const arriving = !still && world.t > dt && shown.some(m => m.R.x > 4 || m.e.x > 0.01);
      const reset = !arriving && (first || (countChanged && this.count <= 0));
      settle = !arriving;
      jostle(shown, region, dt, null, { asking, picked, reducedMotion: settle, reset, width: world.W });
      this.ready = true;
      this.regionSig = sig;
      this.count = shown.length;
    } else if (still) {
      if (jostle(shown, region, dt, this.drag, { asking, picked, reducedMotion: true })) settle = true;
    } else {
      jostle(shown, region, dt, this.drag, { asking, picked });
    }

    if (still) world.press.set(1);
    else world.press.t = 1;

    const view = world.view, drag = this.drag;
    const flying = asking ? this.feedLook?.current ?? null : null;
    for (const m of shown) {
      let look: Point | null = null;
      if (asking && flying?.id === m.id) look = { x: flying.x, y: flying.y };
      else if (asking) look = { x: world.W * 0.4, y: world.H - 40 };
      else if (drag?.moved && drag.m !== m) look = { x: drag.x, y: drag.y };
      else if (view === 'loading') {
        look = { x: world.W / 2 + (still ? 0 : Math.sin(world.t * 2.2) * 200), y: region.y0 };
      }
      m.look = look;
      m.wide.t = asking && picked === m ? 1 : drag?.m === m ? 0.8 : 0;
    }

    // First paint, region changes, reduced drags/state changes and normal→reduced
    // transitions update poses once before labels so spanAt/floor is already final.
    if (settle || (still && !this.wasStill)) {
      world.contacts(region);
      for (const m of shown) m.update(0, world.t, world, true);
    }

    // A running spring starts from the last measured pose. Still frames must
    // also handle a new pose immediately: there may be no subsequent tick.
    const many = shown.length > 9, dragging = !!drag;
    for (const m of shown) {
      const memo = this.labelMemos.get(m);
      const pose = !memo || settle || (still && labelMemoChanged(memo, m, { view, asking, picked, many, dragging, flying: flying?.id === m.id }))
        ? measureLabel(m, { view, asking, picked, many, dragging, previous: memo?.layout })
        : memo.layout;
      m.eyeUp.t = pose.eyeUp;
      m.crewUp = pose.crewUp;
    }
    this.wasStill = still;
  }

  afterUpdate(world: AgentWorld): void {
    if (this.rows) return;
    const { asking, picked } = this;
    const flying = asking ? this.feedLook?.current?.id : undefined;
    const opts = { view: world.view, asking, picked, many: this.count > 9, dragging: !!this.drag, flying: false };
    for (const m of world.mates) {
      if (m.away) { this.labelMemos.delete(m); continue; }
      opts.flying = flying === m.id;
      const memo = this.labelMemos.get(m);
      if (memo && !labelMemoChanged(memo, m, opts)) continue;
      const layout = labelLayout(m, { ...opts, previous: memo?.layout });
      if (opts.flying) layout.opacity = 0;
      this.labelMemos.set(m, labelMemoOf(m, layout, opts, memo?.points));
    }
  }

  /** pointerdown: hit the nearest body (or an already hit label mate) and start a drag. */
  dragStart(world: AgentWorld, x: number, y: number, target?: Mate | null): HeldMate | null {
    const m = target === undefined ? hitTest(world.mates, x, y) : target;
    if (!m || m.away) return null;
    const d: HeldMate = { m, x, y, sx: x, sy: y, moved: false, offset: { dx: x - m.x, dy: y - m.y } };
    this.drag = d;
    m.poke(Math.atan2(y - m.y, x - m.x), 420);
    return d;
  }

  dragMove(x: number, y: number): HeldMate | null {
    const d = this.drag;
    if (!d) return null;
    d.x = x; d.y = y;
    if (!d.moved && Math.hypot(x - d.sx, y - d.sy) > 9) d.moved = true;
    return d;
  }

  /** pointerup / pointercancel: returns the tapped body on a tap, null otherwise. */
  dragEnd(cancelled = false): { m: Mate; tapped: boolean } | null {
    const d = this.drag;
    if (!d) return null;
    if (d.moved) {
      d.m.boing(140);
      if (d.m.state !== 'sleep') d.m.smile(0.8);
    }
    this.drag = null;
    return { m: d.m, tapped: !d.moved && !cancelled };
  }
}
