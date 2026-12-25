// Conversation background scene (#229 Phase 5a): the Agent selected on the Team screen expands to fill the
// conversation and its eyes move to the header anchor (mock chat.js openChat / chat.tick). Pure TS so tests can
// drive the shared world without Skia or React Native.
import { clamp } from './constants';
import type { Point, Region } from './types';
import type { AgentWorld, WorldScene } from './world';

/** Only the returning face may escape the Team clip. Ease even a partially scrolled row back under it. */
export function returningClip(clip: Region, e: number, width: number, height: number): Region | undefined {
  if (e >= 0.08) return undefined;
  const inset = 1 - clamp(e / 0.08, 0, 1);
  return {
    x0: clip.x0 * inset, y0: clip.y0 * inset,
    x1: width - (width - clip.x1) * inset, y1: height - (height - clip.y1) * inset,
  };
}

// Advance only on publication: connection, composer, transcript, then auxiliary panels.
function chatStage(e: number): 1 | 2 | 3 | 4 {
  return e >= 0.95 ? 4 : e >= 0.8 ? 3 : e >= 0.55 ? 2 : 1;
}

export interface ChatComposerCue {
  focused?: boolean;
  dictating?: boolean;
  /** Current composer text length; the eyes glance along the typed line. */
  caret?: number;
  /** Approval hold progress 0..1 (mock askCard `v`); drives wide.t = hold * 1.4 in real time. */
  approvalHold?: number;
  /** Window point near the newest streamed reply text (mock speak `speakTo`). */
  reply?: Point | null;
  /** Window point of the pending approval paper card. */
  approval?: Point | null;
  /** Window point the Mate follows while eating a card (mock eat `speakTo`). */
  eat?: Point | null;
}

/** Boing amplitude when a 105 dp pull-down closes the conversation (mock closeChat `m.boing(200)`). */
export const CHAT_CLOSE_BOING = 200;

/**
 * World scene for BotChat. While active it keeps the selected Mate expanded to `expansion` (the header swipe
 * pulls it back toward 0.3) and hides the others by shrinking their radius in place — they keep their Team x/y
 * so they can grow back where they were when the conversation closes. The selected Mate's eyes follow the
 * streaming reply, the approval card, a touch (world.ptr), the composer line or dictation, and widen during
 * dictation / hold-to-allow / eating.
 */
export class ChatScene implements WorldScene {
  target: string | null = null;
  expansion = 1;
  cue: ChatComposerCue = {};
  cardsMoving = false;
  readonly shrinkingCast = true;

  /** Capture the recorded pose, not a newer simulation step when the UI queue finally drains. */
  captureStage(world: AgentWorld, stage: number, advance: (next: number) => void) {
    const id = this.target;
    if (!id || stage === 4) return;
    const next = chatStage(world.matesById.get(id)?.e.x ?? 0);
    if (next > stage) return () => { if (this.target === id) advance(next); };
  }

  activity(world: AgentWorld) {
    if (this.cardsMoving || this.cue.eat || this.expansion < 1 || this.cue.approvalHold) return 'active' as const;
    // The pointer cue changes after .5/1.4s even without another touch.
    if (this.cue.dictating || world.t - world.ptr.t <= 1.4) return 'idle' as const;
  }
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
        m.away = false; m.z = 9; m.e.t = 1;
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

  /** Header pull-down close: squash the body once and collapse it back to its Team size. */
  close(world: AgentWorld, amp = CHAT_CLOSE_BOING): void {
    const target = this.target ? world.mates.find((m) => m.id === this.target) : null;
    if (!target) return;
    target.boing(amp, world.reducedMotion);
    target.e.t = 0;
  }

  /** Put the Team world back the way it was before the conversation opened (positions and radii grow back). */
  leave(world: AgentWorld): void {
    if (this.priorAway) for (const m of world.mates) if (this.priorAway.has(m.id)) m.away = this.priorAway.get(m.id)!;
    if (this.priorZ) for (const m of world.mates) if (this.priorZ.has(m.id)) m.z = this.priorZ.get(m.id)!;
    if (this.priorRT) for (const m of world.mates) if (this.priorRT.has(m.id)) m.R.t = this.priorRT.get(m.id)!;
    const target = this.target ? world.mates.find((m) => m.id === this.target) : null;
    if (target) {
      target.e.t = 0;
      target.wide.t = 0;
      target.look = null;
      target.mouth.t = 0;
    }
    for (const m of world.mates) m.e.t = 0;
    this.priorAway = null;
    this.priorZ = null;
    this.priorRT = null;
    this.target = null;
    this.expansion = 1;
    this.cue = {};
    this.cardsMoving = false;
  }

  tick(dt: number, world: AgentWorld): void {
    if (!this.target) return;
    const target = world.mates.find((m) => m.id === this.target);
    if (!target) return;
    const drag = Math.exp(-14 * dt);
    for (const m of world.mates) {
      m.vx *= drag; m.vy *= drag;
      if (m === target) continue;
      m.z = 0; m.e.t = 0; m.R.t = 0;
    }
    target.away = false;
    target.z = 9;
    target.e.t = this.expansion;
    target.R.t = 24;

    const { focused, dictating, caret = 0, approvalHold, reply, approval, eat } = this.cue;
    const hold = clamp(Number.isFinite(approvalHold) ? approvalHold! : 0, 0, 1);
    const sincePtr = world.t - world.ptr.t;
    const ptrRecent = sincePtr <= 1.4;
    const eating = eat ?? null;

    // Gaze priority mirrors the mock: eating card → streamed reply → approval card → dictation → typing line
    // (only once the last touch is older than .5 s) → recent touch pointer.
    if (eating) {
      target.look = { x: eating.x, y: eating.y };
    } else if (reply) {
      target.look = { x: reply.x, y: reply.y };
    } else if (approval) {
      target.look = { x: approval.x, y: approval.y };
    } else if (dictating) {
      target.look = { x: world.W / 2 + Math.sin(world.t * 3) * 40, y: world.H - 40 };
    } else if (focused && sincePtr > 0.5) {
      target.look = { x: 80 + (Math.max(0, Math.floor(caret)) % 17) * 15, y: world.H - 44 };
    } else if (ptrRecent) {
      target.look = { x: world.ptr.x, y: world.ptr.y };
    } else {
      target.look = null;
    }

    if (eating) {
      target.wide.t = 1;
    } else if (hold > 0) {
      target.wide.t = hold * 1.4;
    } else if (dictating) {
      target.wide.t = 0.9;
    } else if (focused) {
      target.wide.t = 0.5;
    } else {
      target.wide.t = 0;
    }
  }
}
