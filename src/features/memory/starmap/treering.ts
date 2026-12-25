// Pure tree-ring map model for the memory screen (#235). Concentric rings
// mark real ages (3か月前 = 90 days, 1か月前 = 30, 1週間前 = 7, 今日 = 0) with
// newer entries outward. Placement is deterministic: real timestamps map to
// ages, missing timestamps use a stable id-derived approximation, and entries
// sharing a time fan out by a deterministic golden-angle order. The playback
// scrubber below uses the same age ⇔ reveal mapping as the map.
import { parseMemoryNodeId, type MemoryNode } from '../memory-logic';
import { clamp, hash } from './geometry';
import type { Rect, StarmapGraph, StarmapNode, Viewport } from './types';

export const DAY_SECONDS = 86_400;
export const TREE_MAX_AGE_DAYS = 90;
/** Inner/outer world units match the canvas fit radius used by the memory map. */
// Match the mock's innermost labelled ring (80 days, ≈ 28% of the outer radius).
// Keep the full 90-day timeline and leave room for the face when tilted.
export const TREE_INNER_RADIUS = 94;
export const TREE_OUTER_RADIUS = 340;
/** Radius of a memory diamond in world units (before viewport zoom). */
export const TREE_MEMORY_DIAMOND_RADIUS = 18;
/** Radius of the centred Agent face in world units. */
export const TREE_FACE_RADIUS = 42;

export interface TreeRingSpec {
  key: string;
  ageDays: number;
  label: string;
}

/** Oldest → newest, so the outer ring is 今日. */
export const TREE_RINGS: readonly TreeRingSpec[] = [
  { key: '3m', ageDays: 90, label: '3か月前' },
  { key: '1m', ageDays: 30, label: '1か月前' },
  { key: '1w', ageDays: 7, label: '1週間前' },
  { key: 'today', ageDays: 0, label: '今日' },
];

const TAU = Math.PI * 2;
/** Golden angle: consecutive indices are spread evenly around a circle. */
export const TREE_GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** Real age in days from an epoch-seconds timestamp; null when missing/invalid. */
export function ageDaysForTimestamp(timestamp: unknown, nowSec: number): number | null {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || !Number.isFinite(nowSec)) {
    return null;
  }
  return Math.max(0, (nowSec - timestamp) / DAY_SECONDS);
}

/** Stable 0–90 day approximation for entries with no usable timestamp. */
export function approximateAgeDays(id: string): number {
  return (hash(`tree-age:${id}`) % 9000) / 100;
}

export function clampTreeAgeDays(ageDays: number): number {
  return clamp(Number.isFinite(ageDays) ? ageDays : TREE_MAX_AGE_DAYS, 0, TREE_MAX_AGE_DAYS);
}

/**
 * Age → world radius: newer outward on a square-root curve (the mock's
 * radius(days) = inner + (1 − sqrt(days / 90)) × (outer − inner)).
 */
export function treeRingRadius(
  ageDays: number,
  inner: number = TREE_INNER_RADIUS,
  outer: number = TREE_OUTER_RADIUS,
): number {
  const f = Math.sqrt(clampTreeAgeDays(ageDays) / TREE_MAX_AGE_DAYS);
  return outer - f * (outer - inner);
}

export interface TreeMapNode {
  id: string;
  kind: 'memory' | 'skill';
  memorySource: 'memory' | 'profile' | null;
  label: string;
  useCount: number;
  timestamp: number | null;
  timestampKnown: boolean;
  /** Ordinal file placement or missing timestamp. */
  approximate: boolean;
  /** Real age before clamping to the ring range (for labels). */
  rawAgeDays: number;
  /** Age clamped to 0–90 days, used for the radius and timeline visibility. */
  ageDays: number;
  radius: number;
  angle: number;
  elevation: number;
  x: number;
  y: number;
}

export interface TreeMapLayout {
  nodes: TreeMapNode[];
  byId: Map<string, TreeMapNode>;
}

