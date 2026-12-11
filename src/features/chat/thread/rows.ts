// ThreadItem[] → the rows the list draws. View-only reshaping; the reducer's state is never changed:
//  - consecutive assistant items are one turn (a stored transcript splits a turn into assistant / tool rows);
//  - a tool that appears twice in a turn (the call in tool_calls, then its result row) is drawn once, merged;
//  - an answer note (note:<prompt_id>) is drawn where the prompt was answered, not after the text that followed.
import type { Assistant, CommandItem, PendingPrompt, ThreadItem, ToolPart, TurnPart } from '../logic/thread';

export type NoteTone = 'ok' | 'deny' | 'skip' | 'info';
export type NotePart = { type: 'note'; tone: NoteTone; text: string; detail: string };
export type ViewPart = { key: string; part: TurnPart | NotePart };
export type UserItem = Extract<ThreadItem, { type: 'user' }>;

export type Row =
  | { kind: 'user'; key: string; item: UserItem }
  | {
      kind: 'turn';
      key: string;
      parts: ViewPart[];
      status: Assistant['status'];
      errorText?: string;
      copyText: string;
      last: boolean;
    }
  | { kind: 'system'; key: string; note: NotePart }
  | { kind: 'command'; key: string; item: CommandItem };

/** Where an answered prompt's note goes: after `at` parts of assistant item `itemId`. */
export interface NoteAnchor {
  promptId: string;
  itemId: string;
  at: number;
  /** The clarify tool that asked, drawn as the note instead (D-Chat shows only "質問に回答"). */
  hideToolId: string | null;
  note: NotePart;
}

const APPROVAL_DONE: Record<string, string> = {
  once: '今回だけ許可しました',
  session: 'このセッション中は許可しました',
  always: '常に許可しました',
  deny: '実行を拒否しました',
};

export function makeAnchor(items: ThreadItem[], p: PendingPrompt, answer: string): NoteAnchor | null {
  const turn = items.findLast((i): i is Assistant => i.type === 'assistant' && i.status === 'streaming')
    ?? items.findLast((i): i is Assistant => i.type === 'assistant');
  if (!turn) return null;
  const asking = p.kind === 'clarify'
    ? turn.parts.findLast((x): x is ToolPart => x.type === 'tool' && x.name === 'clarify' && x.status === 'running')
    : undefined;
  const note: NotePart = p.kind === 'clarify'
    ? answer === ''
      ? { type: 'note', tone: 'skip', text: '質問をスキップしました', detail: '' }
      : { type: 'note', tone: 'ok', text: '質問に回答', detail: answer }
    : { type: 'note', tone: answer === 'deny' ? 'deny' : 'ok', text: APPROVAL_DONE[answer] ?? '回答しました', detail: p.command };
  return { promptId: p.prompt_id, itemId: turn.id, at: turn.parts.length, hideToolId: asking?.toolId || null, note };
}

/** A system row's tone from its words (notes the core added without an anchor, and server system rows). */
function systemNote(text: string): NotePart {
  if (text === '実行を拒否しました') return { type: 'note', tone: 'deny', text, detail: '' };
  if (text === '質問に回答しました' || text === '実行を許可しました') return { type: 'note', tone: 'ok', text, detail: '' };
  return { type: 'note', tone: 'info', text, detail: '' };
}

const merged = new WeakMap<ToolPart, { next: ToolPart; value: ToolPart }>();

function mergeTool(a: ToolPart, b: ToolPart): ToolPart {
  const hit = merged.get(a);
  if (hit?.next === b) return hit.value;
  const objectArgs = (v: unknown) => !!v && typeof v === 'object';
  const value: ToolPart = {
    ...a,
    name: a.name || b.name,
    args: objectArgs(a.args) ? a.args : (b.args ?? a.args),
    preview: b.preview || a.preview,
    progress: b.progress || a.progress,
    exitCode: b.exitCode ?? a.exitCode,
    output: b.output || a.output,
    status: b.status,
    startedAt: a.startedAt ?? b.startedAt,
    endedAt: b.endedAt ?? a.endedAt,
  };
  merged.set(a, { next: b, value });
  return value;
}

export function buildRows(items: ThreadItem[], anchors: ReadonlyMap<string, NoteAnchor>): Row[] {
  const ids = new Set(items.map((i) => i.id));
  const inline = new Map<string, NoteAnchor[]>();
  const placed = new Set<string>();
  const hidden = new Set<string>();
  for (const [promptId, a] of anchors) {
    if (!ids.has('note:' + promptId) || !ids.has(a.itemId)) continue;
    placed.add('note:' + promptId);
    if (a.hideToolId) hidden.add(a.hideToolId);
    inline.set(a.itemId, [...(inline.get(a.itemId) ?? []), a]);
  }

  type Open = { items: Assistant[]; parts: ViewPart[]; tools: Map<string, number> };
  const rows: Row[] = [];
  let turn: Open | null = null as Open | null;
  const flush = () => {
    if (!turn) return;
    const last = turn.items[turn.items.length - 1];
    rows.push({
      kind: 'turn',
      key: 'turn:' + turn.items[0].id,
      parts: turn.parts,
      status: turn.items.some((i) => i.status === 'streaming') ? 'streaming' : last.status,
      errorText: last.errorText,
      copyText: turn.items
        .map((i) => i.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(''))
        .filter((t) => t.trim())
        .join('\n\n'),
      last: false,
    });
    turn = null;
  };

  for (const item of items) {
    if (item.type === 'assistant') {
      const t: Open = (turn ??= { items: [], parts: [], tools: new Map() });
      t.items.push(item);
      const notes = inline.get(item.id) ?? [];
      const note = (at: number) => {
        for (const n of notes) if (n.at === at || (at === item.parts.length && n.at > at)) t.parts.push({ key: 'note:' + n.promptId, part: n.note });
      };
      item.parts.forEach((p, i) => {
        note(i);
        if (p.type === 'tool' && p.toolId) {
          if (hidden.has(p.toolId)) return;
          const at = t.tools.get(p.toolId);
          if (at !== undefined) {
            const prev = t.parts[at];
            t.parts[at] = { key: prev.key, part: mergeTool(prev.part as ToolPart, p) };
            return;
          }
          t.tools.set(p.toolId, t.parts.length);
        }
        t.parts.push({ key: `${item.id}:${i}`, part: p });
      });
      note(item.parts.length);
      continue;
    }
    if (placed.has(item.id)) continue;
    flush();
    if (item.type === 'user') rows.push({ kind: 'user', key: item.id, item });
    else if (item.type === 'command') rows.push({ kind: 'command', key: item.id, item });
    else rows.push({ kind: 'system', key: item.id, note: systemNote(item.text) });
  }
  flush();

  const lastUser = rows.findLastIndex((r) => r.kind === 'user');
  const lastTurn = rows.findLastIndex((r) => r.kind === 'turn');
  if (lastTurn > lastUser) rows[lastTurn] = { ...(rows[lastTurn] as Extract<Row, { kind: 'turn' }>), last: true };
  return rows;
}
