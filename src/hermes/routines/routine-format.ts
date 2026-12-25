// Routines (Hermes cron jobs) in words: the `[bot:<profile>] <title>` naming of Hermes Desktop (cron.tsx), the
// schedule strings cron/jobs.py parse_schedule accepts (v0.23.6) with their Japanese summaries, repeat limits,
// delivery targets and the run history. Pure TS (no React Native) so `bun poc/test-routines-inbox.ts` checks it.

// ---------------------------------------------------------------- naming

/** Desktop's tag (cron.tsx BOT_TAG_RE): which Bot a job belongs to. */
export const BOT_TAG_RE = /^\[bot:([a-z0-9][a-z0-9_-]*)\]\s*/i;
export const UNTITLED = '名前のないルーティン';

/** A cron id is unique within its owning profile, not across the Today tab. */
export const routineKey = (r: { id: string; profile: string | null }) => `${r.profile ?? ''}\n${r.id}`;

export function routineName(profile: string, title: string): string {
  return `[bot:${profile}] ${title.trim()}`;
}

export function parseRoutineName(name: string | null | undefined): { bot: string | null; title: string } {
  const raw = (name ?? '').trim();
  const m = BOT_TAG_RE.exec(raw);
  return { bot: m ? m[1].toLowerCase() : null, title: (m ? raw.slice(m[0].length) : raw).trim() || UNTITLED };
}

// ---------------------------------------------------------------- dates (device local time)

export const WEEK = ['日', '月', '火', '水', '木', '金', '土'] as const;
/** Weekday chips start on Monday (cron day numbers). */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

