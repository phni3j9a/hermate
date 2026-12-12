// D-BotChat's streaming turn (ours or another surface's, keyed by its admission_id) built from its frames: text,
// tool rows and (S-7) the reasoning as delivered. A turn joined midway (no message.start seen) shows only its
// pulse and tools: no half sentence and no half reasoning.
import type { ToolItem } from '../../hermes/bots/canonical-chat';
import { isReasoningDelta, type ToolPart } from '../chat/logic/thread';

export type DetailTool = ToolItem & Partial<Pick<ToolPart, 'args' | 'output' | 'progress' | 'startedAt' | 'endedAt'>>;
export interface Live {
  id: string; text: string; tools: DetailTool[]; started: boolean; done: boolean; ts: number;
  /** reasoning.delta text; `thinkingDone` once the answer, a tool or the end follows it */
  thinking: string; thinkingDone: boolean;
}
/** The event payload fields Bot Chat reads (the union of the turn / tool / prompt payloads). */
export interface Loose {
  text?: unknown; tool_id?: string; name?: string; context?: string | null; labels?: { text?: string }[] | null; status?: string | null;
  args?: unknown; input?: unknown; preview?: string; args_text?: string; result_text?: string; summary?: string; result?: unknown; output?: unknown;
  message?: string; percent?: number; progress?: number; error?: string;
  prompt_id?: string; execution_generation?: number; choices?: string[]; command?: string; description?: string; question?: string; multi_select?: boolean;
  running?: boolean; revision?: number; pending?: unknown; usage?: unknown;
}

export const newLive = (id: string, ts: number): Live => ({ id, text: '', tools: [], started: false, done: false, ts, thinking: '', thinkingDone: false });

export function upsertTool(tools: DetailTool[], p: Loose, type: string, at: number): DetailTool[] {
  const key = p.tool_id!, i = tools.findIndex((t) => t.key === key), prev = tools[i];
  const name = p.name || prev?.name || 'tool';
  const next: DetailTool = { ...prev, key, name, label: p.labels?.[0]?.text || p.context || p.preview || p.args_text || prev?.label || name,
    args: p.args ?? p.input ?? p.args_text ?? prev?.args, done: !!prev?.done };
  if (type === 'tool.start') next.startedAt = at;
  if (type === 'tool.progress') next.progress = p.message || String(p.percent ?? p.progress ?? '');
  if (type === 'tool.complete') {
    const result = p.result as { error?: unknown; status?: string } | null;
    const output = p.output ?? p.result;
    next.done = true; next.endedAt = at;
    next.failed = !!(p.error || result?.error) || ['error', 'failed', 'failure', 'timeout'].includes(result?.status ?? p.status ?? '');
    next.output = p.result_text || p.summary || (typeof output === 'string' ? output : output != null ? JSON.stringify(output, null, 2) : '') || p.error || '';
  }
  return i < 0 ? [...tools, next] : tools.map((t, j) => j === i ? next : t);
}

/** Frame `type` applied to the turn (an unknown type, or a tool frame without its id, leaves it as it was). */
export function liveFrame(l: Live, type: string, p: Loose, at: number): Live {
  if (isReasoningDelta(type)) {
    if (!l.started || typeof p.text !== 'string') return l;
    // reasoning that resumes after the answer or a tool is a new paragraph of the same fold
    return { ...l, thinking: (l.thinkingDone && l.thinking ? l.thinking + '\n\n' : l.thinking) + p.text, thinkingDone: false };
  }
  switch (type) {
    case 'message.start': // a turn may stream in segments: keep a paragraph break between them
      return { ...l, started: true, text: l.text && !l.text.endsWith('\n\n') ? l.text + '\n\n' : l.text };
    case 'message.delta':
      return l.started && typeof p.text === 'string' ? { ...l, text: l.text + p.text, thinkingDone: true } : l;
    case 'tool.start': case 'tool.progress': case 'tool.complete':
      return p.tool_id ? { ...l, tools: upsertTool(l.tools, p, type, at), thinkingDone: true } : l;
    case 'message.complete':
      return { ...l, done: true, thinkingDone: true };
  }
  return l;
}
