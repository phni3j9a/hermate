import type { GatewayEvent } from '../../hermes/vendor/gateway-events';
import type { CanonicalPendingAdmission, CanonicalSnapshot, TranscriptMessage } from '../../hermes/vendor/gateway-contract.generated';
import { splitAttachments, type Attachment } from '../chat/logic/attachments';
import type { Confirmation } from '../chat/logic/submission';
import { claimPending, pendingBatch, pendingBatchContent, queueCompletion, storedSubmissions, type CommandItem } from '../chat/logic/thread';
import { liveFrame, newLive, type Live, type Loose } from './live-turn';
import { liveStatusText } from './live-status';

/** A prompt bubble shown while it is not yet in the stored transcript. `after` is the newest row_id loaded
 *  when it was sent. `problem` (S-6): its answer was lost (uncertain: retried only by hand, as the same
 *  submission) or the server refused it (failed). A `peer` bubble is another client's prompt from
 *  `message.start`; it is never retried or dropped by this device. */
export type Mine = { t: 'mine'; key: string; admission?: string; text: string; wire?: string; done: boolean; after: number; attachments?: Attachment[]; problem?: 'uncertain' | 'failed';
  /** Park local attachments outside the visible list until the owner starts this input. */ reserved?: boolean;
  /** sent but not yet admitted (a first send or a retry): no lookalike row settles it */ held?: boolean;
  /** Another client's human prompt from `message.start`; keyed by its submission id when present. */ peer?: true;
  /** The start deferred its stored prompt (quote header / queue batch / oversized): reconcile at settle. */ promptDeferred?: boolean;
  /** The deferred prompt is a compiled queue batch joining several sends. */ promptBatch?: boolean;
  /** The start's turn_id, for duplicate-delivery recognition. */ turnId?: string;
  /** The execution generation a batch member belongs to. */ gen?: number };
export type Tail = ({ t: 'live' } & Live) | Mine
  | { t: 'command'; item: CommandItem; before?: string }
  /** a prompt of ours settled onto its stored row `key`: the row is taken, and a skill keeps its display and body */
  | { t: 'sent'; key: string; text: string; wire?: string; submission?: string }
  /** A held message.complete.warning whose live turn was retired into stored history. */
  | { t: 'notice'; key: string; text: string; tone?: 'warn' };
export const tailKey = (x: Tail) => x.t === 'command' ? x.item.id : x.t === 'live' ? 'l:' + x.id : x.t + ':' + x.key;

/** Drop session-scoped answers, settled rows, kept warnings and peer prompts when attaching to another session. */
export const switchSessionTail = (tail: Tail[]) =>
  tail.filter((x) => x.t !== 'live' && x.t !== 'sent' && x.t !== 'notice' && !(x.t === 'mine' && x.peer));

/** The public human prompt a `message.start` carries for peer viewers (MessageStartPayload user_* fields). */
function startPrompt(p: Loose, id: string, after: number, generation?: number): Mine | null {
  if (p.display_kind) return null;
  const userText = typeof p.user_text === 'string' ? p.user_text : '';
  const refs = Array.isArray(p.user_attachment_refs)
    ? p.user_attachment_refs.filter((v): v is string => typeof v === 'string' && /^@(image|file):/.test(v.trim())).map((v) => v.trim())
    : [];
  // The same ref can arrive both inside text and as its own field; keep one copy of each line.
  const lines = new Set(userText.split('\n').map((v) => v.trim()).filter(Boolean));
  const extra = [...new Set(refs)].filter((ref) => !lines.has(ref));
  const raw = [...extra, userText].filter((v) => v !== '').join('\n\n');
  if (!raw.trim()) return null;
  const { text, attachments } = splitAttachments(raw);
  if (!text.trim() && !attachments.length) return null;
  const submission = typeof p.user_submission_id === 'string' ? p.user_submission_id.trim() : '';
  const turnId = typeof p.turn_id === 'string' && p.turn_id ? p.turn_id : undefined;
  const deferred = p.user_prompt_deferred === true || p.user_prompt_batch === true;
  const batch = p.user_prompt_batch === true;
  return {
    t: 'mine', key: submission || `peer:${turnId || id}`, admission: id, text, done: false, after, peer: true,
    ...(attachments.length && { attachments }),
    ...(deferred && { promptDeferred: true }), ...(batch && { promptBatch: true }),
    ...(turnId && { turnId }), ...(typeof generation === 'number' && { gen: generation }),
  };
}

