// Routines on the gateway: list (HTTP `GET /api/cron/jobs`, or `cron.manage list` when dev-attach has no HTTP
// session), add / pause / resume / remove (`cron.manage`), and over HTTP only: edit (`PUT /api/cron/jobs/{id}`),
// run now / stop the live run (`POST …/trigger`, `…/cancel`), delivery targets, run history (`GET …/runs`) and a
// run's output (`session.transcript`). Pure TS over the HermesClient methods, so the bun tests drive it with a fake.
import { scopeOf } from '../../storage/account-scope';
import type { HermesClient, HermesSnapshot } from '../transport/client';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../transport/client';
import type { CronJobRow, CronManageResult, StoredTranscriptResult } from '../vendor/gateway-contract.generated';
import { lastResult, parseRepeat, parseRoutineName, routineName, sameSchedule, STATUS_WORD, type Freq, type RepeatInfo } from './routine-format';

export type RoutineClient = Pick<HermesClient, 'getSnapshot' | 'readRpc' | 'writeRpc' | 'requestJson'>;

/** One job, the same shape whether it came over HTTP (the job record) or `cron.manage list` (`_format_job`). */
export interface Routine {
  id: string;
  /** The `[bot:<profile>]` tag, lower case. */
  bot: string | null;
  title: string;
  /** Whose cron store holds the job (the write target). */
  profile: string | null;
  /** cron expression, `every 120m`, `once in 30m`, … */
  schedule: string;
  /** A one-off's time (ms). */
  runAt: number | null;
  /** Full over HTTP; the first 100 characters over `cron.manage list`. */
  prompt: string;
  enabled: boolean;
  state: string | null;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastStatus: string | null;
  /** Why the last run or delivery went wrong, or why the job is paused. */
  issue: string | null;
  deliver: string | null;
  repeat: RepeatInfo | null;
  continuity: boolean;
  /** `cron` / `interval` / `once` over HTTP; null from `cron.manage list`. */
  kind: string | null;
  /** Jobs whose last output this one reads (`self` or its own id is continuity). */
  contextFrom: string[];
  /** Where a failed run's report goes; null = the same as `deliver`. */
  failureDeliver: string | null;
  /** IANA zone the schedule is read in; null = the profile's. */
  timezone: string | null;
  /** Missed runs: true runs one catch-up, false skips them, null = Hermes' default. */
  catchUp: boolean | null;
  /** How late a missed cron slot may still run (minutes); null = computed. */
  graceMinutes: number | null;
  model: string | null;
  provider: string | null;
  /** Per-job toolset allowlist; `[]` allows no tools, null is the unrestricted default. */
  enabledToolsets: string[] | null;
  /** Never silently drop a restriction the create form cannot reproduce. */
  copyBlocked: string | null;
  /** A run is in flight under a live owner (`live_execution` of the HTTP list): it can be stopped. */
  live: boolean;
}

/**
 * Which gateway and account the client is on, to key caches by: the scope is `hermate-test` everywhere. dev-attach has
 * no origin or user, so it goes by the gateway instance.
 */
export function accountKey(s: Pick<HermesSnapshot, 'origin' | 'username' | 'devAttach' | 'runtime' | 'issuer' | 'subject'>): string {
  if (s.issuer) return scopeOf(s) ?? '';
  return s.devAttach ? `dev-attach\n${s.runtime?.instance_id ?? ''}` : `${s.origin ?? ''}\n${s.username ?? ''}`;
}

/** The profile the routine screens read and write. Under TEST_PROFILE_ONLY it is always the test profile. */
export function routineScope(profile?: string): string | undefined {
  return TEST_PROFILE_ONLY ? TEST_PROFILE : profile;
}

const ms = (v: unknown) => {
  const t = typeof v === 'string' ? Date.parse(v) : typeof v === 'number' ? v * 1000 : NaN;
  return Number.isFinite(t) ? t : null;
};
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const toolsetList = (v: unknown): string[] | null =>
  Array.isArray(v) ? v.flatMap((p) => (typeof p === 'string' && p.trim() ? [p.trim()] : [])) : null;
const toolsetKey = (v: readonly string[] | null | undefined) =>
  v == null ? null : v.map((p) => p.trim()).filter(Boolean).sort();
const sameToolsets = (a: readonly string[] | null | undefined, b: readonly string[] | null | undefined) =>
  JSON.stringify(toolsetKey(a)) === JSON.stringify(toolsetKey(b));
function unsupportedSetting(job: Record<string, unknown>): string | null {
  if (job.enabled_toolsets != null && !Array.isArray(job.enabled_toolsets)) return 'ツールの制限';
  if (job.no_agent || job.script) return 'スクリプト実行';
  if (job.monitor_script || job.monitor_url) return '監視スクリプト';
  if (job.skill || (Array.isArray(job.skills) ? job.skills.length : job.skills)) return 'スキル指定';
  if (job.workdir) return '作業ディレクトリ';
  if (job.base_url) return 'カスタム接続先';
  if (job.origin) return '作成元の会話への配信';
  if (job.interpreter || job.reasoning_effort || job.attach_to_session != null || job.wrap_response != null) return '詳細な実行設定';
  return null;
}
// Hermes also keeps a list form of deliver (`_normalize_deliver_value`); read it as its comma form
const targetsText = (v: unknown) =>
  Array.isArray(v) ? v.flatMap((p) => (typeof p === 'string' && p.trim() ? [p.trim()] : [])).join(',') || null : text(v);

