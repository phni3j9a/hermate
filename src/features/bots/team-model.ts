// Pure view model for the Team screen (#224): filters, list sections, mate descriptors and side-chat activity.
// No React Native imports so Bun tests can drive it.
import { faceColors, faceOf } from '../../components/face-colors';
import { folderChoices, otherSideChatActivity, type BotsLocalState, type GroupPrefs, type SessionSummaryLike } from '../../hermes/bots/local-state';
import { readBotMeta, faceKeyOf, type BotMeta } from '../../hermes/bots/bot-meta';
import { stripPreviewMarkdown, type buildRoster, type LocalFolder, type RosterBot } from '../../hermes/bots/roster';
import type { ProfileRow } from '../../hermes/transport/client';
import type { Room, RoomMember } from '../../hermes/vendor/gateway-contract.generated';
import { THEMES, agentColor } from '../../theme/tokens';
import { sideChatRows } from './conversation';
import type { MateState, ShapeName } from '../agent-world';

export type TeamFilter = 'all' | 'fav' | 'group' | `folder:${string}`;
export interface TeamFilterOption { value: TeamFilter; label: string }
export interface AgentLook { face: ShapeName; color: string; darkColor: string; outline?: number[] }
export interface RoomPreviewInfo { text?: string; who?: string; at?: number; attention?: boolean; running?: boolean }

export const GROUP_LOOK: Readonly<{ face: ShapeName; color: string; darkColor: string }> = {
  face: 'minato', color: '#E2E4E9', darkColor: '#9AA1AF',
};

const FOLDER_PREFIX = 'folder:';
const ROOM_PREFIX = 'group:';
const WEEKDAYS = '日月火水木金土';

export function dateLabel(now: Date): string {
  return `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}曜日`;
}

export function roomMateId(roomId: string): string {
  return `${ROOM_PREFIX}${roomId}`;
}

export function roomIdOfMate(id: string): string | null {
  return id.startsWith(ROOM_PREFIX) ? id.slice(ROOM_PREFIX.length) : null;
}

export function filterOptions(local: Pick<BotsLocalState, 'folders'>, rows: readonly ProfileRow[]): TeamFilterOption[] {
  return [
    { value: 'all', label: 'すべて' },
    { value: 'fav', label: 'お気に入り' },
    ...folderChoices(local, [...rows]).map((f) => ({ value: `${FOLDER_PREFIX}${f.id}` as TeamFilter, label: f.name })),
    { value: 'group', label: 'グループ' },
  ];
}

export function normalizeFilter(filter: TeamFilter, folders: readonly LocalFolder[], rows: readonly ProfileRow[]): TeamFilter {
  if (!filter.startsWith(FOLDER_PREFIX)) return filter;
  const id = filter.slice(FOLDER_PREFIX.length);
  return folderChoices({ folders: [...folders] }, [...rows]).some((f) => f.id === id) ? filter : 'all';
}

export function botMatchesFilter(meta: BotMeta, filter: TeamFilter): boolean {
  if (meta.hidden) return false;
  if (filter === 'all') return true;
  if (filter === 'fav') return !!meta.pinned;
  if (filter === 'group') return false;
  return meta.sectionId === filter.slice(FOLDER_PREFIX.length);
}

export function roomMatchesFilter(filter: TeamFilter, prefs?: GroupPrefs): boolean {
  if (prefs?.hidden) return false;
  if (filter === 'all' || filter === 'group') return true;
  if (filter === 'fav') return !!prefs?.pinned;
  return prefs?.sectionId === filter.slice(FOLDER_PREFIX.length);
}

/** The newest line shown for an Agent: a pending prompt's words while it waits, else its preview. */
export function botPreview(bot: Pick<RosterBot, 'attention' | 'attentionText' | 'preview'>): string {
  const preview = bot.preview.trim();
  const waiting = bot.attention ? (bot.attentionText ?? '').trim() : '';
  return waiting || preview;
}

