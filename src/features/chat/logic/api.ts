import { TEST_PROFILE, TEST_PROFILE_ONLY, type HermesClient } from '../../../hermes/transport/client';
import type {
  AdmissionStatus, CanonicalCorrectionResult,
  ConfigGetResult, ConfigSetResult, ProfilesConfigureResult, StoredTranscriptResult, TranscriptMessage,
  ModelOptionsResult,
  CommandsCatalogResult, CompleteSlashResult, SessionContextBreakdownResult, PromptReceiptResult,
} from '../../../hermes/vendor/gateway-contract.generated';
import { currentAccount, onAccountChange } from '../../../storage/account-data';
import type { ReasoningLevel } from '../../../storage/prefs-store';
import { normalizeHttpSession, normalizeLiveSession } from './history';
import { parseDirective, type Directive } from './slash';
import { matchesQuery } from './thread-search';
import { receiptOutcome, transcript, type ChatSnapshot, type Wire } from './thread';
import { normalizeApprovalMode, type ApprovalMode, type SessionFast } from './model-controls';
export type ChatTransport = Pick<HermesClient, 'readRpc' | 'writeRpc' | 'getSnapshot' | 'requestJson' | 'requestHttp'>;
export const chatProfile = () => (TEST_PROFILE_ONLY ? TEST_PROFILE : 'default');
/** Every call names its profile: the normal chat's (chatProfile) unless a Bot Chat passes its Bot's. */
const routed = (p: Wire, profile = chatProfile()) => ({ ...p, profile });
export const uuid = (): string =>
  globalThis.crypto?.randomUUID?.() ??
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const n = (Math.random() * 16) | 0;
    return (c === 'x' ? n : (n & 3) | 8).toString(16);
  });
export const effortLabels = {
  none: 'オフ',
  minimal: '最小',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '特高',
  max: '最大',
  ultra: 'ウルトラ',
} as const;
export type HermesEffort = keyof typeof effortLabels;
export const toHermesEffort = (e: ReasoningLevel): HermesEffort => (e === 'off' ? 'none' : e);
export const fromHermesEffort = (e: HermesEffort): ReasoningLevel => (e === 'none' ? 'off' : e);
export const shortModelName = (m: string) => m.split('/').pop() || m;
const noHttp = (e: unknown) => String(e).includes('No HTTP session');
async function live(t: ChatTransport, profile = chatProfile()) {
  // picker: the rows' cwd (gateway/session_picker_fields.py)
  const v = await t.readRpc<{ sessions: Wire[] }>('session.list', routed({ scope: 'live', limit: 50, picker: true }, profile));
  return v.sessions.map(normalizeLiveSession).filter((r) => r.id);
}
/** Session id → whether its live owner runs a turn now (`execution_state`), hidden and archived chats too. */
export async function liveRunning(t: ChatTransport, profile = chatProfile()) {
  const v = await t.readRpc<{ sessions: Wire[] }>('session.list', routed({ scope: 'live', limit: 200, include_hidden: true }, profile));
  return new Map(
    v.sessions.flatMap((r) => [r.session_id, r.id].filter((id) => !!id).map((id) => [String(id), r.running === true] as const)),
  );
}
export const PAGE_SIZE = 50;
export const SEARCH_LIMIT = 100;
export const sessionsPath = (archived: boolean, limit: number, offset = 0, profile = chatProfile()) =>
  `/api/sessions?limit=${limit}&offset=${offset}&archived=${archived ? 'only' : 'exclude'}&order=recent&exclude_sources=cron&profile=${encodeURIComponent(profile)}`;
