// `scheduled` wake markers — the client copy of `hermes_cli/kanban_db_schedule.py`
// (`SCHEDULED_UNTIL=<ISO8601 with TZ offset>`). Pure TS; instants are epoch ms
// here (Hermes stores epoch seconds).

export const SCHEDULED_UNTIL_TOKEN = 'SCHEDULED_UNTIL';

const pad2 = (n: number) => String(n).padStart(2, '0');
const pad4 = (n: number) => String(n).padStart(4, '0');
const pad3 = (n: number) => String(n).padStart(3, '0');

/** Local-time ISO8601 with the device's numeric UTC offset, e.g. `2026-10-14T09:30:00+09:00`. */
export function formatLocalIso(value: Date | number = new Date()): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) throw new RangeError('Invalid date');
  const ms = d.getMilliseconds();
  const frac = ms ? `.${pad3(ms)}` : '';
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return `${pad4(d.getFullYear())}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
    + `T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}${frac}`
    + `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}

const INSTANT_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:[.,](\d{1,6}))?(Z|z|[+-]\d{2}:?\d{2})?)?$/;

function localInstant(y: number, mo: number, day: number, hh: number, mi: number, ss: number, ms: number): number | null {
  const d = new Date(0);
  d.setFullYear(y, mo - 1, day);
  d.setHours(hh, mi, ss, ms);
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== day
    || d.getHours() !== hh || d.getMinutes() !== mi || d.getSeconds() !== ss) return null;
  return d.getTime();
}

function utcInstant(y: number, mo: number, day: number, hh: number, mi: number, ss: number, ms: number, offsetMin: number): number | null {
  const base = new Date(0);
  base.setUTCFullYear(y, mo - 1, day);
  base.setUTCHours(hh, mi, ss, ms);
  if (base.getUTCFullYear() !== y || base.getUTCMonth() !== mo - 1 || base.getUTCDate() !== day
    || base.getUTCHours() !== hh || base.getUTCMinutes() !== mi || base.getUTCSeconds() !== ss) return null;
  return base.getTime() - offsetMin * 60_000;
}

/**
 * ISO8601 instant -> epoch ms, or null when unreadable. Mirrors
 * `parse_until_iso`'s accepted `fromisoformat` subset (naive stamps read as
 * device local time, date-only as local midnight).
 */
export function parseUntilIso(text: string): number | null {
  const m = INSTANT_RE.exec(String(text ?? '').trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), day = Number(m[3]);
  if (mo < 1 || mo > 12 || day < 1 || day > 31) return null;
  if (m[4] === undefined) {
    if (y < 1) return null;
    return localInstant(y, mo, day, 0, 0, 0, 0);
  }
  const hh = Number(m[4]), mi = Number(m[5]), ss = m[6] === undefined ? 0 : Number(m[6]);
  if (hh > 23 || mi > 59 || ss > 59) return null;
  const ms = m[7] === undefined ? 0 : Number(m[7].padEnd(3, '0').slice(0, 3));
  const zone = m[8];
  if (zone === undefined) {
    if (y < 1) return null;
    return localInstant(y, mo, day, hh, mi, ss, ms);
  }
  if (zone === 'Z' || zone === 'z') return utcInstant(y, mo, day, hh, mi, ss, ms, 0);
  const sign = zone[0] === '-' ? -1 : 1;
  const digits = zone.slice(1).replace(':', '');
  const oh = Number(digits.slice(0, 2)), om = Number(digits.slice(2, 4));
  if (oh > 23 || om > 59) return null;
  return utcInstant(y, mo, day, hh, mi, ss, ms, sign * (oh * 60 + om));
}

/** Build the exact `block_reason` Hermes reads for a timed `scheduled` park. */
export function buildScheduleBlockReason(when: Date | number | string = new Date()): string {
  let d: Date;
  if (typeof when === 'string') {
    const parsed = parseUntilIso(when);
    d = new Date(parsed ?? when);
  } else {
    d = new Date(when);
  }
  if (Number.isNaN(d.getTime())) throw new RangeError('Invalid scheduled time');
  return `${SCHEDULED_UNTIL_TOKEN}=${formatLocalIso(d)}`;
}

const MARKER_INSTANT_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:[.,]\d{1,6})?(?:Z|z|[+-]\d{2}:?\d{2})?)?/;
const MARKER_SEP_RE = /^\s*[=:]\s*/;
const MARKER_UNREAD_RE = /^[.,:]?\d|^:|^[Tt]\d/;
const MARKER_TAIL_PUNCT = ',;)]}>."\'`';
const MARKER_LEAD_PUNCT = '`\'"([<{';
const MARKER_STRIP_PUNCT = '`\'"()[]<>';

const stripChars = (value: string, chars: string, side: 'both' | 'start') => {
  let start = 0, end = value.length;
  while (start < end && chars.includes(value[start])) start++;
  if (side === 'both') while (end > start && chars.includes(value[end - 1])) end--;
  return value.slice(start, end);
};

const markerToken = (value: string) => stripChars(value.trim().split(/[\s,;]/, 1)[0] ?? '', MARKER_STRIP_PUNCT, 'both');

export interface ParsedScheduledMarker {
  /** Raw instant text; null = no marker found. Non-null with null deadline = unreadable marker. */
  raw: string | null;
  /** Epoch ms when accepted; null when absent or unreadable. */
  deadline: number | null;
}

/**
 * Mirror of `kanban_db_schedule.parse_scheduled_marker`: extracts the first
 * `SCHEDULED_UNTIL=<ISO8601>` marker from `text`. Trailing prose is ignored;
 * date-only means local midnight; a partially matched time is unreadable.
 */
export function parseScheduledMarker(text?: string | null): ParsedScheduledMarker {
  const source = text ?? '';
  const at = source.indexOf(SCHEDULED_UNTIL_TOKEN);
  if (at < 0) return { raw: null, deadline: null };
  const rest = source.slice(at + SCHEDULED_UNTIL_TOKEN.length);
  const sep = MARKER_SEP_RE.exec(rest);
  if (!sep) return { raw: markerToken(rest), deadline: null };
  let value = rest.slice(sep[0].length);
  while (value && MARKER_LEAD_PUNCT.includes(value[0])) value = value.slice(1);
  const instant = MARKER_INSTANT_RE.exec(value);
  if (!instant) return { raw: markerToken(value), deadline: null };
  const tail = value.slice(instant[0].length);
  if (tail && !/\s/.test(tail[0]) && !MARKER_TAIL_PUNCT.includes(tail[0])) {
    return { raw: markerToken(value), deadline: null };
  }
  const after = tail.trimStart();
  if (MARKER_UNREAD_RE.test(after)) return { raw: markerToken(value), deadline: null };
  const raw = instant[0];
  const stamp = raw.replace(/,/g, '.');
  const iso = /[Zz]$/.test(stamp) ? `${stamp.slice(0, -1)}+00:00` : stamp;
  return { raw, deadline: parseUntilIso(iso) };
}

/** Epoch ms of a valid `SCHEDULED_UNTIL` marker, or null (absent or unreadable). */
export function scheduledUntilFromReason(reason?: string | null): number | null {
  return parseScheduledMarker(reason).deadline;
}
