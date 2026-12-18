import type { ProfileRow } from '../transport/client';
import type { CanonicalSnapshot, TranscriptMessage } from '../vendor/gateway-contract.generated';
import { splitAttachments, type Attachment } from '../../features/chat/logic/attachments';
import { transcriptText } from '../../features/chat/logic/thread';
import { terminalExitCode, toolArgs } from '../../features/chat/thread/format';
import {
  memoryNoteFor, memoryNoteFromTool, type MemoryNote,
} from '../../features/memory/memory-note';
import { canonicalIds } from './roster';

export interface ChatDeps {
  listProfiles(): Promise<ProfileRow[]>;
  write<T>(method: string, params: Record<string, unknown>): Promise<T>;
}
export type Snapshot = CanonicalSnapshot;
export async function openCanonicalChat(deps: ChatDeps, profile: string, rows?: ProfileRow[]): Promise<Snapshot> {
  const lookup = (all: ProfileRow[]) => {
    const row = all.find(r => r.name === profile);
    return row && canonicalIds(row)[0];
  };
  const resume = (id: string) => deps.write<Snapshot>('session.resume', { session_id: id, profile, omit_messages: true });
  const id = lookup(rows ?? await deps.listProfiles());
  let snapshot: Snapshot;
  if (id) snapshot = await resume(id);
  else {
    try { snapshot = await deps.write<Snapshot>('session.create', { profile, title: 'Bot Chat', hidden: true, follow_profile_config: true }); }
    catch (e) {
      if (!/already in use/i.test(String(e))) throw e;
      const winnerId = lookup(await deps.listProfiles());
      if (!winnerId) throw e;
      snapshot = await resume(winnerId);
    }
  }
  if (typeof snapshot?.session_id !== 'string' || !snapshot.session_id.trim()) throw Error('Invalid session snapshot');
  return snapshot;
}
export const MACHINERY_KINDS = new Set(['internal_notification', 'process_complete', 'async_delegation_complete']);
export interface RoutineDelivery { jobName: string; title: string; body: string }
export function parseRoutineDelivery(text: string): RoutineDelivery | null {
  const cron = /^\[Cronjob "([\s\S]*?)" output\b[^\]]*\]\s*/.exec(text);
  if (cron) return { jobName: cron[1], title: cron[1].replace(/^\[bot:[^\]]*\]\s*/, '').trim() || 'ルーティン', body: text.slice(cron[0].length) };
  if (!text.startsWith('[bot-mode:routine')) return null;
  const [line, ...rest] = text.split('\n');
  const jobName = /scheduled routine "([^"]+)"/i.exec(line)?.[1] ?? '';
  return { jobName, title: jobName || 'ルーティン', body: rest.join('\n').trim() };
}
/** The Bot Chat display toggles (Settings > 表示). Defaults are all off; `showMemoryUpdates` is
 *  optional so older option objects stay valid and OFF matches the pre-#182 behaviour. */
export interface ChatDisplayOptions { showToolCalls: boolean; showThinking: boolean; showMemoryUpdates?: boolean }
export const DISPLAY_OFF: ChatDisplayOptions = { showToolCalls: false, showThinking: false };
export interface ToolItem {
  key: string; name: string; label: string; done: boolean; failed?: boolean;
  args?: unknown; output?: string; exitCode?: number | null;
}
const record = (v: unknown): Record<string, unknown> => v && typeof v === 'object' ? v as Record<string, unknown> : {};
/** Keeps the useful status of a stored or live tool result: output as shown, terminal exit code, failure. */
export function toolResult(name: string, output: string, row: unknown) {
  const fields = record(row), result = fields.result ?? output;
  const data = record(typeof result === 'string' && result.trimStart().startsWith('{') ? toolArgs(result) : result);
  const exitCode = terminalExitCode(fields) ?? terminalExitCode(data) ?? (name === 'terminal' && result !== output ? terminalExitCode(output) : null);
  const failed = !!exitCode || [fields, data].some((v) => v.is_error || v.error || ['error', 'failed', 'failure', 'timeout'].includes(String(v.status).toLowerCase()));
  return { output, exitCode, failed };
}
export type ChatItem =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'user'; key: string; text: string; ts?: number; attachments?: Attachment[]; /** shown as its invocation (`/work …`) */ skill?: true }
  // `tools` / `thinking` only exist when their toggle is on and the turn has content. `metaOnly`: no answer text at
  // all (an interrupted tool/reasoning-only turn); `key` is `meta:<row>` and never a branch/regenerate anchor.
  // `memoryNotes` (#182) is independent of the tool toggle: successful memory/skill_manage completions only.
  | { kind: 'bot'; key: string; ts?: number; text: string; routine?: RoutineDelivery; tools?: ToolItem[]; thinking?: string; thinkingDone?: boolean; memoryNotes?: MemoryNote[]; metaOnly?: true; live?: boolean; status?: string }
  | { kind: 'notice'; key: string; text: string; ts?: number };
