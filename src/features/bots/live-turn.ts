import type { ToolLabel } from '../../hermes/vendor/gateway-contract.generated';
import { DISPLAY_OFF, toolResult, type ChatDisplayOptions, type ToolItem } from '../../hermes/bots/canonical-chat';
import type { ToolPart } from '../chat/logic/thread';
import { addMemoryNote, memoryNoteFor, type MemoryNote } from '../memory/memory-note';
import { toolStatusText } from './live-status';

// Keep only sanitized phrases. Completed IDs suppress late progress frames.
interface Tool { id: string; text?: string; percent?: number }
export type DetailTool = ToolItem & Partial<Pick<ToolPart, 'progress' | 'startedAt' | 'endedAt'>>;
export interface Live {
  id: string; text: string; started: boolean; done: boolean; ts: number;
  turnId?: string; segment: number; segStart: number; offset: number; paragraph?: boolean;
  tools: Tool[]; generating?: string; compacting?: boolean; subagents: { id: string; text?: string }[];
  /** #168: only present once the corresponding display toggle is on and content arrived. */
  detailTools?: DetailTool[]; thinking?: string; thinkingDone?: boolean;
  /** #182: successful memory/skill updates from tool.complete (independent of showToolCalls). */
  memoryNotes?: MemoryNote[];
}
export interface Loose {
  text?: unknown; turn_id?: string | null; segment?: number | null; offset?: number | null; already_streamed?: boolean;
  tool_id?: string; name?: string; args?: unknown; args_text?: string | null; kind?: string; status?: string | null;
  labels?: ToolLabel[] | null; percent?: unknown; tool_name?: string | null;
  context?: string | null; preview?: string; input?: unknown; result_text?: string; summary?: string;
  result?: unknown; output?: unknown; message?: string | null; progress?: unknown; total?: unknown; error?: string;
  subagent_id?: string | null; delegation_id?: string | null; task_index?: number;
  prompt_id?: string; execution_generation?: number; choices?: string[]; command?: string; description?: string; question?: string; multi_select?: boolean;
  running?: boolean; revision?: number; pending?: unknown; usage?: unknown; provider?: string | null; model?: string | null;
  title?: string; operation?: string;
}

export const newLive = (id: string, ts: number): Live => ({ id, ts, text: '', started: false, done: false,
  segment: 0, segStart: 0, offset: 0, tools: [], subagents: [] });

/** Drop live detail fields for any display option that is now OFF (same object when nothing changes).
 *  Used when Settings toggles change mid-turn so OFF never retains raw reasoning/tool data. */
export function stripLiveDetails(l: Live, opts: ChatDisplayOptions = DISPLAY_OFF): Live {
  const dropTools = opts?.showToolCalls !== true && 'detailTools' in l;
  const dropThinking = opts?.showThinking !== true && ('thinking' in l || 'thinkingDone' in l);
  const dropMemory = opts?.showMemoryUpdates !== true && 'memoryNotes' in l;
  if (!dropTools && !dropThinking && !dropMemory) return l;
  const next: Live = { ...l };
  if (dropTools) delete next.detailTools;
  if (dropThinking) { delete next.thinking; delete next.thinkingDone; }
  if (dropMemory) delete next.memoryNotes;
  return next;
}

function paragraph(text: string) {
  return text && !text.endsWith('\n\n') ? text + '\n\n' : text;
}

// Hermes stamps offsets in UTF-16 units. Only interim seals advance the wire segment;
// a null delta is a visual boundary and has no stamp.
function reply(l: Live, p: Loose, interim: boolean): Live {
  if (p.turn_id && l.turnId && p.turn_id !== l.turnId) return l;
  const segment = p.segment ?? l.segment;
  if (segment < l.segment) return l;
  const turnId = p.turn_id ?? l.turnId;
  const segStart = segment === l.segment ? l.segStart : l.text.length;
  if (interim) {
    // Hermes resends the full segment after a partial stream. A late join may have seen none of it.
    let text = l.text;
    if ((!p.already_streamed || segStart === text.length) && typeof p.text === 'string' && p.text.trim()) {
      text = paragraph(text.slice(0, segStart)) + p.text;
    }
    return { ...l, text, turnId, segment: segment + 1, segStart: text.length, offset: 0, paragraph: true };
  }
  if (p.text === null) return { ...l, paragraph: true };
  if (!l.started || typeof p.text !== 'string') return l; // joined midway: no partial answer
  const offset = segment === l.segment ? l.offset : 0, start = p.offset ?? offset;
  const chunk = p.text.slice(Math.max(0, offset - start));
  if (!chunk) return l;
  const text = (l.paragraph || segment > l.segment ? paragraph(l.text) : l.text) + chunk;
  return { ...l, text, turnId, segment, segStart, offset: start + p.text.length, paragraph: false };
}

function toolProgressText({ message, percent, progress, total }: Loose): string {
  if (typeof message === 'string' && message) return message;
  if (typeof percent === 'number' && percent >= 0 && percent <= 100) return `${Math.round(percent)}%`;
  if (!Number.isFinite(progress)) return '';
  return typeof total === 'number' && Number.isFinite(total) && total > 0 ? `${progress}/${total}` : `${progress}`;
}

