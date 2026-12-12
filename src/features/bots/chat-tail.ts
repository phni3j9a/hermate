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
  /** a prompt of ours settled onto its stored row `key`: the row is taken, and a skill keeps its display and body */
  | { t: 'sent'; key: string; text: string; wire?: string };
export const tailKey = (x: Tail) => x.t === 'command' ? x.item.id : x.t === 'live' ? 'l:' + x.id : x.t + ':' + x.key;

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
    if (x.t === 'mine' && !x.problem && !x.held) {
      const row = page.find((r) => r.role === 'user' && r.row_id != null && r.row_id > x.after && !taken.has(r.row_id) && (x.wire != null
        ? r.text === x.wire.trim() || (r.display_kind === 'skill_invocation' && r.text === x.text)
        : splitAttachments(r.text ?? '').text === x.text));
      if (row?.row_id != null) {
        taken.add(row.row_id);
        const before = String(row.row_id);
        for (const i of waiting) kept[i] = { ...(kept[i] as Extract<Tail, { t: 'command' }>), before };
        waiting = [];
        kept.push({ t: 'sent', key: before, text: x.text, ...(x.wire != null && { wire: x.wire }) });
        continue;
      }
    }
    if (!(fresh ? x.done : settled.has(tailKey(x)))) kept.push(x);
  }
  return kept;
}
