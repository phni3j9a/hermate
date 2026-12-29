import type { ProfileRow } from '../transport/client';
import type { CanonicalSnapshot, TranscriptMessage } from '../vendor/gateway-contract.generated';
import { splitAttachments, type Attachment } from '../../features/chat/logic/attachments';
import { previewRefsFromHistoryRow, type PreviewRef } from '../../features/browser/preview-cards';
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
  const cached = rows?.find(r => r.name === profile);
  let id = cached ? canonicalIds(cached)[0] : lookup(await deps.listProfiles());
  let snapshot: Snapshot | undefined;
  if (id) {
    try { snapshot = await resume(id); }
    catch (error) {
      if (!cached) throw error;
      // The canonical tip may have been compacted, replaced or deleted on another device.
      const fresh = await deps.listProfiles();
      const next = lookup(fresh);
      if (next === id || !fresh.some(r => r.name === profile)) throw error;
      id = next;
      if (id) snapshot = await resume(id);
    }
  }
  if (!id) {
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
/** The complete text stays searchable. Only the last visible assistant message is the answer. */
export interface TurnProgress { count: number; answerStart: number; seconds?: number }
export type ChatItem =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'user'; key: string; text: string; ts?: number; attachments?: Attachment[]; /** shown as its invocation (`/work …`) */ skill?: true }
  | { kind: 'bot'; key: string; ts?: number; text: string; progress?: TurnProgress; routine?: RoutineDelivery; live?: boolean; status?: string; previews?: PreviewRef[]; warning?: string; unsaved?: string }
  | { kind: 'notice'; key: string; text: string; ts?: number; warn?: boolean };
function rowText(r: TranscriptMessage): string {
  return r.text ?? (typeof r.content === 'string' ? r.content : Array.isArray(r.content)
    ? r.content.filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n') : '');
}
export function classifyRow(r: TranscriptMessage): 'user' | 'assistant' | 'routine' | 'notice' | 'skip' {
  if (r.row_kind === 'compaction') return 'skip';
  if (r.role === 'user') {
    const meta = r.display_metadata;
    if (r.display_kind === 'cron' || r.source === 'cron' || (meta && typeof meta === 'object' && 'source' in meta && meta.source === 'cron') || parseRoutineDelivery(rowText(r))) return 'routine';
    return MACHINERY_KINDS.has(r.display_kind ?? '') ? 'notice' : 'user';
  }
  return r.role === 'assistant' && rowText(r).trim() ? 'assistant' : 'skip';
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

export function buildChatItems(rows: TranscriptMessage[], now: Date): ChatItem[] {
  const items: ChatItem[] = [];
  const yesterday = new Date(now); yesterday.setDate(now.getDate()-1);
  let lastDay = '', bot: Extract<ChatItem, { kind: 'bot' }> | undefined;
  let startedAt: number | undefined;
  // Hidden assistant tool-call rows precede the visible reply they opened pages from; hold their previews
  // until the turn's first visible assistant row creates the Bot item.
  let pendingPreviews: PreviewRef[] = [];
  rows.forEach((r, i) => {
    const kind = classifyRow(r);
    const previews = previewRefsFromHistoryRow(r);
    if (kind === 'skip') {
      if (previews.length) {
        if (bot) bot.previews = [...(bot.previews ?? []), ...previews];
        else pendingPreviews.push(...previews);
      }
      return;
    }
    const key = r.row_id == null ? `i:${i}` : String(r.row_id), ts = r.timestamp ?? undefined, text = rowText(r);
    if (kind !== 'assistant') startedAt = kind === 'notice' ? undefined : ts;
    // Keep a reply spanning midnight in a single turn.
    if (ts !== undefined && !(kind === 'assistant' && bot)) {
      const d = new Date(ts*1000), day = d.toDateString();
      if (day !== lastDay) {
        bot = undefined; lastDay = day;
        items.push({ kind: 'day', key: 'day:'+key, label: day === now.toDateString() ? '今日' : day === yesterday.toDateString() ? '昨日' : `${d.getMonth()+1}月${d.getDate()}日（${'日月火水木金土'[d.getDay()]}）` });
      }
    }
    if (kind === 'routine') {
      // A routine delivery starts a new turn: previews held for an earlier hidden tool row cannot belong to it.
      pendingPreviews = [];
      bot = { kind: 'bot', key, ts, text: '', ...(previews.length ? { previews } : {}) }; items.push(bot);
      bot.routine = parseRoutineDelivery(text) ?? { jobName: '', title: 'ルーティン', body: text };
    } else if (kind === 'assistant') {
      const incoming = [...pendingPreviews, ...previews];
      if (!bot) {
        bot = { kind: 'bot', key, ts, text: '', ...(incoming.length ? { previews: incoming } : {}) }; items.push(bot);
      } else if (incoming.length) {
        bot.previews = [...(bot.previews ?? []), ...incoming];
      }
      pendingPreviews = [];
      if (bot.text) {
        bot.text += '\n\n';
        const seconds = startedAt != null && startedAt > 0 && ts != null ? Math.round(ts - startedAt) : 0;
        bot.progress = { count: (bot.progress?.count ?? 0) + 1, answerStart: bot.text.length,
          ...(Number.isFinite(seconds) && seconds > 0 && { seconds }) };
      }
      bot.text += text;
    } else if (kind === 'user') {
      bot = undefined; pendingPreviews = [];
      const v = splitAttachments(text); // D-ChatRich: the images / files the row names
      items.push({ kind, key, ts, text: v.text, ...(v.attachments.length && { attachments: v.attachments }),
        ...(r.display_kind === 'skill_invocation' && { skill: true as const }) });
    } else {
      bot = undefined; pendingPreviews = []; items.push({ kind, key, ts, text });
    }
  });
  return items;
}
export function isOwnTurnEvent(e: { session_id?: string; admission_id?: string }, sessionId: string, admissionId?: string) {
  return !!admissionId && e.session_id === sessionId && e.admission_id === admissionId;
}
