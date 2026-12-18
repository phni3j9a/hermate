import type { GatewayEvent } from '../../hermes/vendor/gateway-events';
import type { CanonicalPendingAdmission, CanonicalSnapshot, TranscriptMessage } from '../../hermes/vendor/gateway-contract.generated';
import { splitAttachments, type Attachment } from '../chat/logic/attachments';
import type { Confirmation } from '../chat/logic/submission';
import { claimPending, queueCompletion, storedSubmission, type CommandItem } from '../chat/logic/thread';
import { DISPLAY_OFF, type ChatDisplayOptions } from '../../hermes/bots/canonical-chat';
import type { MemoryNote } from '../memory/memory-note';
import { liveFrame, newLive, stripLiveDetails, type Live, type Loose } from './live-turn';
import { liveStatusText } from './live-status';

/** An optimistic bubble of ours; `after` is the newest row_id loaded when it was sent. `problem` (S-6): its
 *  answer was lost (uncertain: retried only by hand, as the same submission) or the server refused it (failed). */
export type Mine = { t: 'mine'; key: string; admission?: string; text: string; wire?: string; done: boolean; after: number; attachments?: Attachment[]; problem?: 'uncertain' | 'failed';
  /** Park local attachments outside the visible list until the owner starts this input. */ reserved?: boolean;
  /** sent but not yet admitted (a first send or a retry): no lookalike row settles it */ held?: boolean };
export type Tail = ({ t: 'live' } & Live) | Mine
  | { t: 'command'; item: CommandItem; before?: string }
  /** a prompt of ours settled onto its stored row `key`: the row is taken, and a skill keeps its display and body */
  | { t: 'sent'; key: string; text: string; wire?: string; submission?: string };
export const tailKey = (x: Tail) => x.t === 'command' ? x.item.id : x.t === 'live' ? 'l:' + x.id : x.t + ':' + x.key;

/** Background subagents outlive their turn. Don't attribute unscoped frames to another admission. */
export function frameTail(tail: Tail[], id: string | undefined, type: string, p: Loose, ts: number, opts: ChatDisplayOptions = DISPLAY_OFF): Tail[] {
  if (!id) return tail;
  const i = tail.findIndex((x) => x.t === 'live' && x.id === id);
  const previous = tail[i];
  if (previous?.t !== 'live') {
    if (type === 'status.update' && p.kind !== 'compacting') return tail;
    return [...tail, { ...liveFrame(newLive(id, ts), type, p, ts * 1000, opts), t: 'live' }];
  }
  const next = liveFrame(previous, type, p, ts * 1000, opts);
  if (next === previous) return tail;
  const result = tail.slice();
  result[i] = { ...next, t: 'live' };
  return result;
}

/** Apply display toggles to the live tail: any option now OFF loses its raw live detail. */
export function stripTailDetails(tail: Tail[], opts: ChatDisplayOptions): Tail[] {
  let changed = false;
  const next = tail.map((x): Tail => {
    if (x.t !== 'live') return x;
    const live = stripLiveDetails(x, opts);
    if (live === x) return x;
    changed = true;
    return { ...live, t: 'live' };
  });
  return changed ? next : tail;
}

export function liveItem(l: Live) {
  if (l.done && !l.text.trim()) return null;
  return { kind: 'bot' as const, key: 'live:' + l.id, ts: l.ts, text: l.text, live: !l.done,
    status: l.done ? undefined : liveStatusText(l),
    ...(l.detailTools?.length ? { tools: l.detailTools } : {}),
    ...(l.thinking !== undefined && l.thinking !== '' ? { thinking: l.thinking, thinkingDone: l.thinkingDone === true } : {}),
    ...(l.memoryNotes?.length ? { memoryNotes: l.memoryNotes } : {}) };
}