// Hermes can only date the whole file: every chunk has the same mtime or
// mtime + its index in seconds. Anchor the newest at that date and use file
// order for the rest of the 90-day window. Never change timestamps on the wire.
export function estimatedFileAges(nodes: readonly (MemoryNode | StarmapNode)[], nowSec: number) {
  const ages = new Map<string, number>();
  for (const source of ['memory', 'profile']) {
    const file = nodes.filter(n => n.kind === 'memory' && n.memorySource === source && Number.isFinite(n.timestamp));
    if (file.length < 2) continue;
    file.sort((a, b) => a.timestamp! - b.timestamp!
      || (parseMemoryNodeId(a.id)?.index ?? 0) - (parseMemoryNodeId(b.id)?.index ?? 0)
      || a.id.localeCompare(b.id));
    const last = file[file.length - 1].timestamp!;
    if (last - file[0].timestamp! > file.length) continue;
    const newest = ageDaysForTimestamp(last, nowSec);
    if (newest === null || newest >= TREE_MAX_AGE_DAYS) continue;
    file.forEach((node, i) => ages.set(node.id,
      newest + (TREE_MAX_AGE_DAYS - newest) * (file.length - 1 - i) / file.length));
  }
  return ages;
}

/**
 * Deterministic radial layout: every node gets a real age (or a stable
 * id-derived approximation), clamped into the 0–90 day ring range. Nodes are
 * sorted oldest → newest (id tie-break) and assigned golden-angle positions,
 * so entries sharing a file mtime or an unknown timestamp never stack on the
 * same point while repeated layouts stay identical.
 */
export function layoutTreeMap(graph: Pick<StarmapGraph, 'nodes'>, nowSec: number): TreeMapLayout {
  const estimates = estimatedFileAges(graph.nodes, nowSec);
  const seen = new Set<string>();
  const made: TreeMapNode[] = [];

  for (const node of graph.nodes) {
    if (node.kind !== 'memory' && node.kind !== 'skill') continue;
    if (!node.id || seen.has(node.id)) continue;
    seen.add(node.id);
    const raw = ageDaysForTimestamp(node.timestamp, nowSec);
    const timestampKnown = raw !== null;
    const rawAgeDays = estimates.get(node.id) ?? raw ?? approximateAgeDays(node.id);
    const ageDays = clampTreeAgeDays(rawAgeDays);
    const memorySource = node.kind === 'memory'
      ? (node.memorySource === 'profile' ? 'profile' : 'memory')
      : null;
    made.push({
      id: node.id,
      kind: node.kind,
      memorySource,
      label: node.label.trim(),
      useCount: Number.isFinite(node.useCount) ? Math.max(0, node.useCount) : 0,
      timestamp: typeof node.timestamp === 'number' && Number.isFinite(node.timestamp) ? node.timestamp : null,
      timestampKnown,
      approximate: !timestampKnown || estimates.has(node.id),
      rawAgeDays,
      ageDays,
      radius: 0,
      angle: 0,
      elevation: 0,
      x: 0,
      y: 0,
    });
  }

  const ordered = [...made].sort((a, b) =>
    b.ageDays - a.ageDays || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );

  ordered.forEach((node, i) => {
    const angle = (i * TREE_GOLDEN_ANGLE + 0.35) % TAU;
    const radius = treeRingRadius(node.ageDays);
    node.angle = angle;
    node.elevation = ((i * 7) % 5 - 2) * 7;
    node.radius = radius;
    node.x = Math.cos(angle) * radius;
    node.y = Math.sin(angle) * radius;
  });

  return {
    nodes: made,
    byId: new Map(made.map((node) => [node.id, node])),
  };
}

/** `今日` / `N日前` for real timestamps, `時期不明` for approximated ones. */
export function formatTreeAgeLabel(rawAgeDays: number | null, timestampKnown: boolean): string {
  if (!timestampKnown || rawAgeDays === null || !Number.isFinite(rawAgeDays)) return '時期不明';
  const days = Math.round(Math.max(0, rawAgeDays));
  return days <= 0 ? '今日' : `${days}日前`;
}

// ---------------------------------------------------------------- timeline

/**
 * Scrub position (0 = 90日前, 1 = 今日) → cutoff age in days. The readout and
 * the node visibility share this single formula, so a node appears exactly at
 * its ring's real age; it stays hidden while viewing an earlier date.
 */
export function cutoffAgeDaysForReveal(reveal: number): number {
  const r = clamp(Number.isFinite(reveal) ? reveal : 1, 0, 1);
  return (1 - r) * (1 - r) * TREE_MAX_AGE_DAYS;
}