export function mateStateForBot(bot: Pick<RosterBot, 'attention' | 'running' | 'unread'> & { meta?: Pick<BotMeta, 'hidden'> }): MateState {
  if (bot.meta?.hidden) return 'sleep';
  if (bot.attention) return 'wait';
  if (bot.running) return 'work';
  if (bot.unread > 0) return 'news';
  return 'idle';
}

export function mateStateForRoom(preview?: Pick<RoomPreviewInfo, 'attention' | 'running'>): MateState {
  if (preview?.attention) return 'wait';
  if (preview?.running) return 'work';
  return 'idle';
}

const FACE_WAIT_MAX = 28;

// Unlike a list preview, the face never falls back to chat history for an agent.
export function faceLine(state: MateState, waiting?: string): string {
  if (state === 'work') return '作業中';
  if (state === 'news') return '新しい返信';
  if (state !== 'wait') return '';

  // Preserve line breaks until we have the first non-empty line of prose.
  const prose = (waiting ?? '').replace(/```[\s\S]*?```/g, '\n');
  for (const line of prose.split(/[\r\n]/)) {
    const text = stripPreviewMarkdown(line);
    if (!text) continue;
    const end = /[。！？]+|[.!?](?=\s|$)/.exec(text);
    const sentence = end ? text.slice(0, end.index + end[0].length) : text;
    const chars = Array.from(sentence);
    return chars.length <= FACE_WAIT_MAX ? sentence : `${chars.slice(0, FACE_WAIT_MAX - 1).join('').trimEnd()}…`;
  }
  return '対応待ち';
}

/** Never revive a hidden profile as background decoration. An explicit card or detail can still name it. */
export function sceneProfiles(profiles: readonly ProfileRow[], names: readonly string[] = []): ProfileRow[] {
  const explicit = new Set(names);
  const rows = new Map<string, ProfileRow>();
  for (const row of profiles) {
    if (explicit.has(row.name) || !readBotMeta(row).hidden) rows.set(row.name, row);
  }
  for (const name of explicit) if (!rows.has(name)) rows.set(name, { name, path: '' });
  return [...rows.values()];
}

export function agentLook(row: ProfileRow, meta: BotMeta = readBotMeta(row)): AgentLook {
  const key = faceOf(faceKeyOf(row, meta));
  const light = faceColors(key, THEMES.light, meta.color).head;
  return {
    // The two legacy SVG-only names use the corresponding capsule and round contour.
    face: key === 'ren-thinking' ? 'ren' : key === 'koharu' ? 'yui' : key,
    color: light,
    darkColor: agentColor(light, true),
    ...(meta.outline ? { outline: meta.outline } : {}),
  };
}

export function roomMemberName(member: RoomMember | null | undefined): string {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return text(member?.display_name) || text(member?.handle) || text(member?.profile) || text(member?.member_id) || 'エージェント';
}

