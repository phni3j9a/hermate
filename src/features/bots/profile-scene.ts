// Profile scene for BotDetail (#249): the opened Agent sits just above its paper sheet while the
// other Agents walk off the left/right edges (design/mock/js/agent.js selfSc, engine.js toward).
// Pure TS so `poc/test-profile-scene.ts` can drive it without React Native or Skia.
import { clamp, lerp } from '../agent-world/constants';
import { toward } from '../agent-world/jostle';
import type { Mate } from '../agent-world/mate';
import type { Point, Region } from '../agent-world/types';
import type { AgentWorld, WorldScene } from '../agent-world/world';

/** Mock selfSc: the face centre sits 98 dp above the sheet, at radius 88. */
export const PROFILE_FACE_GAP = 98;
export const PROFILE_FACE_RADIUS = 88;
/** Mock selfSc: the others leave to x = -100 / W + 100 at radius 40. */
export const PROFILE_OTHER_RADIUS = 40;
export const PROFILE_OTHER_OFFSET = 100;
/** Mock selfSc: the face looks slightly up while thinking slowly. */
export const PROFILE_EYE_UP = 0.22;
export const PROFILE_CREW_UP = 0.1;
/** Mock selfSc: eyeK = lerp(1.05, .86, think / 4). */
export const PROFILE_EYE_K_MAX = 1.05;
export const PROFILE_EYE_K_MIN = 0.86;
export const PROFILE_THINK_MAX = 4;

/** The mock's eye openness for a thinking depth 0…4 (0 = オフ, 4 = 最大). */
export function profileEyeK(depth: number): number {
  const d = clamp(Number.isFinite(depth) ? depth : 0, 0, PROFILE_THINK_MAX);
  return lerp(PROFILE_EYE_K_MAX, PROFILE_EYE_K_MIN, d / PROFILE_THINK_MAX);
}

/** A slider level (one of the model's allowed levels) as the mock's 0…4 thinking depth. */
export function profileThinkDepth(level: string | null | undefined, allowed: readonly string[]): number {
  if (!allowed.length || level == null) return 2; // the default 中
  const i = allowed.indexOf(level);
  if (i < 0) return 2;
  if (allowed.length <= 1) return 2;
  return (i / (allowed.length - 1)) * PROFILE_THINK_MAX;
}

/** Where the face looks while an image prompt of `textLength` characters is typed (mock f-prompt). */
export function profilePromptLook(sheetTop: number, textLength: number): Point {
  const n = Math.max(0, Math.floor(textLength));
  return { x: 60 + ((n * 9) % 260), y: sheetTop + 160 };
}

export class ProfileScene implements WorldScene {
  targetId: string;
  preview?: Region;
  draft?: WorldScene['draft'];
  /** The paper sheet's top edge in window coordinates (its top - the face centre = 98). */
  sheetTop = 228;
  /** Mock think 0…4; drives eyeK in real time while the 思考の深さ slider moves. */
  depth = 2;
  /** Prompt gaze (mock f-prompt); null lets the shared pointer gaze take over. */
  lookPoint: Point | null = null;

  constructor(targetId: string, sheetTop = 228) {
    this.targetId = targetId;
    this.sheetTop = sheetTop;
  }

  setTargetId(id: string): this {
    if (id !== this.targetId) {
      this.targetId = id;
      this.lookPoint = null;
    }
    return this;
  }

  setSheetTop(y: number): this {
    if (Number.isFinite(y)) this.sheetTop = Math.max(0, y);
    return this;
  }

  setDepth(depth: number): this {
    this.depth = clamp(Number.isFinite(depth) ? depth : 0, 0, PROFILE_THINK_MAX);
    return this;
  }

  setLookPoint(point: Point | null): this {
    this.lookPoint = point;
    return this;
  }

  target(world: AgentWorld): Mate | undefined {
    return world.mates.find((m) => m.id === this.targetId);
  }

  /** Screen enter (mock show('self') reset): clear the previous scene's poses before the tick settles. */
  enter(world: AgentWorld): void {
    const target = this.target(world);
    for (const m of world.mates) {
      m.look = null;
      m.awake = false;
      m.wide.t = 0;
      m.mouth.t = 0;
      m.rot.t = 0;
      m.eyeUp.t = 1;
      m.eyeK.t = 1;
      m.stuck = false;
      m.e.t = 0;
      m.z = m === target ? 9 : 0;
    }
    if (target) {
      target.away = false;
      target.z = 9;
    }
  }

  tick(dt: number, world: AgentWorld): void {
    const target = this.target(world);
    const others = world.mates.filter((m) => m !== target);
    for (const q of others) {
      if (q.away) continue;
      q.e.t = 0;
      q.z = 0;
      const x = q.x < world.W / 2 ? -PROFILE_OTHER_OFFSET : world.W + PROFILE_OTHER_OFFSET;
      toward(q, x, q.y, PROFILE_OTHER_RADIUS, dt, 40, 12);
    }
    if (!target) return;
    target.away = false;
    target.e.t = 0;
    target.z = 9;
    const slot = this.preview;
    if (slot) {
      toward(target, (slot.x0 + slot.x1) / 2, (slot.y0 + slot.y1) / 2, (slot.x1 - slot.x0) * 0.4, dt, 120, 15);
    } else {
      toward(target, world.W / 2, this.sheetTop - PROFILE_FACE_GAP, PROFILE_FACE_RADIUS, dt, 120, 15);
    }
    target.eyeUp.t = PROFILE_EYE_UP;
    target.crewUp = PROFILE_CREW_UP;
    target.eyeK.t = profileEyeK(this.depth);
    // Static frames have no clock to expire a temporary expression.
    if (world.reducedMotion) target.happyUntil = 0;
    target.awake = true;
    target.dozing = false;
    target.stuck = false;
    target.wide.t = 0;
    target.mouth.t = 0;
    target.rot.t = 0;
    target.look = this.lookPoint;
  }

  /** Tap on the face: a soft push toward the finger and a short smile. */
  tap(world: AgentWorld, x: number, y: number): boolean {
    const m = this.target(world);
    if (!m) return false;
    const angle = Math.atan2(y - (m.y + m.oy), x - (m.x + m.ox));
    m.poke(angle, 240, world.reducedMotion);
    if (!world.reducedMotion) m.smile(0.9);
    return true;
  }

  /** Open/return reaction (name edit, SOUL.md, focus back): happy eyes and a gentle pop. */
  react(world: AgentWorld, sec = 1.2): boolean {
    const m = this.target(world);
    if (!m) return false;
    if (!world.reducedMotion) m.smile(sec);
    m.boing(160, world.reducedMotion);
    return true;
  }
}