export function cutoffDaysForReveal(reveal: number): number {
  return Math.round(cutoffAgeDaysForReveal(reveal));
}

/** `今日` at the end, `N日前` while scrubbed into the past. */
export function cutoffLabelForReveal(reveal: number): string {
  const days = cutoffDaysForReveal(reveal);
  return days <= 0 ? '今日' : `${days}日前`;
}

/** Inverse of cutoffAgeDaysForReveal: the reveal where `ageDays` first shows. */
export function revealForAgeDays(ageDays: number): number {
  return 1 - Math.sqrt(clampTreeAgeDays(ageDays) / TREE_MAX_AGE_DAYS);
}

/** Nodes older than the cutoff (i.e. already existing at that date) are shown. */
export function isNodeVisibleAtReveal(ageDays: number, reveal: number): boolean {
  return clampTreeAgeDays(ageDays) + 1e-6 >= cutoffAgeDaysForReveal(reveal);
}

/** High-use skills, neighbours of the selection, and the selection get labels. */
export function shouldShowSkillLabel(useCount: number, related: boolean, selected: boolean): boolean {
  return selected || related || useCount > 2;
}

/** World-space radius of a skill sphere (scaled by use count, capped). */
export function skillSphereRadius(useCount: number): number {
  const use = Number.isFinite(useCount) ? Math.max(0, useCount) : 0;
  return Math.min(56, 14 + Math.sqrt(Math.min(use, 64)) * 5.2);
}

// ---------------------------------------------------------------- viewport fit

export interface TreeFitOptions {
  top?: number;
  bottom?: number;
  side?: number;
  minZoom?: number;
  maxZoom?: number;
}

/**
 * Fit the full outer ring into the canvas area between the overlaid header and
 * footer; the canvas itself still fills the whole screen (full-bleed sky).
 */
export function fitTreeMapViewport(width: number, height: number, options: TreeFitOptions = {}): Viewport {
  const { top = 96, bottom = 150, side = 16, minZoom = 0.3, maxZoom = 2.4 } = options;
  if (!(width > 0) || !(height > 0)) {
    return { k: 1, x: Math.max(0, width) / 2, y: Math.max(0, height) / 2 };
  }
  const availW = Math.max(1, width - side * 2);
  const availH = Math.max(1, height - top - bottom);
  const diameter = TREE_OUTER_RADIUS * 2;
  const k = clamp(Math.min(availW / diameter, availH / diameter), minZoom, maxZoom);
  return { k, x: width / 2, y: top + availH / 2 };
}

// ---------------------------------------------------------------- 3D camera

/** Mock-compatible orbit camera: yaw rotates around the eye, pitch tilts the disc. */
export interface TreeCamera {
  yaw: number;
  pitch: number;
  zoom: number;
}

/** Screen-space fit and centre used by the perspective projection. */
export interface TreeProjectionFrame {
  fit: number;
  centerX: number;
  centerY: number;
}

export interface ProjectedPoint {
  x: number;
  y: number;
  /** Perspective scale (also scales node radii and face size). */
  scale: number;
  /** Camera-space depth: larger values are closer to the viewer. */
  depth: number;
}

// Values mirror design/mock/js/memory.js: yaw .4, pitch .92, zoom 1; drag
// yaw +dx*.0075, pitch +dy*.006 clamped .18–1.52; pinch .6–2.6; focal 620;
// auto-spin .1 rad/s with an ease(1.6) approach; appear spring 140/14.
export const TREE_CAMERA_DEFAULT: TreeCamera = { yaw: 0.4, pitch: 0.92, zoom: 1 };
export const TREE_PITCH_MIN = 0.18;
export const TREE_PITCH_MAX = 1.52;
export const TREE_ZOOM_MIN = 0.6;
export const TREE_ZOOM_MAX = 2.6;
export const TREE_YAW_PER_PX = 0.0075;
export const TREE_PITCH_PER_PX = 0.006;
export const TREE_PERSPECTIVE_FOCAL = 620;
export const TREE_AUTO_SPIN = 0.1;
export const TREE_SPIN_EASE = 1.6;
export const TREE_MAX_YAW_VELOCITY = 8;
export const TREE_SHOW_STIFFNESS = 140;
export const TREE_SHOW_DAMPING = 14;
export const TREE_INTRO_MS = 720;
export const TREE_GROUP_DELAY_MS = 380;
/** Idle (auto-spin / rest) paint cap: ~30fps. Active motion follows the device rAF. */
export const TREE_IDLE_FRAME_MS = 1000 / 30;
/** Below this yaw-velocity error the spin is indistinguishable from the gentle auto-spin. */
export const TREE_INERTIA_EPSILON = 0.02;
export const TREE_BLINK_PERIOD_MS = 4200;
export const TREE_BLINK_HALF_MS = 90;