/** The schedule string of an HTTP job (`schedule: {kind, expr, minutes, run_at, display}`) or a listed row. */
function scheduleOf(job: Record<string, unknown>): { schedule: string; runAt: number | null } {
  const s = job.schedule;
  if (s && typeof s === 'object') {
    const o = s as { kind?: string; expr?: string; minutes?: number; run_at?: string; display?: string };
    const runAt = o.kind === 'once' ? ms(o.run_at) : null;
    if (o.kind === 'cron' && o.expr) return { schedule: o.expr, runAt };
    if (o.kind === 'interval' && o.minutes) return { schedule: `every ${o.minutes}m`, runAt };
    return { schedule: text(o.display) ?? text(job.schedule_display) ?? '', runAt };
  }
  return { schedule: text(s) ?? text(job.schedule_display) ?? '', runAt: null };
}

export function toRoutine(job: Record<string, unknown>, scope?: string): Routine | null {
  const id = text(job.id) ?? text(job.job_id);
  if (!id) return null;
  const { bot, title } = parseRoutineName(text(job.name));
  const state = text(job.state);
  const refs = (Array.isArray(job.context_from) ? job.context_from : [job.context_from]).filter((r): r is string => typeof r === 'string');
  const sched = job.schedule && typeof job.schedule === 'object' ? (job.schedule as { kind?: unknown }) : null;
  return {
    id,
    bot,
    title,
    profile: text(job.profile) ?? scope ?? bot,
    ...scheduleOf(job),
    prompt: text(job.prompt) ?? text(job.prompt_preview) ?? '',
    enabled: job.enabled !== false && state !== 'paused',
    state,
    nextRunAt: ms(job.next_run_at),
    lastRunAt: ms(job.last_run_at),
    lastStatus: text(job.last_status),
    issue: text(job.last_fire_error) ?? text(job.last_delivery_error) ?? text(job.last_error) ?? text(job.paused_reason),
    deliver: targetsText(job.deliver),
    repeat: parseRepeat(job.repeat),
    // `continuity: true` is the job reading its own last output (context_from "self" / its id)
    continuity: job.continuity === true || refs.some((r) => r === 'self' || r === id),
    kind: text(sched?.kind),
    contextFrom: refs,
    failureDeliver: targetsText(job.failure_deliver),
    timezone: text(job.timezone),
    catchUp: typeof job.catch_up === 'boolean' ? job.catch_up : null,
    graceMinutes: typeof job.grace_minutes === 'number' ? job.grace_minutes : null,
    model: text(job.model),
    provider: text(job.provider),
    enabledToolsets: toolsetList(job.enabled_toolsets),
    copyBlocked: unsupportedSetting(job),
    live: !!job.live_execution,
  };
}

const noHttp = (e: unknown) => (e as Error | null)?.message === 'No HTTP session';

export async function fetchRoutines(client: RoutineClient, scope?: string): Promise<Routine[]> {
  let jobs: Record<string, unknown>[] | null = null;
  if (!client.getSnapshot().devAttach) {
    try {
      const raw = await client.requestJson<unknown>(`/api/cron/jobs?profile=${encodeURIComponent(scope ?? 'all')}`);
      jobs = Array.isArray(raw) ? raw : [];
    } catch (e) {
      if (!noHttp(e)) throw e;
    }
  }
  if (!jobs) {
    // `cron.manage` is not a read-only name, so even `list` goes through writeRpc (and its profile check)
    const res = await client.writeRpc<CronManageResult>('cron.manage', {
      action: 'list', include_disabled: true, ...(scope ? { profile: scope } : {}),
    });
    if (res.error) throw Error(res.error);
    const rows = (res.jobs ?? []) as CronJobRow[];
    // a gateway that ignored `profile` answers without `scoped`: keep only the scope's tagged jobs (Desktop does too)
    jobs = scope && res.scoped !== scope ? rows.filter((j) => parseRoutineName(j.name).bot === scope) : rows;
  }
  return jobs.flatMap((j) => (j && typeof j === 'object' ? [toRoutine(j, scope)] : [])).filter((r): r is Routine => !!r);
}

export interface NewRoutine {
  profile: string;
  title: string;
  prompt: string;
  schedule: string;
  repeat: number | null;
  deliver: string;
  continuity: boolean;
}

/** The cron tool refused (its `error`, e.g. an invalid schedule): words a person can act on, unlike transport errors. */
export class CronRefused extends Error {}

async function manage(client: RoutineClient, params: Record<string, unknown>): Promise<CronManageResult> {
  const res = await client.writeRpc<CronManageResult>('cron.manage', params);
  if (res.error || res.success === false) throw new CronRefused(res.error || '');
  return res;
}

/**
 * The job lands in the profile's own cron store (`profile`), so the instruction runs as written: Desktop's
 * delegation wrapper (routinePrompt) is only for a job kept in another profile's store.
 */
