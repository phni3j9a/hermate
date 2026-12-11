import assert from 'node:assert/strict';
import type { ProjectInfo } from '../src/hermes/vendor/gateway-contract.generated';
import * as A from '../src/features/chat/logic/api';
import { normalizeHttpSession } from '../src/features/chat/logic/history';
import * as P from '../src/features/chat/logic/projects';
import * as T from '../src/features/chat/logic/thread';

// paths: lexical normalization (hermes_cli/projects_db.py `_norm`, without expanduser)
assert.equal(P.normalizePath(' /a//b/./c/../d/ '), '/a/b/d');
assert.equal(P.normalizePath('/'), '/');
assert.equal(P.normalizePath('/..'), '/');
assert.equal(P.parentPath('/a/b'), '/a');
assert.equal(P.parentPath('/a'), '/');
assert.equal(P.parentPath('/'), '/');
assert.equal(P.baseName('/a/hermate/'), 'hermate');
assert.ok(P.isWithin('/a/b/c', '/a/b'));
assert.ok(P.isWithin('/a/b', '/a/b/'));
assert.ok(!P.isWithin('/a/bc', '/a/b'), 'a path boundary, not a string prefix');
assert.ok(P.isWithin('/x', '/'));

// folders that are never a project
for (const p of ['', '/', '/home', '/home/server', '/Users', '/Users/me', '/root', '/home/server/.hermes', '/home/server/.hermes/hermes-agent', 'relative/dir', null])
  assert.ok(P.isNoProjectPath(p), String(p));
for (const p of ['/home/server/projects', '/home/server/projects/hermate', '/srv', '/opt/app'])
  assert.ok(!P.isNoProjectPath(p), p);

// project_for_path: exact or ancestor folder, longest wins, archived skipped
const proj = (id: string, name: string, folders: string[], extra: Partial<ProjectInfo> = {}): ProjectInfo => ({
  id, slug: id, name, created_at: 0, primary_path: folders[0] ?? null,
  folders: folders.map((path, i) => ({ path, is_primary: i === 0 })), ...extra,
});
const projects = [
  proj('mono', 'Monorepo', ['/home/server/projects/mono']),
  proj('web', 'Web', ['/home/server/projects/mono/apps/web', '/srv/web']),
  proj('old', 'Old', ['/home/server/projects/old'], { archived: true }),
  proj('empty', 'Empty', []),
];
assert.equal(P.projectForPath('/home/server/projects/mono', projects)?.id, 'mono');
assert.equal(P.projectForPath('/home/server/projects/mono/apps/web/src', projects)?.id, 'web');
assert.equal(P.projectForPath('/srv/web', projects)?.id, 'web');
assert.equal(P.projectForPath('/home/server/projects/mono2', projects), null);
assert.equal(P.projectForPath('/home/server/projects/old', projects), null, 'archived');
assert.equal(P.projectForPath('', projects), null);
assert.deepEqual(P.liveProjects(projects).map((p) => p.id), ['mono', 'web'], 'no archived, no folderless');
assert.equal(P.projectPath(proj('x', 'X', ['/a', '/b'], { primary_path: null, folders: [{ path: '/a' }, { path: '/b', is_primary: true }] })), '/b');
assert.deepEqual(P.projectChoice(projects[1]), { cwd: '/home/server/projects/mono/apps/web', name: 'Web', projectId: 'web' });

// a history row's project: registered, else its git repo or folder, else none
const tag = (cwd: string, gitRepoRoot = '') => P.sessionProject({ cwd, gitRepoRoot }, projects);
assert.equal(tag('/home/server/projects/mono/lib')?.key, 'p:mono');
assert.equal(tag('/tmp/x', '/home/server/projects/mono')?.key, 'p:mono', 'a registered repo root');
assert.deepEqual(tag('/home/server/projects/hermate/src', '/home/server/projects/hermate'),
  { key: 'd:/home/server/projects/hermate', name: 'hermate', path: '/home/server/projects/hermate' });
assert.equal(tag('/home/server/notes')?.name, 'notes', 'a plain folder');
assert.equal(tag('/home/server'), null);
assert.equal(tag(''), null);
assert.equal(tag('/home/server/.hermes/profiles/a', '/home/server/.hermes'), null);
assert.equal(tag('/home/server/work', '/home/server')?.name, 'work', 'a home that is a repo (dotfiles) falls back to the folder');