/** Background subagents outlive their turn. Don't attribute unscoped frames to another admission. */
export function frameTail(tail: Tail[], id: string | undefined, type: string, p: Loose, ts: number, after = -1, generation?: number): Tail[] {
  if (!id) return tail;
  if (type === 'message.start') {
    const live = tail.find((x) => x.t === 'live' && x.id === id);
    if (live?.t === 'live' && live.done) return tail;
  }
  let result = tail;
  if (type === 'message.start') {
    const prompt = startPrompt(p, id, after, generation);
    if (prompt) {
      const at = tail.findIndex((x) => x.t === 'mine' && x.key === prompt.key);
      const existing = at < 0 ? undefined : tail[at];
      if (existing?.t === 'mine' && prompt.promptBatch) {
        // The head can be a local reservation or a started row seen before the joined start frame.
        result = tail.slice();
        result[at] = { ...existing, text: prompt.text, attachments: prompt.attachments ?? existing.attachments,
          admission: id, gen: prompt.gen ?? existing.gen, promptBatch: true, promptDeferred: true,
          reserved: false, wire: undefined };
      } else if (existing?.t === 'mine' && existing.peer && !existing.admission) {
        result = tail.map((x, i) => i === at ? { ...existing, admission: prompt.admission,
          ...(prompt.gen !== undefined && { gen: prompt.gen }) } : x);
      } else if (!existing && !tail.some((x) => x.t === 'sent' && (x.submission === prompt.key || x.key === prompt.key))) {
        // Display another client's prompt before its live reply; this device's own optimistic bubble (same key)
        // and a re-delivered start already count as shown.
        const liveAt = tail.findIndex((x) => x.t === 'live' && x.id === id);
        result = liveAt < 0 ? [...tail, prompt] : [...tail.slice(0, liveAt), prompt, ...tail.slice(liveAt)];
      }
    }
  }
  const i = result.findIndex((x) => x.t === 'live' && x.id === id);
  const previous = result[i];
  if (previous?.t !== 'live') {
    if (type === 'status.update' && p.kind !== 'compacting') return result;
    const live = liveFrame(newLive(id, ts), type, p);
    return [...result, { ...live, t: 'live', ...(typeof generation === 'number' && { gen: generation }) }];
  }
  const next = liveFrame(previous, type, p);
  if (next === previous) {
    if (typeof generation !== 'number' || previous.gen === generation) return result;
    const copy = result.slice();
    copy[i] = { ...previous, gen: generation };
    return copy;
  }
  const copy = result.slice();
  copy[i] = { ...next, t: 'live', ...(typeof generation === 'number' ? { gen: generation }
    : typeof previous.gen === 'number' ? { gen: previous.gen } : {}) };
  return copy;
}

export function liveItem(l: Live) {
  if (l.done && !l.text.trim() && !l.warning && !l.unsaved) return null;
  return { kind: 'bot' as const, key: 'live:' + l.id, ts: l.ts, text: l.text, live: !l.done,
    ...(l.done && l.progress && l.text.slice(l.progress.answerStart).trim() && { progress: l.progress }),
    status: l.done ? undefined : liveStatusText(l), ...(l.previews.length ? { previews: l.previews } : {}),
    ...(l.warning ? { warning: l.warning } : {}), ...(l.unsaved ? { unsaved: l.unsaved } : {}) };
}

/** A complete pending list replaces reservations. message.start can precede the started row, so insert
 *  the prompt before its own live response, not at the end of the previous turn. */