export function createRoutine(client: RoutineClient, r: NewRoutine): Promise<CronManageResult> {
  return manage(client, {
    action: 'add',
    name: routineName(r.profile, r.title),
    schedule: r.schedule,
    prompt: r.prompt.trim(),
    ...(r.repeat ? { repeat: r.repeat } : {}),
    ...(r.continuity ? { continuity: true } : {}),
    deliver: r.deliver,
    profile: r.profile,
  });
}

/** Everything the create form can set. `createRoutine` (cron.manage add) carries the basic subset. */
export interface NewRoutineAdvanced extends NewRoutine {
  failureDeliver: string | null;
  timezone: string;
  catchUp: boolean | null;
  graceMinutes: number | null;
  model: string;
  provider: string;
  /** Other jobs whose output the new routine reads (copied from a source routine; "self" is continuity). */
  contextFrom?: string[];
  /** A source routine's toolset allowlist (`[]` = no tools); null/undefined leaves it unrestricted. */
  enabledToolsets?: string[] | null;
}

/** Whether a new routine needs HTTP create: anything `cron.manage add` cannot carry (continuity can). */
export function needsHttpCreate(r: NewRoutineAdvanced): boolean {
  return !!r.failureDeliver?.trim() || !!r.timezone.trim() || r.catchUp !== null
    || r.graceMinutes !== null || !!r.model.trim() || !!r.provider.trim() || r.enabledToolsets != null
    || (r.contextFrom ?? []).some((ref) => ref.trim() && ref.trim().toLowerCase() !== 'self');
}

/** The CronJobCreate JSON body (failure_deliver is not part of it; it goes through PUT afterwards). */
export function newRoutinePayload(r: NewRoutineAdvanced): Record<string, unknown> {
  const others = (r.contextFrom ?? []).map((ref) => ref.trim()).filter((ref) => ref && ref.toLowerCase() !== 'self');
  const refs = [...new Set([...others, ...(r.continuity ? ['self'] : [])])];
  const body: Record<string, unknown> = {
    name: routineName(r.profile, r.title),
    prompt: r.prompt.trim(),
    schedule: r.schedule.trim(),
    deliver: r.deliver.trim() || 'local',
  };
  if (r.repeat != null) body.repeat = r.repeat;
  if (refs.length) body.context_from = refs;
  const timezone = r.timezone.trim();
  if (timezone) body.timezone = timezone;
  if (r.catchUp !== null) body.catch_up = r.catchUp;
  if (r.graceMinutes !== null) body.grace_minutes = r.graceMinutes;
  const model = r.model.trim();
  if (model) body.model = model;
  const provider = r.provider.trim();
  if (provider) body.provider = provider;
  if (r.enabledToolsets != null) body.enabled_toolsets = r.enabledToolsets.map((p) => p.trim()).filter(Boolean);
  return body;
}

// pause / resume / remove name the job in `name` (tui_gateway methods_tools.py: `jid = params.get("name")`)
const target = (r: Routine) => ({ name: r.id, ...(r.profile ? { profile: r.profile } : {}) });

export function setRoutineEnabled(client: RoutineClient, r: Routine, on: boolean): Promise<CronManageResult> {
  return manage(client, { action: on ? 'resume' : 'pause', ...target(r) });
}

export function removeRoutine(client: RoutineClient, r: Routine): Promise<CronManageResult> {
  return manage(client, { action: 'remove', ...target(r) });
}

/** Thrown when the connection has no HTTP session (dev-attach): edit, run now, stop and the run history are HTTP only. */
export class HttpRequired extends Error {
  constructor() {
    super('Needs an HTTP session');
  }
}
export class RunsUnavailable extends HttpRequired {}
/** 404, or the job is missing from its profile's list: removed, a one-off that finished, or never this profile's. */
export class RoutineGone extends Error {}
/** The job's settings changed on the server after the form loaded them: reload before saving. */
export class RoutineChanged extends Error {}
/** A split save (see updateRoutine) wrote everything but the run limit. */
export class RoutinePartlySaved extends Error {}
/** 409: a run is in flight or another scheduler claimed it, the provider cannot force a paused job, or the profile runs elsewhere. */
export class RoutineBusy extends Error {}
/** The server predates paused creation (`GET /api/cron/jobs/paused/{draft}`): never fall back to an armed create. */
export class PausedCreateUnsupported extends Error {}
/** The server has no POST /api/cron/jobs create route for advanced settings. */
export class CreateUnsupported extends Error {}
/** A copy cannot carry the source's mode or constraint without widening what the routine may do. */
export class CopyUnsupported extends Error {
  constructor(public readonly reason: string) {
    super(reason);
  }
}
/** A create request may have written the routine (or its follow-up failed): do not create another one. */
export class RoutineCreatePartial extends Error {
  constructor(
    public readonly stage: 'failure_deliver' | 'enabled_toolsets' | 'resume' | 'scheduler' | 'pause' | 'unconfirmed' | 'unknown',
    public readonly job: { id?: string; profile?: string } = {},
  ) {
    super(stage);
  }
}
/** 409 on paused creation: this draft may already be saved, or the profile runs elsewhere. */
export class RoutinePausedConflict extends Error {}

const statusOf = (e: unknown) => (e as { status?: number } | null)?.status;

