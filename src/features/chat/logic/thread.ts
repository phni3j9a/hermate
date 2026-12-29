import type { GatewayEvent } from '../../../hermes/vendor/gateway-events';
import type { ConnectionState } from '../../../hermes/transport/client';
import type { StoredTranscriptResult, TranscriptMessage } from '../../../hermes/vendor/gateway-contract.generated';
import { normalizeCanonicalPrompt, pickApprovalDetails, type ApprovalDetails } from '../../approvals/approval-card';
import { splitAttachments, type Attachment } from './attachments';
import { terminalExitCode } from '../thread/format';
import { carriedUsage, eventUsage, type ContextUsage } from './context';
export type Wire = Record<string, unknown>;
const obj = (v: unknown): Wire => (v && typeof v === 'object' ? (v as Wire) : {});
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : null);
/** cwd / project from a session info; an absent key keeps what `s` has (`project: null` is no project). */
function place(info: Wire, s: Pick<ThreadState, 'cwd' | 'project'>): Pick<ThreadState, 'cwd' | 'project'> {
  const p = obj(info.project);
  return {
    cwd: 'cwd' in info ? str(info.cwd) : s.cwd,
    project: !('project' in info) ? s.project : str(p.id) ? { id: str(p.id), name: str(p.name) || str(p.slug) } : null,
  };
}
export interface ChatSnapshot {
  session_id: string;
  stored_session_id?: string;
  subscription_id?: string;
  revision?: number;
  execution_generation?: number | null;
  running?: boolean;
  messages?: TranscriptMessage[];
  display_messages?: TranscriptMessage[];
  prompts?: Wire[];
  pending?: Wire[];
  queue_held?: boolean | null;
  last_sequence?: number;
  replay_epoch?: string;
  info?: Wire;
}
export type UserStatus = 'sending' | 'sent' | 'failed' | 'uncertain';
export type ToolPart = {
  type: 'tool';
  toolId: string;
  name: string;
  args?: unknown;
  preview: string;
  progress: string;
  output: string;
  exitCode?: number | null;
  status: 'running' | 'done' | 'error';
  startedAt: number | null;
  endedAt: number | null;
};
export type TurnPart =
  { type: 'text'; text: string } | { type: 'thinking'; text: string; done: boolean } | ToolPart;
export type Assistant = {
  type: 'assistant';
  id: string;
  parts: TurnPart[];
  status: 'streaming' | 'complete' | 'interrupted' | 'error';
  generation: number | null;
  admissionId: string | null;
  errorText?: string;
};
export type ThreadItem =
  // `skill`: a stored skill turn, shown as its invocation (`/work …`, display_kind skill_invocation), not what was sent
  | { type: 'user'; id: string; text: string; submissionId?: string; /** Every send a compiled batch row holds. */ submissionIds?: string[]; reserved?: boolean; status: UserStatus; attachments?: Attachment[]; at?: number; skill?: boolean }
  | Assistant
  | { type: 'system'; id: string; text: string }
  | CommandItem;
export type CommandTone = 'pending' | 'ok' | 'error';
/** A slash command's own row (`/status` and what it answered): local to this screen, never in the transcript. */
export type CommandItem = { type: 'command'; id: string; command: string; text: string; tone: CommandTone };
export type PendingPrompt = {
  kind: 'approval' | 'clarify';
  prompt_id: string;
  execution_generation: number;
  choices: string[];
  command: string;
  description: string;
  question: string;
  multiSelect: boolean;
} & ApprovalDetails;
export interface ThreadState {
  sessionId: string | null;
  storedSessionId: string | null;
  subscriptionId: string | null;
  revision: number | null;
  generation: number | null;
  running: boolean;
  items: ThreadItem[];
  prompts: PendingPrompt[];
  pending: Wire[];
  lastSeq: number;
  replayEpoch: string | null;
  olderCursor: string | null;
  hasOlder: boolean;
  title: string;
  /** Where the session runs and its registered project (session info `cwd` / `project`), for the header. */
  cwd: string;
  project: { id: string; name: string } | null;
  banner: null | { kind: 'reconnecting' | 'offline' | 'error'; message: string };
  ownAdmission: string | null;
  /** Turns whose `message.complete` arrived (`a:<admission>` / `g:<generation>`, newest last): no later frame reopens them. */
  settled: string[];
  /** The context window's fill (logic/context.ts), null until a reading names it. */
  usage: ContextUsage | null;
  contextEpoch: number;
}
export const initialThread: ThreadState = {
  sessionId: null,
  storedSessionId: null,
  subscriptionId: null,
  revision: null,
  generation: null,
  running: false,
  items: [],
  prompts: [],
  pending: [],
  lastSeq: 0,
  replayEpoch: null,
  olderCursor: null,
  hasOlder: false,
  banner: null,
  ownAdmission: null,
  settled: [],
  title: '',
  cwd: '',
  project: null,
  usage: null,
  contextEpoch: 0,
};
export const canStop = (s: ThreadState) => s.running && s.generation !== null && !s.banner;
export const isBusy = (s: ThreadState) =>
  s.running || s.items.some((i) => i.type === 'user' && i.status === 'sending');