export function defaultTreeCamera(): TreeCamera {
  return { ...TREE_CAMERA_DEFAULT };
}

export function clampTreePitch(pitch: number): number {
  return clamp(Number.isFinite(pitch) ? pitch : TREE_CAMERA_DEFAULT.pitch, TREE_PITCH_MIN, TREE_PITCH_MAX);
}

export function clampTreeZoom(zoom: number): number {
  return clamp(Number.isFinite(zoom) ? zoom : TREE_CAMERA_DEFAULT.zoom, TREE_ZOOM_MIN, TREE_ZOOM_MAX);
}

export function normalizeTreeCamera(camera: Partial<TreeCamera> = {}): TreeCamera {
  const yaw = Number.isFinite(camera.yaw) ? camera.yaw! : TREE_CAMERA_DEFAULT.yaw;
  return {
    yaw,
    pitch: clampTreePitch(camera.pitch ?? TREE_CAMERA_DEFAULT.pitch),
    zoom: clampTreeZoom(camera.zoom ?? TREE_CAMERA_DEFAULT.zoom),
  };
}

/** Fit the base screen scale and centre for the 3D camera. */
export function fitTreeMapProjection(width: number, height: number, options: TreeFitOptions = {}): TreeProjectionFrame {
  const vp = fitTreeMapViewport(width, height, options);
  // The projected disc is wider than its flat diameter at the initial tilt.
  const depthRatio = TREE_OUTER_RADIUS * Math.cos(TREE_CAMERA_DEFAULT.pitch) / TREE_PERSPECTIVE_FOCAL;
  return { fit: vp.k * Math.sqrt(1 - depthRatio ** 2), centerX: vp.x, centerY: vp.y };
}

/**
 * Perspective projection lifted from the mock: world (x, y, z) → rotated X/Z,
 * depth D = Z·cos(pitch) + y·sin(pitch), scale = 620/(620 − D) · zoom · fit.
 * Layout nodes place their ground-plane y in world z and bob/height in world y.
 */
export function projectTreePoint(
  x: number,
  y: number,
  z: number,
  camera: TreeCamera,
  frame: TreeProjectionFrame,
): ProjectedPoint {
  const wx = Number.isFinite(x) ? x : 0;
  const wy = Number.isFinite(y) ? y : 0;
  const wz = Number.isFinite(z) ? z : 0;
  const cy = Math.cos(camera.yaw);
  const sy = Math.sin(camera.yaw);
  const cp = Math.cos(camera.pitch);
  const sp = Math.sin(camera.pitch);
  const X = wx * cy - wz * sy;
  const Z = wx * sy + wz * cy;
  const depth = Z * cp + wy * sp;
  // The focal length is far larger than the ring radius; the floor only guards
  // against degenerate callers so the projection can never invert or explode.
  const denominator = Math.max(80, TREE_PERSPECTIVE_FOCAL - depth);
  const scale = (TREE_PERSPECTIVE_FOCAL / denominator) * camera.zoom * frame.fit;
  return {
    x: frame.centerX + X * scale,
    y: frame.centerY + (Z * sp - wy * cp) * scale,
    scale,
    depth,
  };
}

/** Project a laid-out node onto the screen (layout y is the ground-plane z). */
export function projectTreeNode(
  node: Pick<TreeMapNode, 'x' | 'y' | 'angle' | 'elevation'>,
  camera: TreeCamera,
  frame: TreeProjectionFrame,
  timeMs?: number,
): ProjectedPoint {
  const bob = timeMs === undefined ? 0 : Math.sin(timeMs * 0.0009 + node.angle) * 2;
  return projectTreePoint(node.x, node.elevation + bob, node.y, camera, frame);
}

