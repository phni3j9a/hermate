// The Today screen's pure logic: a routine's occurrences on the device's calendar day, the moon ring's sky
// palette, and the words around a selected occurrence. Pure TS (Intl only, no React Native), so
// `bun poc/test-today-timeline.ts` checks it without a simulator.
import type { Routine } from './routines-api';

export type TodayEventSource = 'cron' | 'interval' | 'once' | 'fallback';

export interface TodayEvent {
  /** Fractional hour on the device's local clock (0–24). */
  hour: number;
  /** Start of the occurrence (epoch ms). */
  at: number;
  routine: Routine;
  profile: string | null;
  /** How the time was found: a cron expansion, interval phase, one-off time, or `nextRunAt` fallback. */
  source: TodayEventSource;
}

// ---------------------------------------------------------------- cron (5 fields, Vixie-style)

interface CronSpec {
  minutes: number[];
  hours: number[];
  doms: Set<number>;
  months: Set<number>;
  dows: Set<number>;
  /** Day-of-month and day-of-week combine with OR only when both fields are restricted (not `*`). */
  domRestricted: boolean;
  dowRestricted: boolean;
}

const MONTH_NAMES: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};
const DOW_NAMES: Record<string, number> = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };

function fieldValue(token: string, min: number, max: number, names: Record<string, number> | null): number | null {
  if (/^\d+$/.test(token)) {
    const n = Number(token);
    return n >= min && n <= max ? n : null;
  }
  if (!names) return null;
  const n = names[token.toUpperCase()];
  return n != null && n >= min && n <= max ? n : null;
}

function expandCronPart(
  part: string, min: number, max: number, names: Record<string, number> | null, dow: boolean,
): number[] | null {
  if (!part) return null;
  const slash = part.split('/');
  if (slash.length > 2) return null;
  const [base, stepText] = slash;
  let step = 1;
  if (stepText !== undefined) {
    if (!/^\d+$/.test(stepText)) return null;
    step = Number(stepText);
    if (step < 1) return null;
  }
  let start: number;
  let end: number;
  if (base === '*') {
    start = min;
    end = max;
  } else if (base.includes('-')) {
    const bits = base.split('-');
    if (bits.length !== 2) return null;
    const a = fieldValue(bits[0], min, max, names);
    let b = fieldValue(bits[1], min, max, names);
    if (a === null || b === null) return null;
    // `fri-sun` / `5-0`: Sunday closes a wrap-around week when it is the range's end
    if (dow && b === 0 && a > 0) b = 7;
    if (a > b) return null;
    start = a;
    end = b;
  } else {
    const v = fieldValue(base, min, max, names);
    if (v === null) return null;
    if (stepText === undefined) return [v];
    start = v;
    end = max;
  }
  const values: number[] = [];
  for (let v = start; v <= end; v += step) values.push(v);
  return values;
}

function expandCronField(
  raw: string, min: number, max: number, names: Record<string, number> | null, dow = false,
): number[] | null {
  const parts = raw.split(',');
  if (parts.some((p) => !p)) return null;
  const values: number[] = [];
  for (const part of parts) {
    const expanded = expandCronPart(part, min, max, names, dow);
    if (!expanded) return null;
    values.push(...expanded);
  }
  if (dow) return [...new Set(values.map((v) => v % 7))].sort((a, b) => a - b);
  return [...new Set(values)].sort((a, b) => a - b);
}

function parseCronText(expr: string): CronSpec | null {
  const text = expr.trim();
  if (!text || text.startsWith('@')) return null;
  const fields = text.split(/\s+/);
  // 5 fields only: 6-field expressions and macros are left to the `nextRunAt` fallback
  if (fields.length !== 5) return null;
  const minutes = expandCronField(fields[0], 0, 59, null);
  const hours = expandCronField(fields[1], 0, 23, null);
  const doms = expandCronField(fields[2], 1, 31, null);
  const months = expandCronField(fields[3], 1, 12, MONTH_NAMES);
  const dows = expandCronField(fields[4], 0, 7, DOW_NAMES, true);
  if (!minutes?.length || !hours?.length || !doms?.length || !months?.length || !dows?.length) return null;
  return {
    minutes,
    hours,
    doms: new Set(doms),
    months: new Set(months),
    dows: new Set(dows),
    domRestricted: fields[2] !== '*',
    dowRestricted: fields[4] !== '*',
  };
}