export const lastAssistantText = (s: ThreadState) =>
  s.items
    .filter((i): i is Assistant => i.type === 'assistant')
    .at(-1)
    ?.parts.flatMap((p) => (p.type === 'text' ? [p.text] : []))
    .join('') ?? '';
/** Command rows no server row came after stay through a resync (still last); an earlier one would move, so it goes. */
function localTail(items: ThreadItem[]) {
  const last = items.findLastIndex((i) => i.type === 'assistant' || i.type === 'system' || (i.type === 'user' && i.status === 'sent'));
  return (i: ThreadItem, j: number) => i.type === 'command' && j > last;
}
const turnKey = (ad?: string | null, g?: number | null) => (ad ? 'a:' + ad : g != null ? 'g:' + g : null);
const isSettled = (s: ThreadState, ad?: string | null, g?: number | null) => {
  const key = turnKey(ad, g);
  return !!key && s.settled.includes(key);
};
export const planCatchUp = (v: Wire) => (v.truncated || v.snapshot_required ? 'resume' : 'apply');
/** The model's reasoning as delivered, folded under a turn. `thinking.delta` is not: it carries the quiet-mode
 *  spinner line ("(•‿•) pondering...", "" to clear) and provider-wait notices (agent/turn_iteration_prep.py,
 *  tui_gateway/agent_callbacks.py), which Desktop shows as a passing status, never in the transcript. */
export const isReasoningDelta = (type: string) => type === 'reasoning.delta';
export function receiptOutcome(r: Wire): 'failed' | 'sent' | 'uncertain' {
  if (r.status === 'terminal')
    return ['failed', 'rejected', 'cancelled'].includes(str(r.outcome)) ? 'failed' : 'sent';
  return ['started', 'queued'].includes(str(r.status)) ? 'sent' : 'uncertain';
}
function prompt(p: Wire, kind = p.kind, g?: number): PendingPrompt[] {
  const gen = num(p.execution_generation) ?? g;
  if ((kind !== 'approval' && kind !== 'clarify') || !str(p.prompt_id) || gen == null) return [];
  const card = normalizeCanonicalPrompt(p, { kind, generation: gen });
  if (!card) return [];
  return [
    {
      kind: card.kind,
      prompt_id: card.prompt_id,
      execution_generation: card.execution_generation,
      choices: card.choices,
      command: card.command ?? '',
      description: card.description ?? '',
      question: card.question ?? '',
      multiSelect: card.multi_select === true,
      ...pickApprovalDetails(card),
    },
  ];
}
const assistant = (id: string): Assistant => ({
  type: 'assistant',
  id,
  parts: [],
  status: 'complete',
  generation: null,
  admissionId: null,
});
const output = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v));
function tool(id: string, name: string): ToolPart {
  return {
    type: 'tool',
    toolId: id,
    name,
    preview: '',
    output: '',
    progress: '',
    status: 'running',
    startedAt: null,
    endedAt: null,
  };
}
/** _settle_cancelled publishes a completion for the reservation, not the execution ahead of it. */
export function queueCompletion(e: GatewayEvent) {
  if (e.type !== 'message.complete' || !e.admission_id || e.execution_generation != null) return false;
  const outcome = obj(e.payload).outcome;
  return outcome === 'cancelled' || outcome === 'steered';
}
/** message.start precedes the pending update. A queued cancel would now interrupt this turn. */
export function claimPending<T extends { admission_id?: unknown; status?: unknown }>(pending: T[], admission?: string, generation?: number | null) {
  if (!admission) return pending;
  return pending.map((p) => p?.admission_id === admission && p.status === 'queued'
    ? { ...p, status: 'started' as const, execution_generation: generation ?? null } : p);
}
/** Park local attachments and display text until the claim, not in the visible conversation. */
export const visibleItems = (items: ThreadItem[]) => items.filter((i) => i.type !== 'user' || !i.reserved);
/** A compiled queue batch claims its members as started under one execution generation, with a separate
 *  admission per member; only the first row runs the turn. Group those rows so followers neither paint
 *  separate prompts nor hide another generation's inputs. */
