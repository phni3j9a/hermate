// Pure TS model for the Today moon ring (#249 Polish 3b).
// Ports design/mock/js/today.js tick/geo and the Mate rim placement to the shared AgentWorld.
// No React Native / Skia imports: `bun poc/test-moon-scene.ts` drives the geometry, inertia and
// Mate targets directly. The Skia underlay (sky / moon / flags) and the React screen stay in MoonRing.
import { clamp, ease, TAU, toward, type AgentWorld, type WorldScene } from '../agent-world';
import { hourGap, skyColor, todaySky, type TodayEvent } from '../../hermes/routines/today-timeline';
import type { Theme } from '../../theme/tokens';

export type MoonRGB = readonly [number, number, number];
export type MoonView = 'ok' | 'empty' | 'error' | 'loading';

/** Spacing for two occurrences on the rim (mock SPOT / FLAG, in dp at the ring radius). */
export const SPOT = 80;
export const FLAG = 34;
/** Selected occurrence on the rim (mock `R = on ? 57 * max(.8, f) : 37 * f`). */
export const SELECTED_RADIUS = 57;
export const OTHER_RADIUS = 37;
export const SELECTED_MIN_SCALE = 0.8;
/** Off-screen radius/offset for profiles without a schedule (mock `toward(m, W/2, H+90, 30, dt)`). */
export const EXIT_RADIUS = 30;
export const EXIT_DROP = 90;
/** Mate spring on the rim (mock k=210, c=22) and the focus-change bounce. */
export const MATE_SPRING_K = 210;
export const MATE_SPRING_C = 22;
export const FOCUS_BOING = 190;
/** Tapping the already-selected rim face/flag boings harder and smiles (mock boing(260), smile(1.2)). */
export const TAP_BOING = 260;
export const TAP_SMILE = 1.2;
/** Non-selected Mates lift their eyes toward the arc; selected faces stay upright. */
export const GAZE_EYE_UP = 0.15;
export const GAZE_EYE_K = 1.12;
/** Free spin friction, stop threshold and nearest projection (mock today.js:16). */
export const FREE_FRICTION = 3.2;
export const STOP_SPEED = 1.6;
export const COAST_PROJECTION = 0.2;
/** Release clamp in hours/s (mock `clamp(td.v, -26, 26)`). */
export const MAX_SPIN = 26;
/** Spring toward the selected schedule (mock k=62, c=13). */
export const SPRING_K = 62;
export const SPRING_C = 13;
/** Sky ground easing rate (mock `mix(world.ground, c, ease(14, dt))`) and clock bucket count. */
export const SKY_EASE = 14;
export const HOUR_BUCKETS = 12;
/** While spinning fast, report the clock bucket at most ~12 times/s; the settled bucket always reports. */
export const HOUR_EMIT_SEC = 0.08;

export interface MoonGeometry {
  /** Window-space top-left of the Today screen (measured with measureInWindow). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Ring centre in window space. */
  cx: number;
  cy: number;
  /** Top of the ring in window space (`cy - R`). */
  top: number;
  R: number;
}

export interface RimTarget {
  x: number;
  y: number;
  /** Tangent angle of the rim in radians (Mate.rot.t). */
  angle: number;
  radius: number;
  distance: number;
}

export function mod24(hour: number): number {
  if (!Number.isFinite(hour)) return 0;
  return ((hour % 24) + 24) % 24;
}

/** Existing Today ring radius: 72% of the width, clamped to 240–460 dp. */
export function moonRadius(width: number): number {
  return Math.min(Math.max(width * 0.72, 240), 460);
}

/** Window-space ring geometry (`moonTop` is the ring's top within the Today screen). */
export function moonGeometry(
  width: number, height: number, moonTop: number, originX = 0, originY = 0,
): MoonGeometry {
  const R = moonRadius(width);
  return {
    x: originX, y: originY, width, height,
    cx: originX + width / 2,
    cy: originY + moonTop + R,
    top: originY + moonTop,
    R,
  };
}

/** Signed angle of `hour` from the ring rotation `rot`, in radians (+ = clockwise / later). */
export function rimAngle(hour: number, rot: number): number {
  return (hourGap(hour, rot) / 24) * TAU;
}