// the filter: live projects, then the folders chats ran in; rows narrowed by key
const rows = [
  { id: '1', cwd: '/home/server/projects/hermate', gitRepoRoot: '/home/server/projects/hermate' },
  { id: '2', cwd: '/home/server', gitRepoRoot: '' },
  { id: '3', cwd: '/home/server/projects/mono/apps/web', gitRepoRoot: '/home/server/projects/mono' },
  { id: '4', cwd: '/home/server/projects/hermate/src', gitRepoRoot: '/home/server/projects/hermate' },
  { id: '5', cwd: '', gitRepoRoot: '' },
  { id: '6', cwd: '/home/server/projects/alpha', gitRepoRoot: '' },
];
assert.deepEqual(P.projectFilters(rows, projects).map((t) => t.key),
  ['p:mono', 'p:web', 'd:/home/server/projects/alpha', 'd:/home/server/projects/hermate']);
assert.deepEqual(P.filterSessions(rows, 'all', projects).map((r) => r.id), ['1', '2', '3', '4', '5', '6']);
assert.deepEqual(P.filterSessions(rows, 'none', projects).map((r) => r.id), ['2', '5']);
assert.deepEqual(P.filterSessions(rows, 'p:web', projects).map((r) => r.id), ['3']);
assert.deepEqual(P.filterSessions(rows, 'd:/home/server/projects/hermate', projects).map((r) => r.id), ['1', '4']);
assert.deepEqual(P.filterSessions(rows, 'p:gone', projects), []);

// badges: one letter, an accent the key keeps, never red
const b = P.projectBadge({ key: 'p:mono', name: 'monorepo' });
assert.equal(b.initial, 'M');
assert.deepEqual(P.projectBadge({ key: 'p:mono', name: 'x' }).accent, b.accent);
assert.equal(P.projectBadge({ key: 'd:/a', name: ' 日本語' }).initial, '日');
assert.equal(P.projectBadge({ key: 'd:/a', name: '🚀rocket' }).initial, '🚀');
for (let i = 0; i < 40; i++) assert.notEqual(P.projectBadge({ key: 'k' + i, name: 'n' }).accent, 'red');

// the path field: the folder, else its parent narrowed to the last segment
assert.deepEqual(P.pathQuery('/home/server/pro'), { dir: '/home/server/pro', parent: '/home/server', prefix: 'pro' });
assert.deepEqual(P.pathQuery('/home/server/'), { dir: '/home/server', parent: '/home/server', prefix: '' });
assert.deepEqual(P.pathQuery('/'), { dir: '/', parent: '/', prefix: '' });
assert.deepEqual(P.pathQuery('/a/../b/c'), { dir: '/b/c', parent: '/b', prefix: 'c' });
assert.equal(P.pathQuery('~/x'), null);
assert.equal(P.pathQuery(''), null);
const entries = [
  { name: 'Projects', path: '/h/Projects', isDirectory: true },
  { name: 'pictures', path: '/h/pictures', isDirectory: true },
  { name: 'docs', path: '/h/docs', isDirectory: true },
  { name: 'profile.txt', path: '/h/profile.txt', isDirectory: false },
];
assert.deepEqual(P.folderEntries(entries).map((e) => e.name), ['Projects', 'pictures', 'docs']);
assert.deepEqual(P.folderEntries(entries, 'pro').map((e) => e.name), ['Projects']);
assert.deepEqual(P.folderEntries(entries, 'P').map((e) => e.name), ['Projects', 'pictures']);
assert.deepEqual(P.breadcrumbs('/home/server/x'), [
  { name: '/', path: '/' }, { name: 'home', path: '/home' }, { name: 'server', path: '/home/server' }, { name: 'x', path: '/home/server/x' },
]);
assert.deepEqual(P.breadcrumbs('/'), [{ name: '/', path: '/' }]);
assert.equal(P.fsErrorMessage('ENOENT'), 'このフォルダは見つかりません');
assert.equal(P.fsErrorMessage('EACCES'), 'このフォルダを開く権限がありません');
assert.match(P.fsErrorMessage('read-error'), /read-error/);

