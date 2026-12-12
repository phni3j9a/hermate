import type { CanonicalPendingAdmission, TranscriptMessage } from '../../hermes/vendor/gateway-contract.generated';
import { splitAttachments, type Attachment } from '../chat/logic/attachments';
import { storedSubmission, type CommandItem } from '../chat/logic/thread';
import { liveFrame, type Live } from './live-turn';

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

/** Another admission may already be running when we reconnect. Only judge rows seen before the read. */
export function resumeTail(tail: Tail[], seen: Set<string>, idle: boolean, started?: string): Tail[] {
  return tail.filter((x) => {
    if (!seen.has(tailKey(x))) return true;
    if (x.t === 'live') return !idle && (!started || x.id === started);
    return x.t !== 'mine' || x.held || x.problem || !x.admission || !started || x.admission === started;
  });
}

/** A provisional prompt belongs to its answer even when a different device owns the stop button. */
export function completeTail(tail: Tail[], admission: string): Tail[] {
  return tail.map((x) => {
    if (x.t === 'live' && x.id === admission) return { ...liveFrame(x, 'message.complete', {}, 0), t: 'live' };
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