/** Rotation applied by a one-finger drag (horizontal yaw, vertical tilt). */
export function rotateTreeCamera(camera: TreeCamera, dx: number, dy: number): TreeCamera {
  const cam = normalizeTreeCamera(camera);
  const safeDx = Number.isFinite(dx) ? dx : 0;
  const safeDy = Number.isFinite(dy) ? dy : 0;
  return {
    yaw: cam.yaw + safeDx * TREE_YAW_PER_PX,
    pitch: clampTreePitch(cam.pitch + safeDy * TREE_PITCH_PER_PX),
    zoom: cam.zoom,
  };
}

/** Pinch zoom factor with the mock's .6–2.6 clamp (no focal drift). */
export function zoomTreeCamera(camera: TreeCamera, factor: number): TreeCamera {
  const cam = normalizeTreeCamera(camera);
  const f = Number.isFinite(factor) && factor > 0 ? factor : 1;
  return { ...cam, zoom: clampTreeZoom(cam.zoom * f) };
}

/** Convert a release velocity (px/s) into angular yaw velocity (rad/s). */
export function releaseYawVelocity(velocityX: number, reduceMotion = false): number {
  if (reduceMotion || !Number.isFinite(velocityX)) return 0;
  return clamp(velocityX * TREE_YAW_PER_PX, -TREE_MAX_YAW_VELOCITY, TREE_MAX_YAW_VELOCITY);
}

export interface TreeCameraMotion {
  camera: TreeCamera;
  yawVelocity: number;
}

export interface TreeCameraMotionOptions {
  /** True while a finger/pinch owns the camera; frame integration stays off. */
  held?: boolean;
  selected?: boolean;
  reduceMotion?: boolean;
}

/**
 * Per-frame camera integration: released inertia decays toward 0 (selected) or
 * the gentle .1 rad/s auto-spin (unselected), using the mock's ease(1.6, dt).
 * Reduced motion stops both inertia and auto-spin.
 */
export function stepTreeCameraMotion(
  camera: TreeCamera,
  yawVelocity: number,
  dt: number,
  options: TreeCameraMotionOptions = {},
): TreeCameraMotion {
  const cam = normalizeTreeCamera(camera);
  if (options.reduceMotion) return { camera: cam, yawVelocity: 0 };
  const v = Number.isFinite(yawVelocity) ? yawVelocity : 0;
  if (options.held) return { camera: cam, yawVelocity: v };
  const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
  const target = options.selected ? 0 : TREE_AUTO_SPIN;
  const eased = 1 - Math.exp(-TREE_SPIN_EASE * step);
  const nextVelocity = v + (target - v) * eased;
  return {
    camera: { ...cam, yaw: cam.yaw + nextVelocity * step },
    yawVelocity: nextVelocity,
  };
}

export interface TreeFrameMotionState {
  /** A finger (pan) owns the camera. */
  held?: boolean;
  /** A pinch gesture is active. */
  pinch?: boolean;
  /** Timeline playback is running. */
  playing?: boolean;
  /** Paint-clock milliseconds (mount clip expansion / appear delay). */
  timeMs: number;
  /** Selection lift, gaze, or node appear springs are still settling. */
  settling?: boolean;
  /** A newly born star is still finishing its glance/appear. */
  born?: boolean;
  selected?: boolean;
  yawVelocity?: number;
}

/**
 * True while user interaction or an animation is playing: drag, pinch, inertia
 * spin, timeline playback, mount clip expansion, selection and appear springs.
 * Only the gentle auto-spin / idle dust falls back to the ~30fps idle cap.
 */
export function treeFrameWantsFullRate(state: TreeFrameMotionState): boolean {
  if (state.held || state.pinch || state.playing || state.born || state.settling) return true;
  const timeMs = Number.isFinite(state.timeMs) ? state.timeMs : 0;
  if (timeMs < TREE_INTRO_MS) return true;
  const target = state.selected ? 0 : TREE_AUTO_SPIN;
  const velocity = Number.isFinite(state.yawVelocity) ? state.yawVelocity! : target;
  return Math.abs(velocity - target) > TREE_INERTIA_EPSILON;
}

/**
 * Gate a frame: full-rate frames paint on the next device rAF; idle frames wait
 * for the ~30fps cap (1ms tolerance for sub-millisecond rAF jitter on 60Hz).
 */
