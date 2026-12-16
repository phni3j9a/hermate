// Bot Chat keeps the reply and just enough activity to select a fixed progress phrase.
interface Tool { id: string; name: string; args?: unknown; done: boolean }
export interface Live {
  id: string; text: string; started: boolean; done: boolean; ts: number;
  turnId?: string; segment: number; segStart: number; offset: number; paragraph?: boolean;
  tools: Tool[]; generating?: string; compacting?: boolean; subagents: string[];
}
export interface Loose {
  text?: unknown; turn_id?: string | null; segment?: number | null; offset?: number | null; already_streamed?: boolean;
  tool_id?: string; name?: string; args?: unknown; args_text?: string | null; kind?: string; status?: string | null;
  subagent_id?: string | null; delegation_id?: string | null; task_index?: number;
  prompt_id?: string; execution_generation?: number; choices?: string[]; command?: string; description?: string; question?: string; multi_select?: boolean;
  running?: boolean; revision?: number; pending?: unknown; usage?: unknown; provider?: string | null;
}

export const newLive = (id: string, ts: number): Live => ({ id, ts, text: '', started: false, done: false,
  segment: 0, segStart: 0, offset: 0, tools: [], subagents: [] });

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

export function liveFrame(l: Live, type: string, p: Loose, _at?: number): Live {
  if (l.done) return l;
  if (type === 'status.update') {
    if (p.kind === 'compacting') return { ...l, compacting: true };
    return p.kind === 'compacted' && l.compacting ? { ...l, compacting: false } : l;
  }
  if (l.compacting) l = { ...l, compacting: false };
  if (l.generating && type.startsWith('message.')) l = { ...l, generating: undefined };
  switch (type) {
    case 'message.start':
      // a replayed start of a turn already joined (e.g. via its interim) keeps the sealed segments
      if (p.turn_id && p.turn_id === l.turnId) return l.started ? l : { ...l, started: true };
      return { ...l, started: true, turnId: p.turn_id ?? undefined, segment: 0, segStart: l.text.length, offset: 0, paragraph: true };
    case 'reasoning.delta': case 'thinking.delta': return l;
    case 'message.interim': case 'message.delta':
      return reply(l, p, type === 'message.interim');
    case 'tool.generating': return { ...l, generating: p.name };
    case 'tool.start': case 'tool.progress': case 'tool.complete': {
      const id = p.tool_id;
      if (!id) return l;
      const prev = l.tools.find((t) => t.id === id);
      if (prev?.done) return l;
      const name = p.name || prev?.name || l.generating || 'tool', done = type === 'tool.complete';
      const tool = { id, name, done, args: !done && name === 'terminal' ? p.args ?? p.args_text ?? prev?.args : undefined };
      const tools = prev ? l.tools.map((t) => t === prev ? tool : t) : [...l.tools, tool];
      return { ...l, tools, generating: name === l.generating ? undefined : l.generating };
    }
    case 'subagent.spawn_requested': case 'subagent.start': case 'subagent.thinking':
    case 'subagent.tool': case 'subagent.progress': case 'subagent.complete': {
      const key = p.subagent_id || `${p.delegation_id ?? ''}:${p.task_index ?? 0}`;
      if (type === 'subagent.complete') return { ...l, subagents: l.subagents.filter((id) => id !== key) };
      return l.subagents.includes(key) ? l : { ...l, subagents: [...l.subagents, key] };
    }
    case 'message.complete':
      return { ...l, done: true, tools: [], generating: undefined, subagents: [] };
    default: return l;
  }
}