/** HTTP with only no-session mapped to HttpRequired; the caller decides what each status means. */
async function httpRaw<T>(client: RoutineClient, path: string, init?: RequestInit): Promise<T> {
  if (client.getSnapshot().devAttach) throw new HttpRequired();
  try {
    return await client.requestJson<T>(path, init);
  } catch (e) {
    if (noHttp(e)) throw new HttpRequired();
    throw e;
  }
}

/** An HTTP call with the gateway's answers as the errors above; a transport failure (no status) is rethrown as is. */
async function http<T>(client: RoutineClient, path: string, init?: RequestInit): Promise<T> {
  try {
    return await httpRaw<T>(client, path, init);
  } catch (e) {
    if (e instanceof HttpRequired) throw e;
    const status = statusOf(e);
    if (status === 404) throw new RoutineGone();
    if (status === 409) throw new RoutineBusy();
    // the session drops the body, so the server's own words (an invalid schedule or zone) are not at hand
    if (status === 400 || status === 422) throw new CronRefused('');
    throw e;
  }
}

const q = (profile: string) => `?profile=${encodeURIComponent(profile)}`;
const jobPath = (id: string, profile: string, action = '') => `/api/cron/jobs/${encodeURIComponent(id)}${action}${q(profile)}`;
const ownerOf = (r: Routine) => {
  if (!r.profile) throw new RoutineGone();
  return r.profile;
};
const rows = (raw: unknown, profile: string) =>
  (Array.isArray(raw) ? raw : []).flatMap((j) => (j && typeof j === 'object' ? [toRoutine(j as Record<string, unknown>, profile)] : []));

/**
 * The job as its own profile's list has it, else RoutineGone. Hermes takes `?profile=` as a hint and acts on any
 * store holding the id, so every write checks first (a check, not a server lock).
 */
async function owned(client: RoutineClient, r: Routine): Promise<Routine> {
  const profile = ownerOf(r);
  const fresh = rows(await http<unknown>(client, `/api/cron/jobs${q(profile)}`), profile).find((x) => x?.id === r.id);
  if (!fresh || fresh.profile !== profile) throw new RoutineGone();
  return fresh;
}

/**
 * One job, fresh from `profile`'s store. Hermes takes `?profile=` as a hint and answers from any store holding the
 * id, so an answer owned by another profile counts as gone.
 */
export async function fetchRoutine(client: RoutineClient, id: string, profile: string): Promise<Routine> {
  const r = rows([await http<unknown>(client, jobPath(id, profile))], profile)[0];
  if (r?.id !== id || r.profile !== profile) throw new RoutineGone();
  return r;
}

/** The edit form's values (RoutineNew in edit mode). */
export interface RoutineEdit {
  title: string;
  prompt: string;
  schedule: string;
  /** Run limit; the completed count stays on the server. undefined: the form does not show it (Hermes re-derives it
   * when the schedule kind flips). */
  repeat?: number | null;
  deliver: string;
  failureDeliver: string | null;
  continuity: boolean;
  timezone: string;
  catchUp: boolean | null;
  graceMinutes: number | null;
  model: string;
  provider: string;
}

export function editOf(r: Routine): RoutineEdit {
  return {
    title: r.title, prompt: r.prompt, schedule: r.schedule, repeat: r.repeat?.times ?? null, deliver: r.deliver ?? '',
    failureDeliver: r.failureDeliver, continuity: r.continuity, timezone: r.timezone ?? '', catchUp: r.catchUp,
    graceMinutes: r.graceMinutes, model: r.model ?? '', provider: r.provider ?? '',
  };
}

const parts = (v: string | null) => (v ?? '').split(',').map((p) => p.trim()).filter((p) => p && p !== 'local').sort().join(',');
// a failure target of `local` (report nowhere) is not the same as none (report like a success)
const failParts = (v: string | null) => (v ?? '').split(',').map((p) => p.trim()).filter(Boolean).sort().join(',');
const opt = (v: string) => v.trim() || null;
/** A cron expression as Hermes' parse_schedule reads one: the only kind `grace_minutes` applies to (400 otherwise). */
export function isCronSchedule(s: string): boolean {
  const f = s.trim().split(/\s+/);
  return f.length >= 5 && !/^(every|in|once)$/i.test(f[0]) && f.slice(0, 5).every((x) => /^[A-Za-z\d*\-,/]+$/.test(x));
}

/** Whether the form offers a run limit: recurring schedules and advanced cron expressions (not one-offs / free text). */
export function repeatableSchedule(freq: Freq, schedule: string): boolean {
  return freq !== 'once' && (freq !== 'advanced' || isCronSchedule(schedule));
}

/** Keep only chat / inbox / local targets when the assignee changes: external platforms must be picked again. */
export function keepInternalDelivery(v: string | null, fallback: string | null = null): string | null {
  const parts = (v ?? '').split(',').map((p) => p.trim())
    .filter((p) => p && (p === 'inbox' || p === 'local' || p.startsWith('bot-chat')));
  return parts.length ? parts.join(',') : fallback;
}

/**
 * The kind Hermes' parse_schedule gives a schedule string, as far as it shows without parsing: a cron expression,
 * `every 2h` / `2h` (interval), `in …` / `once …` / a date (once); null for anything else (`every monday 9am` is
 * cron to Hermes). While the schedule is unchanged it is the job's own kind.
 */
