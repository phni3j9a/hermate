import type { ProfileRow } from '../transport/client';
import type { CanonicalSnapshot, TranscriptMessage } from '../vendor/gateway-contract.generated';
import { splitAttachments, type Attachment } from '../../features/chat/logic/attachments';
import { transcriptText } from '../../features/chat/logic/thread';
import { terminalExitCode, toolArgs } from '../../features/chat/thread/format';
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
export interface ToolItem {
  key: string; name: string; label: string; done: boolean; failed?: boolean;
  args?: unknown; output?: string; exitCode?: number | null;
}
const record = (v: unknown): Record<string, unknown> => v && typeof v === 'object' ? v as Record<string, unknown> : {};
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
  // `thinking`: the reasoning the turn stored or streamed (S-7), only what arrived; `thinkingDone` false while it streams
  | { kind: 'bot'; key: string; ts?: number; text: string; routine?: RoutineDelivery; tools: ToolItem[]; live?: boolean; thinking?: string; thinkingDone?: boolean }
  | { kind: 'notice'; key: string; text: string; ts?: number };
function rowText(r: TranscriptMessage): string {
  return r.text ?? (typeof r.content === 'string' ? r.content : Array.isArray(r.content)
    ? r.content.filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n') : '');
}
/** An assistant row's stored reasoning sidecar (session.transcript), as the normal chat reads it. */
const rowReasoning = (r: TranscriptMessage) => r.reasoning || (typeof r.reasoning_content === 'string' ? r.reasoning_content : '');
export function classifyRow(r: TranscriptMessage): 'user' | 'assistant' | 'tool' | 'routine' | 'notice' | 'skip' {
  if (r.row_kind === 'compaction') return 'skip';
  if (r.role === 'user') {
    const meta = r.display_metadata;
    if (r.display_kind === 'cron' || r.source === 'cron' || (meta && typeof meta === 'object' && 'source' in meta && meta.source === 'cron') || parseRoutineDelivery(rowText(r))) return 'routine';
    return MACHINERY_KINDS.has(r.display_kind ?? '') ? 'notice' : 'user';
  }
  // a row of reasoning alone (before a tool call: the projection keeps no tool_calls) still shows its fold
  if (r.role === 'assistant') return rowText(r).trim() || (Array.isArray(r.tool_calls) && r.tool_calls.length) || rowReasoning(r) ? 'assistant' : 'skip';
  return r.role === 'tool' ? 'tool' : 'skip';
}
export function buildChatItems(rows: TranscriptMessage[], now: Date): ChatItem[] {
  const items: ChatItem[] = [];
  const calls = new Map<string, Record<string, unknown>>();
  const yesterday = new Date(now); yesterday.setDate(now.getDate()-1);
  let lastDay = '', bot: Extract<ChatItem, { kind: 'bot' }> | undefined, tools: ToolItem[] = [];
  rows.forEach((r, i) => {
    const kind = classifyRow(r);
    if (kind === 'skip') return;
    const key = r.row_id == null ? `i:${i}` : String(r.row_id), ts = r.timestamp ?? undefined, text = rowText(r);
    if (ts !== undefined) {
      const d = new Date(ts*1000), day = d.toDateString();
      if (day !== lastDay) {
        bot = undefined; lastDay = day;
        items.push({ kind: 'day', key: 'day:'+key, label: day === now.toDateString() ? '今日' : day === yesterday.toDateString() ? '昨日' : `${d.getMonth()+1}月${d.getDate()}日（${'日月火水木金土'[d.getDay()]}）` });
      }
    }
    if (kind === 'user' || kind === 'routine' || kind === 'notice') calls.clear();
    if (kind === 'tool') {
      const call = r.tool_call_id ? calls.get(r.tool_call_id) : undefined;
      const name = r.name || (typeof r.tool_name === 'string' && r.tool_name) || (typeof call?.name === 'string' && call.name) || 'tool';
      const output = transcriptText(r) || (typeof r.output === 'string' && r.output) || (typeof r.error === 'string' && r.error) || '';
      (bot?.tools ?? tools).push({ key: r.tool_call_id || key, name, label: r.labels?.[0]?.text || r.context || name, done: true,
        args: r.args ?? call?.arguments, ...toolResult(name, output, r) });
    } else if (kind === 'assistant' || kind === 'routine') {
      if (!bot || kind === 'routine') {
        bot = { kind: 'bot', key, ts, text: '', tools }; tools = []; items.push(bot);
      }
      if (kind === 'routine') bot.routine = parseRoutineDelivery(text) ?? { jobName: '', title: 'ルーティン', body: text };
      else {
        if (Array.isArray(r.tool_calls)) for (const c of r.tool_calls) {
          if (typeof c?.id === 'string') calls.set(c.id, record(c.function));
        }
        if (text) bot.text += (bot.text ? '\n\n' : '') + text;
        const reasoning = rowReasoning(r);
        if (reasoning) bot.thinking = (bot.thinking ? bot.thinking + '\n\n' : '') + reasoning;
      }
    } else if (kind === 'user') {
      bot = undefined; tools = [];
      const v = splitAttachments(text); // D-ChatRich: the images / files the row names
      items.push({ kind, key, ts, text: v.text, ...(v.attachments.length && { attachments: v.attachments }),
        ...(r.display_kind === 'skill_invocation' && { skill: true as const }) });
    } else {
      bot = undefined; tools = []; items.push({ kind, key, ts, text });
    }
  });
  return items;
}
export function isOwnTurnEvent(e: { session_id?: string; admission_id?: string }, sessionId: string, admissionId?: string) {
  return !!admissionId && e.session_id === sessionId && e.admission_id === admissionId;
}