export function pendingBatch<T extends {
  admission_id?: unknown; input_id?: unknown; status?: unknown; execution_generation?: unknown;
  steering?: unknown; automation?: unknown; display_kind?: unknown;
}>(pending: readonly T[], knownHeadAdmissions: ReadonlySet<string> = new Set(), knownGenerations: ReadonlySet<number> = new Set()) {
  const groups = new Map<number, T[]>();
  for (const p of pending) {
    if (!p || p.status !== 'started' || p.steering || p.automation || p.display_kind === 'hidden') continue;
    if (typeof p.input_id !== 'string' || !p.input_id || typeof p.execution_generation !== 'number') continue;
    const rows = groups.get(p.execution_generation);
    if (rows) rows.push(p); else groups.set(p.execution_generation, [p]);
  }
  const members = new Map<string, T[]>(), followers = new Set<string>();
  const headByAdmission = new Map<string, string>();
  for (const [generation, rows] of groups) {
    const knownHead = rows.find((r) => typeof r.admission_id === 'string' && knownHeadAdmissions.has(r.admission_id));
    if (!knownHead && rows.length < 2 && !knownGenerations.has(generation)) continue;
    const head = knownHead ?? (rows.length > 1 ? rows[0] : undefined);
    const headId = head && typeof head.input_id === 'string' ? head.input_id : undefined;
    const headAdmission = head && typeof head.admission_id === 'string' ? head.admission_id : undefined;
    if (headId) members.set(headId, rows);
    for (const r of rows) {
      if (r === head) continue;
      if (typeof r.input_id === 'string') followers.add(r.input_id);
      if (headAdmission && typeof r.admission_id === 'string') headByAdmission.set(r.admission_id, headAdmission);
    }
  }
  return { members, followers, headByAdmission };
}
// A pending snapshot has the original text of each reservation, not the joined message.start body.
export function pendingBatchContent(rows: readonly { text?: unknown; input_id?: unknown }[],
  local: (id: string) => { text: string; attachments?: Attachment[] } | undefined) {
  const parts = rows.map(row => {
    const own = local(str(row.input_id));
    const part = splitAttachments(str(row.text));
    return { text: part.text || own?.text, attachments: own?.attachments?.length ? own.attachments : part.attachments };
  });
  const text = parts.map(part => part.text).filter(Boolean).join('\n\n');
  const attachments = parts.flatMap(part => part.attachments).map((a, index) => ({ ...a, id: `${a.kind}:${index}` }));
  return { text, ...(attachments.length && { attachments }) };
}
function pendingUsers(items: ThreadItem[], pending: Wire[]) {
  const batch = pendingBatch(pending);
  const next = items
    .filter((i) => !(i.type === 'user' && i.submissionId && batch.followers.has(i.submissionId)
      && !i.id.startsWith('row:') && !i.id.startsWith('snapshot:')))
    .filter((i) => i.type !== 'user' || !i.reserved || i.status !== 'sent'
      || pending.some((p) => p?.input_id === i.submissionId || (i.submissionIds?.includes(str(p?.input_id)) ?? false)));
  for (const p of pending) {
    const id = str(p?.input_id);
    if (!id || p.automation || p.display_kind === 'hidden' || batch.followers.has(id)) continue;
    const index = next.findIndex((i) => i.type === 'user' && (i.submissionId === id || i.submissionIds?.includes(id)));
    const local = next[index];
    const members = batch.members.get(id);
    const joined = members && pendingBatchContent(members, key => {
      const item = items.find(i => i.type === 'user' && i.submissionId === key);
      return item?.type === 'user' ? item : undefined;
    });
    if (local?.type === 'user' && !local.reserved && local.status === 'sent') {
      if (joined && !local.id.startsWith('row:') && !local.id.startsWith('snapshot:')) next[index] = { ...local, ...joined };
      continue;
    }
    if (p.status === 'queued' || p.steering) {
      if (local?.type === 'user') next[index] = { ...local, status: 'sent', reserved: true };
      continue;
    }
    if (p.status && p.status !== 'started') continue;
    const { text, attachments = [] } = joined ?? splitAttachments(str(p.text));
    if (!local && !(text || attachments.length)) continue;
    if (local) next.splice(index, 1);
    // message.start precedes the owner's started snapshot. Insert before that assistant, even on retry.
    const turn = next.findIndex((i) => i.type === 'assistant' && i.admissionId === p.admission_id);
    next.splice(turn < 0 ? next.length : turn, 0, local?.type === 'user'
      ? { ...local, ...joined, status: 'sent', reserved: false }
      : { type: 'user', id, submissionId: id, text, status: 'sent', ...(attachments.length && { attachments }) });
  }
  return next;
}
/** The owner stamps stored user rows with the submission id, including when the submit reply was lost.
 *  A compiled batch row keeps the first send's `submission_id` and lists every send in `submission_ids`. */