export async function listSessions(
  t: ChatTransport, { archived = false, offset = 0, size = PAGE_SIZE } = {}, profile = chatProfile(),
) {
  const raw: Wire[] = [];
  let count = 0, hasMore = false;
  try {
    while (count < size) {
      const limit = Math.min(100, size - count);
      const start = offset + count;
      const { sessions, total } = await t.requestJson<{ sessions: Wire[]; total?: number }>(sessionsPath(archived, limit, start, profile));
      raw.push(...sessions);
      // Hermes can append pins from outside the requested window. Display them, but don't skip ahead.
      count += Math.min(sessions.length, limit);
      hasMore = sessions.length >= limit && (typeof total !== 'number' || start + limit < total);
      if (!hasMore) break;
    }
  } catch (e) {
    if (!noHttp(e)) throw e;
    const sessions = await live(t, profile);
    // Older live pickers omit archive status entirely; they can only serve unclassified live history.
    const known = sessions.filter((r) => r.archived != null);
    const matches = !archived && !known.length ? sessions : known.filter((r) => r.archived === archived);
    if (archived && !matches.length && (!known.length || known.length < sessions.length))
      throw Error('この接続ではアーカイブの状態を確認できません');
    return { rows: matches, count: matches.length, hasMore: false };
  }
  const rows = raw.map(normalizeHttpSession).filter((r) => r.id);
  // the HTTP rows only know `is_active` (activity within 300 s); a failed live read shows none running
  const running = await liveRunning(t, profile).catch(() => null);
  return {
    rows: running ? rows.map((r) => ({ ...r, running: running.get(r.id) ?? false })) : rows,
    count,
    hasMore,
  };
}
export async function searchSessions(t: ChatTransport, q: string, profile = chatProfile(), excludeSources?: string) {
  q = q.trim();
  if (!q) return [];
  try {
    const v = await t.requestJson<{ results: Wire[] }>(
      `/api/sessions/search?q=${encodeURIComponent(q)}&limit=${SEARCH_LIMIT}&profile=${encodeURIComponent(profile)}` +
        (excludeSources ? `&exclude_sources=${encodeURIComponent(excludeSources)}` : ''),
    );
    return v.results.map(normalizeHttpSession).filter((r) => r.id);
  } catch (e) {
    if (!noHttp(e)) throw e;
    return (await live(t, profile)).filter((r) => (r.title + ' ' + r.preview).toLowerCase().includes(q.toLowerCase()));
  }
}
export type TimelineEntry = { row_id: number; preview: string; timestamp: number };
type TimelinePage = { entries: TimelineEntry[]; pagination: { has_more: boolean; next_cursor: number | null } };
const timelineLimit = 5;
async function historyRead<T>(t: ChatTransport, id: string, path: string, profile = chatProfile()) {
  try {
    return await t.requestJson<T>(`/api/sessions/${encodeURIComponent(id)}/${path}&profile=${encodeURIComponent(profile)}`);
  } catch (e) {
    if (noHttp(e)) throw Error('この接続では以前の依頼を検索できません');
    if (path.startsWith('messages/around') && ((e as { status?: number })?.status === 404 || /HTTP 404/.test(String(e))))
      throw Error('この依頼は開けませんでした（圧縮などで位置が変わった可能性があります）');
    throw e;
  }
}
export async function searchTimeline(t: ChatTransport, id: string, query: string, profile = chatProfile()) {
  const matches = matchesQuery(query);
  const entries: TimelineEntry[] = [];
  let cursor = 0;
  for (let i = 0; i < timelineLimit; i++) {
    const page = await historyRead<TimelinePage>(t, id, `timeline?limit=500&after_row_id=${cursor}`, profile);
    entries.push(...page.entries.filter((e) => Number.isSafeInteger(e.row_id) && e.row_id > 0 && typeof e.preview === 'string' && matches(e.preview)));
    const next = page.pagination.next_cursor;
    if (!page.pagination.has_more) return { entries, truncated: false };
    if (!next || !Number.isSafeInteger(next) || next <= cursor) break;
    cursor = next;
  }
  return { entries, truncated: true };
}
export async function messagesAround(t: ChatTransport, id: string, entry: TimelineEntry, profile = chatProfile()) {
  if (!Number.isSafeInteger(entry.row_id) || entry.row_id <= 0) throw Error('依頼の位置を確認できません');
  type StoredRow = TranscriptMessage & { id: number; display_content?: unknown };
  const page = await historyRead<{ messages: StoredRow[] }>(t, id, `messages/around?limit=120&row_id=${entry.row_id}`, profile);
  const visible = page.messages.filter((r) => r.display_kind !== 'hidden').map((r) => ({
    ...r, row_id: r.id, content: r.display_content ?? r.content,
  }));
  return transcript(visible, 'around');
}
// Hermes reuses a subscription on the same socket; temporary counter reads must not detach a pane.
const leases = new WeakMap<ChatTransport, Map<string, number>>();
/** Count one lease on an already-acquired subscription (e.g. a canonical chat opened outside these helpers). */
export function retainChatLease(t: ChatTransport, subscriptionId: string | null | undefined) {
  if (!subscriptionId) return;
  const map = leases.get(t) ?? new Map<string, number>();
  map.set(subscriptionId, (map.get(subscriptionId) ?? 0) + 1);
  leases.set(t, map);
}
function lease(t: ChatTransport, v: ChatSnapshot) {
  if (!v.session_id) throw Error('セッション情報が不正です');
  retainChatLease(t, v.subscription_id);
  return v;
}
export function createChat(
  t: ChatTransport,
  {
    model,
    provider,
    reasoning,
    cwd,
    profile = chatProfile(),
    title,
  }: {
    model?: string | null; provider?: string | null; reasoning?: HermesEffort; cwd?: string | null;
    profile?: string; title?: string | null;
  } = {},
) {
  return t
    .writeRpc<ChatSnapshot>(
      'session.create',
      routed({
        source: 'gui',
        ...(model && { model }),
        ...(provider && { provider }),
        ...(reasoning && { reasoning }),
        // a picked project's folder; without one the server starts in its own default (プロジェクトなし)
        ...(cwd && { cwd, cwd_explicit: true }),
        ...(title && { title }),
      }, profile),
    )
    .then((v) => lease(t, v));
}
export const resumeChat = (t: ChatTransport, id: string, profile?: string) =>
  t.writeRpc<ChatSnapshot>('session.resume', routed({ session_id: id }, profile)).then((v) => lease(t, v));