export function editedKind(base: Pick<Routine, 'schedule' | 'kind'>, schedule: string): string | null {
  const t = schedule.trim();
  if (base.kind && sameSchedule(t, base.schedule)) return base.kind;
  if (isCronSchedule(t)) return 'cron';
  // parse_duration's units; a bare unit is 1 (`every hour`)
  if (/^(every\s+\d*|\d+)\s*(m|mins?|minutes?|h|hrs?|hours?|d|days?)$/i.test(t)) return 'interval';
  if (/^(in|once)\s/i.test(t) || /^\d{4}-\d{2}-\d{2}/.test(t)) return 'once';
  return null;
}

/**
 * The `updates` of `PUT /api/cron/jobs/{id}`: only the fields the form changed, in the stored shape. The name keeps
 * its `[bot:<profile>]` tag, `repeat` only its limit (Hermes keeps the completed count), continuity edits
 * `context_from` and keeps its other jobs; `continuity` itself is a create-only field.
 */
export function routineUpdates(base: Routine, e: RoutineEdit): Record<string, unknown> {
  const u: Record<string, unknown> = {};
  const title = e.title.trim();
  if (title && title !== base.title) u.name = base.bot ? routineName(base.bot, title) : title;
  if (e.prompt.trim() && e.prompt.trim() !== base.prompt) u.prompt = e.prompt.trim();
  if (e.schedule.trim() && !sameSchedule(e.schedule, base.schedule)) u.schedule = e.schedule.trim();
  const kind = editedKind(base, e.schedule);
  // with a new schedule, the limit is sent unless it is what Hermes would re-derive anyway
  if (e.repeat !== undefined && e.repeat !== (u.schedule !== undefined ? derivedLimit(base, kind) : base.repeat?.times ?? null)) u.repeat = e.repeat;
  // `local` (the run history only) is what Hermes stores for an empty deliver
  if (parts(e.deliver) !== parts(base.deliver)) u.deliver = e.deliver.trim() || 'local';
  if (failParts(e.failureDeliver) !== failParts(base.failureDeliver)) u.failure_deliver = opt(e.failureDeliver ?? '');
  if (e.continuity !== base.continuity) {
    const others = base.contextFrom.filter((r) => r !== 'self' && r !== base.id);
    u.context_from = e.continuity ? [...others, 'self'] : others;
  }
  if (opt(e.timezone) !== base.timezone) u.timezone = opt(e.timezone);
  if (e.catchUp !== base.catchUp) u.catch_up = e.catchUp;
  // grace is for cron only; off it a stored grace is dropped (Hermes keeps it and 400s the next zone edit), and a
  // schedule of unknown kind leaves it as it is
  if (kind === 'cron' ? e.graceMinutes !== base.graceMinutes : kind && base.graceMinutes !== null) u.grace_minutes = kind === 'cron' ? e.graceMinutes : null;
  if (opt(e.model) !== base.model) u.model = opt(e.model);
  if (opt(e.provider) !== base.provider) u.provider = opt(e.provider);
  return u;
}

/** The limit Hermes' `_rederive_repeat_for_schedule_change` leaves for a new schedule of `kind`; undefined: unknown. */
function derivedLimit(base: Routine, kind: string | null): number | null | undefined {
  const times = base.repeat?.times ?? null;
  if (!kind || !base.kind) return undefined;
  if (kind === base.kind) return times;
  if (kind === 'once' && times === null) return 1;
  return kind !== 'once' && base.kind === 'once' && times === 1 ? null : times;
}

/** The settings an edit could overwrite (not run bookkeeping such as next / last run or the completed count). */
const editKey = (r: Routine) =>
  JSON.stringify([r.bot, r.title, r.prompt, r.schedule, r.runAt, parts(r.deliver), failParts(r.failureDeliver), r.repeat?.times ?? null,
    r.contextFrom, r.timezone, r.catchUp, r.graceMinutes, r.model, r.provider, toolsetKey(r.enabledToolsets)]);

/** Whether two reads of a job have the same settings (an edit form's base is still current). */
export const sameSettings = (a: Routine, b: Routine) => editKey(a) === editKey(b);

/**
 * Saves an edit of `base` (as the form loaded it). The job must still be in its profile's list with the same
 * settings, else RoutineGone / RoutineChanged and the caller reloads: a check before the write, not a server lock.
 */
export async function updateRoutine(client: RoutineClient, base: Routine, edit: RoutineEdit): Promise<Routine> {
  const profile = ownerOf(base);
  const fresh = await owned(client, base);
  if (!sameSettings(fresh, base)) throw new RoutineChanged();
  const updates = routineUpdates(base, edit);
  if (!Object.keys(updates).length) return fresh;
  const put = (u: Record<string, unknown>) => http<unknown>(client, jobPath(base.id, profile), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ updates: u }),
  });
  // Hermes v0.23.6 leaves a schedule string sent with `repeat` unparsed, then fails on it (500) when the same update
  // names a zone or grace and a grace is in effect (update_job → validate_schedule_knobs): the limit goes second
  const grace = 'grace_minutes' in updates ? updates.grace_minutes : base.graceMinutes;
  const split = 'schedule' in updates && 'repeat' in updates && ('timezone' in updates || 'grace_minutes' in updates) && grace != null;
  const { repeat, ...rest } = updates;
  let job = await put(split ? rest : updates);
  if (split) job = await put({ repeat }).catch(() => { throw new RoutinePartlySaved(); });
  return rows([job], profile)[0] ?? fresh;
}

