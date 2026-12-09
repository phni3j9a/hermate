// Routines on the gateway: list (HTTP `GET /api/cron/jobs`, or `cron.manage list` when dev-attach has no HTTP
// session), add / pause / resume / remove (`cron.manage`), run history (`GET /api/cron/jobs/{id}/runs`) and a run's
// output (`session.transcript`). Pure TS over the HermesClient methods, so the bun test drives it with a fake.
import type { HermesClient, HermesSnapshot } from '../transport/client';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../transport/client';
import type { CronJobRow, CronManageResult, StoredTranscriptResult } from '../vendor/gateway-contract.generated';
import { parseRepeat, parseRoutineName, routineName, type RepeatInfo } from './routine-format';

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
}

/**
 * Which gateway and account the client is on, to key caches by: the scope is `hermate-test` everywhere. dev-attach has
 * no origin or user, so it goes by the gateway instance.
 */
export function accountKey(s: Pick<HermesSnapshot, 'origin' | 'username' | 'devAttach' | 'runtime'>): string {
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
  const refs = Array.isArray(job.context_from) ? job.context_from : typeof job.context_from === 'string' ? [job.context_from] : [];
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
    deliver: text(job.deliver),
    repeat: parseRepeat(job.repeat),
    // `continuity: true` is the job reading its own last output (context_from "self" / its id)
    continuity: job.continuity === true || refs.some((r) => r === 'self' || r === id),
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

// pause / resume / remove name the job in `name` (tui_gateway methods_tools.py: `jid = params.get("name")`)
const target = (r: Routine) => ({ name: r.id, ...(r.profile ? { profile: r.profile } : {}) });

export function setRoutineEnabled(client: RoutineClient, r: Routine, on: boolean): Promise<CronManageResult> {
  return manage(client, { action: on ? 'resume' : 'pause', ...target(r) });
}

export function removeRoutine(client: RoutineClient, r: Routine): Promise<CronManageResult> {
  return manage(client, { action: 'remove', ...target(r) });
}

/** Thrown when the connection has no HTTP session (dev-attach): the run history is HTTP only. */
export class RunsUnavailable extends Error {
  constructor() {
    super('Run history needs an HTTP session');
  }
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