export const loadTranscript = (t: ChatTransport, id: string, cursor?: string, profile = chatProfile()) =>
  t.readRpc<StoredTranscriptResult>(
    'session.transcript',
    routed({ session_id: id, ...(cursor && { cursor }), limit: 50, order: 'latest' }, profile),
  );
export async function detachChat(t: ChatTransport, id: string, sub: string, profile?: string) {
  const map = leases.get(t),
    count = map?.get(sub) ?? 1;
  if (count > 1) {
    map?.set(sub, count - 1);
    return;
  }
  map?.delete(sub);
  await t.writeRpc('session.detach', routed({ session_id: id, subscription_id: sub }, profile));
}
/** Read the stored rows without replacing the screen's subscription or its display transcript. */
export async function readChatSnapshot(t: ChatTransport, id: string, profile = chatProfile()) {
  const s = await resumeChat(t, id, profile);
  try {
    return s;
  } finally {
    if (s.subscription_id) await detachChat(t, s.session_id, s.subscription_id, profile);
  }
}
/** One session's archived flag and title from the profile-scoped HTTP detail read. */
export async function sessionMeta(
  t: ChatTransport,
  id: string,
  profile = chatProfile(),
): Promise<{ archived: boolean | null; title?: string }> {
  try {
    const r = await t.requestJson<Wire>(
      `/api/sessions/${encodeURIComponent(id)}?profile=${encodeURIComponent(profile)}`,
    );
    const v = r?.archived;
    const archived = typeof v === 'boolean' ? v : v === 0 || v === 1 ? v === 1 : null;
    const rawTitle = typeof r?.title === 'string' ? r.title.trim() : '';
    return { archived, ...(rawTitle ? { title: rawTitle } : {}) };
  } catch (e) {
    const status = (e as { status?: number })?.status;
    if (noHttp(e) || status === 404 || /HTTP 404/.test(String(e))) return { archived: null };
    throw e;
  }
}
/** One session's archived flag from the profile-scoped HTTP detail read; null when unavailable or missing. */
export async function sessionArchived(t: ChatTransport, id: string, profile = chatProfile()): Promise<boolean | null> {
  return (await sessionMeta(t, id, profile)).archived;
}
export type Fence = { revision?: number | null; generation?: number | null };
async function counters(t: ChatTransport, id: string, profile = chatProfile()): Promise<Fence> {
  try {
    const r = await t.requestJson<Wire>(
      `/api/sessions/${encodeURIComponent(id)}/mutation-snapshot?profile=${encodeURIComponent(profile)}`,
    );
    return {
      revision: typeof r.runtime_revision === 'number' ? r.runtime_revision : null,
      generation: typeof r.runtime_generation === 'number' ? r.runtime_generation : null,
    };
  } catch (e) {
    if (!noHttp(e)) throw e;
    const s = await readChatSnapshot(t, id, profile);
    return { revision: s.revision, generation: s.execution_generation };
  }
}
// A lost reply may hide a committed child. Replay its exact receipt key and fences before reading new counters.
const pendingBranches = new Map<string, Wire>();
onAccountChange(() => pendingBranches.clear());
// storage_unavailable can follow the commit (result projection, the child's auto-resume)
const unknownOutcome = (e: unknown) => {
  const reason = (e as { data?: Wire })?.data?.reason;
  return !reason || reason === 'storage_unavailable';
};
export async function mutateSession(
  t: ChatTransport,
  id: string,
  operation: 'rename' | 'sidebar' | 'archive' | 'delete' | 'model' | 'reasoning' | 'compress' | 'branch',
  payload: Wire,
  f: Fence = {},
  timeoutMs?: number,
  profile = chatProfile(),
) {
  const owner = currentAccount();
  const fenced = ['delete', 'model', 'reasoning', 'compress', 'branch'].includes(operation);
  const key = operation === 'branch' ? JSON.stringify([profile, id, operation, payload]) : '';
  const replay = key && pendingBranches.get(key);
  if (replay) {
    try {
      const result = await t.writeRpc<Wire>('session.mutate', replay, timeoutMs);
      pendingBranches.delete(key);
      return result;
    } catch (e) {
      if (unknownOutcome(e)) throw e;
      const reason = (e as { data?: Wire })?.data?.reason;
      pendingBranches.delete(key);
      if (reason !== 'revision_conflict' && reason !== 'stale_generation') throw e;
      f = { generation: f.generation };
    }
  }
  let original = f.generation;
  for (let attempt = 0; ; attempt++) {
    if (f.revision == null || (fenced && f.generation == null)) f = await counters(t, id, profile);
    if (f.revision == null || (fenced && f.generation == null)) throw Error('セッション情報を取得できません');
    original ??= f.generation;
    if (fenced && original != null && f.generation !== original) throw Error('セッションが更新されました');
    const params = routed({
      session_id: id,
      request_id: uuid(),
      expected_revision: f.revision,
      ...(fenced && { expected_generation: f.generation }),
      operation,
      payload,
    }, profile);
    try {
      const result = await t.writeRpc<Wire>('session.mutate', params, timeoutMs);
      if (result.confirm_required || result.status === 'confirmation_required')
        throw Error(
          typeof result.confirm_message === 'string' ? result.confirm_message : 'モデルの変更には確認が必要です',
        );
      return result;
    } catch (e) {
      if (key && unknownOutcome(e)) {
        if (owner === currentAccount()) pendingBranches.set(key, params);
        throw e;
      }
      // compress is not retried: its paid summary ran before the commit found the conflict
      if (
        attempt || operation === 'compress' ||
        !(/revision[ _]conflict/i.test(String(e)) || (e as { data?: Wire })?.data?.reason === 'revision_conflict')
      )
        throw e;
      f = await counters(t, id, profile);
    }
  }
}
export const branchSession = async (
  t: ChatTransport, id: string, throughMessageId: number, f?: Fence, profile = chatProfile(), title?: string | null,
) => {
  if (!Number.isSafeInteger(throughMessageId) || throughMessageId <= 0) throw Error('invalid_params');
  const name = typeof title === 'string' ? title.trim() : '';
  const payload = { through_message_id: throughMessageId, ...(name && { title: name }) };
  const { branched_session_id: child } = await mutateSession(t, id, 'branch', payload, f, undefined, profile);
  if (typeof child !== 'string' || !child.trim() || child.trim() === id) throw Error('分岐先の会話を取得できません');
  return child.trim();
};
export const renameSession = (t: ChatTransport, id: string, title: string, f?: Fence, profile = chatProfile()) =>
  mutateSession(t, id, 'rename', { title }, f, undefined, profile);
