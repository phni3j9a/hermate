import type { TranscriptMessage } from '../../hermes/vendor/gateway-contract.generated';
import { splitAttachments, type Attachment } from '../chat/logic/attachments';
import type { CommandItem } from '../chat/logic/thread';
import type { Live } from './live-turn';

/** An optimistic bubble of ours; `after` is the newest row_id loaded when it was sent. `problem` (S-6): its
 *  answer was lost (uncertain: retried only by hand, as the same submission) or the server refused it (failed). */
export type Mine = { t: 'mine'; key: string; text: string; wire?: string; done: boolean; after: number; attachments?: Attachment[]; problem?: 'uncertain' | 'failed';
  /** sent but not yet admitted (a first send or a retry): no lookalike row settles it */ held?: boolean };
export type Tail = ({ t: 'live' } & Live) | Mine
  | { t: 'command'; item: CommandItem; before?: string }
  | { t: 'sent'; key: string; text: string; wire: string };
export const tailKey = (x: Tail) => x.t === 'command' ? x.item.id : x.t === 'live' ? 'l:' + x.id : x.t + ':' + x.key;

/** When a prompt moves into history, pin the local command results before it to its stored row. Prompts take their
 *  rows in order (each after the previous one's), so a repeated prompt never claims an earlier one's row. The
 *  gateway can project a skill as its invocation instead of the body; keep the display and actual prompt paired
 *  for regenerate. */
export function settleTail(tail: Tail[], page: TranscriptMessage[], settled: Set<string>, fresh: boolean): Tail[] {
  const kept: Tail[] = [];
  let floor = -1, waiting: number[] = [];
  for (const x of tail) {
    if (x.t === 'command') {
      if (!x.before) waiting.push(kept.length);
      kept.push(x);
      continue;
    }
    if (x.t === 'sent') {
      floor = Math.max(floor, Number(x.key));
      kept.push(x);
      continue;
    }
    // Uncertain / failed submissions are confirmed by id only, never by a lookalike row.
    if (x.t === 'mine' && !x.problem && !x.held) {
      const row = page.find((r) => r.role === 'user' && (r.row_id ?? -1) > Math.max(x.after, floor) && (x.wire != null
        ? r.text === x.wire.trim() || (r.display_kind === 'skill_invocation' && r.text === x.text)
        : splitAttachments(r.text ?? '').text === x.text));
      if (row?.row_id != null) {
        const before = String((floor = row.row_id));
        for (const i of waiting) kept[i] = { ...(kept[i] as Extract<Tail, { t: 'command' }>), before };
        waiting = [];
        if (x.wire != null) kept.push({ t: 'sent', key: before, text: x.text, wire: x.wire });
        continue;
      }
    }
    // a later prompt's row comes after the one matched here, in the next read too
    if (!(fresh ? x.done : settled.has(tailKey(x)))) kept.push(x.t === 'mine' && x.after < floor ? { ...x, after: floor } : x);
  }
  return kept;
}