/**
 * Mate centre on the rim for an occurrence at `hour` when the ring is at `rot`.
 * Mock: `a = gap(q.h, rot) / 24 * TAU`, `d = R + radius * .84`, `x = cx + sin(a) * d`, `y = cy - cos(a) * d`.
 */
export function rimTarget(geo: MoonGeometry, hour: number, rot: number, radius: number, arcOffset = 0): RimTarget {
  const distance = geo.R + radius * 0.84;
  const angle = rimAngle(hour, rot) + arcOffset / distance;
  return {
    x: geo.cx + Math.sin(angle) * distance,
    y: geo.cy - Math.cos(angle) * distance,
    angle, radius, distance,
  };
}

/** Where a profile with no occurrence leaves the scene (mock: window centre, bottom + 90, R 30). */
export function exitTarget(geo: MoonGeometry): { x: number; y: number; radius: number } {
  return { x: geo.cx, y: geo.y + geo.height + EXIT_DROP, radius: EXIT_RADIUS };
}

/** Ring rotation after dragging `translationX` dp from `startRot` (one day = 2π at the rim). */
export function dragRotation(startRot: number, translationX: number, ringR: number): number {
  const arc = (ringR * TAU) / 24;
  return startRot - (Number.isFinite(translationX) ? translationX : 0) / arc;
}

/** Release angular speed (hours/s) from a horizontal gesture velocity in dp/s, clamped like the mock. */
export function releaseSpin(velocityX: number, ringR: number): number {
  if (!Number.isFinite(velocityX)) return 0;
  const arc = (ringR * TAU) / 24;
  return clamp(-velocityX / arc, -MAX_SPIN, MAX_SPIN);
}

export function hexRgb(hex: string): MoonRGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [56, 58, 66];
  return [
    parseInt(m[1].slice(0, 2), 16),
    parseInt(m[1].slice(2, 4), 16),
    parseInt(m[1].slice(4, 6), 16),
  ];
}