export function pendingTail(tail: Tail[], pending: Partial<CanonicalPendingAdmission>[], rows: TranscriptMessage[]): Tail[] {
  const knownHeadAdmissions = new Set<string>(), knownGenerations = new Set<number>();
  for (const x of tail) {
    if (x.t === 'live' && x.promptBatch && x.id) {
      knownHeadAdmissions.add(x.id);
      if (typeof x.gen === 'number') knownGenerations.add(x.gen);
    } else if (x.t === 'mine' && x.promptBatch && x.admission) {
      knownHeadAdmissions.add(x.admission);
      if (typeof x.gen === 'number') knownGenerations.add(x.gen);
    }
  }
  const batch = pendingBatch(pending, knownHeadAdmissions, knownGenerations);
  const next = tail.filter((x) => {
    if (x.t === 'mine' && batch.followers.has(x.key)) return false;
    return x.t !== 'mine' || !x.reserved || x.held || pending.some((p) => p?.input_id === x.key);
  });
  for (const p of pending) {
    const key = p?.input_id;
    if (typeof key !== 'string' || !key || p.automation || p.display_kind === 'hidden') continue;
    if (batch.followers.has(key)) continue;
    const i = next.findIndex((x) => x.t === 'mine' && x.key === key);
    const local = next[i];
    const members = batch.members.get(key);
    const batchHead = !!members;
    const gen = typeof p.execution_generation === 'number' ? p.execution_generation : undefined;
    const joined = members && members.length > 1 && !(local?.t === 'mine' && local.promptBatch)
      ? pendingBatchContent(members, id => tail.find((x): x is Mine => x.t === 'mine' && x.key === id))
      : undefined;
    const headFields = batchHead ? {
      ...joined, ...(gen !== undefined && { gen }), promptBatch: true, promptDeferred: true, wire: undefined,
    } : {};
    if (p.status === 'queued' || p.steering) {
      if (local?.t === 'mine' && !local.peer) next[i] = { ...local, problem: undefined, held: false, reserved: true };
      continue;
    }
    if (p.status !== 'started') continue;
    const admission = p.admission_id;
    if (local?.t === 'mine' && !local.held && !local.problem && !local.reserved) {
      const changed = (admission && !local.admission) || (batchHead && ((gen !== undefined && local.gen !== gen)
        || !local.promptBatch || !local.promptDeferred));
      if (changed) next[i] = { ...local, ...(admission && !local.admission && { admission }), ...headFields };
      continue;
    }
    if (local?.t !== 'mine' && admission && next.some((x) => x.t === 'mine' && x.peer && x.admission === admission)) continue;
    const { text, attachments = [] } = joined ?? splitAttachments(typeof p.text === 'string' ? p.text : '');
    if (local?.t === 'mine') next.splice(i, 1);
    else if ((!text && !attachments.length) || next.some((x) => x.t === 'sent' && x.submission === key)
      || rows.some((r) => r.role === 'user' && storedSubmissions(r).includes(key))) continue;
    const turn = next.findIndex((x) => x.t === 'live' && x.id === p.admission_id);
    next.splice(turn < 0 ? next.length : turn, 0, local?.t === 'mine'
      ? { ...local, admission, problem: undefined, held: false, reserved: false, done: false, ...headFields }
      : { t: 'mine', key, admission, text, done: false, after: rows.at(-1)?.row_id ?? -1, ...(attachments.length && { attachments }), ...headFields });
  }
  return next;
}

/** Frames can beat the resume answer. A later delta must not make an older run or pending list current. */
type Reading<T> = { seq: number; value: T };
export type ResumeMark = {
  epoch?: string; seq: number; run?: Reading<boolean>; start?: Reading<string>;
  pending?: Reading<CanonicalPendingAdmission[]>; generation?: Reading<number>; revision?: Reading<number>;
  queueHeld?: Reading<boolean>;
};
export function markFrame(previous: ResumeMark | undefined, e: GatewayEvent): ResumeMark | undefined {
  const seq = e.seq;
  if (seq == null || queueCompletion(e)) return previous;
  const last = previous?.epoch === e.replay_epoch ? previous : undefined;
  if (last && last.seq >= seq) return last;
  const mark: ResumeMark = { ...last, epoch: e.replay_epoch, seq };
  const p = (e.payload ?? {}) as Loose, generation = p.execution_generation ?? e.execution_generation;
  if (Array.isArray(p.pending)) mark.pending = { seq, value: p.pending };
  if (typeof generation === 'number') mark.generation = { seq, value: generation };
  if (typeof p.revision === 'number') mark.revision = { seq, value: p.revision };
  if (typeof p.queue_held === 'boolean') mark.queueHeld = { seq, value: p.queue_held };
  const running = e.type === 'message.start' ? true : e.type === 'message.complete' ? false : p.running;
  if (typeof running === 'boolean') mark.run = { seq, value: running };
  if (e.type === 'message.start' || running === false) mark.start = running && e.admission_id ? { seq, value: e.admission_id } : undefined;
  return mark;
}