export const setPinned = (t: ChatTransport, id: string, pinned: boolean, f?: Fence, profile = chatProfile()) =>
  mutateSession(t, id, 'sidebar', { pinned }, f, undefined, profile);
export const setArchived = (t: ChatTransport, id: string, archived: boolean, f?: Fence, profile = chatProfile()) =>
  mutateSession(t, id, 'archive', { archived }, f, undefined, profile);
export const deleteSession = (t: ChatTransport, id: string, f?: Fence, profile = chatProfile()) =>
  mutateSession(t, id, 'delete', {}, f, undefined, profile);
/**
 * A lost answer leaves the outcome 'uncertain' and is never resent here. v0.23.6 `prompt.receipt` needs the
 * admission_id that answer carried, so the user's explicit retry replays the SAME submission_id instead: the
 * server dedupes it to the existing admission (persistence/authority/admissions.py `admit`, "exact replay").
 * logic/submission.ts confirms such an outcome after a reconnect (pending input_id, else prompt.receipt).
 */
export async function submitPrompt(
  t: ChatTransport,
  id: string,
  text: string,
  submissionId = uuid(),
  attachments: { path: string; mime: string }[] = [],
  profile?: string,
) {
  let result: Wire;
  try {
    result = await t.writeRpc<Wire>(
      'prompt.submit',
      routed({ session_id: id, submission_id: submissionId, text, ...(attachments.length && { attachments }) }, profile),
    );
  } catch (e) {
    if (!/timeout|timed out|disconnect|not connected|network|socket|connection|transport|closed/i.test(String(e)))
      throw e;
    result = { status: 'unknown' };
  }
  return { submissionId, result, outcome: receiptOutcome(result) };
}
/** An admission's state (gateway/session_controls.py `receipt`): queued / started / unknown / terminal + outcome.
 *  Only by admission_id: a submission whose answer was lost has none to ask with. */
