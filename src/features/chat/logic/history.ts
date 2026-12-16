export interface SessionSummary {
  id: string;
  title: string;
  preview: string;
  startedAt: number;
  lastActive: number;
  messageCount: number;
  pinned: boolean;
  archived: boolean | null;
  running: boolean;
  model: string;
  source: string;
  revision?: number;
  /** Where it ran ('' when unknown): its project comes from these (projects.ts `sessionProject`). */
  cwd: string;
  gitRepoRoot: string;
  gitBranch: string;
}
// With order=recent, activity can move a row across the offset (duplicates or gaps). First copy wins.
export function mergeSessions(current: SessionSummary[], incoming: SessionSummary[], append: boolean) {
  const seen = new Set<string>();
  return (append ? [...current, ...incoming] : incoming).filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
function millis(v: unknown): number {
  if (v == null || v === '') return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n * (Math.abs(n) < 1e11 ? 1000 : 1) : Date.parse(String(v)) || 0;
}
export function normalizeHttpSession(r: Record<string, unknown>): SessionSummary {
  const startedAt = millis(r.started_at ?? r.session_started);
  const rev = r.runtime_revision ?? r.revision;
  return {
    id: String(r.stored_session_id || r.id || r.session_id || ''),
    title: String(r.title || ''),
    preview: String(r.snippet || r.preview || ''),
    startedAt,
    lastActive: millis(r.last_active ?? r.last_active_at ?? r.updated_at) || startedAt,
    messageCount: Number(r.message_count) || 0,
    pinned: !!r.pinned,
    archived: !!r.archived,
    // not `is_active`: that is only activity within the last 300 s, not a running turn
    running: !!(r.running ?? r.execution_state === 'running'),
    model: String(r.model || ''),
    source: String(r.source || ''),
    revision: typeof rev === 'number' ? rev : undefined,
    cwd: String(r.cwd || ''),
    gitRepoRoot: String(r.git_repo_root || ''),
    gitBranch: String(r.git_branch || ''),
  };
}
export function normalizeLiveSession(r: Record<string, unknown>): SessionSummary {
  return { ...normalizeHttpSession(r), archived: typeof r.archived === 'boolean' ? r.archived : null };
}
export const sessionTitle = (r: Pick<SessionSummary, 'title' | 'preview'>) =>
  r.title.trim() || r.preview.trim() || '新しいチャット';
export function groupSessions(rows: SessionSummary[], now = new Date()) {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const ago = (n: number) => {
    const d = new Date(day);
    return d.setDate(d.getDate() - n);
  };
  const monday = (day.getDay() + 6) % 7;
  const sections = ['ピン留め', '今日', '昨日', '今週', '先週', 'それ以前'].map((title) => ({
    title,
    data: [] as SessionSummary[],
  }));
  for (const row of [...rows].sort((a, b) => b.lastActive - a.lastActive)) {
    const t = row.lastActive;
    sections[
      row.pinned ? 0 : t >= +day ? 1 : t >= ago(1) ? 2 : t >= ago(monday) ? 3 : t >= ago(monday + 7) ? 4 : 5
    ].data.push(row);
  }
  return sections.filter((s) => s.data.length);
}
export function relativeTime(ms: number, now = new Date()) {
  if (!ms) return '';
  const mins = Math.max(0, Math.floor((+now - ms) / 60000));
  return mins === 0
    ? 'たった今'
    : mins < 60
      ? `${mins}分前`
      : mins < 1440
        ? `${Math.floor(mins / 60)}時間前`
        : new Date(ms).toLocaleDateString('ja-JP');
}
export function highlight(text: string, query: string) {
  const parts: { text: string; hit: boolean }[] = [];
  let i = 0;
  if (query.trim())
    for (const m of text.matchAll(new RegExp(query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'))) {
      if (m.index > i) parts.push({ text: text.slice(i, m.index), hit: false });
      parts.push({ text: m[0], hit: true });
      i = m.index + m[0].length;
    }
  if (i < text.length) parts.push({ text: text.slice(i), hit: false });
  return parts;
}

/** Prefer Hermes' FTS markers; otherwise start a little before the first match. */
export function snippetParts(raw: string, query: string) {
  const text = raw.replace(/\s+/g, ' ').trim().replace(/^\.\.\./, '…').replace(/\.\.\.$/, '…');
  if (text.includes('>>>')) {
    const parts: { text: string; hit: boolean }[] = [];
    let i = 0;
    for (const m of text.matchAll(/>>>([\s\S]*?)<<</g)) {
      if (m.index > i) parts.push({ text: text.slice(i, m.index), hit: false });
      if (m[1]) parts.push({ text: m[1], hit: true });
      i = m.index + m[0].length;
    }
    if (i < text.length) parts.push({ text: text.slice(i), hit: false });
    return parts;
  }
  const at = text.toLowerCase().indexOf(query.trim().toLowerCase());
  const from = at > 16 ? at - 12 : 0;
  return highlight((from ? '…' : '') + text.slice(from), query);
}

export function snippetAround(text: string, query: string, radius = 36) {
  const i = Math.max(0, text.toLowerCase().indexOf(query.trim().toLowerCase())),
    start = Math.max(0, i - radius),
    end = i + query.trim().length + radius;
  return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
}
export function pushRecent(list: string[], q: string, max = 8) {
  q = q.trim();
  return q ? [q, ...list.filter((s) => s.toLowerCase() !== q.toLowerCase())].slice(0, max) : list;
}

/** Search and archive use local calendar days, not rolling 24-hour periods. */
export function dayLabel(ms: number, now = new Date()): string {
  if (!ms) return '';
  const d = new Date(ms);
  const day = (v: Date) => Date.UTC(v.getFullYear(), v.getMonth(), v.getDate());
  const ago = (day(now) - day(d)) / 86400000;
  if (ago === 0) return '今日';
  if (ago === 1) return '昨日';
  if (ago > 1 && ago < 7) return `${'日月火水木金土'[d.getDay()]}曜`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
