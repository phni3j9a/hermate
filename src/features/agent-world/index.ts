// Pure TypeScript core for the shared Skia agent canvas (#224 Phase 3).
// No React Native / Skia imports: rendering and React hosting live in other modules.
export * from './types';
export { TAU, clamp, lerp, ease, weight } from './constants';
export { RING_POINTS, OUTLINE_POINTS, COS, SIN, SHAPES, SHAPE_NAMES, isShapeName, shapeOf, customRing } from './outline';
export type { ShapeName } from './outline';
export { Spring } from './spring';
export { Mate } from './mate';
export type { MateInit, Contact } from './mate';
export { jostle, toward, hitTest } from './jostle';
export type { HeldMate, JostleOptions } from './jostle';
export { LABEL_REPLY_TEXT, LABEL_NAME_SIZE, LABEL_LINE_SIZE, labelTiersFor, labelHeight, lineOf, selectLabelTier, spanAt, labelLayout } from './labels';
export type { LabelOptions, LabelLayout } from './labels';
export { headline } from './headline';
export type { HeadlineInput, HeadlineMate } from './headline';
export { AgentWorld } from './world';
export type { AgentWorldOptions, WorldScene } from './world';
export { TeamScene } from './scene';
export type { TeamSceneOptions, RowTarget, RowTargets } from './scene';
export { ChatScene } from './chat-scene';
export type { ChatComposerCue } from './chat-scene';
export {
  GATE_CAST, GUIDE_FACE_ID, GUIDE_FACE_LIGHT, LEAD_FACE_ID, LEAD_FACE_LIGHT, gateLead, hexOf, sleepNow,
  WelcomeScene, ReadyScene, SignInScene, GuideScene, LockGateScene, OfflineScene,
} from './gate-scenes';
export type { SignInLookMode, SignInSceneCue, WelcomeSceneOptions } from './gate-scenes';
export type { OfflinePhase } from './gate-scenes';