/** A session.info queue_held this frame carries must be newer than marks and the snapshot's own sequence. */
export function advancesQueueHold(e: Pick<GatewayEvent, 'seq' | 'replay_epoch'>, beforeMark: ResumeMark | undefined,
  mark: ResumeMark | undefined, snapshot?: { epoch: string | null; seq: number } | null): boolean {
  if (e.seq == null) return true;
  if (mark === beforeMark) return false;
  return !(snapshot && typeof e.replay_epoch === 'string' && snapshot.epoch === e.replay_epoch && e.seq <= snapshot.seq);
}

export function resumeState(snap: Pick<CanonicalSnapshot, 'replay_epoch' | 'last_sequence' | 'running' | 'pending' | 'execution_generation' | 'revision' | 'queue_held'>, mark?: ResumeMark) {
  const newer = <T extends Reading<unknown>>(r?: T) => mark?.epoch === snap.replay_epoch && r && r.seq > snap.last_sequence ? r : undefined;
  const claim = newer(mark?.start), pending = newer(mark?.pending), newerGeneration = newer(mark?.generation);
  const idle = !(newer(mark?.run)?.value ?? snap.running);
  const start = claim && claim.seq > (pending?.seq ?? snap.last_sequence) ? claim.value : undefined;
  const generation = newerGeneration?.value ?? snap.execution_generation;
  const claimed = claimPending(pending?.value ?? snap.pending ?? [], start, generation);
  // A newer start keeps every started member of its own execution generation (a compiled batch has a
  // separate admission per send), while started rows from an older generation are stale.
  const startRow = start ? claimed.find((p) => p?.admission_id === start && p.status === 'started') : undefined;
  const batchGeneration = typeof startRow?.execution_generation === 'number' ? startRow.execution_generation
    : start && newerGeneration && newerGeneration.value === generation ? newerGeneration.value : undefined;
  const list = claimed.filter((p) => p.status !== 'started'
    || (!idle && (!start || p.admission_id === start || (batchGeneration !== undefined && p.execution_generation === batchGeneration))));
  const started = start ?? list.find((p) => p.status === 'started' && !p.steering)?.admission_id;
  return { idle, list, started, generation,
    revision: newer(mark?.revision)?.value ?? snap.revision,
    queueHeld: newer(mark?.queueHeld)?.value ?? snap.queue_held === true };
}

/** Another admission may already be running when we reconnect. Only judge rows seen before the read. */
export function resumeTail(tail: Tail[], seen: Set<string>, idle: boolean, started?: string,
  pending: CanonicalPendingAdmission[] = [], checked?: Map<string, Confirmation>): Tail[] {
  const unsaved = new Set(tail.flatMap((x) => (x.t === 'live' && x.unsaved ? [x.id] : [])));
  const warningNotice = (x: Extract<Tail, { t: 'live' }>): Tail | null =>
    x.warning && !x.unsaved ? { t: 'notice', key: 'warn:' + x.id, text: x.warning, tone: 'warn' } : null;
  return tail.flatMap((x): Tail[] => {
    if (!seen.has(tailKey(x))) return [x];
    if (x.t === 'live') {
      if ((!idle && (!started || x.id === started)) || unsaved.has(x.id)) return [x];
      const notice = warningNotice(x);
      return notice ? [notice] : [];
    }
    // The run ending says nothing about a send still staging or an input the owner still holds.
    if (x.t !== 'mine' || x.held || pending.some((p) => p.input_id === x.key)) return [x];
    if (x.admission && unsaved.has(x.admission)) return [x];
    if (!x.problem && x.admission && started && x.admission !== started) return [];
    const c = checked?.get(x.key);
    if (c?.outcome === 'failed') return [{ ...x, problem: 'failed', held: false }];
    if (c?.outcome === 'sent') return [{ ...x, problem: undefined, held: false, done: idle }];
    if (c && idle) return [{ ...x, problem: 'uncertain', held: false }];
    return x.problem || !idle ? [x] : [{ ...x, done: true }];
  });
}