export function rgbHex([r, g, b]: MoonRGB): string {
  const ch = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

export function mixRgb(a: MoonRGB, b: MoonRGB, t: number): MoonRGB {
  const q = clamp(t, 0, 1);
  return [a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q, a[2] + (b[2] - a[2]) * q];
}

/** Sky at `hour` after the app's dark-theme harmony (todaySky), as RGB. */
export function skyTarget(hour: number, theme: Theme): MoonRGB {
  return hexRgb(todaySky(skyColor(hour), theme));
}

/** Mock `lum(c)`: perceptual brightness 0–1 used for the stars threshold. */
export function skyLuminance(rgb: MoonRGB): number {
  return (rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114) / 255;
}

/** Star visibility from the eased sky ground (mock `clamp((.52 - lum(g)) / .25, 0, 1)`). */
export function starNight(rgb: MoonRGB): number {
  return clamp((0.52 - skyLuminance(rgb)) / 0.25, 0, 1);
}

/** Which profile a Today occurrence belongs to (same rule as TodayScreen / MoonRing). */
export function profileOf(event: TodayEvent): string {
  return event.routine.bot ?? event.profile ?? '';
}

export interface MoonDayGroup {
  h: number;
  /** Rim positions of the group's first and last occurrence. */
  a: number;
  b: number;
  n: number;
  /** Original event indices in sorted order. */
  indices: number[];
}

/** Nonlinear rim layout from design/mock/js/today.js layDay/posOf/hourAt. */
export interface MoonDayLayout {
  /** Schedule identity; unchanged schedules keep their exact rim positions. */
  key: string;
  /** Scale applied to every occurrence's need; never above 1. */
  f: number;
  /** Original event indices sorted by hour (stable). */
  order: number[];
  /** Per original event index: rim position, real hour gap to next, allocated rim span. */
  p: number[];
  len: number[];
  L: number[];
  groups: MoonDayGroup[];
  /** Sorted-order views used by posOf/hourAt. */
  hours: number[];
  positions: number[];
  gaps: number[];
  spans: number[];
}

function emptyLayout(): MoonDayLayout {
  return { key: '', f: 1, order: [], p: [], len: [], L: [], groups: [], hours: [], positions: [], gaps: [], spans: [] };
}

/**
 * Give every occurrence a spot on the 24-hour rim. Crowded times widen only around their events;
 * the rest of the day gives up the matching room. If even the full rim cannot fit everyone,
 * f shrinks all needs together (the same factor scales the Mates). Same-profile neighbours only
 * need a flag's spacing because one body represents that profile.
 */
export function layDay(events: readonly TodayEvent[], R: number): MoonDayLayout {
  const n = events.length;
  if (!n) return emptyLayout();
  const order = events.map((_, i) => i).sort((a, b) => (events[a].hour - events[b].hour) || (a - b));
  const hours = order.map((i) => events[i].hour);
  const profiles = order.map((i) => profileOf(events[i]));
  const key = order.map((i) => `${events[i].routine.id}\u0000${profiles[i]}\u0000${events[i].hour}`).join('\u0001');
  const radius = Number.isFinite(R) && R > 0 ? R : 292;
  const u = 24 / TAU / (radius + 31);
  const gaps = hours.map((h, i) => (i === n - 1 ? hours[0] + 24 : hours[i + 1]) - h);
  let need = hours.map((_, i) => (profiles[(i + 1) % n] === profiles[i] ? FLAG : SPOT) * u);
  const total = need.reduce((sum, q) => sum + q, 0);
  const f = total > 0 ? Math.min(1, 23 / total) : 1;
  need = need.map((q) => q * f);
  let lack = 0, room = 0;
  for (let i = 0; i < n; i++) {
    if (gaps[i] < need[i]) lack += need[i] - gaps[i];
    else room += gaps[i] - need[i];
  }
  const k = room ? lack / room : 0;
  // Every slot gets its need; the slots with spare room give back the lacking span evenly.
  const spans = gaps.map((l, i) => (l < need[i] ? need[i] : l - (l - need[i]) * k));
  const positions: number[] = [];
  let cursor = hours[0];
  for (let i = 0; i < n; i++) { positions.push(cursor); cursor += spans[i]; }
  const groups: MoonDayGroup[] = [];
  for (let i = 0; i < n; i++) {
    const last = groups[groups.length - 1];
    const idx = order[i];
    if (last && Math.abs(last.h - hours[i]) < 1e-4) {
      last.b = positions[i];
      last.n++;
      last.indices.push(idx);
    } else {
      groups.push({ h: hours[i], a: positions[i], b: positions[i], n: 1, indices: [idx] });
    }
  }
  const p = new Array<number>(n), len = new Array<number>(n), L = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const idx = order[i];
    p[idx] = positions[i];
    len[idx] = gaps[i];
    L[idx] = spans[i];
  }
  return { key, f, order, p, len, L, groups, hours, positions, gaps, spans };
}

/** Rim position for `hour` (mock posOf): the last occurrence at or before that wall-clock time. */
export function posOf(layout: MoonDayLayout, hour: number): number {
  const n = layout.order.length;
  if (!n) return mod24(hour);
  const hours = layout.hours;
  let i = n - 1;
  let h = Number.isFinite(hour) ? hour : 0;
  if (h >= hours[0]) {
    while (i > 0 && hours[i] > h) i--;
  } else {
    h += 24;
  }
  const gapLen = layout.gaps[i];
  return layout.positions[i] + (gapLen ? ((h - hours[i]) / gapLen) * layout.spans[i] : 0);
}

/** Wall-clock hour for a rim position (mock hourAt), wrapped to 0–24. */
export function hourAt(layout: MoonDayLayout, position: number): number {
  const n = layout.order.length;
  if (!n) return mod24(position);
  const base = layout.positions[0];
  let d = (((position - base) % 24) + 24) % 24;
  let i = 0;
  while (i < n - 1 && d >= layout.spans[i]) { d -= layout.spans[i]; i++; }
  const span = layout.spans[i];
  return mod24(layout.hours[i] + (span ? (d / span) * layout.gaps[i] : 0));
}

/** Rim angle with the mock's 80 dp outward correction (mock rimA). */
export function rimA(position: number, rot: number, R: number): number {
  const radius = Number.isFinite(R) && R > 0 ? R : 292;
  const a = (hourGap(position, rot) / 24) * TAU;
  const x = a * (radius + 31);
  return a + Math.sign(x) * Math.min(1, Math.abs(x) / SPOT) * 17 / (radius + 31);
}