// the picker follows the path field: the folder, a partial name in its parent, or a plain error
{
  const fs: Record<string, { entries?: P.FsEntry[]; error?: string }> = {
    '/h': { entries },
    '/h/Projects': { entries: [{ name: 'a', path: '/h/Projects/a', isDirectory: true }] },
    '/h/profile.txt': { entries: [], error: 'ENOTDIR' },
    '/secret': { entries: [], error: 'EACCES' },
  };
  const seen: string[] = [];
  const list = async (p: string) => {
    seen.push(p);
    if (p === '/forbidden') throw Object.assign(Error('Gateway HTTP 403'), { status: 403 });
    return fs[p] ?? { entries: [], error: 'ENOENT' };
  };
  assert.deepEqual(await P.browseFolder(list, '/h/Projects/'),
    { dir: '/h/Projects', entries: [{ name: 'a', path: '/h/Projects/a', isDirectory: true }], canPick: true, message: null, error: false });
  assert.deepEqual(await P.browseFolder(list, '/h'),
    { dir: '/h', entries: entries.slice(0, 3), canPick: true, message: null, error: false });
  seen.length = 0;
  const partial = await P.browseFolder(list, '/h/pro');
  assert.deepEqual(seen, ['/h/pro', '/h']);
  assert.deepEqual([partial.dir, partial.entries.map((e) => e.name), partial.canPick, partial.error], ['/h', ['Projects'], false, false]);
  assert.match(partial.message ?? '', /「pro」/);
  const none = await P.browseFolder(list, '/h/zzz');
  assert.deepEqual([none.dir, none.entries, none.canPick, none.message, none.error], ['/h', [], false, 'このフォルダは見つかりません', true]);
  const file = await P.browseFolder(list, '/h/profile.txt');
  assert.deepEqual([file.canPick, file.error, file.message], [false, true, 'フォルダではありません（ファイルです）'], 'a file');
  assert.deepEqual(await P.browseFolder(list, '/secret'), { dir: '/secret', entries: [], canPick: false, message: 'このフォルダを開く権限がありません', error: true });
  assert.equal((await P.browseFolder(list, '/forbidden/')).message, 'このフォルダを開く権限がありません');
  assert.equal((await P.browseFolder(list, '/gone/x/')).message, 'このフォルダは見つかりません', 'a trailing slash never narrows');
  // an answer without an entries list proves nothing; malformed entries are skipped
  const odd = async (p: string) => (p === '/empty' ? {} : { entries: [{ name: null, path: '/b/x', isDirectory: true }, { name: 'ok', path: '/b/ok', isDirectory: true }] as never });
  assert.deepEqual(await P.browseFolder(odd, '/empty/'), { dir: '/empty', entries: [], canPick: false, message: 'フォルダを読み込めませんでした（read-error）', error: true });
  assert.deepEqual((await P.browseFolder(odd, '/b/')).entries.map((e) => e.name), ['ok']);
  const rel = await P.browseFolder(list, 'projects');
  assert.deepEqual([rel.canPick, rel.error], [false, true]);
}

// history rows carry where they ran
const row = normalizeHttpSession({ id: 's', cwd: '/w', git_repo_root: '/w', git_branch: 'main' });
assert.deepEqual([row.cwd, row.gitRepoRoot, row.gitBranch], ['/w', '/w', 'main']);
assert.deepEqual([normalizeHttpSession({ id: 's', cwd: null }).cwd, normalizeHttpSession({ id: 's' }).gitRepoRoot], ['', '']);

// the thread keeps the session's folder and registered project from its info
let st = T.threadReducer(T.initialThread, { type: 'snapshot', snapshot: { session_id: 'a', info: { cwd: '/w', project: { id: 'p1', slug: 'w', name: 'W' } } } });
assert.deepEqual([st.cwd, st.project], ['/w', { id: 'p1', name: 'W' }]);
st = T.threadReducer(st, { type: 'event', event: { type: 'session.info', session_id: 'a', payload: { running: true } } as never, at: 0 });
assert.deepEqual([st.cwd, st.project], ['/w', { id: 'p1', name: 'W' }], 'an info without them keeps them');
st = T.threadReducer(st, { type: 'event', event: { type: 'session.info', session_id: 'a', payload: { cwd: '/v', project: null } } as never, at: 0 });
assert.deepEqual([st.cwd, st.project], ['/v', null]);
st = T.threadReducer(T.initialThread, { type: 'snapshot', snapshot: { session_id: 'b' } });
assert.deepEqual([st.cwd, st.project], ['', null]);