/** Remove inline memory-update notes duplicated between persisted history and a finished live tail.
 *  `items` is in display-build order (history first, live tail after). Only a live item whose turn has
 *  finished (`live: false`, i.e. `message.complete` arrived while the reloaded history already holds
 *  the same tool completion) has matching notes removed against earlier history notes; an active
 *  live turn is untouched (history may reuse a tool id from an older turn) and history notes are
 *  never dropped. An emptied note list loses the field; returns the same array when nothing changes. */
export function dedupeMemoryNotes<
  T extends { kind: string; key?: string; live?: boolean; memoryNotes?: MemoryNote[] },
>(items: T[]): T[] {
  const historyKeys = new Set<string>();
  let changed = false;
  const out = items.map((item) => {
    const notes = item.memoryNotes;
    const isLive = typeof item.key === 'string' && item.key.startsWith('live:');
    if (!isLive) {
      if (notes?.length) for (const note of notes) historyKeys.add(note.key);
      return item;
    }
    if (!notes?.length || item.live !== false) return item;
    const kept = notes.filter((note) => !historyKeys.has(note.key));
    if (kept.length === notes.length) return item;
    changed = true;
    const next = { ...item } as T & { memoryNotes?: MemoryNote[] };
    if (kept.length) next.memoryNotes = kept;
    else delete next.memoryNotes;
    return next;
  });
  return changed ? out : items;
}

/** A complete pending list replaces reservations. message.start can precede the started row, so insert
 *  the prompt before its own live response, not at the end of the previous turn. */
export function pendingTail(tail: Tail[], pending: Partial<CanonicalPendingAdmission>[], rows: TranscriptMessage[]): Tail[] {
  const next = tail.filter((x) => x.t !== 'mine' || !x.reserved || x.held || pending.some((p) => p?.input_id === x.key));
  for (const p of pending) {
    const key = p?.input_id;
    if (typeof key !== 'string' || !key || p.automation || p.display_kind === 'hidden') continue;
    const i = next.findIndex((x) => x.t === 'mine' && x.key === key);
    const local = next[i];
    if (p.status === 'queued' || p.steering) {
      if (local?.t === 'mine') next[i] = { ...local, problem: undefined, held: false, reserved: true };
      continue;
    }
    if (p.status !== 'started') continue;
    const admission = p.admission_id;
    if (local?.t === 'mine' && !local.held && !local.problem && !local.reserved) {
      if (admission && !local.admission) next[i] = { ...local, admission };
      continue;
    }
    const { text, attachments } = splitAttachments(typeof p.text === 'string' ? p.text : '');
    if (local?.t === 'mine') next.splice(i, 1);
    else if ((!text && !attachments.length) || next.some((x) => x.t === 'sent' && x.submission === key)
      || rows.some((r) => r.role === 'user' && storedSubmission(r) === key)) continue;
    const turn = next.findIndex((x) => x.t === 'live' && x.id === p.admission_id);
    next.splice(turn < 0 ? next.length : turn, 0, local?.t === 'mine'
      ? { ...local, admission, problem: undefined, held: false, reserved: false, done: false }
      : { t: 'mine', key, admission, text, done: false, after: rows.at(-1)?.row_id ?? -1, ...(attachments.length && { attachments }) });
  }
  return next;
}

/** Frames can beat the resume answer. A later delta must not make an older run or pending list current. */
type Reading<T> = { seq: number; value: T };
export type ResumeMark = {
  epoch?: string; seq: number; run?: Reading<boolean>; start?: Reading<string>;
  pending?: Reading<CanonicalPendingAdmission[]>; generation?: Reading<number>; revision?: Reading<number>;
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
  const running = e.type === 'message.start' ? true : e.type === 'message.complete' ? false : p.running;
  if (typeof running === 'boolean') mark.run = { seq, value: running };
  if (e.type === 'message.start' || running === false) mark.start = running && e.admission_id ? { seq, value: e.admission_id } : undefined;
  return mark;
}

