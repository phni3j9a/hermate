// Conversation background scene (#229 Phase 5a): the Agent selected on the Team screen expands to fill the
// conversation and its eyes move to the header anchor (mock chat.js openChat / chat.tick). Pure TS so tests can
// drive the shared world without Skia or React Native.
import { clamp } from './constants';
import type { AgentWorld, WorldScene } from './world';

export interface ChatComposerCue {
  focused?: boolean;
  dictating?: boolean;
  /** Current composer text length; the eyes glance along the typed line. */
  caret?: number;
}

/**
 * World scene for BotChat. While active it keeps the selected Mate expanded to `expansion` (the header swipe
 * pulls it back toward 0.3) and hides the others by shrinking their radius in place — they keep their Team x/y
 * so they can grow back where they were when the conversation closes. The selected Mate's eyes follow the
 * composer (typed line, dictation wave) and widen during dictation.
 */
export class ChatScene implements WorldScene {
  target: string | null = null;
  expansion = 1;
  cue: ChatComposerCue = {};
  private priorAway: Map<string, boolean> | null = null;
  private priorZ: Map<string, number> | null = null;
  private priorRT: Map<string, number> | null = null;

  /** Begin drawing the conversation for `id`, remembering the rest of the Team state to restore on leave. */
  enter(world: AgentWorld, id: string): void {
    if (this.priorAway && this.target !== id) this.leave(world);
    if (!this.priorAway) {
      this.priorAway = new Map(world.mates.map((m) => [m.id, m.away]));
      this.priorZ = new Map(world.mates.map((m) => [m.id, m.z]));
      this.priorRT = new Map(world.mates.map((m) => [m.id, m.R.t]));
    }
    this.target = id;
    this.expansion = 1;
    for (const m of world.mates) {
      if (m.id === id) {
        m.away = false; m.z = 9; m.e.t = 1; m.vx = 0; m.vy = 0;
      } else {
        m.e.t = 0; m.z = 0;
      }
    }
  }

  setExpansion(amount: number): this {
    this.expansion = clamp(amount, 0.3, 1);
    return this;
  }

  setCue(cue: ChatComposerCue): this {
    this.cue = { ...this.cue, ...cue };
    return this;
  }

  /** Put the Team world back the way it was before the conversation opened (positions and radii grow back). */
  leave(world: AgentWorld): void {
    if (this.priorAway) for (const m of world.mates) if (this.priorAway.has(m.id)) m.away = this.priorAway.get(m.id)!;
    if (this.priorZ) for (const m of world.mates) if (this.priorZ.has(m.id)) m.z = this.priorZ.get(m.id)!;
    if (this.priorRT) for (const m of world.mates) if (this.priorRT.has(m.id)) m.R.t = this.priorRT.get(m.id)!;
    const target = this.target ? world.mates.find((m) => m.id === this.target) : null;
    if (target) { target.e.t = 0; target.wide.t = 0; target.look = null; }
    for (const m of world.mates) m.e.t = 0;
    this.priorAway = null;
    this.priorZ = null;
    this.priorRT = null;
    this.target = null;
    this.expansion = 1;
    this.cue = {};
  }

  tick(_dt: number, world: AgentWorld): void {
    if (!this.target) return;
    const target = world.mates.find((m) => m.id === this.target);
    if (!target) return;
    for (const m of world.mates) {
      if (m === target) continue;
      m.z = 0; m.e.t = 0; m.R.t = 0; m.vx = 0; m.vy = 0;
    }
    target.away = false;
    target.z = 9;
    target.e.t = this.expansion;
    target.R.t = 24;
    const { focused, dictating, caret = 0 } = this.cue;
    if (dictating) {
      target.look = { x: world.W / 2 + Math.sin(world.t * 3) * 40, y: world.H - 40 };
      target.wide.t = 0.9;
    } else if (focused) {
      target.look = { x: 80 + (Math.max(0, Math.floor(caret)) % 17) * 15, y: world.H - 44 };
      target.wide.t = 0.5;
    } else {
      target.look = null;
      target.wide.t = 0;
    }
  }
}