function rowText(r: TranscriptMessage): string {
  return r.text ?? (typeof r.content === 'string' ? r.content : Array.isArray(r.content)
    ? r.content.filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n') : '');
}
/** An assistant row's stored reasoning sidecar (`reasoning` or `reasoning_content`), strings only. */
export function rowReasoning(r: TranscriptMessage): string {
  if (typeof r.reasoning === 'string' && r.reasoning) return r.reasoning;
  return typeof r.reasoning_content === 'string' ? r.reasoning_content : '';
}
export function classifyRow(r: TranscriptMessage, opts: ChatDisplayOptions = DISPLAY_OFF): 'user' | 'assistant' | 'tool' | 'routine' | 'notice' | 'skip' {
  const showTools = opts?.showToolCalls === true, showThinking = opts?.showThinking === true;
  const showMemory = opts?.showMemoryUpdates === true;
  if (r.row_kind === 'compaction') return 'skip';
  if (r.role === 'user') {
    const meta = r.display_metadata;
    if (r.display_kind === 'cron' || r.source === 'cron' || (meta && typeof meta === 'object' && 'source' in meta && meta.source === 'cron') || parseRoutineDelivery(rowText(r))) return 'routine';
    return MACHINERY_KINDS.has(r.display_kind ?? '') ? 'notice' : 'user';
  }
  if (r.role === 'assistant') {
    if (rowText(r).trim()) return 'assistant';
    if (showTools && Array.isArray(r.tool_calls) && r.tool_calls.length) return 'assistant';
    if (showThinking && rowReasoning(r)) return 'assistant';
    return 'skip';
  }
  if (r.role === 'tool') {
    if (showTools) return 'tool';
    // A successful memory/skill_manage result is visible even with tool calls hidden (it yields a note).
    if (showMemory) {
      const name = typeof r.name === 'string' && r.name ? r.name
        : typeof r.tool_name === 'string' && r.tool_name ? r.tool_name : '';
      if (memoryNoteFromTool(name, r.args, r)) return 'tool';
    }
    return 'skip';
  }
  return 'skip';
}
/** A page of hidden tool activity can't trigger the list's onEndReached. Read through to a visible row. */
export async function readChatPage(read: (cursor?: string) => Promise<{
  rows: TranscriptMessage[]; next_cursor: string | null;
} | undefined>, cursor?: string) {
  const pages: TranscriptMessage[][] = [];
  const seen = new Set<string>();
  for (;;) {
    const page = await read(cursor);
    if (!page) return;
    pages.push(page.rows);
    const next = page.next_cursor;
    if (!next || page.rows.some((r) => classifyRow(r) !== 'skip')) {
      return { rows: pages.reverse().flat(), cursor: next };
    }
    if (seen.has(next)) throw Error('Repeated transcript cursor');
    seen.add(next);
    cursor = next;
  }
}
/** Merge a refetched newest page over loaded history: keep the older prefix (including projected rows
 *  without a row_id) up to the overlap boundary instead of filtering row by row. Null when they do not meet. */
export function mergeTranscriptPage(oldRows: TranscriptMessage[], page: TranscriptMessage[]) {
  const first = page.find((r) => r.row_id != null)?.row_id;
  if (first == null) return null;
  const boundary = oldRows.findIndex((r) => r.row_id != null && r.row_id >= first);
  if (boundary < 0) return null;
  return { rows: [...oldRows.slice(0, boundary), ...page], keptOlder: boundary > 0 };
}

export function buildChatItems(rows: TranscriptMessage[], now: Date, opts: ChatDisplayOptions = DISPLAY_OFF): ChatItem[] {
  const showTools = opts?.showToolCalls === true, showThinking = opts?.showThinking === true;
  const showMemory = opts?.showMemoryUpdates === true;
  const items: ChatItem[] = [];
  const calls = new Map<string, Record<string, unknown>>();
  const yesterday = new Date(now); yesterday.setDate(now.getDate()-1);
  let lastDay = '', bot: Extract<ChatItem, { kind: 'bot' }> | undefined;
  interface Turn { tools: ToolItem[]; thinking: string; memoryNotes: MemoryNote[]; firstKey?: string; firstTs?: number }
  let turn: Turn = { tools: [], thinking: '', memoryNotes: [] };
  const markMetaRow = (key: string, ts?: number) => {
    if (turn.firstKey !== undefined) return;
    turn.firstKey = key;
    if (ts !== undefined) turn.firstTs = ts;
  };
  const syncBot = () => {
    if (!bot) return;
    if (showTools && turn.tools.length) bot.tools = turn.tools;
    if (showThinking && turn.thinking) bot.thinking = turn.thinking;
    if (showMemory && turn.memoryNotes.length) bot.memoryNotes = turn.memoryNotes;
  };
  /** An unmatched call is done-without-output once any later row follows it; only a call at the end stays running. */
  const finishUnmatched = () => {
    if (!turn.tools.some((t) => !t.done)) return;
    turn.tools = turn.tools.map((t) => t.done ? t : { ...t, done: true });
    syncBot();
  };
  /** Close the current turn. At a real boundary, assistant tool calls with no stored tool row become done-without-output. */
  const endTurn = (boundary: boolean) => {
    if (boundary) finishUnmatched();
    if (!bot && ((showTools && turn.tools.length) || (showThinking && turn.thinking) || (showMemory && turn.memoryNotes.length))) {
      const item: Extract<ChatItem, { kind: 'bot' }> = { kind: 'bot', key: `meta:${turn.firstKey ?? 'turn'}`, ts: turn.firstTs, text: '', metaOnly: true };
      if (showTools && turn.tools.length) item.tools = turn.tools;
      if (showThinking && turn.thinking) item.thinking = turn.thinking;
      if (showMemory && turn.memoryNotes.length) item.memoryNotes = turn.memoryNotes;
      items.push(item);
    } else if (bot) syncBot();
    bot = undefined;
    turn = { tools: [], thinking: '', memoryNotes: [] };
    calls.clear();
  };
  rows.forEach((r, i) => {
    // Any later row means the previous row's unmatched tool calls are no longer at the tail.
    finishUnmatched();
    const kind = classifyRow(r, opts);
    if (kind === 'skip') return;
    const key = r.row_id == null ? `i:${i}` : String(r.row_id), ts = r.timestamp ?? undefined, text = rowText(r);
    if (ts !== undefined) {
      const d = new Date(ts*1000), day = d.toDateString();
      if (day !== lastDay) {
        endTurn(true);
        lastDay = day;
        items.push({ kind: 'day', key: 'day:'+key, label: day === now.toDateString() ? '今日' : day === yesterday.toDateString() ? '昨日' : `${d.getMonth()+1}月${d.getDate()}日（${'日月火水木金土'[d.getDay()]}）` });
      }
    }
    if (kind === 'user') {
      endTurn(true);
      const v = splitAttachments(text); // D-ChatRich: the images / files the row names
      items.push({ kind, key, ts, text: v.text, ...(v.attachments.length && { attachments: v.attachments }),
        ...(r.display_kind === 'skill_invocation' && { skill: true as const }) });
      return;
    }
    if (kind === 'notice') {
      endTurn(true);
      items.push({ kind, key, ts, text });
      return;
    }
    if (kind === 'routine') {
      endTurn(true);
      bot = { kind: 'bot', key, ts, text: '' };
      bot.routine = parseRoutineDelivery(text) ?? { jobName: '', title: 'ルーティン', body: text };
      items.push(bot);
      return;
    }
    if (kind === 'tool') {
      const call = typeof r.tool_call_id === 'string' && r.tool_call_id ? calls.get(r.tool_call_id) : undefined;
      const toolKey = (typeof r.tool_call_id === 'string' && r.tool_call_id) || key;
      const rowName = typeof r.name === 'string' && r.name ? r.name : undefined;
      const toolName = typeof r.tool_name === 'string' && r.tool_name ? r.tool_name : undefined;
      const callName = typeof call?.name === 'string' && call.name ? call.name : undefined;
      const name = rowName || toolName || callName || 'tool';
      const labelText = Array.isArray(r.labels) && typeof r.labels[0]?.text === 'string' && r.labels[0].text ? r.labels[0].text : '';
      const context = typeof r.context === 'string' && r.context ? r.context : '';
      const label = labelText || context || name;
      const output = transcriptText(r) || (typeof r.output === 'string' && r.output) || (typeof r.error === 'string' && r.error) || '';
      const args = r.args ?? call?.arguments;
      if (showTools) {
        const item: ToolItem = { key: toolKey, name, label, done: true, ...(args !== undefined && { args }), ...toolResult(name, output, r) };
        const at = turn.tools.findIndex((t) => t.key === toolKey);
        if (at < 0) turn.tools.push(item); else turn.tools[at] = item;
        markMetaRow(key, ts);
      }
      if (showMemory) {
        const note = memoryNoteFor(toolKey, name, args, r);
        if (note) {
          if (!turn.memoryNotes.some((existing) => existing.key === note.key)) turn.memoryNotes.push(note);
          markMetaRow(key, ts);
        }
      }
      syncBot();
      return;
    }
    // assistant row
    let contributed = false;
    if (showTools && Array.isArray(r.tool_calls)) {
      r.tool_calls.forEach((raw, j) => {
        const call = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
        if (!call) return;
        const fn = record(call.function);
        const id = typeof call.id === 'string' && call.id ? call.id : undefined;
        const name = typeof fn.name === 'string' && fn.name ? fn.name : undefined;
        if (!id && !name) return;
        if (id) calls.set(id, fn);
        contributed = true;
        const callKey = id || `${key}:${j}`;
        const toolName = name || 'tool';
        const args = fn.arguments;
        const at = turn.tools.findIndex((t) => t.key === callKey);
        if (at < 0) turn.tools.push({ key: callKey, name: toolName, label: toolName, done: false, ...(args !== undefined && { args }) });
        else {
          const prev = turn.tools[at], next = { ...prev };
          if (next.name === 'tool' && toolName !== 'tool') next.name = toolName;
          if (next.args === undefined && args !== undefined) next.args = args;
          turn.tools[at] = next;
        }
      });
    }
    if (showThinking) {
      const reasoning = rowReasoning(r);
      if (reasoning) {
        turn.thinking = turn.thinking ? `${turn.thinking}\n\n${reasoning}` : reasoning;
        contributed = true;
      }
    }
    if (contributed) markMetaRow(key, ts);
    const hasText = text.trim() !== '';
    if (hasText) {
      if (!bot) {
        bot = { kind: 'bot', key, ts, text: '' };
        items.push(bot);
      }
      bot.text += (bot.text ? '\n\n' : '') + text;
    }
    syncBot();
  });
  endTurn(false);
  return items;
}
export function isOwnTurnEvent(e: { session_id?: string; admission_id?: string }, sessionId: string, admissionId?: string) {
  return !!admissionId && e.session_id === sessionId && e.admission_id === admissionId;
}