const pad2 = (n: number) => String(n).padStart(2, '0');
export const hm = (h: number, m: number) => `${h}:${pad2(m)}`;
export const clock = (ms: number) => {
  const d = new Date(ms);
  return hm(d.getHours(), d.getMinutes());
};
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
/** Calendar days from `now` to `ms` (0 today, -1 yesterday, 1 tomorrow). */
export function dayDiff(ms: number, now: Date): number {
  return Math.round((midnight(new Date(ms)) - midnight(now)) / 86_400_000);
}
function date(ms: number, now: Date, weekday: boolean): string {
  const d = new Date(ms);
  const year = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}/`;
  return `${year}${d.getMonth() + 1}/${d.getDate()}${weekday ? ` (${WEEK[d.getDay()]})` : ''}`;
}

/** A past run: 今日 7:00 / 昨日 7:00 / 12/7 (月) 7:00. */
export function runWhen(ms: number, now = new Date()): string {
  const diff = dayDiff(ms, now);
  return `${diff === 0 ? '今日' : diff === -1 ? '昨日' : date(ms, now, true)} ${clock(ms)}`;
}

/** The next run: 今日 7:00 / 明日 7:00 / 金曜 17:00 (within the week) / 12/25 9:00. */
export function nextWhen(ms: number, now = new Date()): string {
  const diff = dayDiff(ms, now);
  const day = diff === 0 ? '今日' : diff === 1 ? '明日' : diff > 1 && diff < 7 ? `${WEEK[new Date(ms).getDay()]}曜` : date(ms, now, false);
  return `${day} ${clock(ms)}`;
}

/** The time column of a list row: 7:00 (today) / 昨日 / 金曜 (this past week) / 12/4. */
export function shortWhen(ms: number, now = new Date()): string {
  const diff = dayDiff(ms, now);
  if (diff === 0) return clock(ms);
  if (diff === -1) return '昨日';
  if (diff < -1 && diff > -7) return `${WEEK[new Date(ms).getDay()]}曜`;
  return date(ms, now, false);
}

// ---------------------------------------------------------------- schedules

export type Freq = 'once' | 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'interval' | 'advanced';
export type Unit = 'm' | 'h' | 'd';

export const FREQS: readonly { value: Freq; label: string }[] = [
  { value: 'once', label: '1回' },
  { value: 'hourly', label: '毎時' },
  { value: 'daily', label: '毎日' },
  { value: 'weekdays', label: '平日' },
  { value: 'weekly', label: '毎週' },
  { value: 'monthly', label: '毎月' },
  { value: 'interval', label: '間隔' },
  { value: 'advanced', label: '高度な式（cron）' },
];
export const UNIT_WORD: Record<Unit, string> = { m: '分', h: '時間', d: '日' };

/** The form state of RoutineNew's schedule picker. */
export interface ScheduleDraft {
  freq: Freq;
  hour: number;
  minute: number;
  /** hourly: the minute of a `m * * * *` schedule; null keeps the legacy `every 1h` shape. */
  hourlyMinute: number | null;
  /** cron day numbers, 0 = Sunday … 6 = Saturday */
  weekdays: number[];
  monthday: number;
  onceN: number;
  onceUnit: Unit;
  /** Selected device-local wall time, sent as an absolute instant. */
  onceAt?: number;
  intervalN: number;
  intervalUnit: Unit;
  /** 詳細: the schedule string as typed (cron expression or Hermes' own words). */
  raw: string;
}

export function defaultDraft(): ScheduleDraft {
  return { freq: 'daily', hour: 8, minute: 0, hourlyMinute: null, weekdays: [1], monthday: 1, onceN: 1, onceUnit: 'h', intervalN: 30, intervalUnit: 'm', raw: '' };
}

/** The minutes a new hourly routine can pick (the hour stays `*` in its cron expression). */
export const HOURLY_MINUTES = [0, 15, 30, 45] as const;
/** Inline candidates (design/mock/js/daily.js routineedit): the rest is typed in a small auxiliary field. */
export const MONTHDAY_PRESETS = [1, 5, 10, 15, 20, 25, 28] as const;
export const INTERVAL_PRESETS: readonly { n: number; unit: Unit }[] = [
  { n: 10, unit: 'm' }, { n: 30, unit: 'm' }, { n: 1, unit: 'h' }, { n: 6, unit: 'h' }, { n: 2, unit: 'd' },
];
export const ONCE_PRESETS: readonly { n: number; unit: Unit }[] = [
  { n: 30, unit: 'm' }, { n: 1, unit: 'h' },
];

export function onceTimes(now = new Date()) {
  const at = (day: number, hour: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + day, hour).getTime();
  const tonight = at(0, 21);
  return [
    { value: String(tonight), label: '今夜 21:00', disabled: tonight <= now.getTime() },
    { value: String(at(1, 9)), label: '明日 9:00' },
  ];
}

const clampInt = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(n) ? n : lo)));
/** The inline clock steps: ±1 hour wraps within a day, ±5 minutes within the hour (mock `hh` / `mm`). */
export const stepHour = (hour: number, delta: number) => ((clampInt(hour, 0, 23) + delta) % 24 + 24) % 24;
export const stepMinute = (minute: number, delta: number) => ((clampInt(minute, 0, 59) + delta) % 60 + 60) % 60;

const daysOf = (list: number[]) => [...new Set(list.map((d) => clampInt(d, 0, 6)))];
const dayWords = (list: number[]) => WEEK_ORDER.filter((d) => list.includes(d)).map((d) => WEEK[d]).join('・');

/** True when the frequency takes a time of day. */
export const timedFreq = (f: Freq) => f === 'daily' || f === 'weekdays' || f === 'weekly' || f === 'monthly';
/** True when the frequency can stop after a number of runs (the 回数の上限 row). */
export const repeatableFreq = (f: Freq) => f !== 'once' && f !== 'advanced';

/**
 * The schedule string for `cron.manage add`. A one-off is `in <n><unit>`: v0.23.6 reads a bare `30m` as a
 * recurring interval (cron/jobs.py parse_schedule), so the mock's `30m` would never stop.
 */
export function composeSchedule(d: ScheduleDraft): string {
  const m = clampInt(d.minute, 0, 59);
  const h = clampInt(d.hour, 0, 23);
  switch (d.freq) {
    case 'once':
      if (d.onceAt != null) return new Date(d.onceAt).toISOString();
      return `in ${clampInt(d.onceN, 1, 9999)}${d.onceUnit}`;
    case 'hourly':
      // existing `every 1h` drafts keep their shape; a new pick is a minute cron expression
      return d.hourlyMinute === null ? 'every 1h' : `${clampInt(d.hourlyMinute, 0, 59)} * * * *`;
    case 'daily':
      return `${m} ${h} * * *`;
    case 'weekdays':
      return `${m} ${h} * * 1-5`;
    case 'weekly':
      return `${m} ${h} * * ${daysOf(d.weekdays).sort((a, b) => a - b).join(',') || '1'}`;
    case 'monthly':
      return `${m} ${h} ${clampInt(d.monthday, 1, 31)} * *`;
    case 'interval':
      return `every ${clampInt(d.intervalN, 1, 9999)}${d.intervalUnit}`;
    case 'advanced':
      return d.raw.trim();
  }
}

/** The line under the picker: 毎日 21:30 に実行します（10 回まで）. */
export function draftSummary(d: ScheduleDraft, repeat: number | null = null): string {
  const t = hm(clampInt(d.hour, 0, 23), clampInt(d.minute, 0, 59));
  const days = daysOf(d.weekdays);
  const base = {
    once: d.onceAt != null ? `${nextWhen(d.onceAt)}（端末の時刻）に 1 回だけ実行します`
      : `${clampInt(d.onceN, 1, 9999)} ${UNIT_WORD[d.onceUnit]}後に 1 回だけ実行します`,
    hourly: d.hourlyMinute === null ? '1 時間ごとに実行します' : `毎時 ${clampInt(d.hourlyMinute, 0, 59)} 分に実行します`,
    daily: `毎日 ${t} に実行します`,
    weekdays: `月曜〜金曜の ${t} に実行します`,
    weekly: `毎週${dayWords(days.length ? days : [1])}曜の ${t} に実行します`,
    monthly: `毎月 ${clampInt(d.monthday, 1, 31)} 日の ${t} に実行します${d.monthday > 28 ? '（その日がない月は休み）' : ''}`,
    interval: `${clampInt(d.intervalN, 1, 9999)} ${UNIT_WORD[d.intervalUnit]}ごとに実行します`,
    advanced: '入力した式のとおりに実行します',
  }[d.freq];
  return repeat && repeatableFreq(d.freq) ? `${base}（${repeat} 回まで）` : base;
}

const INT = /^\d+$/;
const DURATION = /^(\d+)\s*([mhd])$/i;

/** Whether two schedule strings mean the same to Hermes as far as words go: `every 2h` = `every 120m`. */
export function sameSchedule(a: string, b: string): boolean {
  const norm = (x: string) => {
    const t = x.trim().toLowerCase().replace(/\s+/g, ' ');
    const every = /^every (\d+) ?([mhd])$/.exec(t);
    return every ? `every ${toMinutes(Number(every[1]), every[2])}m` : t;
  };
  return norm(a) === norm(b);
}

/**
 * The picker's state for an existing job's schedule: one of the picker's shapes when it composes back to the same
 * schedule, else 詳細 with the string as written. So an untouched picker never changes the schedule.
 */
export function draftFromSchedule(schedule: string): ScheduleDraft {
  const s = schedule.trim();
  const base = defaultDraft();
  const tries: ScheduleDraft[] = [];
  const [m, h, dom, mon, dow] = s.split(/\s+/);
  // `m * * * *` is the picker's hourly form (new routines); `every 1h` stays the legacy hourly form
  if (INT.test(m ?? '') && h === '*' && dom === '*' && mon === '*' && dow === '*') {
    const minute = Number(m);
    if (minute >= 0 && minute <= 59) tries.push({ ...base, freq: 'hourly', hourlyMinute: minute });
  }
  if (INT.test(m ?? '') && INT.test(h ?? '')) {
    const t = { ...base, minute: Number(m), hour: Number(h) };
    tries.push({ ...t, freq: 'daily' }, { ...t, freq: 'weekdays' });
    if (/^[0-6](,[0-6])*$/.test(dow ?? '')) tries.push({ ...t, freq: 'weekly', weekdays: dow.split(',').map(Number) });
    if (INT.test(dom ?? '')) tries.push({ ...t, freq: 'monthly', monthday: Number(dom) });
  }
  const every = /^every\s+(\d+)\s*([mhd])$/i.exec(s);
  if (every) {
    const min = toMinutes(Number(every[1]), every[2]);
    const [n, unit]: [number, Unit] = min % 1440 === 0 ? [min / 1440, 'd'] : min % 60 === 0 ? [min / 60, 'h'] : [min, 'm'];
    tries.push({ ...base, freq: 'hourly' }, { ...base, freq: 'interval', intervalN: n, intervalUnit: unit });
  }
  return tries.find((d) => sameSchedule(composeSchedule(d), s)) ?? { ...base, freq: 'advanced', raw: s };
}

function everyLabel(minutes: number): string {
  if (minutes === 60) return '毎時';
  if (minutes % 1440 === 0) return minutes === 1440 ? '毎日' : `${minutes / 1440} 日ごと`;
  if (minutes % 60 === 0) return `${minutes / 60} 時間ごと`;
  return `${minutes} 分ごと`;
}
const toMinutes = (n: number, unit: string) => n * ({ m: 1, h: 60, d: 1440 }[unit.toLowerCase() as Unit] ?? 1);

/** Words for a 5-field cron expression, or null when it is not one of the picker's shapes. */
function cronLabel(expr: string): string | null {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const [m, h, dom, mon, dow] = f;
  if (!INT.test(m) || mon !== '*') return null;
  if (h === '*' && dom === '*' && dow === '*') return `毎時 ${Number(m)} 分`;
  if (!INT.test(h)) return null;
  const t = hm(Number(h), Number(m));
  if (dom === '*' && dow === '*') return `毎日 ${t}`;
  if (dom === '*' && /^(1-5|mon-fri)$/i.test(dow)) return `平日 ${t}`;
  if (dom === '*' && /^[0-7](,[0-7])*$/.test(dow)) return `毎週 ${dayWords(dow.split(',').map((d) => Number(d) % 7))}曜 ${t}`;
  if (INT.test(dom) && dow === '*') return `毎月 ${Number(dom)} 日 ${t}`;
  return null;
}

/**
 * A job's schedule in words (the chip on a card): 毎日 7:00 / 毎週 金曜 17:00 / 毎月 25 日 9:00 / 2 時間ごと /
 * 1 回 · 12/10 9:00. `schedule` is the job's schedule string (cron expression, `every 120m`, `once in 30m`, …);
 * `runAt` the one-off's time when known. Anything else is shown as written.
 */
export function scheduleLabel(schedule: string | null | undefined, runAt?: number | null, now = new Date()): string {
  const s = (schedule ?? '').trim();
  if (!s) return '—';
  const cron = cronLabel(s);
  if (cron) return cron;
  const every = /^every\s+(.+)$/i.exec(s)?.[1].trim() ?? s;
  const dur = DURATION.exec(every);
  if (dur) return everyLabel(toMinutes(Number(dur[1]), dur[2]));
  if (/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(s) && Number.isFinite(Date.parse(s))) {
    return `1 回 · ${nextWhen(Date.parse(s), now)}`;
  }
  if (/^(once|in)\b/i.test(s)) {
    if (runAt) return `1 回 · ${nextWhen(runAt, now)}`;
    const at = /^once at (\d{4})-(\d{2})-(\d{2}) (\d{1,2}):(\d{2})$/.exec(s);
    if (at) return `1 回 · ${Number(at[2])}/${Number(at[3])} ${hm(Number(at[4]), Number(at[5]))}`;
    const rel = DURATION.exec(s.replace(/^(once in|in)\s+/i, ''));
    if (rel) return `1 回 · ${rel[1]} ${UNIT_WORD[rel[2].toLowerCase() as Unit]}後`;
  }
  return s;
}

// ---------------------------------------------------------------- repeat limit

/** `repeat` as the HTTP job record keeps it ({times, completed}) or as `cron.manage list` prints it. */
export interface RepeatInfo {
  times: number | null;
  completed: number;
}

export function parseRepeat(raw: unknown): RepeatInfo | null {
  if (raw && typeof raw === 'object') {
    const r = raw as { times?: unknown; completed?: unknown };
    return { times: typeof r.times === 'number' ? r.times : null, completed: typeof r.completed === 'number' ? r.completed : 0 };
  }
  if (typeof raw === 'number') return { times: raw, completed: 0 };
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (s === 'forever') return { times: null, completed: 0 };
  if (s === 'once') return { times: 1, completed: 0 };
  const done = /^(\d+)\/(\d+)$/.exec(s);
  if (done) return { times: Number(done[2]), completed: Number(done[1]) };
  const times = /^(\d+) times$/.exec(s);
  return times ? { times: Number(times[1]), completed: 0 } : null;
}

export const REPEAT_OPTIONS: readonly (number | null)[] = [null, 1, 5, 30];
export const repeatOptionLabel = (n: number | null) => (n ? `${n}回` : 'なし');

/** なし / 10 回まで / 3 / 10 回. */
export function repeatLabel(r: RepeatInfo | null): string {
  if (!r?.times) return 'なし';
  return r.completed ? `${r.completed} / ${r.times} 回` : `${r.times} 回まで`;
}

// ---------------------------------------------------------------- delivery

export type DeliverChoice = 'bot-chat' | 'inbox' | 'both';

export const deliverValue = (c: DeliverChoice): string => (c === 'both' ? 'bot-chat,inbox' : c);

const isChat = (p: string) => p === 'bot-chat' || p.startsWith('bot-chat:');

/** `chats`: whose Bot chats get the result, a profile per `bot-chat:<profile>` and null for a bare `bot-chat` (the job's own). */
export function parseDeliver(raw: string | null | undefined): { chats: (string | null)[]; inbox: boolean; other: boolean } {
  const parts = (raw ?? '').split(',').map((p) => p.trim().toLowerCase()).filter(Boolean);
  const chats = [...new Set(parts.filter(isChat).map((p) => p.slice('bot-chat:'.length).trim() || null))];
  // `local` keeps the output on the server only (the run history), so it is no target of its own
  return { chats, inbox: parts.includes('inbox'), other: parts.some((p) => p !== 'local' && p !== 'inbox' && !isChat(p)) };
}

/**
 * For the detail sheets: コハルのチャット / 受信トレイ / コハルのチャットと受信トレイ / 実行履歴のみ. `bot` is the job's own Bot;
 * `nameOf` names the Bot a `bot-chat:<profile>` target points at.
 */
export function deliverLabel(raw: string | null | undefined, bot: string, nameOf: (profile: string) => string = (p) => p): string {
  const d = parseDeliver(raw);
  const names = [...new Set(d.chats.map((c) => (c ? nameOf(c) : bot)))];
  const parts = [names.length && `${names.join('・')}のチャット`, d.inbox && '受信トレイ', d.other && 'ほかのサービス'].filter(Boolean);
  return parts.length ? parts.join('と') : '実行履歴のみ';
}

/** For a card's last line: チャットに届く / 受信トレイに届く / 履歴のみ. */
export function deliverShort(raw: string | null | undefined): string {
  const d = parseDeliver(raw);
  const parts = [d.chats.length && 'チャット', d.inbox && '受信トレイ', d.other && 'ほかのサービス'].filter(Boolean);
  return parts.length ? `${parts.join('と')}に届く` : '履歴のみ';
}

// ---------------------------------------------------------------- results and run history

export type RunStatus = 'ok' | 'half' | 'error' | 'running';
export type LastResult = RunStatus | 'none';

export const STATUS_WORD: Record<RunStatus, string> = {
  ok: '成功',
  half: '送信できなかった実行',
  error: '失敗',
  running: '実行中',
};

/** A job's `last_status` (ok / error / delivery_failed / blocked_config …) as a result kind. */
export function lastResult(lastStatus: string | null | undefined, lastRunAt: number | null): LastResult {
  const s = (lastStatus ?? '').trim();
  if (!s) return lastRunAt ? 'ok' : 'none';
  return s === 'ok' || s === 'delivery_queued' ? 'ok' : s === 'delivery_failed' ? 'half' : 'error';
}

export interface RunRow {
  id: string;
  /** The run's session (for its transcript); null for a script-only output or a ledger row. */
  sessionId: string | null;
  startedAt: number;
  endedAt: number | null;
  status: RunStatus;
  /** What the server said went wrong (the title's reason after ` · `), if anything. */
  reason: string | null;
  preview: string;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const FAILED_TITLE = /^(FAILED|ERROR|MISSED|CANCELLED|DELIVERY FAILED)\b(?:\s*·\s*(.*))?/;

/** A failed delivery is different from a failed execution, even if its failure notice also failed. */
function outcomeOf(raw: unknown): RunStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const { status, delivery_outcome } = raw as { status?: unknown; delivery_outcome?: unknown };
  if (status === 'completed') return delivery_outcome === 'failed' ? 'half' : 'ok';
  if (status === 'failed' || status === 'cancelled' || status === 'missed') return 'error';
  return null;
}

/**
 * `GET /api/cron/jobs/{id}/runs` rows (sessions in /api/sessions shape, newest first) as run rows. A row's
 * `execution_outcome` (newer servers) decides its result and is never overridden by the job's `last_status`;
 * older rows keep the title / `end_reason` / scheduler heuristics, with `last_status` marking the newest finished
 * run (delivery_failed → half).
 */
export function normalizeRuns(raw: unknown, job?: { lastStatus?: string | null }): RunRow[] {
  const list = Array.isArray(raw) ? raw : Array.isArray((raw as { runs?: unknown })?.runs) ? (raw as { runs: unknown[] }).runs : [];
  const resolved = list
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string')
    .map((r): { row: RunRow; fromOutcome: boolean } => {
      const id = r.id as string;
      const started = num(r.started_at) ?? num(r.last_active) ?? 0;
      const ended = num(r.ended_at);
      const failed = FAILED_TITLE.exec(str(r.title).trim());
      // `is_active` is only activity within 300 s; the scheduler still holding the run is the real answer
      const owned = typeof r.scheduler_owned === 'boolean' ? r.scheduler_owned : r.is_active === true;
      const fromOutcome = outcomeOf(r.execution_outcome);
      let status = fromOutcome;
      if (!status) {
        if (failed) status = failed[1] === 'DELIVERY FAILED' ? 'half' : 'error';
        else if (ended === null) status = owned ? 'running' : 'error';
        else status = /error|fail/i.test(str(r.end_reason)) ? 'error' : 'ok';
      }
      const script = str(r.source) === 'cron_output' || id.startsWith('cron_output:');
      return {
        row: {
          id,
          sessionId: script ? null : id,
          startedAt: started * 1000,
          endedAt: ended === null ? null : ended * 1000,
          status,
          reason: (status === 'error' || status === 'half') ? failed?.[2]?.trim() || null : null,
          preview: str(r.preview).trim(),
        },
        fromOutcome: fromOutcome !== null,
      };
    })
    .sort((a, b) => b.row.startedAt - a.row.startedAt);
  const newest = resolved.find((r) => r.row.status !== 'running');
  const last = lastResult(job?.lastStatus, null);
  if (newest && !newest.fromOutcome && newest.row.status === 'ok' && (last === 'half' || last === 'error')) newest.row.status = last;
  return resolved.map((r) => r.row);
}

/** 42 秒 / 3 分 12 秒 / 1 時間 5 分; — when the run has no length (still running, or a script-only output). */
export function durationLabel(run: Pick<RunRow, 'startedAt' | 'endedAt'>): string {
  if (run.endedAt === null || run.endedAt <= run.startedAt) return '—';
  const s = Math.round((run.endedAt - run.startedAt) / 1000);
  if (s < 60) return `${s} 秒`;
  if (s < 3600) return s % 60 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${s / 60} 分`;
  return `${Math.floor(s / 3600)} 時間 ${Math.floor((s % 3600) / 60)} 分`;
}

