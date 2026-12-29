import type { TurnProgress } from '../../hermes/bots/canonical-chat';
import type { ToolLabel } from '../../hermes/vendor/gateway-contract.generated';
import { previewRefsFromCall, type PreviewRef } from '../browser/preview-cards';
import { toolStatusText } from './live-status';

// Keep only sanitized phrases. Completed IDs suppress late progress frames.
interface Tool { id: string; text?: string; percent?: number }
export interface Live {
  id: string; text: string; started: boolean; done: boolean; ts: number;
  turnId?: string; segment: number; segStart: number; offset: number; paragraph?: boolean;
  /** Boundary after the last visible interim, including the separator before the next segment. */
  progress?: TurnProgress;
  tools: Tool[]; generating?: string; compacting?: boolean; subagents: { id: string; text?: string }[];
  /** Preview tool calls of this turn (URL/label only), kept through message.complete until history replaces it. */
  previews: PreviewRef[];
  /** message.complete.warning (history-commit note, restart notice, unsaved notice), kept through history reload. */
  warning?: string;
  /** message.complete.unsaved storage cause (e.g. `disk`) or `disk_full` for that unsaved end; `finalRowId` retires it. */
  unsaved?: string;
  /** message.complete.persisted_turn.final_assistant_row_id: the stored row that proves an unsaved reply is now history. */
  finalRowId?: number;
  /** message.start deferred its stored prompt (quote header / queue batch / oversized): reconcile at settle. */
  promptDeferred?: boolean;
  /** message.start's deferred prompt is a compiled queue batch joining several sends. */
  promptBatch?: boolean;
  /** The execution generation of the turn/batch on the wire. */
  gen?: number;
}
export interface Loose {
  text?: unknown; turn_id?: string | null; segment?: number | null; offset?: number | null; already_streamed?: boolean;
  tool_id?: string; name?: string; args?: unknown; args_text?: string | null; kind?: string; status?: string | null;
  labels?: ToolLabel[] | null; percent?: unknown; tool_name?: string | null;
  subagent_id?: string | null; delegation_id?: string | null; task_index?: number;
  prompt_id?: string; execution_generation?: number; choices?: string[]; command?: string; description?: string; question?: string; multi_select?: boolean;
  running?: boolean; revision?: number; pending?: unknown; usage?: unknown; provider?: string | null; model?: string | null;
  display_kind?: string | null; display_text?: string | null; notification_category?: string | null;
  warning?: string | null; unsaved?: string | null; failure_reason?: string | null;
  persisted_turn?: { final_assistant_row_id?: unknown } | null;
  user_text?: string | null; user_attachment_refs?: unknown; user_submission_id?: string | null;
  user_prompt_deferred?: boolean | null; user_prompt_batch?: boolean | null;
  queue_held?: boolean | null;
}

export const newLive = (id: string, ts: number): Live => ({ id, ts, text: '', started: false, done: false,
  segment: 0, segStart: 0, offset: 0, tools: [], subagents: [], previews: [] });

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
    const progress = text.slice(segStart).trim()
      ? { count: (l.progress?.count ?? 0) + 1, answerStart: paragraph(text).length }
      : l.progress;
    return { ...l, text, turnId, progress, segment: segment + 1, segStart: text.length, offset: 0, paragraph: true };
  }
  if (p.text === null) return { ...l, paragraph: true };
  if (!l.started || typeof p.text !== 'string') return l; // joined midway: no partial answer
  const offset = segment === l.segment ? l.offset : 0, start = p.offset ?? offset;
  const chunk = p.text.slice(Math.max(0, offset - start));
  if (!chunk) return l;
  const text = (l.paragraph || segment > l.segment ? paragraph(l.text) : l.text) + chunk;
  return { ...l, text, turnId, segment, segStart, offset: start + p.text.length, paragraph: false };
}