export function resumeState(snap: Pick<CanonicalSnapshot, 'replay_epoch' | 'last_sequence' | 'running' | 'pending' | 'execution_generation' | 'revision'>, mark?: ResumeMark) {
  const newer = <T extends Reading<unknown>>(r?: T) => mark?.epoch === snap.replay_epoch && r && r.seq > snap.last_sequence ? r : undefined;
  const claim = newer(mark?.start), pending = newer(mark?.pending);
  const idle = !(newer(mark?.run)?.value ?? snap.running);
  const start = claim && claim.seq > (pending?.seq ?? snap.last_sequence) ? claim.value : undefined;
  const generation = newer(mark?.generation)?.value ?? snap.execution_generation;
  const list = claimPending(pending?.value ?? snap.pending ?? [], start, generation)
    .filter((p) => p.status !== 'started' || (!idle && (!start || p.admission_id === start)));
  const started = start ?? list.find((p) => p.status === 'started' && !p.steering)?.admission_id;
  return { idle, list, started, generation,
    revision: newer(mark?.revision)?.value ?? snap.revision };
}

/** Another admission may already be running when we reconnect. Only judge rows seen before the read. */
export function resumeTail(tail: Tail[], seen: Set<string>, idle: boolean, started?: string,
  pending: CanonicalPendingAdmission[] = [], checked?: Map<string, Confirmation>): Tail[] {
  return tail.flatMap((x): Tail[] => {
    if (!seen.has(tailKey(x))) return [x];
    if (x.t === 'live') return !idle && (!started || x.id === started) ? [x] : [];
    // The run ending says nothing about a send still staging or an input the owner still holds.
    if (x.t !== 'mine' || x.held || pending.some((p) => p.input_id === x.key)) return [x];
    if (!x.problem && x.admission && started && x.admission !== started) return [];
    const c = checked?.get(x.key);
    if (c?.outcome === 'failed') return [{ ...x, problem: 'failed', held: false }];
    if (c?.outcome === 'sent') return [{ ...x, problem: undefined, held: false, done: idle }];
    if (c && idle) return [{ ...x, problem: 'uncertain', held: false }];
    return x.problem || !idle ? [x] : [{ ...x, done: true }];
  });
}

/** A provisional prompt belongs to its answer even when a different device owns the stop button. */
export function completeTail(tail: Tail[], admission: string): Tail[] {
  return tail.map((x) => {
    if (x.t === 'live' && x.id === admission) return { ...liveFrame(x, 'message.complete', {}), t: 'live' };
    return x.t === 'mine' && x.admission === admission ? { ...x, done: true } : x;
  });
}

/** When a prompt moves into history, pin the local command results before it to its stored row. Each stored row
 *  settles one prompt only (the `sent` entries keep the taken ones across reads), so a repeated prompt never claims
 *  another's row, whatever order uncertain replays are stored in. The gateway can project a skill as its invocation
 *  instead of the body; keep the display and actual prompt paired for regenerate. */
export function settleTail(tail: Tail[], page: TranscriptMessage[], settled: Set<string>, fresh: boolean): Tail[] {
  const taken = new Set(tail.flatMap((x) => (x.t === 'sent' ? [Number(x.key)] : [])));
  const kept: Tail[] = [];
  let waiting: number[] = [];
  for (const x of tail) {
    if (x.t === 'command') {
      if (!x.before) waiting.push(kept.length);
      kept.push(x);
      continue;
    }
    if (x.t === 'sent') {
      kept.push(x);
      continue;
    }
    // Uncertain / failed submissions are confirmed by id only, never by a lookalike row.
    if (x.t === 'mine') {
      const exact = page.find((r) => r.role === 'user' && r.row_id != null && !taken.has(r.row_id) && storedSubmission(r) === x.key);
      const row = exact ?? (x.problem || x.held || x.reserved ? undefined : page.find((r) =>
        r.role === 'user' && r.row_id != null && r.row_id > x.after && !taken.has(r.row_id) && !storedSubmission(r) && (x.wire != null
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
    }
    if (!(fresh ? x.done : settled.has(tailKey(x)))) kept.push(x);
  }
  return kept;
}