export const promptReceipt = (t: ChatTransport, id: string, admissionId: string, profile?: string) =>
  t.readRpc<PromptReceiptResult>('prompt.receipt', routed({ session_id: id, admission_id: admissionId }, profile));
/** A correction targets exactly one running generation; unlike prompt.submit it has no submission id. */
export const steerSession = (t: ChatTransport, id: string, generation: number, text: string, profile?: string) =>
  t.writeRpc<CanonicalCorrectionResult>('session.steer', routed({ session_id: id, execution_generation: generation, text }, profile));
/** Retire the old admission and append the edit under a fresh submission id. */
export const replaceQueued = (t: ChatTransport, id: string, admissionId: string, submissionId: string, text: string, profile?: string) =>
  t.writeRpc<AdmissionStatus>('prompt.replace_queued', routed({ session_id: id, admission_id: admissionId, submission_id: submissionId, text }, profile));
/** Transfer a queued admission to the turn running when the owner handles the request. */
export const steerQueued = (t: ChatTransport, id: string, admissionId: string, profile?: string) =>
  t.writeRpc<AdmissionStatus>('prompt.steer_queued', routed({ session_id: id, admission_id: admissionId }, profile));
/** A cancel racing a claim can interrupt that admission even if the viewer still sees it queued. */
export const cancelPrompt = (t: ChatTransport, id: string, admissionId: string, profile?: string) =>
  t.writeRpc<AdmissionStatus>('prompt.cancel', routed({ session_id: id, admission_id: admissionId }, profile));
// --- slash commands (gateway/session_commands.py, session_discovery.py): every value a string, closed key sets.
// Under the test guard readRpc sends only *.catalog of these; the rest name the test profile through writeRpc.
export const completeSlash = (t: ChatTransport, text: string, sessionId?: string | null, profile?: string) =>
  t.writeRpc<CompleteSlashResult>('complete.slash', routed({ text, ...(sessionId && { session_id: sessionId }) }, profile));
export const commandsCatalog = (t: ChatTransport, sessionId?: string | null, profile?: string) =>
  t.readRpc<CommandsCatalogResult>('commands.catalog', routed(sessionId ? { session_id: sessionId } : {}, profile));
/** `command`: the typed line without its slash (`title 新しい名前`). */
export const slashExec = (t: ChatTransport, id: string, command: string, profile?: string) =>
  t.writeRpc<Wire>('slash.exec', routed({ session_id: id, command }, profile));
export const commandDispatch = (t: ChatTransport, id: string, name: string, arg: string, profile?: string) =>
  t.writeRpc<Wire>('command.dispatch', routed({ session_id: id, name, arg }, profile));
/** A server command's answer: slash.exec, else command.dispatch when slash.exec says it did not run it (the TUI
 *  worker's 4018 "use command.dispatch"; no such method). Never after a timeout or another 4018 (a quick command that
 *  ran and failed): the first may have done its work.
 *  Dispatch's own "not a quick/plugin/skill command" would only hide the first error. */
export async function runCommand(t: ChatTransport, id: string, name: string, arg: string, profile?: string): Promise<Directive> {
  let raw: unknown;
  try {
    raw = await slashExec(t, id, arg ? `${name} ${arg}` : name, profile);
  } catch (e) {
    const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
    if (!(code === -32601 || (code === 4018 && /use command\.dispatch/i.test(String(message))))) throw e;
    raw = await commandDispatch(t, id, name, arg, profile).catch((d: unknown) => {
      throw /not a quick\b/i.test(String((d as Error)?.message ?? d)) ? e : d;
    });
  }
  const d = parseDirective(raw);
  if (!d) throw Error('コマンドの応答を読み取れませんでした');
  return d;
}
/** /compact: `session.mutate` compress, as Desktop sends it to the shared gateway (which has no session.compress).
 *  `focus` is the raw argument (a topic, `--preview`, `here 4`). The summarising LLM call may take minutes. */
export const compressSession = (t: ChatTransport, id: string, focus: string, f?: Fence, profile?: string) =>
  mutateSession(t, id, 'compress', focus ? { focus } : {}, f, 660_000, profile);
/** What fills the context window (the context sheet, #57). Read-only, but the test guard's read list has no
 *  `*_breakdown`, so it names the test profile through writeRpc as complete.slash does. An older gateway answers
 *  method-not-found: the caller shows the summary without it. */
export const contextBreakdown = (t: ChatTransport, id: string, profile?: string) =>
  t.writeRpc<SessionContextBreakdownResult>('session.context_breakdown', routed({ session_id: id }, profile));