// ---------------------------------------------------------------- creating advanced options and paused copies

export interface CreatedRoutine {
  id: string;
  profile: string;
}

const isStopped = (r: Routine) => r.enabled === false && r.state === 'paused' && r.nextRunAt === null && !r.live;

/** `GET /api/cron/jobs/paused/{draft}`: the target the server will write, before any armed fallback could happen. */
async function pausedTargetOf(client: RoutineClient, draftId: string, profile: string): Promise<{ install: string; profile: string }> {
  let raw: unknown;
  try {
    raw = await httpRaw(client, `/api/cron/jobs/paused/${encodeURIComponent(draftId)}${q(profile)}`);
  } catch (e) {
    if (e instanceof HttpRequired) throw e;
    const status = statusOf(e);
    if (status === 404 || status === 405) throw new PausedCreateUnsupported();
    throw e;
  }
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const install = text(o?.install_id);
  const targetProfile = text(o?.profile);
  if (!install || targetProfile !== profile) throw new PausedCreateUnsupported();
  return { install, profile: targetProfile };
}

/** The paused-create response must prove the routine is saved paused, in the target profile, with no armed slot. */
function confirmedPaused(raw: unknown, profile: string): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const j = raw as Record<string, unknown>;
  return !!text(j.id) && text(j.profile) === profile && j.state === 'paused' && j.enabled === false
    && j.next_run_at === null && !j.live_execution;
}

/**
 * The one safe way to create a new routine paused: preflight the target, POST with expected_install/profile and
 * `paused: true`, prove the answer is paused in that profile and that `enabled_toolsets` survived. A server without
 * the route never falls back to ordinary creation, which could arm the job before its follow-up settings exist.
 */
async function createPaused(client: RoutineClient, r: NewRoutineAdvanced, draftId: string): Promise<Routine> {
  const target = await pausedTargetOf(client, draftId, r.profile);
  const path = `/api/cron/jobs/paused/${encodeURIComponent(draftId)}${q(r.profile)}`
    + `&expected_install=${encodeURIComponent(target.install)}&expected_profile=${encodeURIComponent(target.profile)}`;
  let raw: unknown;
  try {
    raw = await httpRaw(client, path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...newRoutinePayload(r), paused: true }),
    });
  } catch (e) {
    if (e instanceof HttpRequired) throw e;
    const status = statusOf(e);
    if (status === 404 || status === 405) throw new PausedCreateUnsupported();
    if (status === 400 || status === 422) throw new CronRefused('');
    if (status === 409) throw new RoutinePausedConflict();
    if (status === 424) throw new RoutineCreatePartial('scheduler', { profile: target.profile });
    if (status === undefined || status >= 500) throw new RoutineCreatePartial('unknown', { profile: target.profile });
    throw e;
  }
  if (!confirmedPaused(raw, target.profile)) {
    const id = text((raw as Record<string, unknown> | null)?.id) ?? undefined;
    throw new RoutineCreatePartial('unconfirmed', { id, profile: target.profile });
  }
  const created = rows([raw], target.profile)[0];
  if (!created) throw new RoutineCreatePartial('unconfirmed', { profile: target.profile });
  if (!sameToolsets(created.enabledToolsets, r.enabledToolsets)) {
    throw new RoutineCreatePartial('enabled_toolsets', { id: created.id, profile: target.profile });
  }
  return created;
}

/** The failure target is not in CronJobCreate: set it only after proving the paused job in its owner's list. */
async function applyFailureDeliver(client: RoutineClient, created: Routine, failureDeliver: string | null): Promise<Routine> {
  const target = (failureDeliver ?? '').trim();
  if (!target) return created;
  const profile = ownerOf(created);
  try {
    const fresh = await owned(client, created);
    if (!isStopped(fresh) || !sameSettings(created, fresh)) throw new Error('paused draft changed');
    const job = await http<unknown>(client, jobPath(created.id, profile), {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ updates: { failure_deliver: target } }),
    });
    const updated = rows([job], profile)[0];
    if (!updated || updated.id !== created.id || !confirmedPaused(job, profile) || !sameToolsets(updated.enabledToolsets, created.enabledToolsets)
      || failParts(updated.failureDeliver) !== failParts(target)) throw new Error('unverified');
    return updated;
  } catch {
    throw new RoutineCreatePartial('failure_deliver', { id: created.id, profile });
  }
}

/** Only after failure_deliver is proven saved does a new routine resume, through the existing toggle path. */
async function resumeCreated(client: RoutineClient, created: Routine, profile: string): Promise<Routine> {
  let res: CronManageResult;
  try {
    res = await setRoutineEnabled(client, created, true);
  } catch {
    throw new RoutineCreatePartial('resume', { id: created.id, profile });
  }
  const row = res.job && typeof res.job === 'object' ? rows([res.job], profile)[0] : null;
  if (row && (row.id !== created.id || row.profile !== profile || !row.enabled)) {
    throw new RoutineCreatePartial('resume', { id: created.id, profile });
  }
  return { ...created, enabled: true, state: row?.state ?? 'scheduled', nextRunAt: row?.nextRunAt ?? created.nextRunAt };
}

