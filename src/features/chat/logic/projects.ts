// Projects for a chat: which project a folder belongs to (Hermes `project_for_path`), the history's project badge
// and filter, and the folder picker's path field. Pure TS (no React Native) so `bun poc/test-projects.ts` checks it.
import type { ProjectInfo } from '../../../hermes/vendor/gateway-contract.generated';
import type { Accent } from '../../../theme/tokens';

/** What a new chat starts in: null is プロジェクトなし (the server's own default folder). */
export type ProjectChoice = { cwd: string; name: string; projectId?: string } | null;

/** A row's project: a registered one (`p:<id>`) or one Hermes would show from its folder (`d:<path>`). */
export type ProjectTag = { key: string; name: string; path: string; projectId?: string };

/** Lexical: trims, drops `.` / `..` and repeated or trailing slashes (hermes_cli/projects_db.py `_norm`, minus
 *  expanduser: a `~` path is the server's to expand). */
export function normalizePath(raw: string): string {
  const v = raw.trim();
  if (!v.startsWith('/')) return v.replace(/\/+$/, '');
  const out: string[] = [];
  for (const seg of v.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return '/' + out.join('/');
}
export const baseName = (path: string) => normalizePath(path).split('/').pop() || '/';
export function parentPath(path: string): string {
  const p = normalizePath(path);
  return p === '/' ? '/' : p.slice(0, p.lastIndexOf('/')) || '/';
}
/** `path` is `folder` or inside it (on a path boundary). */
export function isWithin(path: string, folder: string): boolean {
  const p = normalizePath(path), f = normalizePath(folder);
  return !!f && (p === f || p.startsWith(f === '/' ? '/' : f + '/'));
}
/** The pathless folders Hermes never makes a project of (tui_gateway/methods_projects.py: `/`, a home, its parent,
 *  `/home`, `/Users`) and its own home `.hermes` with all inside it. */
export function isNoProjectPath(path: string | null | undefined): boolean {
  const p = normalizePath(path ?? '');
  return !p.startsWith('/') || p === '/' || /^\/(home|Users)(\/[^/]+)?$/.test(p) || p === '/root' ||
    /(^|\/)\.hermes(\/|$)/.test(p);
}

/** Hermes `project_for_path`: the live project with the longest folder that is the path or holds it. */
export function projectForPath(path: string | null | undefined, projects: readonly ProjectInfo[]): ProjectInfo | null {
  if (!path) return null;
  let best: ProjectInfo | null = null, len = -1;
  for (const p of projects) {
    if (p.archived) continue;
    for (const f of [...(p.folders ?? []).map((x) => x.path), p.primary_path ?? '']) {
      const n = normalizePath(f);
      if (n && isWithin(path, n) && n.length > len) { best = p; len = n.length; }
    }
  }
  return best;
}
/** The folder a project's chats start in. */
export const projectPath = (p: ProjectInfo) =>
  p.primary_path || p.folders?.find((f) => f.is_primary)?.path || p.folders?.[0]?.path || '';
/** The projects a chat can start in: not archived, with a folder. */
export const liveProjects = (projects: readonly ProjectInfo[]) => projects.filter((p) => !p.archived && projectPath(p));
export const projectChoice = (p: ProjectInfo): ProjectChoice => ({ cwd: projectPath(p), name: p.name, projectId: p.id });

/** The project of a chat by where it ran: a registered one first; else its git repo or folder, as Hermes' sidebar
 *  groups chats it has no project for; else none. */
export function sessionProject(
  row: { cwd?: string | null; gitRepoRoot?: string | null },
  projects: readonly ProjectInfo[],
): ProjectTag | null {
  const hit = projectForPath(row.cwd, projects) ?? projectForPath(row.gitRepoRoot, projects);
  if (hit) return { key: 'p:' + hit.id, name: hit.name, path: projectPath(hit), projectId: hit.id };
  const root = [row.gitRepoRoot, row.cwd].find((v) => v && !isNoProjectPath(v));
  if (!root) return null;
  const path = normalizePath(root);
  return { key: 'd:' + path, name: baseName(path), path };
}

export type HistoryFilter = 'all' | 'none' | string;
/** The filter's choices: every live project, then the folders the chats ran in (each by name). */
export function projectFilters(
  rows: readonly { cwd?: string | null; gitRepoRoot?: string | null }[],
  projects: readonly ProjectInfo[],
): ProjectTag[] {
  const seen = new Map<string, ProjectTag>();
  for (const p of liveProjects(projects)) seen.set('p:' + p.id, { key: 'p:' + p.id, name: p.name, path: projectPath(p), projectId: p.id });
  const auto: ProjectTag[] = [];
  for (const r of rows) {
    const t = sessionProject(r, projects);
    if (t && !seen.has(t.key)) { seen.set(t.key, t); auto.push(t); }
  }
  const byName = (a: ProjectTag, b: ProjectTag) => a.name.localeCompare(b.name, 'ja');
  return [...[...seen.values()].filter((t) => t.projectId).sort(byName), ...auto.sort(byName)];
}
export function filterSessions<R extends { cwd?: string | null; gitRepoRoot?: string | null }>(
  rows: readonly R[], filter: HistoryFilter, projects: readonly ProjectInfo[],
): R[] {
  if (filter === 'all') return [...rows];
  return rows.filter((r) => (sessionProject(r, projects)?.key ?? 'none') === filter);
}

/** The badge: the name's first letter on an accent that a project keeps (red stays for errors). */
export function projectBadge(tag: Pick<ProjectTag, 'key' | 'name'>): { initial: string; accent: Accent } {
  const pool = ['blue', 'green', 'magenta', 'cyan', 'yellow'] as const;
  let h = 0;
  for (let i = 0; i < tag.key.length; i++) h = (h * 31 + tag.key.charCodeAt(i)) >>> 0;
  const initial = Array.from(tag.name.trim())[0] ?? '?';
  return { initial: initial.toUpperCase(), accent: pool[h % pool.length] };
}

// --- the folder picker's path field ---

/** Where the list should go for what is typed: the folder itself, and failing that its parent narrowed to the
 *  last segment (`/home/server/pro` → `/home/server`, `pro`). A trailing slash means the folder, no narrowing. */
export function pathQuery(input: string): { dir: string; parent: string; prefix: string } | null {
  const v = input.trim();
  if (!v.startsWith('/')) return null;
  const dir = normalizePath(v);
  if (v.endsWith('/') || dir === '/') return { dir, parent: dir, prefix: '' };
  return { dir, parent: parentPath(dir), prefix: baseName(dir) };
}
export type FsEntry = { name: string; path: string; isDirectory: boolean };
/** Folders only (as `/api/fs/list` sorts them), narrowed to a name prefix without regard to case. */
export const folderEntries = (entries: readonly FsEntry[], prefix = '') =>
  entries.filter((e) => e?.isDirectory === true && typeof e.name === 'string' && typeof e.path === 'string' &&
    e.name.toLowerCase().startsWith(prefix.toLowerCase()));
/** The trail above the list: `/`, then each folder down to `path`. */
export function breadcrumbs(path: string): { name: string; path: string }[] {
  const segs = normalizePath(path).split('/').filter(Boolean);
  return [{ name: '/', path: '/' }, ...segs.map((name, i) => ({ name, path: '/' + segs.slice(0, i + 1).join('/') }))];
}
/** What the picker shows for a typed or tapped path. `dir` is the folder listed; only `canPick` may be confirmed
 *  (the folder itself listed fine). A partial name lists its parent narrowed to it. */
export type Browse = { dir: string; entries: FsEntry[]; canPick: boolean; message: string | null; error: boolean };
export async function browseFolder(
  list: (path: string) => Promise<{ entries?: FsEntry[]; error?: string }>,
  input: string,
): Promise<Browse> {
  const q = pathQuery(input);
  if (!q) return { dir: '', entries: [], canPick: false, message: '/ から始まるフォルダのパスを入力してください', error: true };
  // an HTTP error (a path the host will not read, 400 / 403 / 404) reads like a scan error
  // and an answer without an entries list is no proof the folder is there
  const read = (p: string) => list(p).then(
    (v) => (v?.error ? { entries: [], error: String(v.error) } : Array.isArray(v?.entries) ? v : { entries: [], error: 'read-error' }),
    (e: unknown) => ({ entries: [], error: (e as { status?: number })?.status === 403 ? 'EACCES' : 'read-error' }),
  );
  const r = await read(q.dir);
  if (!r.error) return { dir: q.dir, entries: folderEntries(r.entries ?? []), canPick: true, message: null, error: false };
  if (q.prefix && (r.error === 'ENOENT' || r.error === 'ENOTDIR')) {
    const p = await read(q.parent);
    if (!p.error) {
      const entries = folderEntries(p.entries ?? [], q.prefix);
      return entries.length
        ? { dir: q.parent, entries, canPick: false, message: `「${q.prefix}」で始まるフォルダ`, error: false }
        : { dir: q.parent, entries, canPick: false, message: fsErrorMessage(r.error), error: true };
    }
  }
  return { dir: q.dir, entries: [], canPick: false, message: fsErrorMessage(r.error), error: true };
}
/** `/api/fs/list` answers a failed scan with `{entries: [], error}` (hermes_cli/web_routers/files.py `fs_list`). */
export function fsErrorMessage(code: string): string {
  switch (code) {
    case 'ENOENT': return 'このフォルダは見つかりません';
    case 'ENOTDIR': return 'フォルダではありません（ファイルです）';
    case 'EACCES': return 'このフォルダを開く権限がありません';
    default: return `フォルダを読み込めませんでした（${code}）`;
  }
}