export function shouldPaintTreeFrame(
  nowMs: number,
  lastPaintMs: number | null,
  fullRate: boolean,
): boolean {
  if (fullRate || lastPaintMs === null) return true;
  if (!Number.isFinite(nowMs) || !Number.isFinite(lastPaintMs)) return true;
  return nowMs - lastPaintMs >= TREE_IDLE_FRAME_MS - 1;
}

/** Exponential smoothing factor for camera/card/gaze follow. */
export function smoothTreeValue(current: number, target: number, rate: number, dt: number): number {
  if (!Number.isFinite(current)) return target;
  if (!Number.isFinite(dt) || dt <= 0 || !Number.isFinite(rate)) return current;
  const t = 1 - Math.exp(-Math.max(0, rate) * Math.min(dt, 0.1));
  return current + (target - current) * t;
}

/** Back-of-the-map dimming (mock: clamp(.62 + depth / 420, .45, 1)). */
export function treeDepthDim(depth: number): number {
  return clamp(0.62 + (Number.isFinite(depth) ? depth : 0) / 420, 0.45, 1);
}

// ---------------------------------------------------------------- animation helpers

export interface TreeSpring {
  value: number;
  velocity: number;
}

export function createTreeSpring(value = 0): TreeSpring {
  return { value: Number.isFinite(value) ? value : 0, velocity: 0 };
}

/**
 * Damped spring step (default 140/14 = light overshoot, matching the mock's
 * appear spring). Fixed small substeps keep it stable for any frame dt.
 */
export function stepTreeSpring(
  spring: TreeSpring,
  target: number,
  dt: number,
): TreeSpring {
  const goal = Number.isFinite(target) ? target : 0;
  let value = Number.isFinite(spring.value) ? spring.value : goal;
  let velocity = Number.isFinite(spring.velocity) ? spring.velocity : 0;
  if (!Number.isFinite(dt) || dt <= 0) return { value, velocity };
  if (Math.abs(value - goal) < 0.0001 && Math.abs(velocity) < 0.001) {
    return value === goal && velocity === 0 ? spring : createTreeSpring(goal);
  }
  let remaining = Math.min(dt, 0.1);
  while (remaining > 1e-9) {
    const h = Math.min(remaining, 1 / 120);
    velocity += (TREE_SHOW_STIFFNESS * (goal - value) - TREE_SHOW_DAMPING * velocity) * h;
    value += velocity * h;
    remaining -= h;
  }
  return { value, velocity };
}

/** 0 → 1 mount clip expansion over 720ms; reduced motion is immediately 1. */
export function treeIntroProgress(elapsedMs: number, reduceMotion = false): number {
  if (reduceMotion) return 1;
  if (!Number.isFinite(elapsedMs)) return 1;
  return clamp(elapsedMs / TREE_INTRO_MS, 0, 1);
}

/** Circular clip radius around the eye area at intro progress. */
export function treeIntroClipRadius(progress: number, startRadius: number, coverRadius: number): number {
  const p = clamp(Number.isFinite(progress) ? progress : 1, 0, 1);
  const eased = p * p * (3 - 2 * p);
  const start = Number.isFinite(startRadius) ? Math.max(0, startRadius) : 0;
  const cover = Number.isFinite(coverRadius) ? Math.max(start, coverRadius) : start;
  return start + (cover - start) * eased;
}

/** Memory group spring target: starts at the 380ms delay; reduced motion is immediate. */
export function treeGroupAppearTarget(elapsedMs: number, reduceMotion = false): number {
  if (reduceMotion) return 1;
  if (!Number.isFinite(elapsedMs)) return 1;
  return elapsedMs >= TREE_GROUP_DELAY_MS ? 1 : 0;
}

/** Periodic short blink (0 open → 1 closed); reduced motion never blinks. */
export function treeBlinkAmount(timeMs: number, reduceMotion = false): number {
  if (reduceMotion || !Number.isFinite(timeMs)) return 0;
  const period = TREE_BLINK_PERIOD_MS;
  const phase = timeMs % period;
  const distance = Math.abs(phase - period / 2);
  if (distance >= TREE_BLINK_HALF_MS) return 0;
  return 0.5 * (1 + Math.cos(Math.PI * distance / TREE_BLINK_HALF_MS));
}