/** Mate centre for a specific occurrence, including rimA and the scaled body radius. */
export function rimPlacement(
  geo: MoonGeometry, layout: MoonDayLayout, rot: number, index: number, radius: number,
): RimTarget {
  const angle = rimA(layout.p[index] ?? 0, rot, geo.R);
  const distance = geo.R + radius * 0.84;
  return {
    x: geo.cx + Math.sin(angle) * distance,
    y: geo.cy - Math.cos(angle) * distance,
    angle, radius, distance,
  };
}

/** Nearest occurrence in rim-position space; ties keep the earlier sorted occurrence. */
export function nearestEventAtPosition(layout: MoonDayLayout, position: number): number {
  let best = -1;
  let bestGap = Infinity;
  for (const idx of layout.order) {
    const gap = Math.abs(hourGap(layout.p[idx], position));
    if (gap < bestGap) { bestGap = gap; best = idx; }
  }
  return best;
}

/** Nearest occurrence for one profile (the Mate standing on the rim for it). */
export function nearestEventForProfile(
  events: readonly TodayEvent[], layout: MoonDayLayout, profile: string, position: number,
): number {
  let best = -1;
  let bestGap = Infinity;
  for (const idx of layout.order) {
    if (profileOf(events[idx]) !== profile) continue;
    const gap = Math.abs(hourGap(layout.p[idx], position));
    if (gap < bestGap) { bestGap = gap; best = idx; }
  }
  return best;
}

export interface SameTimeInfo {
  count: number;
  /** 1-based position of the selected occurrence inside its same-time group. */
  position: number;
  indices: number[];
}

/** The card's "same time" count and this occurrence's place in it (mock tdCard `tie`). */
export function sameTimeInfo(events: readonly TodayEvent[], layout: MoonDayLayout, index: number): SameTimeInfo | null {
  const target = events[index];
  if (!target || !layout.order.length) return null;
  const indices: number[] = [];
  for (const idx of layout.order) {
    if (Math.abs(events[idx].hour - target.hour) < 1e-4) indices.push(idx);
  }
  const position = indices.indexOf(index);
  return position < 0 ? null : { count: indices.length, position: position + 1, indices };
}

export interface RimHitMate {
  id: string;
  away?: boolean;
  z: number;
  x: number;
  y: number;
  R: { x: number };
}

/** Mock tdHit: rim body first (highest z), then the flag/rim band at that angle. -1 when nothing. */
export function hitMoonEvent(
  events: readonly TodayEvent[],
  layout: MoonDayLayout,
  geometry: MoonGeometry,
  rot: number,
  x: number,
  y: number,
  mates: readonly RimHitMate[] = [],
): number {
  const hits: { index: number; z: number; x: number; y: number; radius: number }[] = [];
  for (const mate of mates) {
    if (mate.away) continue;
    const slot = nearestEventForProfile(events, layout, mate.id, rot);
    if (slot < 0) continue;
    hits.push({ index: slot, z: mate.z, x: mate.x, y: mate.y, radius: mate.R.x });
  }
  hits.sort((a, b) => b.z - a.z);
  for (const hit of hits) {
    if (Math.hypot(x - hit.x, y - hit.y) < hit.radius * 1.08) return hit.index;
  }
  if (!events.length) return -1;
  const dx = x - geometry.cx;
  const dy = geometry.cy - y;
  const r = Math.hypot(dx, dy);
  if (r < geometry.R - 24 || r > geometry.R + 46) return -1;
  const angle = Math.atan2(dx, dy);
  let best = -1;
  let bestDiff = Infinity;
  for (const idx of layout.order) {
    const diff = Math.abs(rimA(layout.p[idx], rot, geometry.R) - angle);
    if (diff < bestDiff) { bestDiff = diff; best = idx; }
  }
  return best >= 0 && bestDiff * geometry.R < 26 ? best : -1;
}

export interface MoonSceneOptions {
  events: readonly TodayEvent[];
  selectedIndex: number;
  /** Initial ring rotation in hours (normally the selected occurrence's hour). */
  initialHour: number;
  geometry: MoonGeometry;
  theme: Theme;
  view?: MoonView;
  onSelect?: (index: number) => void;
  onHourChange?: (hour: number) => void;
}

/**
 * Today scene on the shared AgentWorld. `tick` owns the ring rotation (friction spin → nearest
 * threshold → damped spring), sky easing, clock buckets, selection crossing and per-Mate rim targets.
 * Skia draws the underlay and the shared renderer draws the Mates; this class is pure TS.
 */
