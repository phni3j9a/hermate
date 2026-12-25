// Pure TS model for the Today moon ring (#249 Polish 3b).
// Ports design/mock/js/today.js tick/geo and the Mate rim placement to the shared AgentWorld.
// No React Native / Skia imports: `bun poc/test-moon-scene.ts` drives the geometry, inertia and
// Mate targets directly. The Skia underlay (sky / moon / flags) and the React screen stay in MoonRing.
import { clamp, ease, TAU, toward, type AgentWorld, type WorldScene } from '../agent-world';
import { hourGap, nearestEventIndex, skyColor, todaySky, type TodayEvent } from '../../hermes/routines/today-timeline';
import type { Theme } from '../../theme/tokens';

export type MoonRGB = readonly [number, number, number];
export type MoonView = 'ok' | 'empty' | 'error' | 'loading';

/** Selected occurrence on the rim (mock `R = on ? 57 : 37`). */
export const SELECTED_RADIUS = 57;
export const OTHER_RADIUS = 37;
/** Off-screen radius/offset for profiles without a schedule (mock `toward(m, W/2, H+90, 30, dt)`). */
export const EXIT_RADIUS = 30;
export const EXIT_DROP = 90;
/** Mate spring on the rim (mock k=210, c=22) and the focus-change bounce. */
export const MATE_SPRING_K = 210;
export const MATE_SPRING_C = 22;
export const FOCUS_BOING = 190;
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
  selectedIndex = -1;
  view: MoonView = 'ok';
  geometry: MoonGeometry;
  theme: Theme;
  /** Normalized ring rotation (hours, 0–24) and angular velocity (hours/s). */
  rot: number;
  v = 0;
  /** Unwrapped-style target hour (0–24) while springing, or null while coasting / dragging. */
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

  private byProfile = new Map<string, TodayEvent[]>();
  private dragStartRot = 0;
  private pendingBoing: number | null = null;
  private elapsed = 0;
  private lastHourEmit = -1;
  private emittedRot = NaN;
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
    this.rot = mod24(options.initialHour);
    this.setEvents(options.events);
    if (this.events.length) {
      this.selectedIndex = options.selectedIndex >= 0 && options.selectedIndex < this.events.length
        ? options.selectedIndex
        : nearestEventIndex(this.events, this.rot);
      this.goal = this.events[this.selectedIndex]?.hour ?? null;
    } else {
      this.selectedIndex = -1;
      this.goal = null;
    }
    this.programmatic = true;
    this.ground = skyTarget(this.rot, this.theme);
    this.groundHex = rgbHex(this.ground);
  }

  /** Replace the day's occurrences (keeps the ring rotation and current selection when still valid). */
  setEvents(events: readonly TodayEvent[]): this {
    this.events = events;
    this.byProfile.clear();
    for (const ev of events) {
      const profile = profileOf(ev);
      const list = this.byProfile.get(profile);
      if (list) list.push(ev);
      else this.byProfile.set(profile, [ev]);
    }
    if (!events.length) {
      this.selectedIndex = -1;
      this.pendingBoing = null;
    } else if (this.selectedIndex < 0 || this.selectedIndex >= events.length) {
      this.selectedIndex = -1;
      this.pendingBoing = null;
    }
    return this;
  }

  /** External selection (list / prev / next / TodayScreen state sync). Boings the new schedule once. */
  setSelection(index: number, boing = true): this {
    if (index < 0 || index >= this.events.length) return this;
    if (index === this.selectedIndex) return this;
    this.selectedIndex = index;
    if (boing) this.pendingBoing = index;
    return this;
  }

  setGeometry(geometry: MoonGeometry): this {
    this.geometry = geometry;
    return this;
  }

  /** Dark/background change: snap the eased ground to the new theme's harmony immediately. */
  setTheme(theme: Theme): this {
    if (theme.dark === this.theme.dark && theme.bg === this.theme.bg) {
      this.theme = theme;
      return this;
    }
    this.theme = theme;
    this.ground = skyTarget(this.rot, theme);
    this.groundHex = rgbHex(this.ground);
    return this;
  }

  setView(view: MoonView): this {
    this.view = view;
    return this;
  }

  /** Prev/next / list / now / initial focus: spring to `hour` without letting nearest ties steal the selection. */
  focus(hour: number, reducedMotion = false): this {
    if (!this.events.length) return this;
    this.goal = mod24(hour);
    this.programmatic = true;
    this.dragging = false;
    this.v = 0;
    if (reducedMotion) this.rot = this.goal;
    return this;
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
    const { geometry: geo, rot } = this;
    const selected = this.selectedIndex >= 0 ? this.events[this.selectedIndex] : undefined;
    const selectedProfile = selected ? profileOf(selected) : null;
    const exit = exitTarget(geo);
    // Reserve the centre for the selection, then fan ties out on alternating sides of the flag.
    const slots = new Map<number, number>();
    if (selected) slots.set(selected.hour, 1);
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
      let best = Math.abs(hourGap(q.hour, rot));
      for (let i = 1; i < mine.length; i++) {
        const gap = Math.abs(hourGap(mine[i].hour, rot));
        if (gap < best) { q = mine[i]; best = gap; }
      }
      // Same-time occurrences must not un-highlight the selected profile's Mate.
      const on = !!selected && selectedProfile === m.id
        && Math.abs(hourGap(selected.hour, rot) - hourGap(q.hour, rot)) < 1e-6;
      const radius = on ? SELECTED_RADIUS : OTHER_RADIUS;
      const slot = on ? 0 : slots.get(q.hour) ?? 0;
      if (!on) slots.set(q.hour, slot + 1);
      const gap = q.hour === selected?.hour ? SELECTED_RADIUS - OTHER_RADIUS : 0;
      const offset = slot ? (slot % 2 ? -1 : 1) * (Math.ceil(slot / 2) * OTHER_RADIUS * 2 + gap) : 0;
      const target = rimTarget(geo, q.hour, rot, radius, offset);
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
    this.elapsed += elapsed;

    if (!this.dragging) {
      if (this.goal === null) {
        // Free coast: friction until the threshold, then spring toward the projected nearest occurrence.
        this.rot += this.v * dt;
        this.v *= Math.exp(-FREE_FRICTION * dt);
        if (!events.length && Math.abs(this.v) < 0.001) this.v = 0;
        if (events.length && Math.abs(this.v) < STOP_SPEED) {
          const idx = nearestEventIndex(events, this.rot + this.v * COAST_PROJECTION);
          if (idx >= 0) this.goal = events[idx].hour;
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

    // Sky: ease toward the hour's sky (dark-harmonized); reduced motion snaps.
    const target = skyTarget(this.rot, this.theme);
    this.skyChanging = !still && this.ground.some((c, i) => Math.abs(c - target[i]) > 0.1);
    this.ground = this.skyChanging ? mixRgb(this.ground, target, ease(SKY_EASE, dt)) : target;
    this.groundHex = rgbHex(this.ground);

    // Clock state changes only when the 5-minute bucket changes, and no faster than ~12/s while
    // spinning; the exact settled hour always reports once (no per-frame React clock churn).
    const bucket = Math.round(this.rot * HOUR_BUCKETS);
    const atRest = !this.dragging && (still || (!events.length && this.v === 0) || (this.goal !== null
      && Math.abs(hourGap(this.goal, this.rot)) < 1e-9 && Math.abs(this.v) < 1e-9));
    const exactChanged = atRest && Math.abs(this.rot - this.emittedRot) > 1e-9;
    if (exactChanged || (bucket !== this.bucket
      && (this.bucket < 0 || still || atRest || this.elapsed - this.lastHourEmit >= HOUR_EMIT_SEC))) {
      this.bucket = bucket;
      this.lastHourEmit = this.elapsed;
      this.emittedRot = this.rot;
      this.onHourChange?.(this.rot);
    }

    if (this.view === 'ok' && events.length) {
      const nearest = nearestEventIndex(events, this.rot);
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