export const interrupt = (t: ChatTransport, id: string, generation: number, profile = chatProfile()) =>
  t.writeRpc('session.interrupt', routed({ session_id: id, execution_generation: generation }, profile));
export type ApprovalChoice = 'once' | 'session' | 'always' | 'deny';
export const respondApproval = (t: ChatTransport, id: string, g: number, p: string, choice: ApprovalChoice, profile = chatProfile()) =>
  t.writeRpc<{ status: string }>(
    'approval.respond',
    routed({ session_id: id, execution_generation: g, prompt_id: p, choice }, profile),
  );
export const respondClarify = (t: ChatTransport, id: string, g: number, p: string, answer: string, profile = chatProfile()) =>
  t.writeRpc<{ status: string }>(
    'clarify.respond',
    routed({ session_id: id, execution_generation: g, prompt_id: p, answer }, profile),
  );
/** `profile` reads another Bot's options (read-only, so any profile is allowed). */
export const modelOptions = (t: ChatTransport, id?: string, profile?: string) =>
  t.readRpc<ModelOptionsResult>('model.options', {
    ...routed(id ? { session_id: id } : {}),
    ...(profile && { profile }),
  });
const levelOf = (v: unknown): ReasoningLevel | null => {
  const level = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (level === 'off') return 'off';
  return Object.hasOwn(effortLabels, level) ? fromHermesEffort(level as HermesEffort) : null;
};
/** A config.yaml `agent.reasoning_effort` as Hermes reads it (hermes_constants.py `parse_reasoning_effort`): false /
 *  'none' / 'disabled' / `{ enabled: false }` are off, an unset or unknown word is its default (medium), and an
 *  unknown `{ effort }` (passed through verbatim) is null. */
// shortcut: ignores agent.reasoning_overrides (per-model, config.yaml-only); resolve them if Bots start using them
export function configEffort(raw: unknown): ReasoningLevel | null {
  if (raw && typeof raw === 'object') {
    if ((raw as { enabled?: unknown }).enabled === false) return 'off';
    const effort = String((raw as { effort?: unknown }).effort || '').trim().toLowerCase();
    return !effort ? 'medium' : effort !== 'none' && Object.hasOwn(effortLabels, effort) ? fromHermesEffort(effort as HermesEffort) : null;
  }
  const word = String(raw ?? '').trim().toLowerCase();
  if (word === 'none' || word === 'false' || word === 'disabled') return 'off';
  return Object.hasOwn(effortLabels, word) ? fromHermesEffort(word as HermesEffort) : 'medium';
}
// config.get / config.set reach only a profile this socket serves (gateway/session_controls.py `_sibling_for`:
// 4001 profile_mismatch), and config.set reasoning needs a session (session_tui_config.py: 4001 invalid_params);
// /api/config reads and writes any profile's config.yaml. permission_denied (a managed key) is never retried there.
const RPC_UNROUTED = new Set(['invalid_params', 'profile_mismatch', 'not_found', 'session_not_owned', 'profile_unavailable', 'runtime_draining']);
const unrouted = (e: unknown) => {
  const { code, data, message } = (e ?? {}) as { code?: unknown; data?: { reason?: unknown }; message?: unknown };
  return code === 4006 || code === 4064 || code === 4090 || RPC_UNROUTED.has(String(data?.reason ?? message));
};
function configPath(profile: string) {
  // HTTP treats an empty / whitespace profile and `?profile=current` as the dashboard's own profile
  // (web_server_profiles.py `_is_current_profile`), so never let either name travel as a chosen Agent.
  if (!profile.trim()) throw Error('Agent の指定が空のため、設定を読み書きできません');
  if (profile.trim().toLowerCase() === 'current') throw Error('「current」という名前の Agent の設定はこの接続では読み書きできません');
  return '/api/config?profile=' + encodeURIComponent(profile);
}
const configReasoning = async (t: ChatTransport, profile: string) =>
  configEffort((await t.requestJson<{ agent?: { reasoning_effort?: unknown } }>(configPath(profile)))?.agent?.reasoning_effort);