// RPC / HTTP shapes, on a fake transport
type Call = { kind: string; method: string; params?: Record<string, unknown> };
function fake(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  const answer = (method: string) => {
    const v = answers[method];
    if (v instanceof Error) return Promise.reject(v);
    return Promise.resolve(v);
  };
  const t = {
    readRpc: (method: string, params?: Record<string, unknown>) => (calls.push({ kind: 'read', method, params }), answer(method)),
    writeRpc: (method: string, params?: Record<string, unknown>) => (calls.push({ kind: 'write', method, params }), answer(method)),
    requestJson: (path: string) => (calls.push({ kind: 'http', method: path }), answer(path.split('?')[0])),
    requestHttp: () => Promise.reject(Error('unused')),
    getSnapshot: () => ({}),
  } as unknown as A.ChatTransport;
  return { t, calls };
}
{
  const { t, calls } = fake({ 'session.create': { session_id: 's1' } });
  await A.createChat(t, { cwd: '/home/server/projects/hermate' });
  await A.createChat(t, {});
  await A.createChat(t, { cwd: null });
  assert.deepEqual(calls[0].params, { source: 'gui', cwd: '/home/server/projects/hermate', cwd_explicit: true, profile: 'default' });
  assert.deepEqual(calls[1].params, { source: 'gui', profile: 'default' });
  assert.deepEqual(calls[2].params, { source: 'gui', profile: 'default' });
}
{
  const { t, calls } = fake({
    'projects.list': { projects },
    '/api/fs/default-cwd': { cwd: '/home/server', branch: '' },
    '/api/fs/list': { entries: [], error: 'ENOENT' },
  });
  assert.equal((await A.listProjects(t)).length, 4);
  assert.deepEqual(await A.defaultCwd(t), { cwd: '/home/server', branch: '' });
  assert.equal((await A.listFolder(t, '/home/server/日本 語')).error, 'ENOENT');
  assert.deepEqual(calls.map((c) => c.method), [
    'projects.list', '/api/fs/default-cwd?profile=default',
    `/api/fs/list?path=${encodeURIComponent('/home/server/日本 語')}&profile=default`,
  ]);
}
// open a folder as a project (Desktop's openFolderAsProject): known locally, known to the server, else created
{
  const { t, calls } = fake({});
  const r = await A.projectForFolder(t, '/home/server/projects/mono/lib/', projects);
  assert.deepEqual([r.project.id, r.created, calls.length], ['mono', false, 0]);
}
{
  const { t, calls } = fake({ 'projects.for_cwd': { cwd: '/x/y', project: proj('srv', 'Srv', ['/x']) } });
  const r = await A.projectForFolder(t, '/x/y', projects);
  assert.deepEqual([r.project.id, r.created], ['srv', false]);
  assert.deepEqual(calls[0].params, { cwd: '/x/y', profile: 'default' });
}
{
  const { t, calls } = fake({ 'projects.for_cwd': { cwd: '/x/new-app', project: null }, 'projects.create': { project: proj('n', 'new-app', ['/x/new-app']) } });
  const r = await A.projectForFolder(t, '/x/new-app/', projects);
  assert.deepEqual([r.project.id, r.created], ['n', true]);
  assert.deepEqual(calls[1], { kind: 'write', method: 'projects.create', params: { name: 'new-app', folders: ['/x/new-app'], primary_path: '/x/new-app', profile: 'default' } });
}
{
  // a failed lookup never creates (the folder may be inside a project the app has not loaded)
  const { t, calls } = fake({ 'projects.for_cwd': Error('timeout'), 'projects.create': { project: proj('z', 'z', ['/x/z']) } });
  await assert.rejects(A.projectForFolder(t, '/x/z', projects), /timeout/);
  assert.deepEqual(calls.map((c) => c.method), ['projects.for_cwd']);
}
{
  const { t } = fake({ 'projects.for_cwd': { cwd: '/x/z', project: null }, 'projects.create': { project: null } });
  await assert.rejects(A.projectForFolder(t, '/x/z', projects), /作成できません/);
}
{
  // malformed rows never reach the screens
  const { t } = fake({ 'projects.list': { projects: [null, { id: 1, name: 'n' }, { id: 'a', name: 'A', primary_path: 5, folders: [null, { path: 7 }, { path: '/a' }] }, 'x'] } });
  const list = await A.listProjects(t);
  assert.deepEqual(list.map((p) => [p.id, p.primary_path, p.folders]), [['a', null, [{ path: '/a' }]]]);
  assert.deepEqual(P.liveProjects(list).map((p) => P.projectPath(p)), ['/a']);
  assert.deepEqual(await A.listProjects(fake({ 'projects.list': {} }).t), []);
}
console.log('projects: ok');