export class MoonScene implements WorldScene {
  events: readonly TodayEvent[] = [];
  layout: MoonDayLayout;
  selectedIndex = -1;
  view: MoonView = 'ok';
  geometry: MoonGeometry;
  theme: Theme;
  /** Normalized ring rotation in rim-position units (0–24) and velocity (position units/s). */
  rot: number;
  v = 0;
  /** Target rim position while springing (wraps at 24), or null while coasting / dragging. */
  goal: number | null = null;
  dragging = false;
  /** True after a prev/next/list/now focus: keep the exact occurrence (including same-time ties). */
  programmatic = true;
  /** Eased, dark-harmonized sky ground (mock world.ground). */
  ground: MoonRGB;
  groundHex: string;
  bucket = -1;
  onSelect?: (index: number) => void;
  onHourChange?: (hour: number) => void;

  private byProfile = new Map<string, number[]>();
  private dragStartRot = 0;
  private pendingBoing: number | null = null;
  private elapsed = 0;
  private lastHourEmit = -1;
  private emittedHour = NaN;
  private skyChanging = false;

  activity() {
    if (this.dragging || this.v !== 0 || this.skyChanging ||
        (this.goal != null && Math.abs(hourGap(this.goal, this.rot)) > 1e-9)) return 'active' as const;
    if (starNight(this.ground) > 0.01) return 'idle' as const;
  }

  constructor(options: MoonSceneOptions) {
    this.geometry = options.geometry;
    this.theme = options.theme;
    this.view = options.view ?? 'ok';
    this.onSelect = options.onSelect;
    this.onHourChange = options.onHourChange;
    this.events = options.events;
    this.layout = layDay(options.events, options.geometry.R);
    this.buildByProfile();
    this.rot = mod24(posOf(this.layout, options.initialHour));
    if (this.events.length) {
      this.selectedIndex = options.selectedIndex >= 0 && options.selectedIndex < this.events.length
        ? options.selectedIndex
        : nearestEventAtPosition(this.layout, this.rot);
      this.goal = this.layout.p[this.selectedIndex] ?? null;
    } else {
      this.selectedIndex = -1;
      this.goal = null;
    }
    this.programmatic = true;
    this.ground = skyTarget(hourAt(this.layout, this.rot), this.theme);
    this.groundHex = rgbHex(this.ground);
  }

  private buildByProfile(): void {
    this.byProfile.clear();
    for (const idx of this.layout.order) {
      const profile = profileOf(this.events[idx]);
      const list = this.byProfile.get(profile);
      if (list) list.push(idx);
      else this.byProfile.set(profile, [idx]);
    }
  }

  /**
   * Replace the day's occurrences. An unchanged schedule keeps its exact rim rotation (same-time
   * occurrences keep their own slots); a changed one preserves the current wall-clock hour.
   */
  setEvents(events: readonly TodayEvent[]): this {
    const oldEvents = this.events;
    const oldLayout = this.layout;
    const hour = oldEvents.length ? hourAt(oldLayout, this.rot) : this.rot;
    const next = layDay(events, this.geometry.R);
    const same = oldEvents.length > 0 && events.length > 0 && next.key === oldLayout.key;
    this.events = events;
    this.layout = next;
    this.buildByProfile();
    if (!events.length) {
      this.rot = mod24(hour);
      this.v = 0;
      this.selectedIndex = -1;
      this.goal = null;
      this.pendingBoing = null;
      this.programmatic = false;
      return this;
    }
    this.rot = mod24(same ? this.rot : posOf(next, hour));
    if (this.selectedIndex < 0 || this.selectedIndex >= events.length) {
      this.selectedIndex = -1;
      this.goal = null;
      this.pendingBoing = null;
    } else if (this.goal !== null) {
      this.goal = next.p[this.selectedIndex] ?? null;
    }
    return this;
  }

  /**
   * External selection (list / prev / next / TodayScreen state sync). Targets this occurrence's
   * own rim position and boings its Mate once, so same-time ties advance one at a time.
   */
  setSelection(index: number, boing = true): this {
    if (index < 0 || index >= this.events.length) return this;
    if (index === this.selectedIndex) return this;
    // A parent echo while the finger is still dragging must not take over the gesture.
    if (this.dragging) return this;
    this.selectedIndex = index;
    if (boing) this.pendingBoing = index;
    const p = this.layout.p[index];
    if (p !== undefined) {
      this.goal = p;
      this.programmatic = true;
      this.v = 0;
    }
    return this;
  }

