// Shared pure-TS types for the shared agent canvas core (#224 Phase 3).
// No React Native / Skia imports: everything runs in Bun tests and any renderer.

/** A point in screen coordinates. */
export interface Point { x: number; y: number; }

/** RGB channels (0–255), mixed while theme/role colours change. */
export type RGB = [number, number, number];

/** Team-screen agent states. */
export type MateState = 'wait' | 'news' | 'work' | 'idle' | 'sleep';

/** Label size steps: big > mid > small. */
export type LabelTier = 'big' | 'mid' | 'small';

/** Screen states handled by the canvas. */
export type ViewState = 'ok' | 'loading' | 'error' | 'empty' | 'offline';

/** A layout region in screen coordinates. */
export interface Region { x0: number; y0: number; x1: number; y1: number; }

/** Shared face/eye overlay anchor when a body expands. */
export interface FaceAnchor { x: number; y: number; h: number; gap: number; }

/** Pointer with the world time of its last move. */
export interface Pointer extends Point { t: number; }

/** The small part of the world a Mate reads while updating. */
export interface MateWorld {
  scene?: { shrinkingCast?: boolean } | null;
  W: number; H: number; t: number;
  press: { x: number }; dark: { t: number };
  ptr: Pointer; face: FaceAnchor; reducedMotion: boolean;
}