/** Create with advanced settings through POST /api/cron/jobs (cron.manage add cannot carry them). */
export async function createRoutineAdvanced(client: RoutineClient, r: NewRoutineAdvanced, draftId?: string): Promise<Routine> {
  if ((r.failureDeliver ?? '').trim()) {
    // failure_deliver is not part of CronJobCreate: never arm a job whose failure target is not saved yet
    const created = await createPaused(client, r, draftId ?? globalThis.crypto.randomUUID());
    const updated = await applyFailureDeliver(client, created, r.failureDeliver);
    return resumeCreated(client, updated, updated.profile ?? r.profile);
  }
  const profile = r.profile;
  let raw: unknown;
  try {
    raw = await httpRaw(client, `/api/cron/jobs${q(profile)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(newRoutinePayload(r)),
    });
  } catch (e) {
    if (e instanceof HttpRequired) throw e;
    const status = statusOf(e);
    if (status === 400 || status === 422) throw new CronRefused('');
    if (status === 404 || status === 405) throw new CreateUnsupported();
    if (status === 409) throw new RoutineBusy();
    if (status === 424) throw new RoutineCreatePartial('scheduler', { profile });
    if (status === undefined || status >= 500) throw new RoutineCreatePartial('unknown', { profile });
    throw e;
  }
  const created = rows([raw], profile)[0];
  if (!created) {
    const id = text((raw as Record<string, unknown> | null)?.id) ?? undefined;
    throw new RoutineCreatePartial('unknown', { id, profile });
  }
  return created;
}

/** Demo has no HTTP create: the existing RPC creates the copy, then pause (never a scheduled duplicate). */
async function duplicateViaRpc(client: RoutineClient, r: NewRoutineAdvanced): Promise<CreatedRoutine> {
  const made = await createRoutine(client, {
    profile: r.profile, title: r.title, prompt: r.prompt, schedule: r.schedule.trim(), repeat: r.repeat,
    deliver: r.deliver.trim() || 'local', continuity: r.continuity,
  });
  const id = text(made.job_id) ?? text(made.job?.job_id);
  if (!id) throw new RoutineCreatePartial('unconfirmed', { profile: r.profile });
  let paused: CronManageResult;
  try {
    paused = await manage(client, { action: 'pause', name: id, profile: r.profile });
  } catch {
    throw new RoutineCreatePartial('pause', { id, profile: r.profile });
  }
  if (paused.job?.enabled !== false || paused.job.state !== 'paused' || paused.job.job_id !== id) {
    throw new RoutineCreatePartial('unconfirmed', { id, profile: r.profile });
  }
  return { id, profile: r.profile };
}

/**
 * Duplicate as a new routine that is guaranteed paused. On a real server that is the separate paused-create route:
 * preflight the target, POST with expected_install/profile and `paused: true`, and confirm the paused answer and
 * preserved allowlist. A server without the route never falls back to ordinary creation, which could arm it.
 */
export async function duplicateRoutine(
  client: RoutineClient, r: NewRoutineAdvanced, draftId: string, source?: Routine,
): Promise<CreatedRoutine> {
  const blocked = source?.copyBlocked;
  if (blocked) throw new CopyUnsupported(blocked);
  const spec: NewRoutineAdvanced = source ? { ...r, enabledToolsets: source.enabledToolsets } : r;
  if (client.getSnapshot().demo) {
    if (spec.enabledToolsets != null) throw new CopyUnsupported('ツールの制限');
    return duplicateViaRpc(client, spec);
  }
  const created = await createPaused(client, spec, draftId);
  await applyFailureDeliver(client, created, spec.failureDeliver);
  return { id: created.id, profile: created.profile ?? spec.profile };
}

/**
 * Runs the job now and resolves when that run ends (Hermes answers after it). It delivers and counts like any run;
 * a paused job is resumed first (Hermes' forced fire), so the caller confirms that. The answer is the job after the
 * run; `state: 'completed'` when a one-off finished (and may have left the store). No retry here: a lost answer
 * does not say whether the run started.
 */
export async function triggerRoutine(client: RoutineClient, r: Routine, signal?: AbortSignal): Promise<Routine> {
  const profile = ownerOf(r);
  // a job paused or resumed elsewhere since the person confirmed: Hermes would resume a paused one, unasked
  if ((await owned(client, r)).enabled !== r.enabled) throw new RoutineChanged();
  const job = await http<unknown>(client, jobPath(r.id, profile, '/trigger'), { method: 'POST', signal });
  return rows([job], profile)[0] ?? { ...r, enabled: false, state: 'completed' };
}

/** Stops only the run in flight (`POST …/cancel`); the schedule stays. False when nothing was running. */
export async function cancelRoutineRun(client: RoutineClient, r: Routine): Promise<boolean> {
  await owned(client, r);
  const res = await http<{ cancelled?: unknown } | null>(client, jobPath(r.id, ownerOf(r), '/cancel'), { method: 'POST' });
  return res?.cancelled === true;
}

/** A place `deliver` / `failure_deliver` can name. `ready` false: the platform has no home channel set. */
export interface DeliveryTarget {
  id: string;
  name: string;
  ready: boolean;
}

/** `GET /api/cron/delivery-targets`: the profile's connected platforms and each Bot's chat, without `local`. */
export async function fetchDeliveryTargets(client: RoutineClient, profile: string): Promise<DeliveryTarget[]> {
  const res = await http<{ targets?: unknown } | null>(client, `/api/cron/delivery-targets${q(profile)}`);
  return (Array.isArray(res?.targets) ? res.targets : []).flatMap((t: Record<string, unknown> | null) => {
    const id = text(t?.id);
    return t && id && id !== 'local' ? [{ id, name: text(t.name) ?? id, ready: t.home_target_set !== false }] : [];
  });
}

export async function fetchRuns(client: RoutineClient, jobId: string, profile?: string | null, limit = 30): Promise<unknown> {
  if (client.getSnapshot().devAttach) throw new RunsUnavailable();
  const query = `${profile ? `profile=${encodeURIComponent(profile)}&` : ''}limit=${limit}`;
  try {
    return await client.requestJson<unknown>(`/api/cron/jobs/${encodeURIComponent(jobId)}/runs?${query}`);
  } catch (e) {
    throw noHttp(e) ? new RunsUnavailable() : e;
  }
}

/** The last thing the agent said in a run session (its result), or null. */
export async function fetchRunOutput(client: RoutineClient, sessionId: string, profile?: string | null): Promise<string | null> {
  const res = await client.readRpc<StoredTranscriptResult>('session.transcript', {
    session_id: sessionId, order: 'latest', limit: 20, ...(profile ? { profile } : {}),
  });
  const said = (res.rows ?? [])
    .map((row, i) => ({ row, i }))
    .filter(({ row }) => row.role === 'assistant' && typeof row.text === 'string' && row.text.trim());
  // newest by stored row id, else by time; the page order of `latest` is not part of the contract
  const key = ({ row, i }: (typeof said)[number]) => row.row_id ?? row.timestamp ?? i;
  const last = said.reduce<(typeof said)[number] | null>((best, x) => (!best || key(x) > key(best) ? x : best), null);
  return last ? (last.row.text as string).trim() : null;
}

// ---------------------------------------------------------------- run now / stop in words

export interface RunNotice {
  text: string;
  alert: boolean;
}

/** Runs `act` unless the one for `key` is still out, so a second tap does nothing (never a queued second run). */
export function singleFlight() {
  const out = new Set<string>();
  return async <T>(key: string, act: () => Promise<T>): Promise<T | undefined> => {
    if (out.has(key)) return undefined;
    out.add(key);
    try {
      return await act();
    } finally {
      out.delete(key);
    }
  };
}

/**
 * A run now that answered: `job` before, `after` the job after the run. A one-off that left the store comes back as
 * its old record marked completed, so an unchanged last run says nothing about this run's result.
 */
export function runNowNotice(job: Routine, after: Routine): RunNotice {
  const done = after.state === 'completed' ? '。予定していた実行はすべて終わりました' : '';
  if (after.lastRunAt === job.lastRunAt) return { text: `「${job.title}」を実行しました${done}。結果は実行履歴で確かめてください`, alert: false };
  if (after.lastStatus === 'cancelled') return { text: `「${job.title}」の実行は中止されました${done}`, alert: false };
  const last = lastResult(after.lastStatus, after.lastRunAt);
  const bad = last === 'error' || last === 'half';
  return { text: `「${job.title}」を実行しました${bad ? `: ${STATUS_WORD[last]}` : ''}${done}`, alert: bad };
}

/** Hermes records the stop and the run ends at its next check, so this is a request, not the end of the run. */
export function stopNotice(job: Routine, cancelled: boolean): RunNotice {
  return cancelled
    ? { text: `「${job.title}」の今回の実行に中止を求めました。止まるまで少しかかることがあります`, alert: false }
    : { text: '実行中の処理はありませんでした', alert: false };
}

/** A run now / stop that failed; a lost answer (no status) is not a failure of the run, so it says to check. */
export function runFailureNotice(e: unknown, job: Routine, what: 'run' | 'stop'): RunNotice {
  const text =
    e instanceof HttpRequired ? 'この接続ではできません。サインインして接続してください'
    : e instanceof RoutineGone ? `「${job.title}」が見つかりませんでした。削除されたか、完了しています`
    : e instanceof RoutineChanged ? `「${job.title}」がほかの場所で一時停止または再開されました。確かめてから、もう一度実行してください`
    : e instanceof RoutineBusy
      ? what === 'stop' ? '中止できませんでした。このプロファイルはほかの場所で動いています'
      : job.enabled ? 'すでに実行中か、ほかのスケジューラーが実行しています'
      : 'このサーバーでは一時停止中のまま実行できないか、すでに実行中です'
    : e instanceof CronRefused ? (what === 'run' ? '実行できませんでした' : '中止できませんでした')
    : what === 'run' ? '応答がありませんでした。実行が続いているかもしれません。実行履歴で確かめてください'
    : '中止できたか確かめられませんでした。実行履歴で確かめてください';
  return { text, alert: true };
}
