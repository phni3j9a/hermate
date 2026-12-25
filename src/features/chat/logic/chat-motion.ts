// Pure motion logic for the conversation screen (#247): the 720 ms approval hold, answer gating, the paper
// cards' eat / toss choreography and the Mate's gaze helpers. No React Native imports so
// `bun poc/test-chat-motion.ts` can drive them directly.
import type { Point } from '../../agent-world/types';
import { APPROVAL_HOLD_MS, approvalChoiceAllowed, type ApprovalScope } from './conversation-content';

/** Release decays the hold at the mock's 1/260 ms rate; re-pressing resumes from whatever is left. */
export const HOLD_RELEASE_MS = 260;
/** A delayed JS frame may only ever credit this much hold time (mock `Math.min(40, now - t0)`). */
export const HOLD_MAX_FRAME_MS = 40;

export const EAT_MS = 760;
export const EAT_MOUTH_OPEN_MS = 160;
export const CARD_SHRINK_MS = 260;
export const TOSS_MS = 520;
export type { Point } from '../../agent-world/types';
export interface Rect extends Point { width: number; height: number; }

export type HoldStep = 'idle' | 'active' | 'complete';

/**
 * Hold-to-allow progress (0..1). Pressing adds dt/720, releasing subtracts dt/260, and each pressed frame clamps dt to
 * 40 ms so a stalled JS thread can never finish a hold on its own. Completion fires exactly once until reset().
 */
export class ApprovalHold {
  value = 0;
  pressed = false;
  done = false;

  get running(): boolean {
    return this.pressed || this.value > 0;
  }

  press(): boolean {
    if (this.done) return false;
    this.pressed = true;
    return true;
  }

  /** Finger lifted: keep the current value and let step() decay it (re-press resumes from what remains). */
  release(): void {
    this.pressed = false;
  }

  /** Cancel everything (replacement, scope change, AppState, failure, unmount). */
  reset(): void {
    this.value = 0;
    this.pressed = false;
    this.done = false;
  }

  step(elapsedMs: number): HoldStep {
    if (this.done) return 'idle';
    const dt = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
    if (!this.pressed && this.value <= 0) return 'idle';
    const next = this.value + (this.pressed ? Math.min(dt, HOLD_MAX_FRAME_MS) / APPROVAL_HOLD_MS : -dt / HOLD_RELEASE_MS);
    if (next >= 1) {
      this.value = 1;
      this.done = true;
      this.pressed = false;
      return 'complete';
    }
    this.value = Math.max(0, next);
    return this.running ? 'active' : 'idle';
  }
}

/** The hold may only complete for the scope the press started with, still offered, and unchanged since. */
export function holdCompletionAllowed(
  pressedScope: ApprovalScope | undefined,
  currentScope: ApprovalScope | undefined,
  choices: readonly string[] | null | undefined,
): pressedScope is ApprovalScope {
  return !!pressedScope && pressedScope === currentScope && approvalChoiceAllowed(choices, pressedScope);
}

/** One-answer gate: blocks double submits and invalidates in-flight work when the card is replaced (same id too). */
export class AnswerGate {
  private locked = false;
  private token = 0;

  get isLocked(): boolean {
    return this.locked;
  }

  begin(): number | null {
    if (this.locked) return null;
    this.locked = true;
    return ++this.token;
  }

  /** Card replacement / unmount: drop the lock and make every older token stale. */
  reset(): void {
    this.locked = false;
    this.token++;
  }

  current(token: number): boolean {
    return this.locked && token === this.token;
  }

  /** A sent answer keeps the lock (the card is going away); a failed one unlocks for a retry. */
  settle(token: number, sent: boolean): 'kept' | 'unlocked' | 'stale' {
    if (!this.current(token)) return 'stale';
    if (sent) return 'kept';
    this.locked = false;
    return 'unlocked';
  }
}

// Easing is applied once by the UI thread; these are the mock's keyframes on that timeline.
export function eatMotionAt(t: number, rect: Rect, mouth: Point) {
  'worklet';
  const dx = mouth.x - rect.x - rect.width / 2;
  const dy = mouth.y - rect.y - rect.height / 2;
  if (t <= 0.22) {
    const p = t / 0.22;
    return { x: 0, y: 16 * p, scale: 1 - 0.03 * p, rotate: 0, opacity: 1 };
  }
  if (t <= 0.72) {
    const p = (t - 0.22) / 0.5;
    return { x: dx * 0.8 * p, y: 16 + (dy * 0.72 - 16) * p, scale: 0.97 - 0.55 * p, rotate: -5 * p, opacity: 1 };
  }
  const p = (t - 0.72) / 0.28;
  return { x: dx * (0.8 + 0.2 * p), y: dy * t, scale: 0.42 - 0.37 * p, rotate: -5 + 8 * p, opacity: 1 };
}

export function tossMotionAt(t: number, rect: Rect) {
  'worklet';
  if (t <= 0.25) return { x: 160 * t, y: -56 * t, scale: 1, rotate: 16 * t, opacity: 1 };
  const p = (t - 0.25) / 0.75;
  const exit = Math.max(1.2 * rect.width, rect.x + rect.width + 0.21 * rect.height);
  return { x: 40 - (40 + exit) * p, y: -14 + 74 * p, scale: 1, rotate: 4 - 28 * p, opacity: 1 - 0.8 * p };
}

/** Mate gaze near the newest streamed reply line (mock speak()): bottom of the text, scanning across the width. */
export function replyGazePoint(textLength: number, bottomY: number, worldWidth: number): Point {
  const w = Number.isFinite(worldWidth) && worldWidth > 80 ? worldWidth : 390;
  const span = w - 80;
  const chars = Math.max(0, Math.floor(Number.isFinite(textLength) ? textLength : 0));
  return { x: 40 + ((chars * 17) % span), y: bottomY };
}