  setGeometry(geometry: MoonGeometry): this {
    const oldR = this.geometry.R;
    const hour = this.events.length ? hourAt(this.layout, this.rot) : this.rot;
    this.geometry = geometry;
    if (geometry.R !== oldR) {
      this.layout = layDay(this.events, geometry.R);
      this.buildByProfile();
      if (this.events.length) {
        this.rot = mod24(posOf(this.layout, hour));
        if (this.selectedIndex >= 0 && this.selectedIndex < this.events.length) {
          if (this.goal !== null) this.goal = this.layout.p[this.selectedIndex] ?? null;
        } else {
          this.selectedIndex = -1;
          this.goal = null;
        }
      }
    }
    return this;
  }

  /** Dark/background change: snap the eased ground to the new theme's harmony immediately. */
  setTheme(theme: Theme): this {
    if (theme.dark === this.theme.dark && theme.bg === this.theme.bg) {
      this.theme = theme;
      return this;
    }
    this.theme = theme;
    this.ground = skyTarget(hourAt(this.layout, this.rot), theme);
    this.groundHex = rgbHex(this.ground);
    return this;
  }

  setView(view: MoonView): this {
    this.view = view;
    return this;
  }

  private aim(position: number, reducedMotion: boolean): this {
    this.goal = position;
    this.programmatic = true;
    this.dragging = false;
    this.v = 0;
    if (reducedMotion) this.rot = this.goal;
    return this;
  }

  /** Hour-based focus (posOf, mock dayTo/enter): spring to `hour` without nearest ties stealing selection. */
  focus(hour: number, reducedMotion = false): this {
    if (!this.events.length) return this;
    return this.aim(posOf(this.layout, hour), reducedMotion);
  }

  /** Occurrence focus for prev/next/list/now/tap: same-time occurrences each have their own p. */
  focusIndex(index: number, reducedMotion = false): this {
    if (index < 0 || index >= this.events.length) return this;
    const p = this.layout.p[index];
    return p === undefined ? this : this.aim(p, reducedMotion);
  }

  beginDrag(): this {
    this.dragging = true;
    this.dragStartRot = this.rot;
    this.v = 0;
    this.goal = null;
    this.programmatic = false;
    return this;
  }

  dragMove(translationX: number): this {
    if (!this.dragging) return this;
    this.rot = dragRotation(this.dragStartRot, translationX, this.geometry.R);
    return this;
  }

  /** Release: zero velocity in reduced motion; otherwise the shared frame coasts with friction then springs. */
  endDrag(velocityX: number, reducedMotion = false): this {
    if (!this.dragging) return this;
    this.dragging = false;
    this.v = reducedMotion ? 0 : releaseSpin(velocityX, this.geometry.R);
    this.goal = null;
    this.programmatic = false;
    return this;
  }

  private boing(world: AgentWorld, index: number): void {
    const ev = this.events[index];
    if (!ev) return;
    const mate = world.mates.find((m) => m.id === profileOf(ev));
    mate?.boing(FOCUS_BOING, world.reducedMotion);
  }

  private updateMates(dt: number, world: AgentWorld): void {
    const { geometry: geo, rot, layout } = this;
    const exit = exitTarget(geo);
    for (const m of world.mates) {
      m.z = 0;
      if (m.away) continue;
      const mine = this.byProfile.get(m.id);
      if (this.view !== 'ok' || !mine?.length) {
        // Profiles without a schedule (or no schedule today) drop out below the screen.
        // Navigation bars can make the measured route shorter than the shared window.
        toward(m, exit.x, Math.max(exit.y, world.H + EXIT_DROP), exit.radius, dt);
        continue;
      }
      let q = mine[0];
      let best = Math.abs(hourGap(layout.p[q], rot));
      for (let i = 1; i < mine.length; i++) {
        const gap = Math.abs(hourGap(layout.p[mine[i]], rot));
        if (gap < best) { q = mine[i]; best = gap; }
      }
      const on = q === this.selectedIndex;
      const radius = on
        ? SELECTED_RADIUS * Math.max(SELECTED_MIN_SCALE, layout.f)
        : OTHER_RADIUS * layout.f;
      const target = rimPlacement(geo, layout, rot, q, radius);
      m.z = on ? 9 : 0;
      toward(m, target.x, target.y, radius, dt, MATE_SPRING_K, MATE_SPRING_C);
      m.rot.t = target.angle;
      m.eyeUp.t = GAZE_EYE_UP;
      m.eyeK.t = GAZE_EYE_K;
      m.awake = on;
      // Selected face looks forward; the others look up at the day's arc unless a touch is recent.
      m.look = on || world.t - world.ptr.t < 1 ? null : { x: geo.cx, y: geo.top - 60 };
    }
  }