export interface TreeGaze {
  x: number;
  y: number;
}

/** Unit-ish gaze direction from the face centre toward a projected node. */
export function treeGazeTarget(
  target: { x: number; y: number } | null | undefined,
  center: { x: number; y: number },
): TreeGaze {
  if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.y)) return { x: 0, y: 0 };
  const dx = target.x - center.x;
  const dy = target.y - center.y;
  const distance = Math.hypot(dx, dy);
  if (!Number.isFinite(distance) || distance < 1e-6) return { x: 0, y: 0 };
  const reach = Math.max(distance, 120);
  return { x: dx / reach, y: dy / reach };
}

/** Smoothly turn the gaze; reduced motion snaps straight to the target. */
export function stepTreeGaze(
  current: TreeGaze,
  target: TreeGaze,
  dt: number,
  reduceMotion = false,
): TreeGaze {
  if (reduceMotion) return target;
  return {
    x: smoothTreeValue(current.x, target.x, 8, dt),
    y: smoothTreeValue(current.y, target.y, 8, dt),
  };
}

// ---------------------------------------------------------------- depth order

/** Paint the far side first. At equal depth the face sits behind the markers. */
export function sortTreeDepthItems<T extends { kind: 'node' | 'face'; depth: number }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.depth - b.depth || Number(a.kind === 'node') - Number(b.kind === 'node'));
}

// ---------------------------------------------------------------- label collision

export interface TreeLabelSpec {
  id: string;
  text: string;
  width: number;
  height: number;
  /** Candidate centre points in preference order. */
  points: readonly { x: number; y: number }[];
  priority: number;
  selected?: boolean;
  alpha: number;
}

export interface PlacedTreeLabel {
  id: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  alpha: number;
}

export interface TreeLabelBounds {
  width: number;
  height: number;
  margin?: number;
}

function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** Priority: selection > relation > importance (use count) > front depth. */
export function treeLabelPriority(input: {
  selected?: boolean;
  related?: boolean;
  useCount?: number;
  depth?: number;
  kind?: 'skill' | 'ring';
}): number {
  if (input.kind === 'ring') return 100;
  const use = Number.isFinite(input.useCount) ? clamp(input.useCount ?? 0, 0, 100) : 0;
  const depth = Number.isFinite(input.depth) ? clamp(input.depth ?? 0, -400, 400) : 0;
  return (input.selected ? 1_000_000 : 0)
    + (input.related ? 200_000 : 0)
    + use * 1_000
    + depth;
}

/**
 * Greedy priority label layout. Every label tries its candidate points in order
 * and never covers other text, the face or a highlighted marker. Only the
 * selected label may cover a dimmed star, and only if all better spots fail.
 */
export function layoutTreeLabels(
  labels: readonly TreeLabelSpec[],
  occupied: readonly Rect[],
  bounds: TreeLabelBounds,
  dimmed: readonly Rect[] = [],
): PlacedTreeLabel[] {
  const margin = Number.isFinite(bounds.margin) ? Math.max(0, bounds.margin!) : 4;
  const placed: PlacedTreeLabel[] = [];
  const taken: Rect[] = [...occupied];
  const order = [...labels].sort((a, b) => b.priority - a.priority);
  for (const label of order) {
    const w = Number.isFinite(label.width) && label.width > 0 ? label.width : 0;
    const h = Number.isFinite(label.height) && label.height > 0 ? label.height : 0;
    if (w <= 0 || h <= 0 || w > bounds.width - margin * 2 || h > bounds.height - margin * 2) continue;
    let spot: Rect | undefined;
    for (const point of label.points) {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      const x = clamp(point.x - w / 2, margin, bounds.width - w - margin);
      const y = clamp(point.y - h / 2, margin, bounds.height - h - margin);
      const rect = { x, y, w, h };
      if (taken.some((other) => rectsIntersect(rect, other))) continue;
      if (dimmed.some(other => rectsIntersect(rect, other))) {
        if (label.selected) spot ??= rect;
        continue;
      }
      spot = rect;
      break;
    }
    if (!spot) continue;
    taken.push(spot);
    placed.push({ ...spot, id: label.id, text: label.text, alpha: label.alpha });
  }
  return placed;
}