const cronCache = new Map<string, CronSpec | null>();
function parseCron(expr: string): CronSpec | null {
  const key = expr.trim();
  if (cronCache.has(key)) return cronCache.get(key) ?? null;
  const spec = parseCronText(key);
  if (cronCache.size > 256) cronCache.clear();
  cronCache.set(key, spec);
  return spec;
}

function cronDayMatches(spec: CronSpec, year: number, month: number, day: number): boolean {
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const domOk = spec.doms.has(day);
  const dowOk = spec.dows.has(dow);
  return spec.domRestricted && spec.dowRestricted ? domOk || dowOk : domOk && dowOk;
}

// ---------------------------------------------------------------- wall clock ↔ epoch (IANA zones via Intl)

interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const deviceZone = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
})();

const formatterCache = new Map<string, Intl.DateTimeFormat | null>();
function formatterFor(tz: string): Intl.DateTimeFormat | null {
  if (formatterCache.has(tz)) return formatterCache.get(tz) ?? null;
  let fmt: Intl.DateTimeFormat | null = null;
  try {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    fmt.formatToParts(new Date(0));
  } catch {
    fmt = null;
  }
  if (formatterCache.size > 64) formatterCache.clear();
  formatterCache.set(tz, fmt);
  return fmt;
}

function localParts(ms: number): WallParts {
  const d = new Date(ms);
  return {
    year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(),
    hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds(),
  };
}

function wallPartsAt(ms: number, tz: string | null): WallParts {
  if (!tz) return localParts(ms);
  const fmt = formatterFor(tz);
  if (!fmt) return localParts(ms);
  const parts = fmt.formatToParts(new Date(ms));
  const read = (type: Intl.DateTimeFormatPartTypes) => {
    const p = parts.find((x) => x.type === type);
    return p ? Number(p.value) : 0;
  };
  return {
    year: read('year'), month: read('month'), day: read('day'),
    hour: read('hour'), minute: read('minute'), second: read('second'),
  };
}

function validDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function zoneOffsetMsAt(tz: string, ms: number): number {
  const p = wallPartsAt(ms, tz);
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
  return wallAsUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * The wall time in `tz` as epoch ms; null when it does not exist (spring-forward gap). At a fall-back fold the
 * earlier instant wins: probe the offsets two days either side (both sides of any transition) and keep the earliest
 * candidate whose wall clock really matches.
 */
function zonedWallToEpoch(year: number, month: number, day: number, hour: number, minute: number, tz: string): number | null {
  if (!validDate(year, month, day)) return null;
  const target = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const offsets = new Set([
    zoneOffsetMsAt(tz, target - 48 * 3_600_000),
    zoneOffsetMsAt(tz, target + 48 * 3_600_000),
  ]);
  let best: number | null = null;
  for (const offset of offsets) {
    const candidate = target - offset;
    const p = wallPartsAt(candidate, tz);
    if (p.year === year && p.month === month && p.day === day && p.hour === hour && p.minute === minute && p.second === 0) {
      if (best === null || candidate < best) best = candidate;
    }
  }
  return best;
}

function localWallToEpoch(year: number, month: number, day: number, hour: number, minute: number): number | null {
  if (!validDate(year, month, day)) return null;
  const d = new Date(year, month - 1, day, hour, minute, 0, 0);
  // A nonexistent local time is normalised forward by Date, so its fields no longer match
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day || d.getHours() !== hour || d.getMinutes() !== minute) {
    return null;
  }
  return d.getTime();
}

const epochCache = new Map<string, number | null>();
function wallToEpoch(tz: string | null, year: number, month: number, day: number, hour: number, minute: number): number | null {
  if (!tz) return localWallToEpoch(year, month, day, hour, minute);
  const key = `${tz}\0${year}-${month}-${day} ${hour}:${minute}`;
  if (epochCache.has(key)) return epochCache.get(key) ?? null;
  const at = zonedWallToEpoch(year, month, day, hour, minute, tz);
  if (epochCache.size > 4096) epochCache.clear();
  epochCache.set(key, at);
  return at;
}

/** The job's IANA zone, or null for the device's own clock (no zone, invalid zone, or same zone). */
function zoneOf(routine: Routine): string | null {
  const raw = typeof routine.timezone === 'string' ? routine.timezone.trim() : '';
  if (!raw || !formatterFor(raw)) return null;
  if (deviceZone && raw.toLowerCase() === deviceZone.toLowerCase()) return null;
  return raw;
}