/** Scheduled slots have minute precision, not an execution id. Never guess between runs or open a neighbour. */
export function findRunForFocus(runs: readonly RunRow[], focusAt: number, previous = false): RunRow | null {
  const minute = Math.floor(focusAt / 60_000);
  const matches = runs.filter((run) => {
    const at = previous ? run.endedAt ?? run.startedAt : run.startedAt;
    return Math.floor(at / 60_000) === minute;
  });
  return matches.length === 1 ? matches[0] : null;
}

export type RunGroupName = '今週' | '先週' | 'それ以前';
export type TodayRunGroupName = '今日' | '今週' | 'それ以前';

/** Monday 0:00 of `now`'s week, `weeksBack` weeks earlier (local time; Date arithmetic keeps midnight across DST). */
export function startOfWeek(now: Date, weeksBack = 0): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) - 7 * weeksBack).getTime();
}

function groupBy<T extends { startedAt: number }, N extends string>(rows: T[], name: (t: number) => N): { name: N; runs: T[] }[] {
  const groups: { name: N; runs: T[] }[] = [];
  for (const row of [...rows].sort((a, b) => b.startedAt - a.startedAt)) {
    const n = name(row.startedAt);
    const g = groups.find((x) => x.name === n) ?? groups[groups.push({ name: n, runs: [] }) - 1];
    g.runs.push(row);
  }
  return groups;
}

/** 今週 / 先週 / それ以前 (weeks start on Monday), newest first; empty groups are left out. */
export function groupRuns<T extends { startedAt: number }>(rows: T[], now = new Date()): { name: RunGroupName; runs: T[] }[] {
  const week = startOfWeek(now);
  const prev = startOfWeek(now, 1);
  return groupBy(rows, (t): RunGroupName => (t >= week ? '今週' : t >= prev ? '先週' : 'それ以前'));
}

/** 今日 / 今週 / それ以前 (today = the device's calendar day, weeks start on Monday), newest first; empty groups are left out. */
export function groupRunsToday<T extends { startedAt: number }>(rows: T[], now = new Date()): { name: TodayRunGroupName; runs: T[] }[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const week = startOfWeek(now);
  return groupBy(rows, (t): TodayRunGroupName => (t >= today ? '今日' : t >= week ? '今週' : 'それ以前'));
}