  /** WorldScene hook: called by AgentWorld.frame before contacts and Mate.update. */
  tick(dt: number, world: AgentWorld, elapsed = dt): void {
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    const still = world.reducedMotion;
    const events = this.events;
    const layout = this.layout;
    this.elapsed += elapsed;

    if (!this.dragging) {
      if (this.goal === null) {
        // Free coast: friction until the threshold, then spring toward the projected nearest occurrence.
        this.rot += this.v * dt;
        this.v *= Math.exp(-FREE_FRICTION * dt);
        if (!events.length && Math.abs(this.v) < 0.001) this.v = 0;
        if (events.length && Math.abs(this.v) < STOP_SPEED) {
          const idx = nearestEventAtPosition(layout, this.rot + this.v * COAST_PROJECTION);
          if (idx >= 0) this.goal = layout.p[idx] ?? null;
        }
      }
      if (this.goal !== null) {
        const d = hourGap(this.goal, this.rot);
        if (still) {
          this.rot = this.goal;
          this.v = 0;
        } else {
          this.v += (d * SPRING_K - this.v * SPRING_C) * dt;
          this.rot += this.v * dt;
          if (Math.abs(d) < 1e-4 && Math.abs(this.v) < 1e-3) {
            this.rot = this.goal;
            this.v = 0;
          }
        }
      }
    }

    this.rot = mod24(this.rot);
    const hour = hourAt(layout, this.rot);

    // Sky: ease toward the hour's sky (dark-harmonized); reduced motion snaps.
    const target = skyTarget(hour, this.theme);
    this.skyChanging = !still && this.ground.some((c, i) => Math.abs(c - target[i]) > 0.1);
    this.ground = this.skyChanging ? mixRgb(this.ground, target, ease(SKY_EASE, dt)) : target;
    this.groundHex = rgbHex(this.ground);

    // Clock state changes only when the 5-minute bucket changes, and no faster than ~12/s while
    // spinning; the exact settled hour always reports once (no per-frame React clock churn).
    const bucket = Math.round(hour * HOUR_BUCKETS);
    const atRest = !this.dragging && (still || (!events.length && this.v === 0) || (this.goal !== null
      && Math.abs(hourGap(this.goal, this.rot)) < 1e-9 && Math.abs(this.v) < 1e-9));
    const exactChanged = atRest && Math.abs(hour - this.emittedHour) > 1e-9;
    if (exactChanged || (bucket !== this.bucket
      && (this.bucket < 0 || still || atRest || this.elapsed - this.lastHourEmit >= HOUR_EMIT_SEC))) {
      this.bucket = bucket;
      this.lastHourEmit = this.elapsed;
      this.emittedHour = hour;
      this.onHourChange?.(hour);
    }

    if (this.view === 'ok' && events.length) {
      const nearest = nearestEventAtPosition(layout, this.rot);
      if (!this.programmatic && nearest >= 0 && nearest !== this.selectedIndex) {
        // Coasting/dragging across schedules: follow the nearest occurrence and bounce its Mate once.
        this.selectedIndex = nearest;
        this.pendingBoing = null;
        this.boing(world, nearest);
        this.onSelect?.(nearest);
      }
      if (this.selectedIndex < 0 || this.selectedIndex >= events.length) {
        this.selectedIndex = nearest;
        this.pendingBoing = null;
      }
      if (this.pendingBoing !== null) {
        const pending = this.pendingBoing;
        this.pendingBoing = null;
        if (pending === this.selectedIndex) this.boing(world, pending);
      }
    } else {
      this.pendingBoing = null;
    }

    this.updateMates(dt, world);
  }
}