// ---------------------------------------------------------------- schedule expansion

/** Upper bound of occurrences per routine per day (a 25 h DST day has at most 1500 minute slots). */
const MAX_EVENTS = 3000;

function parseIntervalMinutes(schedule: string): number | null {
  const s = schedule.trim();
  const m = /^(every\s+)?(?:(\d+(?:\.\d+)?)\s*)?(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$/i.exec(s);
  if (!m) return null;
  const hasEvery = !!m[1];
  const hasNumber = m[2] !== undefined;
  if (!hasEvery && !hasNumber) return null;
  const n = hasNumber ? Number(m[2]) : 1;
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[3].toLowerCase();
  const factor = unit === 'm' || unit.startsWith('min') ? 1 : unit === 'h' || unit.startsWith('hr') || unit.startsWith('hour') ? 60 : 1440;
  return n * factor;
}

function parseOnceAt(schedule: string): { year: number; month: number; day: number; hour: number; minute: number } | null {
  const s = schedule.trim();
  const m = /^(?:once\s+)?at\s+(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/i.exec(s)
    ?? /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = m[4] === undefined ? 0 : Number(m[4]);
  const minute = m[5] === undefined ? 0 : Number(m[5]);
  if (!validDate(year, month, day) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { year, month, day, hour, minute };
}

function scheduleKind(routine: Routine): TodayEventSource | null {
  const kind = typeof routine.kind === 'string' ? routine.kind.trim().toLowerCase() : '';
  if (kind === 'cron' || kind === 'interval' || kind === 'once') return kind;
  const s = typeof routine.schedule === 'string' ? routine.schedule.trim() : '';
  if (s && parseCron(s)) return 'cron';
  if (/^(once|in)\b/i.test(s) || /^\d{4}-\d{1,2}-\d{1,2}/.test(s)) return 'once';
  if (s && parseIntervalMinutes(s) !== null) return 'interval';
  if (routine.runAt !== null && routine.runAt !== undefined) return 'once';
  return null;
}

/** A run limit is reached: only occurrences at or before the last actual run can belong to today. */
function repeatAllows(routine: Routine, at: number, onceLike: boolean): boolean {
  const times = routine.repeat?.times;
  const completed = routine.repeat?.completed ?? 0;
  if (times == null || times < 1 || completed < times) return true;
  const last = routine.lastRunAt;
  if (last != null && Number.isFinite(last)) return at <= last;
  // A completed one-off with no last_run_at still happened at its run_at (today's slot is history, not future)
  return onceLike && routine.state === 'completed';
}

function expandCron(spec: CronSpec, tz: string | null, start: number, end: number): number[] {
  const first = wallPartsAt(start, tz);
  const last = wallPartsAt(end - 1, tz);
  const firstDay = Date.UTC(first.year, first.month - 1, first.day);
  const lastDay = Date.UTC(last.year, last.month - 1, last.day);
  const out: number[] = [];
  for (let dayMs = firstDay; dayMs <= lastDay && out.length < MAX_EVENTS; dayMs += 86_400_000) {
    const d = new Date(dayMs);
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    if (!spec.months.has(month) || !cronDayMatches(spec, year, month, day)) continue;
    for (const hour of spec.hours) {
      for (const minute of spec.minutes) {
        const at = wallToEpoch(tz, year, month, day, hour, minute);
        if (at !== null && at >= start && at < end) {
          out.push(at);
          if (out.length >= MAX_EVENTS) break;
        }
      }
      if (out.length >= MAX_EVENTS) break;
    }
  }
  out.sort((a, b) => a - b);
  return out;
}

function expandInterval(routine: Routine, minutes: number, start: number, end: number): number[] {
  const interval = minutes * 60_000;
  if (!Number.isFinite(interval) || interval <= 0) return [];
  const hasNext = routine.nextRunAt != null && Number.isFinite(routine.nextRunAt);
  const anchor = hasNext ? routine.nextRunAt : routine.lastRunAt != null && Number.isFinite(routine.lastRunAt) ? routine.lastRunAt : null;
  if (anchor === null) return [];
  let k = Math.ceil((start - anchor) / interval);
  // With only last_run_at, only move forward from that known run (its past phase is not known)
  if (!hasNext && k < 0) k = 0;
  const out: number[] = [];
  for (let n = 0; n < MAX_EVENTS; n++, k++) {
    const at = Math.round(anchor + k * interval);
    if (at >= end) break;
    if (at >= start && (!out.length || at > out[out.length - 1])) out.push(at);
  }
  return out;
}

function fallbackEvents(routine: Routine, start: number, end: number, onceLike: boolean): { at: number; source: TodayEventSource }[] {
  const at = routine.nextRunAt;
  if (at == null || !Number.isFinite(at) || at < start || at >= end) return [];
  if (!repeatAllows(routine, at, onceLike)) return [];
  return [{ at, source: 'fallback' }];
}

function expandRoutine(routine: Routine, tz: string | null, start: number, end: number): { at: number; source: TodayEventSource }[] {
  const kind = scheduleKind(routine);
  const rawSchedule = typeof routine.schedule === 'string' ? routine.schedule.trim() : '';
  if (kind === 'cron') {
    const spec = parseCron(rawSchedule);
    if (!spec) return fallbackEvents(routine, start, end, false);
    return expandCron(spec, tz, start, end)
      .filter((at) => repeatAllows(routine, at, false))
      .map((at) => ({ at, source: 'cron' as const }));
  }
  if (kind === 'interval') {
    const minutes = parseIntervalMinutes(rawSchedule);
    if (minutes === null) return fallbackEvents(routine, start, end, false);
    return expandInterval(routine, minutes, start, end)
      .filter((at) => repeatAllows(routine, at, false))
      .map((at) => ({ at, source: 'interval' as const }));
  }
  if (kind === 'once') {
    let at: number | null = null;
    if (routine.runAt != null && Number.isFinite(routine.runAt)) {
      at = routine.runAt;
    } else {
      const parsed = parseOnceAt(rawSchedule);
      if (parsed) at = wallToEpoch(tz, parsed.year, parsed.month, parsed.day, parsed.hour, parsed.minute);
      if (at == null) {
        // ISO with an explicit offset (Date.parse handles the zone itself)
        const iso = /^\d{4}-\d{2}-\d{2}T/.test(rawSchedule) ? Date.parse(rawSchedule) : NaN;
        if (Number.isFinite(iso)) at = iso;
      }
    }
    if (at === null) return fallbackEvents(routine, start, end, true);
    if (at < start || at >= end || !repeatAllows(routine, at, true)) return [];
    return [{ at, source: 'once' }];
  }
  return fallbackEvents(routine, start, end, false);
}

function localHour(ms: number): number {
  const d = new Date(ms);
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600 + d.getMilliseconds() / 3_600_000;
}

/**
 * Every routine occurrence on the device's calendar day of `now`, oldest first. Paused jobs are kept (their
 * occurrences are the day's plan; the UI marks them 停止中). Cron expressions are read in the job's timezone
 * (or the device's when none is set), intervals keep the phase of their `nextRunAt` (then `lastRunAt`), one-offs use
 * `runAt`, and a schedule the client cannot read falls back to the job's `nextRunAt` when it falls today.
 */
export function expandToday(jobs: readonly Routine[], now: Date): TodayEvent[] {
  if (!Array.isArray(jobs) || !(now instanceof Date) || !Number.isFinite(now.getTime())) return [];
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  if (!(end > start)) return [];
  const zones = new Map<string, string | null>();
  const events: TodayEvent[] = [];
  for (const routine of jobs) {
    if (!routine || typeof routine !== 'object' || !routine.id) continue;
    const zoneKey = typeof routine.timezone === 'string' ? routine.timezone : '';
    let tz = zones.get(zoneKey);
    if (tz === undefined) {
      tz = zoneOf(routine);
      zones.set(zoneKey, tz);
    }
    for (const occ of expandRoutine(routine, tz, start, end)) {
      events.push({
        hour: localHour(occ.at),
        at: occ.at,
        routine,
        profile: routine.profile ?? null,
        source: occ.source,
      });
    }
  }
  // Stable sort: occurrences at the same minute stay in job-list order
  events.sort((a, b) => a.at - b.at);
  return events;
}

// ---------------------------------------------------------------- sky palette (design/mock/js/today.js)

type RGB = readonly [number, number, number];
const SKY: readonly (readonly [number, RGB])[] = [
  [0, [40, 44, 52]],
  [4.6, [62, 68, 81]],
  [6, [243, 200, 190]],
  [7.4, [242, 228, 202]],
  [9.5, [208, 230, 240]],
  [15.2, [190, 220, 236]],
  [17.2, [240, 214, 170]],
  [18.4, [238, 188, 177]],
  [20, [78, 82, 104]],
  [22, [40, 44, 52]],
  [24, [40, 44, 52]],
];

function wrapHour(hour: number): number {
  if (!Number.isFinite(hour)) return 0;
  return ((hour % 24) + 24) % 24;
}

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function toHex([r, g, b]: RGB): string {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

/** The sky behind the moon ring at `hour` (wraps every 24 h): the mock's SKY stops, linearly mixed, as #rrggbb. */
export function skyColor(hour: number): string {
  const h = wrapHour(hour);
  for (let i = 1; i < SKY.length; i++) {
    const [bStop, bColor] = SKY[i];
    const [aStop, aColor] = SKY[i - 1];
    if (h <= bStop) {
      const t = bStop === aStop ? 0 : (h - aStop) / (bStop - aStop);
      return toHex(mixRgb(aColor, bColor, t));
    }
  }
  return toHex(SKY[0][1]);
}

function parseHex(bg: string): RGB | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(bg.trim());
  if (!m) return null;
  const hex = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

function relativeLuminance([r, g, b]: RGB): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(a: RGB, b: RGB): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const INK_DARK: RGB = [56, 58, 66]; // #383a42 (paper theme's ink)
const INK_LIGHT: RGB = [220, 223, 228]; // #dcdfe4 (night theme's ink)
const INK_BLACK: RGB = [0, 0, 0];
const INK_WHITE: RGB = [255, 255, 255];

/**
 * Text / icon ink over `bg` as #rrggbb. The mock's two inks are kept wherever they reach WCAG 4.5:1; over the
 * mid-tone dawn/dusk skies where neither does, pure black or white takes over so every hour passes 4.5:1.
 */
export function skyInkColor(bg: string): string {
  const parsed = parseHex(bg);
  if (!parsed) return toHex(INK_BLACK);
  const darkRatio = contrastRatio(parsed, INK_DARK);
  const lightRatio = contrastRatio(parsed, INK_LIGHT);
  if (Math.max(darkRatio, lightRatio) >= 4.5) return toHex(darkRatio >= lightRatio ? INK_DARK : INK_LIGHT);
  const blackRatio = contrastRatio(parsed, INK_BLACK);
  const whiteRatio = contrastRatio(parsed, INK_WHITE);
  return toHex(blackRatio >= whiteRatio ? INK_BLACK : INK_WHITE);
}

// ---------------------------------------------------------------- ring interactions and words

/** Signed shortest distance from `b` to `a` in hours, in [-12, 12] (positive: a is ahead of b). */
export function hourGap(a: number, b: number): number {
  let d = (a - b) % 24;
  if (d > 12) d -= 24;
  if (d < -12) d += 24;
  return d === 0 ? 0 : d;
}

/** Index of the event closest to `hour` on the 24 h ring; -1 when there are no events. Ties keep the earlier index. */
export function nearestEventIndex(events: readonly Pick<TodayEvent, 'hour'>[], hour: number): number {
  if (!events || !events.length) return -1;
  let best = -1;
  let bestGap = Infinity;
  for (let i = 0; i < events.length; i++) {
    const gap = Math.abs(hourGap(events[i].hour, hour));
    if (gap < bestGap) {
      best = i;
      bestGap = gap;
    }
  }
  return best;
}

function spanWords(minutes: number): string {
  if (minutes < 60) return `${minutes}分`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}時間${m}分` : `${h}時間`;
}

/**
 * Words beside a selected occurrence: 停止中 for a paused job, `30分後` / `1時間30分後` ahead,
 * `ついさっき` around now, and `25分前` / `2時間前` after its planned time. A past slot is only a scheduled
 * time (runs are not joined here), so it does not claim the routine finished.
 */
export function relativeLabel(event: Pick<TodayEvent, 'at' | 'routine'>, now: Date): string {
  const routine = event.routine;
  if (!routine.enabled && routine.state !== 'completed') return '停止中';
  const delta = Math.round((event.at - now.getTime()) / 60_000);
  const a = Math.abs(delta);
  if (delta > 0) return `${spanWords(a)}後`;
  if (a < 2) return 'ついさっき';
  return `${spanWords(a)}前`;
}