/** Actual local Mate ids for a group's members: remote peers and unknown profiles are left out. */
export function roomMemberIds(room: Pick<Room, 'members'>, rows: readonly ProfileRow[]): string[] {
  const known = new Set(rows.map((r) => r.name));
  const ids: string[] = [];
  for (const m of room.members ?? []) {
    if (!m) continue;
    const target = m.target as { kind?: unknown } | null | undefined;
    if (target != null && target.kind !== 'local') continue;
    const id = [m.profile, m.member_id].find((v): v is string => typeof v === 'string' && known.has(v));
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

export function roomLine(room: Pick<Room, 'members'>, preview?: RoomPreviewInfo): string {
  const text = typeof preview?.text === 'string' ? preview.text.trim() : '';
  const who = typeof preview?.who === 'string' ? preview.who.trim() : '';
  const snippet = text ? (who ? `${who}: ${text}` : text) : '';
  return snippet || (room.members ?? []).map(roomMemberName).filter(Boolean).join('、') || 'まだ会話はありません';
}

export type ListSection =
  | { key: 'fav' | 'none' | `sec:${string}`; title: string; kind: 'agents'; bots: RosterBot[]; rooms?: Room[] }
  | { key: 'group'; title: string; kind: 'groups'; rooms: Room[] }
  | { key: 'hid'; title: string; kind: 'hidden'; bots: RosterBot[]; rooms?: Room[] };

const STATE_RANK: Record<MateState, number> = { wait: 5, news: 4, work: 3, idle: 2, sleep: 1 };

export function sortListBots(bots: readonly RosterBot[]): RosterBot[] {
  return [...bots].sort((a, b) =>
    STATE_RANK[mateStateForBot(b)] - STATE_RANK[mateStateForBot(a)]
    || b.lastActive - a.lastActive
    || a.name.localeCompare(b.name, 'ja'));
}

export function buildListSections(input: {
  rows: readonly ProfileRow[];
  folders: readonly LocalFolder[];
  roster: ReturnType<typeof buildRoster>;
  rooms: readonly Room[];
  filter: TeamFilter;
  /** Group favourite/folder/hidden preferences kept on this device. */
  groupPrefs?: Record<string, GroupPrefs>;
}): ListSection[] {
  const { rows, folders, roster, rooms, filter } = input;
  const prefOf = (room: Room) => input.groupPrefs?.[room.room_id] ?? {};
  const visibleRooms = rooms.filter((room) => !prefOf(room).hidden);
  const pinnedRooms = visibleRooms.filter((room) => !!prefOf(room).pinned);
  const unpinnedRooms = visibleRooms.filter((room) => !prefOf(room).pinned);
  const hiddenRooms = rooms.filter((room) => !!prefOf(room).hidden);
  const allBots = [...roster.sections.flatMap((s) => s.bots), ...roster.hidden];
  const free = allBots.filter((b) => !b.meta.hidden);
  const knownFolders = folderChoices({ folders: [...folders] }, [...rows]);
  const agentSection = (key: `fav` | `none` | `sec:${string}`, title: string, bots: RosterBot[], sectionRooms: readonly Room[] = []): ListSection[] =>
    bots.length || sectionRooms.length
      ? [{ key, title, kind: 'agents', bots: sortListBots(bots), ...(sectionRooms.length ? { rooms: [...sectionRooms] } : {}) }]
      : [];
  if (filter === 'all') {
    const out: ListSection[] = [];
    out.push(...agentSection('fav', 'お気に入り', free.filter((b) => b.meta.pinned), pinnedRooms));
    for (const folder of knownFolders) {
      out.push(...agentSection(`sec:${folder.id}`, folder.name, free.filter((b) => !b.meta.pinned && b.meta.sectionId === folder.id)));
    }
    out.push(...agentSection('none', 'フォルダなし', free.filter((b) => !b.meta.pinned && !b.meta.sectionId)));
    if (unpinnedRooms.length) out.push({ key: 'group', title: 'グループ', kind: 'groups', rooms: [...unpinnedRooms] });
    if (roster.hidden.length || hiddenRooms.length) {
      out.push({ key: 'hid', title: '非表示', kind: 'hidden', bots: sortListBots(roster.hidden),
        ...(hiddenRooms.length ? { rooms: [...hiddenRooms] } : {}) });
    }
    return out;
  }
  if (filter === 'fav') return agentSection('fav', 'お気に入り', free.filter((b) => b.meta.pinned), pinnedRooms);
  if (filter === 'group') return visibleRooms.length ? [{ key: 'group', title: 'グループ', kind: 'groups', rooms: [...visibleRooms] }] : [];
  const id = filter.slice(FOLDER_PREFIX.length);
  const folder = knownFolders.find((f) => f.id === id);
  return agentSection(`sec:${id}`, folder?.name ?? 'フォルダ', free.filter((b) => b.meta.sectionId === id),
    visibleRooms.filter((room) => prefOf(room).sectionId === id));
}

export interface SideChatSessionLike extends SessionSummaryLike {
  resolved_id?: string | null;
  source?: string | null;
}

/** Whether any side chat other than the canonical main chat is running or has unread messages. */
export function sideChatActive(
  sessionSeen: BotsLocalState['sessionSeen'],
  profile: string,
  sessions: readonly SideChatSessionLike[],
  canonical: readonly string[],
): boolean {
  return otherSideChatActivity({ sessionSeen }, profile, sideChatRows(sessions, canonical));
}