export async function getProfileReasoning(t: ChatTransport, profile: string, sessionId?: string): Promise<ReasoningLevel | null> {
  try {
    const { value } = await t.readRpc<ConfigGetResult>('config.get', { key: 'reasoning', profile, ...(sessionId && { session_id: sessionId }) });
    return levelOf(value);
  } catch (e) {
    if (!unrouted(e)) throw e;
    // no HTTP (dev attach): the RPC's error says more than that
    return configReasoning(t, profile).catch((h: unknown) => { throw noHttp(h) ? e : h; });
  }
}
/** The open session (`sessionId`) takes it at once and config.yaml keeps it; without one only config.yaml changes. */
export async function setProfileReasoning(t: ChatTransport, profile: string, level: ReasoningLevel, sessionId?: string): Promise<void> {
  const value = toHermesEffort(level);
  if (sessionId) {
    try {
      await t.writeRpc<ConfigSetResult>('config.set', { key: 'reasoning', value, scope: 'global', profile, session_id: sessionId });
      return;
    } catch (e) {
      if (!unrouted(e)) throw e;
    }
  }
  // deep-merged into that profile's config.yaml (hermes_cli/web_routers/config_env.py `update_config`); no body
  // `profile`, which Hermes would prefer over the query the test guard checks (isTestHttpWrite)
  await t.requestHttp(configPath(profile), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config: { agent: { reasoning_effort: value } } }),
  });
  // a key an administrator pins is left out of the save, which still answers ok (config.py `_strip_managed_keys_for_save`)
  if ((await configReasoning(t, profile)) !== level) throw Error('思考の設定がサーバーに反映されませんでした（管理者が固定している可能性があります）');
}
// ---- Chat model screen's Fast / Approve card (gateway/session_config.py, gateway/session_tui_config.py) ----
/** `config.get service_tier`: session-scoped tier and the route's options (`[]` when fast is unavailable).
 *  The server requires a live session id; a draft never calls this. */
export async function getSessionFast(t: ChatTransport, profile: string, sessionId: string): Promise<SessionFast> {
  const r = await t.readRpc<ConfigGetResult & { options?: unknown }>('config.get', { key: 'service_tier', profile, session_id: sessionId });
  return {
    value: typeof r?.value === 'string' ? r.value : null,
    options: Array.isArray(r?.options) ? r.options.filter((v): v is string => typeof v === 'string') : [],
  };
}
/** `config.set fast`: validates against the session's route (`fast_unavailable` otherwise) and never writes config.yaml. */
export async function setSessionFast(t: ChatTransport, profile: string, sessionId: string, value: 'fast' | 'normal'): Promise<void> {
  await t.writeRpc<ConfigSetResult>('config.set', { key: 'fast', value, profile, session_id: sessionId });
}
// approvals.mode is profile-wide; HTTP /api/config reaches any profile and is the fallback when the socket cannot
// route config.get/set to a sibling profile (profile_mismatch / runtime_draining). A managed scope key is refused
// by the RPC (permission_denied field approvals.mode) and silently dropped by the HTTP save, so verify by reading back.
const HTTP_APPROVAL_DEFAULT: ApprovalMode = 'smart'; // Hermes DEFAULT_CONFIG approvals.mode
const approvalFromHttpConfig = (cfg: { approvals?: { mode?: unknown } } | null | undefined): ApprovalMode => {
  const raw = cfg?.approvals?.mode;
  if (raw === undefined) return HTTP_APPROVAL_DEFAULT;
  return normalizeApprovalMode(raw) ?? 'manual'; // approval.context._normalize_approval_mode's fallback
};
const configApproval = async (t: ChatTransport, profile: string) =>
  approvalFromHttpConfig(await t.requestJson<{ approvals?: { mode?: unknown } }>(configPath(profile)));