function finalRowIdOf(persisted: Loose['persisted_turn']): number | undefined {
  const id = persisted && typeof persisted === 'object' ? persisted.final_assistant_row_id : undefined;
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

export function liveFrame(l: Live, type: string, p: Loose, _at?: number): Live {
  if (l.done) return l;
  if (type === 'status.update') {
    if (p.kind === 'compacting') return { ...l, compacting: true };
    return p.kind === 'compacted' && l.compacting ? { ...l, compacting: false } : l;
  }
  if (l.compacting) l = { ...l, compacting: false };
  if (l.generating && type.startsWith('message.')) l = { ...l, generating: undefined };
  switch (type) {
    case 'message.start': {
      const promptDeferred = p.user_prompt_deferred === true || p.user_prompt_batch === true;
      const promptBatch = p.user_prompt_batch === true;
      const prompt = { ...(promptDeferred && { promptDeferred }), ...(promptBatch && { promptBatch }) };
      // a replayed start of a turn already joined (e.g. via its interim) keeps the sealed segments
      if (p.turn_id && p.turn_id === l.turnId) return l.started ? l : { ...l, started: true, ...prompt };
      return { ...l, started: true, turnId: p.turn_id ?? undefined, segment: 0, segStart: l.text.length, offset: 0, paragraph: true, ...prompt };
    }
    case 'reasoning.delta': case 'thinking.delta': return l;
    case 'message.interim': case 'message.delta':
      return reply(l, p, type === 'message.interim');
    case 'tool.generating': return { ...l, generating: p.name };
    case 'tool.start': case 'tool.progress': case 'tool.complete': {
      const id = p.tool_id;
      if (!id) return l;
      const prev = l.tools.find((t) => t.id === id);
      if (prev && !prev.text) return l;
      const name = p.name || (!prev && l.generating) || 'tool';
      // Tool frames carry full args (tool.start / tool.complete; args_text when stringified). Keep only the
      // preview tool call's URL + label; no other argument ever enters the turn state.
      const previewName = p.name || (!prev ? l.generating : undefined);
      let refs = previewRefsFromCall(previewName, p.args);
      if (!refs.length) refs = previewRefsFromCall(previewName, p.args_text);
      let previews = l.previews;
      for (const ref of refs) {
        if (previews.some((x) => x.url === ref.url && x.label === ref.label)) continue;
        previews = [...previews, ref];
      }
      const tool: Tool = { id };
      if (type !== 'tool.complete') {
        tool.text = type === 'tool.progress' && prev ? prev.text : toolStatusText(name, p.args ?? p.args_text, p.labels);
        if (type === 'tool.progress' && typeof p.percent === 'number' && p.percent >= 0 && p.percent <= 100) {
          tool.percent = Math.round(p.percent);
        }
      }
      const tools = prev ? l.tools.map((t) => t === prev ? tool : t) : [...l.tools, tool];
      return { ...l, previews, tools, generating: name === l.generating ? undefined : l.generating };
    }
    case 'subagent.spawn_requested': case 'subagent.start': case 'subagent.thinking':
    case 'subagent.tool': case 'subagent.progress': case 'subagent.complete': {
      const id = p.subagent_id || `${p.delegation_id ?? ''}:${p.task_index ?? 0}`;
      const prev = l.subagents.find((s) => s.id === id);
      if (type === 'subagent.complete') return { ...l, subagents: l.subagents.filter((s) => s !== prev) };
      if (prev && !p.tool_name && type !== 'subagent.tool') return l;
      const text = p.tool_name ? toolStatusText(p.tool_name) : undefined;
      return { ...l, subagents: [...l.subagents.filter((s) => s !== prev), { id, text }] };
    }
    case 'message.complete': {
      let { text } = l;
      const warning = typeof p.warning === 'string' && p.warning.trim() ? p.warning : undefined;
      const unsaved = (typeof p.unsaved === 'string' && p.unsaved.trim() ? p.unsaved : undefined)
        ?? (p.failure_reason === 'disk_full' && warning ? 'disk_full' : undefined);
      const progress = p.status === 'error' || p.status === 'interrupted' ? undefined : l.progress;
      const complete = typeof p.text === 'string' && p.text.trim() ? p.text : undefined;
      // An unsaved completion is the only copy of the reply left: a reconnect may have delivered only
      // part of the answer first, so its body replaces the fragment while keeping the sealed interim once.
      if (unsaved && complete) {
        if (progress) {
          const interim = text.slice(0, Math.min(progress.answerStart, text.length));
          const prefix = paragraph(interim);
          text = complete.startsWith(prefix) || complete.trim() === interim.trim() ? complete : prefix + complete;
        } else text = complete;
      } else if (!text.trim() && complete) text = complete;
      else if (progress && !text.slice(progress.answerStart).trim() && complete) {
        // A late join can miss all the final deltas. The complete may carry the answer alone or the full reply.
        const prefix = paragraph(text);
        if (complete.startsWith(prefix)) text = complete;
        else if (complete.trim() !== text.trim()) text = prefix + complete;
      }
      const finalRowId = finalRowIdOf(p.persisted_turn);
      return { ...l, text, progress, done: true, tools: [], generating: undefined, subagents: [],
        ...(warning && { warning }), ...(unsaved && { unsaved }), ...(finalRowId !== undefined && { finalRowId }) };
    }
    default: return l;
  }
}
