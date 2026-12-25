// Numeric helpers and state weights shared by the agent-world modules.
import type { MateState } from './types';

export const MAX_FRAME_STEP = 0.034;
export const TAU = Math.PI * 2;
export const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const ease = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

const STATE_WEIGHT: Record<MateState, number> = {
  wait: 1.62, news: 1.2, work: 1.14, idle: 0.9, sleep: 0.8,
};

/** home.js weight(): state weight, group idle 1.02, and 1.7/.84 while asking. */
export function weight(
  m: { state: MateState; members?: readonly unknown[] },
  asking = false,
  picked?: unknown,
): number {
  if (asking) return m === picked ? 1.7 : 0.84;
  if (m.state === 'idle' && m.members) return 1.02;
  return STATE_WEIGHT[m.state] ?? STATE_WEIGHT.idle;
}