export async function getProfileApprovalMode(t: ChatTransport, profile: string): Promise<ApprovalMode> {
  try {
    const { value } = await t.readRpc<ConfigGetResult>('config.get', { key: 'approvals.mode', profile });
    const mode = normalizeApprovalMode(value);
    if (!mode) throw Error('承認の設定を確認できませんでした');
    return mode;
  } catch (e) {
    if (!unrouted(e)) throw e;
    // no HTTP (dev attach): the RPC's error says more than that
    return configApproval(t, profile).catch((h: unknown) => { throw noHttp(h) ? e : h; });
  }
}
export async function setProfileApprovalMode(t: ChatTransport, profile: string, mode: ApprovalMode): Promise<void> {
  try {
    await t.writeRpc<ConfigSetResult>('config.set', { key: 'approvals.mode', value: mode, profile });
    return;
  } catch (e) {
    if (!unrouted(e)) throw e;
  }
  // no body `profile`, which Hermes would prefer over the query the test guard checks (isTestHttpWrite)
  await t.requestHttp(configPath(profile), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config: { approvals: { mode } } }),
  });
  if ((await configApproval(t, profile)) !== mode)
    throw Error('承認の設定がサーバーに反映されませんでした（管理者が固定されている可能性があります）');
}
// ---- Agent edit screen's 画面を自動起動 (bot_desktop.auto_start) ----
const isPlainRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** A present boolean, or an absent setting (present: false, value: false); malformed responses return null. */
const autoStartOf = (cfg: unknown): { value: boolean; present: boolean } | null => {
  if (!isPlainRecord(cfg)) return null;
  if (cfg.bot_desktop === undefined) return { value: false, present: false };
  if (!isPlainRecord(cfg.bot_desktop)) return null;
  const raw = cfg.bot_desktop.auto_start;
  if (raw === undefined) return { value: false, present: false };
  return typeof raw === 'boolean' ? { value: raw, present: true } : null;
};
const httpStatusOf = (e: unknown): number | null => {
  const status = (e as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && Number.isFinite(status)) return status;
  const found = /(?:Gateway )?HTTP (\d{3})\b/.exec(e instanceof Error ? e.message : String(e));
  return found ? Number(found[1]) : null;
};
const configUnavailable = (e: unknown) => {
  const status = httpStatusOf(e);
  return noHttp(e) || status === 404 || status === 405 || status === 501 || e instanceof SyntaxError;
};
const autoStartError = (verb: '取得' | '保存', e: unknown): Error => {
  if (noHttp(e)) return Error(`この接続では「画面を自動起動」の設定を${verb}できません（HTTP セッションがありません）`);
  const status = httpStatusOf(e);
  if (configUnavailable(e))
    return Error(`このサーバーは「画面を自動起動」の設定に対応していません${status ? `（HTTP ${status}）` : ''}`);
  return Error(`「画面を自動起動」の設定を${verb}できませんでした（${e instanceof Error ? e.message : String(e)}）`);
};
/** `bot_desktop.auto_start` for the edit screen. Unset reads as false; malformed responses are a load failure. */
export async function getBotDesktopAutoStart(t: ChatTransport, profile: string): Promise<boolean> {
  const path = configPath(profile);
  let cfg: unknown;
  try {
    cfg = await t.requestJson<unknown>(path);
  } catch (e) {
    throw autoStartError('取得', e);
  }
  const actual = autoStartOf(cfg);
  if (!actual) throw Error('「画面を自動起動」の設定を取得できませんでした（サーバーの応答が不正です）');
  return actual.value;
}
/** Deep-merge only `bot_desktop.auto_start` into that profile's config.yaml, then verify the boolean by reading back.
 *  A missing / non-boolean read-back is never accepted as `false` (a managed key is silently stripped by Hermes). */
export async function setBotDesktopAutoStart(t: ChatTransport, profile: string, enabled: boolean): Promise<void> {
  if (typeof enabled !== 'boolean')
    throw Error('「画面を自動起動」の設定値は true か false で指定してください');
  const path = configPath(profile);
  try {
    // no body `profile`, which Hermes would prefer over the query the test guard checks (isTestHttpWrite)
    await t.requestHttp(path, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: { bot_desktop: { auto_start: enabled } } }),
    });
  } catch (e) {
    throw autoStartError('保存', e);
  }
  let cfg: unknown;
  try {
    cfg = await t.requestJson<unknown>(path);
  } catch (e) {
    if (noHttp(e)) throw Error('「画面を自動起動」の設定を保存しましたが、反映を確認できませんでした（HTTP セッションがありません）');
    if (configUnavailable(e)) throw Error('「画面を自動起動」の設定を保存しましたが、このサーバーでは反映を確認できませんでした');
    throw Error(`「画面を自動起動」の設定を保存しましたが、反映を確認できませんでした（${e instanceof Error ? e.message : String(e)}）`);
  }
  const actual = autoStartOf(cfg);
  if (!actual || !actual.present || actual.value !== enabled)
    throw Error('「画面を自動起動」の設定がサーバーに反映されませんでした（このサーバーが未対応、または管理者が固定している可能性があります）');
}
type ModelWriteOptions = { confirmExpensive?: boolean };
export async function setBotModel(t: ChatTransport, profile: string, model: string | null, provider: string | null, opts?: ModelWriteOptions) {
  if (!model || !provider) throw Error('このサーバーではモデルの指定を解除できません');
  const r = await t.writeRpc<ProfilesConfigureResult>('profiles.configure', {
    name: profile, model, provider, ...(opts?.confirmExpensive && { confirm_expensive_model: true }),
  });
  if (r.confirm_required) return { ok: false, confirmRequired: true, confirmMessage: r.confirm_message || 'このモデルの選択には確認が必要です' } as const;
  if (!r.applied?.model) throw Error(r.confirm_message || 'モデルを設定できませんでした');
  return { ok: true } as const;
}
export const setDefaultModel = (t: ChatTransport, model: string, provider: string, opts?: ModelWriteOptions) =>
  setBotModel(t, chatProfile(), model, provider, opts);