export function storedSubmissions(r: TranscriptMessage): string[] {
  let meta = r.display_metadata;
  if (typeof meta === 'string') {
    try { meta = JSON.parse(meta); } catch { return []; }
  }
  const m = obj(meta);
  const ids = str(m.submission_id) ? [str(m.submission_id)] : [];
  if (Array.isArray(m.submission_ids))
    for (const v of m.submission_ids) if (typeof v === 'string' && v && !ids.includes(v)) ids.push(v);
  return ids;
}
export function storedSubmission(r: TranscriptMessage) {
  return storedSubmissions(r)[0] || undefined;
}
function itemSubmissions(i: ThreadItem): string[] {
  return i.type === 'user' ? [i.submissionId, ...(i.submissionIds ?? [])].filter((v): v is string => !!v) : [];
}
function mergeUsers(stored: ThreadItem[], local: ThreadItem[]) {
  const ids = new Set(stored.flatMap(itemSubmissions));
  return [...stored, ...local.filter((i) => i.type !== 'user' || !itemSubmissions(i).some((id) => ids.has(id)))];
}
export function transcriptText(r: TranscriptMessage): string {
  return str(r.text) || str(r.content) || (Array.isArray(r.content) ? r.content.map((c) => str(obj(c).text)).join('') : '');
}
export function transcript(rows: TranscriptMessage[], key: string): ThreadItem[] {
  const items: ThreadItem[] = [];
  for (const [i, r] of rows.entries()) {
    const id = r.row_id != null ? 'row:' + r.row_id : `${key}:${i}`,
      text = transcriptText(r);
    if (r.role === 'user') {
      const v = splitAttachments(text);
      const submissions = storedSubmissions(r);
      items.push({ id, type: 'user', text: v.text, submissionId: submissions[0], ...(submissions.length > 1 && { submissionIds: submissions }), status: 'sent', ...(v.attachments.length && { attachments: v.attachments }), ...(r.timestamp && { at: r.timestamp * 1000 }), ...(r.display_kind === 'skill_invocation' && { skill: true }) });
    }
    else if (r.role === 'tool' || r.role === 'assistant') {
      const a = assistant(id);
      const reasoning = r.reasoning || str(r.reasoning_content);
      if (reasoning) a.parts.push({ type: 'thinking', text: reasoning, done: true });
      if (r.role === 'tool') {
        const t = tool(r.tool_call_id || id, r.name || str(r.tool_name));
        t.output = text;
        t.args = r.args;
        t.preview = r.labels?.map((l) => l.text).join(' · ') || r.context || '';
        t.startedAt = r.timestamp ? r.timestamp * 1000 : null;
        t.exitCode = t.name === 'terminal' ? terminalExitCode(text) : null;
        t.status = r.is_error || t.exitCode ? 'error' : 'done';
        a.parts.push(t);
      } else {
        if (text) a.parts.push({ type: 'text', text });
        if (Array.isArray(r.tool_calls))
          for (const c of r.tool_calls) {
            const f = obj(obj(c).function),
              t = tool(str(obj(c).id), str(f.name));
            t.args = f.arguments;
            t.status = 'done';
            a.parts.push(t);
          }
      }
      if (a.parts.length) items.push(a);
    } else if (text) items.push({ type: 'system', id, text });
  }
  return items;
}
export type ThreadAction =
  | { type: 'snapshot'; snapshot: ChatSnapshot }
  | { type: 'refreshPending'; snapshot: ChatSnapshot; previous: Wire[] }
  | { type: 'transcriptPage'; page: StoredTranscriptResult; cursor?: string; replace?: boolean }
  | { type: 'event'; event: GatewayEvent; at?: number }
  | { type: 'discard'; id: string }
  | { type: 'command'; id: string; command: string; text: string; tone: CommandTone }
  | { type: 'submitLocal'; id: string; text: string; submissionId?: string; attachments?: Attachment[]; at?: number }
  | { type: 'submitResult' | 'receipt'; id: string; result: Wire }
  | { type: 'submitUnknown'; id: string }
  | { type: 'promptAnswered' | 'promptClosed'; id: string; note?: string }
  | { type: 'connection'; state: ConnectionState }
  | { type: 'reset' };
