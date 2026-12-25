// The Today screen's pure logic: a routine's occurrences on the device's calendar day, the moon ring's sky
// palette, and the words around a selected occurrence. Pure TS (Intl only, no React Native), so
// `bun poc/test-today-timeline.ts` checks it without a simulator.
import { mix, readableInk, type Theme } from '../../theme/tokens';
import type { Routine } from './routines-api';
import { draftFromSchedule, draftSummary } from './routine-format';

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

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Convert an instant to the job's wall time encoded as UTC fields. Only formatted at the day's boundaries
 * (plus a binary search on an offset change), not once for every minute and every routine. */
function wallClock(zone: string) {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    return (ms: number) => {
      const p: Record<string, number> = {};
      for (const part of fmt.formatToParts(ms)) p[part.type] = Number(part.value);
      return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute);
    };
  } catch {
    return null;
  }
}

interface WallRange { start: number; end: number; offset: number }

/** Segments of the device day with constant zone offset. An overlap produces one cron flag (the first fold). */
function wallRanges(zone: string, start: number, end: number): WallRange[] {
  const wall = zone ? wallClock(zone) : null;
  const offsetAt = (ms: number) => wall ? wall(ms) - ms : -new Date(ms).getTimezoneOffset() * 60_000;
  const offset = offsetAt(start);
  const final = offsetAt(end - 60_000);
  if (offset === final) return [{ start, end, offset }];
  let lo = start, hi = end - 60_000;
  while (hi - lo > 60_000) {
    const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000;
    if (offsetAt(mid) === offset) lo = mid;
    else hi = mid;
  }
  return [{ start, end: hi, offset }, { start: hi, end, offset: final }];
}

function expandCron(spec: CronSpec, ranges: WallRange[]): number[] {
  const out: number[] = [];
  let previousEnd = -Infinity;
  for (const { start, end, offset } of ranges) {
    const from = Math.max(start + offset, previousEnd);
    const until = end + offset;
    previousEnd = until;
    for (let day = Math.floor(from / DAY) * DAY; day < until; day += DAY) {
      const d = new Date(day);
      const month = d.getUTCMonth() + 1;
      if (!spec.months.has(month) || !cronDayMatches(spec, d.getUTCFullYear(), month, d.getUTCDate())) continue;
      for (const h of spec.hours) for (const m of spec.minutes) {
        const at = day + h * HOUR + m * 60_000;
        if (at >= from && at < until) out.push(at - offset);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- schedule expansion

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

function onceAt(schedule: string, ranges: WallRange[]): number | null {
  const match = /^(?:(?:once )?at )?(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d\d)(?::(\d\d))?$/.exec(schedule);
  if (!match) {
    const iso = /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(schedule) ? Date.parse(schedule) : NaN;
    return Number.isFinite(iso) ? iso : null;
  }
  const [, year, month, day, hour, minute, second] = match.map(value => Number(value ?? 0));
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  if (new Date(wall).getUTCDate() !== day || month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return null;
  for (const { start, end, offset } of ranges) {
    if (wall >= start + offset && wall < end + offset) return wall - offset;
  }
  return null;
}

function expandInterval(r: Routine, minutes: number, start: number, end: number): number[] {
  const step = minutes * 60_000;
  const anchor = r.nextRunAt ?? r.lastRunAt;
  if (anchor === null || Math.abs(anchor) > 8.64e15 || !Number.isSafeInteger(step) || step < 60_000) return [];
  const first = Math.ceil((start - anchor) / step);
  const out: number[] = [];
  for (let k = r.nextRunAt === null ? Math.max(0, first) : first; anchor + k * step < end; k++) {
    out.push(anchor + k * step);
  }
  return out;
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
  const zones = new Map<string, WallRange[]>();
  const events: TodayEvent[] = [];
  for (const routine of jobs) {
    const zone = routine.timezone ?? '';
    let ranges = zones.get(zone);
    if (!ranges) {
      ranges = wallRanges(zone, start, end);
      zones.set(zone, ranges);
    }
    const schedule = routine.schedule.trim();
    const spec = parseCron(schedule);
    const interval = parseIntervalMinutes(schedule);
    const { nextRunAt, lastRunAt, repeat } = routine;
    let source: TodayEventSource;
    let slots: number[];
    if (routine.runAt !== null) {
      source = 'once';
      slots = [routine.runAt];
    } else if (spec) {
      source = 'cron';
      slots = expandCron(spec, ranges);
    } else if (interval !== null) {
      source = 'interval';
      slots = expandInterval(routine, interval, start, end);
    } else {
      // RPC relative one-offs ("once in 30m") are anchored at creation, never at viewing time.
      const once = onceAt(schedule, ranges);
      source = once === null ? 'fallback' : 'once';
      const at = once ?? nextRunAt;
      slots = at === null ? [] : [at];
    }
    let remaining = repeat?.times ? Math.max(0, repeat.times - repeat.completed) : Infinity;
    for (const at of slots) {
      if (at < start || at >= end || !Number.isFinite(at)) continue;
      if (remaining === 0 && at > (lastRunAt ?? -Infinity) && !(source === 'once' && routine.state === 'completed')) break;
      if (at > now.getTime()) remaining--;
      events.push({ at, hour: localHour(at), routine, profile: routine.profile, source });
    }
  }
  // Stable sort: occurrences at the same minute stay in job-list order
  events.sort((a, b) => a.at - b.at);
  return events;
}

/** A prompt is an instruction to the agent, not preview copy. Only describe recognised schedules. */
export function todayCardBody(job: Routine, output: string | null): string {
  const result = output?.trim();
  if (result) return result;
  const draft = draftFromSchedule(job.schedule);
  if (!job.enabled || job.state === 'completed' || draft.freq === 'advanced') {
    return '実行内容は「詳細」で確認できます。';
  }
  const summary = draftSummary(draft);
  return job.timezone ? `${summary}（${job.timezone}）` : summary;
}

/** The ring retains more sky than the list. Stars still follow the unblended time of day. */
export function todaySky(sky: string, theme: Theme, listed = false): string {
  return theme.dark ? mix(sky, theme.bg, listed ? 0.16 : 0.30) : sky;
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

/** Prefer the two paper inks. In the short twilight band where neither passes WCAG AA, use black or white. */
export function skyInkColor(bg: string): string {
  return readableInk(bg).toLowerCase();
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

/** A past slot is not proof of success. Only mark a completion in the matching minute. */
export function relativeLabel(event: Pick<TodayEvent, 'at' | 'routine'>, now: Date): string {
  const routine = event.routine;
  if (!routine.enabled && routine.state !== 'completed') return '停止中';
  const finished = routine.lastRunAt;
  if (routine.lastStatus === 'ok' && finished && finished <= now.getTime()
    && Math.floor(finished / 60_000) === Math.floor(event.at / 60_000)) {
    const minutes = Math.round((now.getTime() - finished) / 60_000);
    return minutes < 2 ? 'ついさっき完了' : `${spanWords(minutes)}前に完了`;
  }
  const delta = Math.round((event.at - now.getTime()) / 60_000);
  const a = Math.abs(delta);
  if (delta > 0) return `${spanWords(a)}後`;
  if (a < 2) return 'ついさっき';
  return `${spanWords(a)}前`;
}
