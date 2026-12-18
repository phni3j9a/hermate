import type { ProfileRow } from '../transport/client';
import { type BotMeta, readBotMeta, displayName, botTag, faceKeyOf } from './bot-meta';
import { folderChoices, unreadCount, type SeenMark } from './local-state';

export interface LocalFolder { id: string; name: string }
export interface BotStatus { running?: boolean; attention?: boolean; attentionText?: string; lastReply?: string; lastActive?: number }
export interface RosterBot {
  row: ProfileRow; meta: BotMeta; name: string; tag: string; face: string; preview: string;
  lastActive: number; unread: number; running: boolean; attention: boolean; attentionText?: string;
}
export interface RosterSection { key: string; title: string; bots: RosterBot[]; attention: boolean }
export type RosterFilter = 'all' | 'running' | 'attention';
export function stripPreviewMarkdown(text: unknown) {
  return String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/`([^`\n]*)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(^|\s)[*_](\S(?:.*?\S)?)[*_](?=\s|$|[.,;:!?])/g, '$1$2').replace(/~~(.*?)~~/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '').replace(/^\s{0,3}>\s?/gm, '').replace(/\s+/g, ' ').trim();
}
export function canonicalIds(row: ProfileRow): string[] {
  const s = row.canonical_session;
  return s ? [...new Set([s.resolved_id, s.id].filter(Boolean))] : [];
}
export interface LiveStatusRow {
  id?: string | null;
  resolved_id?: string | null;
  session_id?: string | null;
  source?: string | null;
  running?: boolean | null;
  last_reply?: string | null;
  preview?: string | null;
  last_active_at?: number | null;
}
/** Bot status from one profile's live session list: the canonical row supplies preview/activity, and any
 *  non-canonical, non-cron session that runs counts as running too (side chats are visible on the Agent row). */
export function liveBotStatus(ids: readonly string[], sessions: readonly LiveStatusRow[]): BotStatus {
  const canonical = ids.length
    ? sessions.find(r => [r.id, r.resolved_id, r.session_id].some(id => !!id && ids.includes(id)))
    : undefined;
  const sideRunning = sessions.some(r => r.running === true && String(r.source ?? '').toLowerCase() !== 'cron' &&
    ![r.id, r.resolved_id, r.session_id].some(id => !!id && ids.includes(id)));
  return {
    running: !!canonical?.running || sideRunning,
    lastReply: canonical?.last_reply || canonical?.preview || undefined,
    lastActive: canonical?.last_active_at ?? undefined,
  };
}
export function timeLabel(epochSeconds: number, now: Date) {
  if (!epochSeconds) return '';
  const d = new Date(epochSeconds * 1000);
  const day = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  const age = (day(now) - day(d)) / 86400000;
  if (age === 0) return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (age === 1) return '昨日';
  if (age > 1 && age < 7) return '日月火水木金土'[d.getDay()] + '曜';
  return `${d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '/'}${d.getMonth()+1}/${d.getDate()}`;
}
export function buildRoster(rows: ProfileRow[], opts: { folders: LocalFolder[]; status: Record<string, BotStatus>;
  seen: Record<string, SeenMark>; filter: RosterFilter }) {
  const sections = new Map<string, RosterSection>();
  for (const [key, title] of [['fav', 'お気に入り'], ...folderChoices(opts, rows).map(f => ['sec:'+f.id, f.name]), ['none', '未分類']]) {
    sections.set(key, { key, title, bots: [], attention: false });
  }
  const counts = { running: 0, attention: 0, unread: 0 }, hidden: RosterBot[] = [];
  for (const row of rows) {
    const meta = readBotMeta(row), s = opts.status[row.name] ?? {};
    const bot: RosterBot = { row, meta, name: displayName(row, meta), tag: botTag(row, meta), face: faceKeyOf(row, meta),
      preview: stripPreviewMarkdown(s.lastReply || row.canonical_session?.preview),
      lastActive: Math.max(s.lastActive ?? 0, row.canonical_session?.last_active ?? 0), unread: unreadCount(opts, row),
      running: !!s.running, attention: !!s.attention, attentionText: s.attentionText };
    counts.running += Number(bot.running); counts.attention += Number(bot.attention); counts.unread += bot.unread;
    if (opts.filter !== 'all' && !bot[opts.filter]) continue;
    if (meta.hidden) hidden.push(bot);
    else {
      const section = sections.get(meta.pinned ? 'fav' : meta.sectionId ? 'sec:'+meta.sectionId : 'none')!;
      section.bots.push(bot); section.attention ||= bot.attention;
    }
  }
  const sort = (a: RosterBot,b: RosterBot) => b.lastActive-a.lastActive || a.name.localeCompare(b.name,'ja');
  for (const s of sections.values()) s.bots.sort(sort);
  return { sections: [...sections.values()].filter(s => s.bots.length), hidden: hidden.sort(sort), counts, total: rows.length };
}
