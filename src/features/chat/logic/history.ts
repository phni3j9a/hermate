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
  /** Search rows: the compression root of `id` (a compressed chat's original id). */
  lineageRoot?: string;
  /** Where it ran ('' when unknown). */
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
    ...(r.lineage_root ? { lineageRoot: String(r.lineage_root) } : {}),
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
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;
function graphemes(text: string) {
  if (segmenter) return Array.from(segmenter.segment(text), s => s.segment);
  const chars: string[] = [];
  for (const ch of text) {
    const last = chars.at(-1);
    if (last && (last.endsWith('\u200d') || /[\p{M}\u200d\uff9e\uff9f\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]/u.test(ch)
      || (/^\p{Regional_Indicator}$/u.test(last) && /\p{Regional_Indicator}/u.test(ch)))) chars[chars.length - 1] += ch;
    else chars.push(ch);
  }
  return chars;
}

type Range = { start: number; end: number };
const fold = (s: string) => s.normalize('NFKC').toLowerCase();
function matches(chars: string[], query: string, marked: Range[] = []) {
  // Map raw FTS offsets or folded UTF-16 units back to whole graphemes, even for expansions like ㍿.
  const text = marked.length ? chars.join('') : fold(chars.join(''));
  const index: number[] = [];
  chars.forEach((ch, i) => {
    const length = marked.length ? ch.length : fold(ch).length;
    for (let j = 0; j < length; j++) index.push(i);
  });
  // NFKC can compose adjacent graphemes (ㄱ + ㅏ → 가). Map via their decomposed units instead.
  const ends: number[] = [];
  if (index.length !== text.length) {
    index.length = 0;
    const units: number[] = [];
    chars.forEach((ch, i) => {
      for (const _ of fold(ch).normalize('NFKD')) units.push(i);
    });
    let offset = 0;
    for (const ch of text) {
      const start = units[offset];
      offset += Array.from(ch.normalize('NFKD')).length;
      for (let j = 0; j < ch.length; j++) {
        index.push(start);
        ends.push(units[offset - 1]);
      }
    }
  }
  const hits: Range[] = [];
  const add = (from: number, to: number) => {
    const start = index[from], end = (ends[to - 1] ?? index[to - 1]) + 1;
    const last = hits.at(-1);
    if (last && start < last.end) last.end = end;
    else hits.push({ start, end });
  };
  const needle = fold(query.trim());
  if (marked.length) marked.forEach(m => add(m.start, m.end));
  else if (needle) {
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) add(at, at + needle.length);
  }
  return hits;
}

function partsFor(chars: string[], hits: Range[], from = 0, to = chars.length) {
  const parts: { text: string; hit: boolean }[] = [];
  let i = from;
  const plain = (end: number) => {
    const text = (i === from && from ? '…' : '') + chars.slice(i, end).join('') + (end === to && to < chars.length ? '…' : '');
    if (text) parts.push({ text, hit: false });
  };
  for (const { start, end } of hits) {
    if (start >= to) break;
    plain(start);
    i = Math.min(end, to);
    parts.push({ text: chars.slice(start, i).join(''), hit: true });
  }
  plain(to);
  return parts;
}

export function highlight(text: string, query: string) {
  const chars = graphemes(text);
  return partsFor(chars, matches(chars, query));
}

export function snippetParts(raw: string, query: string, before = 12) {
  const literals: string[] = [];
  const keep = (value: string) => `\u0000${literals.push(value) - 1}\u0000`;
  const restore = (value: string) => value.replace(/\u0000(\d+)\u0000/g, (_, i) => literals[i]);
  const needle = fold(query.trim());
  const markdown = raw.replace(/>>>([\s\S]*?)<<</g, '\u0001$1\u0002')
    .replace(/\u0000|`([^`\n]+)`/g, (token, code) => keep(code ?? token))
    // A drive starts at a word boundary; extend paths across a space only before another segment with a backslash.
    // shortcut: a lone `\r` stays literal and relative paths like `src\nodes` still lose `\n`; upgrade if such paths show up in results.
    .replace(/(?:\b|\\r\\n|\\[nt])([A-Za-z]:\\\S*(?: [^\s\\]+\\\S*)*)|\\\\\S*|\\r\\n|\\[nt]/g,
      (token, path) => path ? (token === path ? path : `\n${path}`) : token.startsWith('\\\\') ? token : '\n')
    // Line-start syntax before links, so a link label like `[2025. Release]` is not read as a list item.
    .replace(/^[ \t]*(?:>+[ \t]*)?(?:#{1,6}|[-+*]|\d+[.)])[ \t]+|^[ \t]*>+[ \t]*/gm, '')
    // The destination stops at brackets/whitespace so unclosed `[x](` runs stay linear.
    .replace(/!?\[([^\[\]\n]*)\]\(([^()\[\]\s]*)\)/g, (_, label, destination) => {
      const url = restore(destination);
      return /[\u0001\u0002]/.test(url) || (needle && fold(url).includes(needle)) ? `${label} ${keep(url)}` : label;
    })
    .replace(/^(?=[ |:\t-]*---)[ |:\t-]+$/gm, ' ').replace(/\|/g, ' ')
    .replace(/[`*]|~~|__|\b_([^_\n]+)_\b/g, '$1');
  const cleaned = restore(markdown).replace(/\s+/g, ' ').trim().replace(/^\.\.\./, '…').replace(/\.\.\.$/, '…');
  // Remove markers before segmenting: a server match can end inside a combining sequence.
  const marked: Range[] = [];
  let removed = 0;
  const text = cleaned.replace(/\u0001(.*?)\u0002/g, (_, hit, offset) => {
    const start = offset - removed;
    if (hit) marked.push({ start, end: start + hit.length });
    removed += 2;
    return hit;
  });
  const chars = graphemes(text);
  const hits = matches(chars, query, marked);
  const first = hits[0];
  return partsFor(chars, hits, first ? Math.max(0, first.start - before) : 0, first ? first.end + 32 : 44);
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