export function threadReducer(s: ThreadState, a: ThreadAction): ThreadState {
  switch (a.type) {
    case 'reset':
      return initialThread;
    case 'connection':
      return {
        ...s,
        banner:
          a.state === 'connected'
            ? null
            : ['connecting', 'reconnecting'].includes(a.state)
              ? { kind: 'reconnecting', message: '再接続しています…' }
              : { kind: 'offline', message: '接続していません' },
      };
    case 'refreshPending': {
      const v = a.snapshot;
      if (!v.pending || v.session_id !== s.sessionId || s.pending !== a.previous) return s;
      return { ...s, pending: v.pending, items: pendingUsers(s.items, v.pending),
        ...(v.last_sequence != null && v.last_sequence >= s.lastSeq && { running: !!v.running, generation: v.execution_generation ?? null }) };
    }
    case 'snapshot': {
      const v = a.snapshot,
        tail = localTail(s.items),
        carried = carriedUsage(v.info?.usage);
      return {
        ...initialThread,
        sessionId: v.session_id,
        storedSessionId: v.stored_session_id || v.session_id,
        subscriptionId: v.subscription_id ?? null,
        revision: v.revision ?? null,
        generation: v.execution_generation ?? null,
        running: !!v.running,
        lastSeq: v.last_sequence ?? 0,
        replayEpoch: v.replay_epoch ?? null,
        title: str(v.info?.title),
        ...place(obj(v.info), initialThread),
        pending: v.pending ?? [],
        items: pendingUsers(mergeUsers(
          transcript(v.display_messages ?? v.messages ?? [], 'snapshot'),
          s.sessionId === null || s.sessionId === v.session_id
            ? s.items.filter((i, j) => (i.type === 'user' && (i.status !== 'sent' || i.reserved)) || tail(i, j))
            : [],
        ), v.pending ?? []),
        prompts: [...(v.prompts ?? []), ...(v.pending ?? [])].flatMap((p) => prompt(p)),
        ownAdmission: s.sessionId === v.session_id ? s.ownAdmission : null,
        settled: s.sessionId === v.session_id ? s.settled : [],
        // a resume without usage keeps this session's last reading; another session's never carries over
        usage: carried !== undefined ? carried : s.sessionId === v.session_id ? s.usage : null,
        contextEpoch: s.contextEpoch,
      };
    }
    case 'transcriptPage': {
      const tail = localTail(s.items);
      const old = a.replace || a.page.reset ? s.items.filter((i, j) =>
        (i.type === 'user' && i.submissionId && !i.id.startsWith('row:') && !i.id.startsWith('snapshot:')) || tail(i, j)) : s.items;
      const seen = new Set(old.map((x) => x.id));
      return {
        ...s,
        items: mergeUsers(transcript(a.page.rows, a.cursor || 'page').filter((x) => !seen.has(x.id)), old),
        running: a.replace && typeof a.page.running === 'boolean' ? a.page.running : s.running,
        generation: a.replace && a.page.running && !s.running ? null : s.generation,
        olderCursor: a.page.next_cursor,
        hasOlder: !!a.page.next_cursor,
      };
    }
    case 'discard':
      return {
        ...s,
        items: s.items.filter((i) => !(i.id === a.id && (i.type === 'command' || (i.type === 'user' && i.submissionId && i.status === 'failed')))),
      };
    case 'command': {
      const item: CommandItem = { type: 'command', id: a.id, command: a.command, text: a.text, tone: a.tone };
      return s.items.some((i) => i.id === a.id)
        ? { ...s, items: s.items.map((i) => (i.id === a.id ? item : i)) }
        : { ...s, items: [...s.items, item] };
    }
    case 'submitLocal': {
      // a retry reuses its row: same id, the submission id it is sent under now
      const submissionId = a.submissionId ?? a.id;
      return s.items.some((i) => i.id === a.id)
        ? {
            ...s,
            items: s.items.map((i) => (i.id === a.id && i.type === 'user' ? { ...i, submissionId, status: 'sending', reserved: s.running } : i)),
          }
        : {
            ...s,
            items: [
              ...s.items,
              { type: 'user', id: a.id, submissionId, text: a.text, status: 'sending', reserved: s.running, ...(a.attachments?.length && { attachments: a.attachments }), ...(a.at && { at: a.at }) },
            ],
          };
    }
    case 'receipt':
    case 'submitResult':
    case 'submitUnknown': {
      const r = a.type === 'submitUnknown' ? {} : a.result;
      const status = receiptOutcome(r),
        admission = str(r.admission_id);
      const turn = admission ? s.items.find((i) => i.type === 'assistant' && i.admissionId === admission) : null;
      // a receipt that arrives after its turn's message.complete must not start the wait again
      const waiting =
        r.status === 'started' && !turn && !isSettled(s, admission, num(r.execution_generation));
      return {
        ...s,
        ownAdmission: admission || s.ownAdmission,
        running: s.running || waiting,
        generation: waiting && !s.running ? num(r.execution_generation) : s.generation,
        items: s.items.map((i) =>
          i.type === 'user' && i.submissionId === a.id && i.status !== 'sent'
            ? { ...i, status, reserved: r.status === 'queued' }
            : i,
        ),
      };
    }
    case 'promptAnswered':
    case 'promptClosed':
      return {
        ...s,
        prompts: s.prompts.filter((p) => p.prompt_id !== a.id),
        items:
          a.note && !s.items.some((i) => i.id === 'note:' + a.id)
            ? [...s.items, { type: 'system', id: 'note:' + a.id, text: a.note }]
            : s.items,
      };
    case 'event':
      break;
  }
  const e = a.event;
  if (e.session_id !== s.sessionId || (e.seq !== undefined && e.seq <= s.lastSeq)) return s;
  if (queueCompletion(e)) return { ...s, lastSeq: e.seq ?? s.lastSeq };
  const p = obj(e.payload),
    type: string = e.type;
  // a turn's late (replayed) complete must not put back what a newer reading replaced
  const u = type === 'message.complete' && isSettled(s, e.admission_id, e.execution_generation) ? undefined : eventUsage(type, p);
  const next = { ...s, lastSeq: e.seq ?? s.lastSeq, usage: u === undefined ? s.usage : u };
  // Remote compaction clears even a restored window (live usage may already be null).
  if (type === 'session.usage' && u === null) next.contextEpoch++;
  if (type === 'session.info' || type === 'session.updated') {
    // an unsequenced info, or one about a turn that already completed, is stale: it cannot start running again
    const stale = e.seq === undefined || isSettled(s, null, num(p.execution_generation));
    return {
      ...next,
      revision: num(p.revision) ?? s.revision,
      generation: num(p.execution_generation) ?? s.generation,
      running: typeof p.running === 'boolean' && !(p.running && stale) ? p.running : s.running,
      ...(Array.isArray(p.pending) && { pending: p.pending, items: pendingUsers(s.items, p.pending) }),
      ...place(p, s),
    };
  }
  if (type === 'session.title') return { ...next, title: str(p.title) };
  if (type === 'approval.request' || type === 'clarify.request') {
    const [v] = prompt(p, type.split('.')[0], e.execution_generation);
    return v ? { ...next, prompts: [...s.prompts.filter((x) => x.prompt_id !== v.prompt_id), v] } : next;
  }
  if (['approval.cancelled', 'request.cancel', 'approval.settled', 'clarify.settled'].includes(type)) {
    const ids = Array.isArray(p.request_ids) ? p.request_ids : [p.prompt_id ?? p.request_id ?? p.id];
    return { ...next, prompts: s.prompts.filter((v) => !ids.includes(v.prompt_id)) };
  }
  if (
    ![
      'message.start',
      'message.delta',
      'message.complete',
      'thinking.delta',
      'reasoning.delta',
      'tool.start',
      'tool.complete',
      'tool.progress',
    ].includes(type)
  )
    return next;
  const g = e.execution_generation,
    ad = e.admission_id;
  // a late frame of a completed turn (a tool's last progress tick, a delta behind the complete) is dropped
  if (isSettled(s, ad, g)) return next;
  const ix = s.items.findLastIndex(
    (i) =>
      i.type === 'assistant' &&
      (!ad || !i.admissionId || ad === i.admissionId) &&
      (g == null || i.generation == null || g === i.generation) &&
      i.status === 'streaming',
  );
  const prev = ix < 0 ? assistant(`turn:${ad || g || e.seq || s.items.length}`) : (s.items[ix] as Assistant);
  const t: Assistant = {
    ...prev,
    status: 'streaming',
    generation: g ?? prev.generation,
    admissionId: ad ?? prev.admissionId,
    parts: [...prev.parts],
  };
  const parts = t.parts,
    last = parts.at(-1);
  if (last?.type === 'thinking' && !['reasoning.delta', 'thinking.delta'].includes(type))
    parts[parts.length - 1] = { ...last, done: true };
  if (type === 'message.delta' || isReasoningDelta(type)) {
    const thinking = type !== 'message.delta';
    if ((thinking && last?.type === 'thinking') || (!thinking && last?.type === 'text'))
      parts[parts.length - 1] = { ...last, text: last.text + str(p.text) };
    else
      parts.push(
        thinking ? { type: 'thinking', text: str(p.text), done: false } : { type: 'text', text: str(p.text) },
      );
  }
  if (type.startsWith('tool.')) {
    const id = str(p.tool_id),
      j = parts.findIndex((x) => x.type === 'tool' && x.toolId === id);
    const v = { ...(j >= 0 ? (parts[j] as ToolPart) : tool(id, str(p.name))) };
    v.args = p.args ?? v.args;
    v.preview = str(p.preview) || str(p.args_text) || v.preview;
    if (type === 'tool.start') v.startedAt = a.at ?? null;
    if (type === 'tool.progress') v.progress = str(p.message) || String(p.percent ?? p.progress ?? '');
    if (type === 'tool.complete') {
      v.endedAt = a.at ?? null;
      v.output = str(p.result_text) || str(p.summary) || output(p.result) || str(p.error);
      v.exitCode = v.name === 'terminal' ? terminalExitCode(p.result) ?? terminalExitCode(v.output) : null;
      v.status =
        v.exitCode || p.error ||
        obj(p.result).error ||
        ['error', 'failed', 'failure', 'timeout'].includes(str(obj(p.result).status))
          ? 'error'
          : 'done';
    }
    if (j >= 0) parts[j] = v;
    else parts.push(v);
  }
  if (type === 'message.complete') {
    t.status = p.status === 'error' || p.status === 'interrupted' ? p.status : 'complete';
    t.errorText = str(p.error) || str(p.failure_reason) || undefined;
    // a tool whose tool.complete never came stops spinning with its turn
    for (const [j, x] of parts.entries())
      if (x.type === 'tool' && x.status === 'running')
        parts[j] = { ...x, status: t.status === 'complete' ? 'done' : 'error', endedAt: a.at ?? null };
    if (typeof p.text === 'string' && p.text) {
      const j = parts.findLastIndex((x) => x.type === 'text');
      const prefix = parts
        .slice(0, j)
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('');
      if (j < 0) parts.push({ type: 'text', text: p.text });
      else
        parts[j] = {
          type: 'text',
          text: prefix && p.text.startsWith(prefix) ? p.text.slice(prefix.length) : p.text,
        };
    }
  }
  const items = [...s.items];
  if (ix < 0) items.push(t);
  else items[ix] = t;
  const done = t.status === 'streaming' ? [] : [turnKey(t.admissionId), turnKey(null, t.generation)].filter((k) => k !== null);
  return {
    ...next,
    pending: type === 'message.start' ? claimPending(s.pending, ad, g) : s.pending,
    items,
    generation: t.generation,
    running: t.status === 'streaming',
    settled: done.length ? [...s.settled.filter((k) => !done.includes(k)), ...done].slice(-32) : s.settled,
  };
}
