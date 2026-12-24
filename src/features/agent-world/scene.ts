// Team screen scene: initial settlement, jostle, labels, looks and drag handling.
// Implements WorldScene so AgentWorld.frame(dt) drives it; drawing stays in the host.
import { headline as headlineText } from './headline';
import { labelLayout, type LabelLayout } from './labels';
import { hitTest, jostle, type HeldMate } from './jostle';
import type { AgentWorld } from './world';
import type { Mate } from './mate';
import type { Point, Region } from './types';

export interface TeamSceneOptions {
  region: Region | (() => Region);
  asking?: boolean;
  picked?: Mate | null;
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
  regionSource: Region | (() => Region);
  asking = false;
  picked: Mate | null = null;
  drag: HeldMate | null = null;
  private ready = false;
  private wasStill = false;
  private count = -1;
  private regionSig = '';
  private layouts = new WeakMap<Mate, LabelLayout>();

  constructor(options: TeamSceneOptions) {
    this.regionSource = options.region;
    this.asking = options.asking ?? false;
    this.picked = options.picked ?? null;
  }

  /** Resolved region for the current frame. */
  region(): Region {
    return typeof this.regionSource === 'function' ? this.regionSource() : this.regionSource;
  }

  labelFor(m: Mate): LabelLayout | undefined {
    return this.layouts.get(m);
  }

  headline(world: AgentWorld): string {
    return headlineText({ mates: world.mates, view: world.view, asking: this.asking, pick: this.picked });
  }

  tick(dt: number, world: AgentWorld): void {
    const region = this.region();
    const shown = world.mates.filter((m) => !m.away);
    const { asking, picked } = this;
    const still = world.reducedMotion;
    const sig = `${region.x0},${region.y0},${region.x1},${region.y1}`;
    const first = !this.ready, resized = !first && sig !== this.regionSig;
    const countChanged = !first && !resized && shown.length !== this.count;
    let settle = false;

    if (first || resized || countChanged) {
      // Initial paint, region changes and agent add/remove converge in one jostle call.
      const reset = first || (countChanged && this.count <= 0);
      jostle(shown, region, 0, null, { asking, picked, reducedMotion: true, reset, width: world.W });
      this.ready = true;
      this.regionSig = sig;
      this.count = shown.length;
      settle = true;
    } else if (still) {
      if (jostle(shown, region, dt, this.drag, { asking, picked, reducedMotion: true })) settle = true;
    } else {
      jostle(shown, region, dt, this.drag, { asking, picked });
    }

    if (still) world.press.set(1);
    else world.press.t = 1;

    const view = world.view, drag = this.drag;
    for (const m of shown) {
      let look: Point | null = null;
      if (asking) look = { x: world.W * 0.4, y: world.H - 40 };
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

    const many = shown.length > 9;
    for (const m of shown) {
      const layout = labelLayout(m, { view, asking, picked, many });
      this.layouts.set(m, layout);
      m.eyeUp.t = layout.eyeUp;
      m.crewUp = layout.crewUp;
    }
    for (const m of world.mates) if (m.away) this.layouts.delete(m);
    this.wasStill = still;
  }

  /** pointerdown: hit the nearest body and start a drag (pokes it). */
  dragStart(world: AgentWorld, x: number, y: number): HeldMate | null {
    const m = hitTest(world.mates, x, y);
    if (!m) return null;
    const d: HeldMate = { m, x, y, sx: x, sy: y, moved: false };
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