/** A provisional prompt belongs to its answer even when a different device owns the stop button. */
export function completeTail(tail: Tail[], admission: string, payload: Loose = {}, ts = Date.now() / 1000): Tail[] {
  let found = false;
  const head = tail.find((x) => (x.t === 'live' && x.id === admission) || (x.t === 'mine' && x.admission === admission));
  const headGen = head && 'gen' in head && typeof head.gen === 'number' ? head.gen : undefined;
  const headKey = head?.t === 'mine' ? head.key : undefined;
  const next = tail.flatMap((x): Tail[] => {
    if (x.t === 'live' && x.id === admission) {
      found = true;
      return [{ ...liveFrame(x, 'message.complete', payload), t: 'live' }];
    }
    if (x.t === 'mine' && x.admission === admission) return [{ ...x, done: true }];
    // Only the batch head receives the completion; its same-generation members are the same prompt.
    if (headGen !== undefined && x.t === 'mine' && x.admission !== admission && x.gen === headGen
      && x.key !== headKey) return [];
    return [x];
  });
  if (!found) {
    const hasContent = (typeof payload.text === 'string' && payload.text.trim() !== '')
      || (typeof payload.warning === 'string' && payload.warning.trim() !== '')
      || (typeof payload.unsaved === 'string' && payload.unsaved.trim() !== '') || payload.failure_reason === 'disk_full';
    if (hasContent) {
      const live = liveFrame(newLive(admission, ts), 'message.complete', payload);
      return [...next, { ...live, t: 'live' }];
    }
  }
  return next;
}

/** When a prompt moves into history, pin the local command results before it to its stored row. Each stored row
 *  settles one prompt only (the `sent` entries keep the taken ones across reads), so a repeated prompt never claims
 *  another's row, whatever order uncertain replays are stored in. The gateway can project a skill as its invocation
 *  instead of the body; keep the display and actual prompt paired for regenerate. */
export function settleTail(tail: Tail[], page: TranscriptMessage[], settled: Set<string>, fresh: boolean): Tail[] {
  const taken = new Set(tail.flatMap((x) => (x.t === 'sent' ? [Number(x.key)] : [])));
  // Unsaved replies (message.complete.unsaved) are not in the stored page and must outlive this read,
  // including a late answer to a read that began before completion. Retire one only when its committed
  // final row (persisted_turn.final_assistant_row_id) actually appears in the page.
  const keptUnsaved = new Set(tail.flatMap((x) => x.t === 'live' && x.unsaved
    && !(x.finalRowId != null && page.some((r) => r.row_id === x.finalRowId)) ? [x.id] : []));
  const kept: Tail[] = [];
  let waiting: number[] = [];
  const keepWarning = (x: Extract<Tail, { t: 'live' }>) => {
    if (!x.warning || x.unsaved) return;
    const key = 'warn:' + x.id;
    if (!kept.some((y) => y.t === 'notice' && y.key === key)) kept.push({ t: 'notice', key, text: x.warning, tone: 'warn' });
  };
  for (const x of tail) {
    if (x.t === 'command') {
      if (!x.before) waiting.push(kept.length);
      kept.push(x);
      continue;
    }
    if (x.t === 'sent' || x.t === 'notice') {
      kept.push(x);
      continue;
    }
    // Uncertain / failed submissions are confirmed by id only, never by a lookalike row.
    if (x.t === 'mine') {
      const exact = page.find((r) => r.role === 'user' && r.row_id != null && !taken.has(r.row_id) && storedSubmissions(r).includes(x.key));
      // A compiled batch stores one row naming every member under submission_ids: another member's
      // bubble already claimed it, so this duplicate is settled too instead of lingering.
      if (!exact && page.some((r) => r.role === 'user' && r.row_id != null && taken.has(r.row_id) && storedSubmissions(r).includes(x.key))) continue;
      const row = exact ?? (x.problem || x.held || x.reserved ? undefined : page.find((r) =>
        r.role === 'user' && r.row_id != null && r.row_id > x.after && !taken.has(r.row_id)
        && storedSubmissions(r).length === 0 && (x.wire != null
          ? r.text === x.wire.trim() || (r.display_kind === 'skill_invocation' && r.text === x.text)
          : splitAttachments(r.text ?? '').text === x.text)));
      if (row?.row_id != null) {
        taken.add(row.row_id);
        const before = String(row.row_id);
        for (const i of waiting) kept[i] = { ...(kept[i] as Extract<Tail, { t: 'command' }>), before };
        waiting = [];
        kept.push({ t: 'sent', key: before, text: x.text, ...(exact && { submission: x.key }), ...(x.wire != null && { wire: x.wire }) });
        continue;
      }
      if (x.admission && keptUnsaved.has(x.admission)) {
        kept.push(x);
        continue;
      }
    }
    if (x.t === 'live' && keptUnsaved.has(x.id)) {
      kept.push(x);
      continue;
    }
    if (!(fresh ? x.done : settled.has(tailKey(x)))) kept.push(x);
    else if (x.t === 'live') keepWarning(x);
  }
  return kept;
}