/** Add or update one live tool detail (kept only while the tool toggle is on). */
export function upsertTool(tools: DetailTool[], p: Loose, type: string, at: number): DetailTool[] {
  const key = p.tool_id;
  if (!key) return tools;
  const i = tools.findIndex((t) => t.key === key), prev = tools[i];
  const name = p.name || prev?.name || 'tool';
  const next: DetailTool = { ...prev, key, name,
    label: p.labels?.[0]?.text || p.context || p.preview || p.args_text || prev?.label || name,
    args: p.args ?? p.input ?? p.args_text ?? prev?.args,
    done: !!prev?.done };
  if (type === 'tool.start') next.startedAt = at;
  if (type === 'tool.progress') next.progress = toolProgressText(p);
  if (type === 'tool.complete') {
    const output = p.output ?? p.result;
    next.done = true; next.endedAt = at;
    const text = p.result_text || p.summary || (typeof output === 'string' ? output : output != null ? JSON.stringify(output, null, 2) : '') || p.error || '';
    Object.assign(next, toolResult(name, text, p));
  }
  return i < 0 ? [...tools, next] : tools.map((t, j) => j === i ? next : t);
}

/** Frame `type` applied to the turn (an unknown type, or a tool frame without its id, leaves it as it was). */
export function liveFrame(l: Live, type: string, p: Loose, at?: number, opts: ChatDisplayOptions = DISPLAY_OFF): Live {
  if (l.done) return l;
  if (type === 'status.update') {
    if (p.kind === 'compacting') return { ...l, compacting: true };
    return p.kind === 'compacted' && l.compacting ? { ...l, compacting: false } : l;
  }
  if (l.compacting) l = { ...l, compacting: false };
  if (l.generating && type.startsWith('message.')) l = { ...l, generating: undefined };
  const showTools = opts?.showToolCalls === true, showThinking = opts?.showThinking === true;
  const showMemory = opts?.showMemoryUpdates === true;
  const endThinking = (next: Live): Live => l.thinking !== undefined && next.thinkingDone !== true ? { ...next, thinkingDone: true } : next;
  switch (type) {
    case 'message.start':
      // a replayed start of a turn already joined (e.g. via its interim) keeps the sealed segments
      if (p.turn_id && p.turn_id === l.turnId) return l.started ? l : { ...l, started: true };
      return { ...l, started: true, turnId: p.turn_id ?? undefined, segment: 0, segStart: l.text.length, offset: 0, paragraph: true };
    case 'reasoning.delta': {
      if (!showThinking || !l.started || typeof p.text !== 'string' || !p.text) return l;
      // reasoning that resumes after the answer or a tool is a new paragraph of the same fold
      const thinking = (l.thinkingDone && l.thinking ? l.thinking + '\n\n' : l.thinking ?? '') + p.text;
      return { ...l, thinking, thinkingDone: false };
    }
    case 'thinking.delta': return l; // spinner line / provider notice, never thinking content
    case 'message.interim': case 'message.delta': {
      const next = reply(l, p, type === 'message.interim');
      return next === l ? l : endThinking(next);
    }
    case 'tool.generating': return endThinking({ ...l, generating: p.name });
    case 'tool.start': case 'tool.progress': case 'tool.complete': {
      const id = p.tool_id;
      if (!id) return l;
      const prev = l.tools.find((t) => t.id === id);
      if (prev && !prev.text) return l;
      const name = p.name || (!prev && l.generating) || 'tool';
      const tool: Tool = { id };
      if (type !== 'tool.complete') {
        tool.text = type === 'tool.progress' && prev ? prev.text : toolStatusText(name, p.args ?? p.args_text, p.labels);
        if (type === 'tool.progress' && typeof p.percent === 'number' && p.percent >= 0 && p.percent <= 100) {
          tool.percent = Math.round(p.percent);
        }
      }
      const tools = prev ? l.tools.map((t) => t === prev ? tool : t) : [...l.tools, tool];
      const next: Live = { ...l, tools, generating: name === l.generating ? undefined : l.generating };
      if (showTools) next.detailTools = upsertTool(l.detailTools ?? [], p, type, at ?? Date.now());
      if (showMemory && type === 'tool.complete') {
        const note = memoryNoteFor(id, name, p.args ?? p.input, p);
        if (note) next.memoryNotes = addMemoryNote(l.memoryNotes, note);
      }
      return endThinking(next);
    }
    case 'subagent.spawn_requested': case 'subagent.start': case 'subagent.thinking':
    case 'subagent.tool': case 'subagent.progress': case 'subagent.complete': {
      const id = p.subagent_id || `${p.delegation_id ?? ''}:${p.task_index ?? 0}`;
      const prev = l.subagents.find((s) => s.id === id);
      if (type === 'subagent.complete') return endThinking({ ...l, subagents: l.subagents.filter((s) => s !== prev) });
      if (prev && !p.tool_name && type !== 'subagent.tool') return l;
      const text = p.tool_name ? toolStatusText(p.tool_name) : undefined;
      return endThinking({ ...l, subagents: [...l.subagents.filter((s) => s !== prev), { id, text }] });
    }
    case 'message.complete': {
      const next: Live = { ...l, done: true, tools: [], generating: undefined, subagents: [] };
      if (l.detailTools !== undefined) next.detailTools = l.detailTools.map((t) => t.done ? t : { ...t, done: true });
      if (l.thinking !== undefined) next.thinkingDone = true;
      return next;
    }
    default: return l;
  }
}
