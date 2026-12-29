// bun poc/test-skill-safety.ts — Issue #207 B: the `profile=current` HTTP guard (query + JSON body, demo too), the
// duplicate skill-name mapping via `/api/skills`, and SKILL.md path verification / save refusal; no network.
import assert from 'node:assert/strict';
import {
  deleteLearningNode, loadMemoryDocument, loadMemoryGraph, MemoryDeleteError, saveMemoryDocument,
} from '../src/hermes/bots/memory-api';
import {
  fetchSkill, fetchSkillCatalog, loadSkillDocument, saveSkillDocument, SkillTargetError, SkillUnavailable,
  SKILL_DUPLICATE_UNIDENTIFIED_TEXT, SKILL_PATH_MISMATCH_TEXT, SKILL_UNVERIFIED_SAVE_TEXT, skillFilePathMatches,
  skillPathMatches, skillsListPath,
} from '../src/hermes/bots/skill-content-api';
import { DemoBackend } from '../src/hermes/demo/backend';
import {
  loadSkillRows, mapSkillRows, SKILL_DUPLICATE_NOTE, SKILL_TARGET_AMBIGUOUS_TEXT, SKILL_TARGET_UNAVAILABLE_TEXT,
  SKILL_TARGET_UNIDENTIFIED_TEXT, skillSaveRefusal, verifyMemorySkill, type SkillMemoryClient,
} from '../src/features/bots/skills-logic';
import { DocumentSaveError } from '../src/features/documents/document-logic';
import { HermesClient, UnsafeProfileTargetError } from '../src/hermes/transport/client';

const storage = { load: async () => null, save: async () => {}, clear: async () => {} };
const sample = '---\nname: axolotl\ndescription: テスト用。\n---\n\n# 手順';

// ---------------------------------------------------------------- Task 7: one HTTP guard for query + body
{
  const fetchCalls: string[] = [], sessionCalls: string[] = [];
  const client = new HermesClient({
    storage,
    fetchImpl: (async (input: RequestInfo | URL) => { fetchCalls.push(String(input)); throw Error('unexpected fetch'); }) as typeof fetch,
  });
  const session = {
    request: async (path: string) => {
      sessionCalls.push(path);
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  };
  Object.assign(client as unknown as Record<string, unknown>, { session });
  const blocked: [string, RequestInit?][] = [
    ['/api/config?profile=current'],
    ['/api/skills?profile=Current'],
    ['/api/skills?profile=%20current%20'],
    ['/api/learning/graph?profile=CURRENT'],
    ['/api/skills?name=x&profile=%63urrent'],
    ['/api/x?profile=current+'],
    ['/api/x?profile=normal&profile=current'],
    ['/api/config?profile='],
    ['/api/learning/node?profile=default', { method: 'PUT', body: JSON.stringify({ id: 'x', content: 'y', profile: 'current' }) }],
    ['/api/learning/node?profile=current', { method: 'PUT', body: JSON.stringify({ id: 'x', content: 'y', profile: 'default' }) }],
    ['/api/learning/node?profile=default', { method: 'PUT', body: JSON.stringify({ id: 'x', content: 'y', profile: ' CuRrEnT ' }) }],
    ['/api/learning/node?profile=default', { method: 'PUT', body: JSON.stringify({ id: 'x', content: 'y', profile: '' }) }],
    ['/api/learning/node?profile=default', { method: 'DELETE', body: JSON.stringify({ id: 'x', profile: '  ' }) }],
    ['/api/learning/node?profile=default', { method: 'PUT', body: JSON.stringify({ id: 'x', content: 'y', profile: null }) }],
    ['/api/learning/node?profile=default', { method: 'PUT', body: JSON.stringify({ id: 'x', content: 'y', profile: 'current' }) }],
  ];
  for (const [path, init] of blocked) {
    await assert.rejects(client.requestHttp(path, init), (e: unknown) => {
      assert(e instanceof UnsafeProfileTargetError, `${path}: wrong error ${String(e)}`);
      assert.match(e.message, /current|空/);
      return true;
    }, `blocked ${path}`);
  }
  await assert.rejects(client.requestJson('/api/skills?profile=current'), UnsafeProfileTargetError);
  assert.equal(fetchCalls.length + sessionCalls.length, 0, 'no request reached either transport for blocked profiles');

  // Normal profile names pass; path routes named `current` (SOUL.md) are unaffected by Hermes' query alias rule.
  const normal: [string, RequestInit?][] = [
    ['/api/skills?profile=research-bot'],
    ['/api/learning/node?profile=research-bot', { method: 'PUT', body: JSON.stringify({ id: 'x', content: 'y', profile: 'research-bot' }) }],
    ['/api/x?profile=current-ish'],
    ['/api/profiles/current/soul'],
  ];
  for (const [path, init] of normal) {
    const res = await client.requestHttp(path, init);
    assert.equal(res.status, 200);
  }
  assert.deepEqual(sessionCalls, normal.map(([path]) => path));
  assert.equal(fetchCalls.length, 0);
}
// Guard sits before the demo branch: demo mode behaves the same and never sends the request.
{
  const backend = new DemoBackend();
  let demoCalls = 0;
  const original = backend.http.bind(backend);
  backend.http = (path, init) => { demoCalls++; return original(path, init); };
  const client = new HermesClient({ storage, fetchImpl: (async () => { throw Error('unexpected fetch'); }) as typeof fetch });
  await client.startDemo(backend);
  await assert.rejects(client.requestHttp('/api/skills?profile=current'), UnsafeProfileTargetError);
  await assert.rejects(client.requestHttp('/api/learning/node?profile=default', {
    method: 'PUT', body: JSON.stringify({ id: 'x', content: 'y', profile: 'current' }),
  }), UnsafeProfileTargetError);
  assert.equal(demoCalls, 0);
  const ok = await client.requestHttp('/api/skills?profile=default');
  assert.equal(ok.status, 200);
  assert.equal(demoCalls, 1);
  client.stopDemo();
}
// User-facing Japanese message reaches the skill/memory document contracts instead of a generic failure.
{
  const client = new HermesClient({ storage, fetchImpl: (async () => { throw Error('unexpected fetch'); }) as typeof fetch });
  const skillLoad = await loadSkillDocument(client, 'current', 'demo-notes');
  assert('error' in skillLoad && /current/.test(skillLoad.error) && /エージェント/.test(skillLoad.error));
  await assert.rejects(saveSkillDocument(client, 'current', 'demo-notes', sample),
    (e: unknown) => e instanceof DocumentSaveError && /current/.test(e.message));
  const memoryLoad = await loadMemoryDocument(client, 'current', 'memory:memory:0:abc');
  assert('error' in memoryLoad && /current/.test(memoryLoad.error));
  await assert.rejects(saveMemoryDocument(client, 'current', 'memory:memory:0:abc', '本文'),
    (e: unknown) => e instanceof DocumentSaveError && /current/.test(e.message));
  await assert.rejects(deleteLearningNode(client, 'current', 'memory:memory:0:abc'),
    (e: unknown) => e instanceof MemoryDeleteError && /current/.test(e.message));
  await assert.rejects(loadMemoryGraph(client, 'current'),
    (e: unknown) => e instanceof UnsafeProfileTargetError && /current/.test(e.message));
  const star = await verifyMemorySkill(client, 'current', 'demo-notes');
  assert.equal(star.ok, false);
  assert.match(star.ok ? '' : star.message, /current/);
}

// ---------------------------------------------------------------- Task 8: duplicate skill rows
type CatalogFake = {
  client: SkillMemoryClient;
  calls: { path: string; init?: RequestInit }[];
  rpcCalls: { method: string; params?: Record<string, unknown> }[];
};
function fakeSkillClient(
  handler: (path: string, init?: RequestInit) => unknown,
  devAttach = false,
  describe: (params?: Record<string, unknown>) => unknown = () => { throw Error('unexpected profiles.describe'); },
): CatalogFake {
  const calls: { path: string; init?: RequestInit }[] = [];
  const rpcCalls: { method: string; params?: Record<string, unknown> }[] = [];
  const client: SkillMemoryClient = {
    getSnapshot: () => ({ devAttach }),
    requestJson: async <T>(path: string, init?: RequestInit): Promise<T> => {
      calls.push({ path, init });
      return await handler(path, init) as T;
    },
    readRpc: async <T>(method: string, params?: Record<string, unknown>): Promise<T> => {
      rpcCalls.push({ method, params });
      if (method !== 'profiles.describe') throw Error(`unexpected RPC ${method}`);
      return await describe(params) as T;
    },
  };
  return { client, calls, rpcCalls };
}
const catalogRow = (name: string, category: string | null = null, path?: string) => ({
  name, description: `${name} desc`, category, ...(path ? { path } : {}),
});
const describeRow = (name: string, enabled = true) => ({ name, enabled });

assert.equal(skillsListPath('研究/係 1'), `/api/skills?profile=${encodeURIComponent('研究/係 1')}`);

// Even with unique directory names a declared name can collide. Fall back when the catalog is unavailable.
{
  const { client, calls } = fakeSkillClient(() => { throw Error('offline'); });
  const rows = await loadSkillRows(client, 'default', [describeRow('demo-notes'), describeRow('library-guide', false)]);
  assert.equal(calls.length, 1);
  assert.deepEqual(rows, [
    { name: 'demo-notes', label: 'demo-notes', on: true, openName: 'demo-notes' },
    { name: 'library-guide', label: 'library-guide', on: false, openName: 'library-guide' },
  ]);
  assert(!('note' in rows[0]) && !('expectedPath' in rows[0]) && !('blocked' in rows[0]));
}
{
  const a = '/home/p/skills/a/report', b = '/home/p/skills/b/report';
  const { client } = fakeSkillClient(() => [catalogRow('report', 'a', a), catalogRow('report', 'b', b)]);
  const rows = await loadSkillRows(client, 'p', [describeRow('report'), describeRow('report')]);
  assert.deepEqual(rows.map(r => [r.openName, r.path, r.note]), [['report', a, a], ['report', b, b]]);
  const unique = fakeSkillClient(() => [catalogRow('report', 'a', a)], false, () => ({ skills: [describeRow('report')] }));
  assert.equal((await loadSkillRows(unique.client, 'p', [describeRow('report')]))[0].path, a);
  assert.deepEqual(await verifyMemorySkill(unique.client, 'p', 'report'), { ok: true, path: a });
  const tied = mapSkillRows([describeRow('report'), describeRow('report')], [catalogRow('report', 'a', a), catalogRow('other', 'a', a)]);
  assert(tied.every(r => r.blocked));
}
// Duplicates: one /api/skills call, relative-path rows matched by directory basename, sorted path order.
{
  const { client, calls } = fakeSkillClient((path) => {
    assert.equal(path, '/api/skills?profile=library');
    return [
      catalogRow('research/axolotl', 'research'),
      catalogRow('demo-notes', 'library'),
      catalogRow('mlops/axolotl', 'mlops'),
    ];
  });
  const rows = await loadSkillRows(client, 'library', [
    describeRow('axolotl'), describeRow('demo-notes'), describeRow('axolotl'),
  ]);
  assert.deepEqual(calls.map((c) => c.path), ['/api/skills?profile=library']);
  assert.deepEqual(rows, [
    { name: 'axolotl', label: 'axolotl', note: 'mlops/axolotl', on: true, openName: 'mlops/axolotl', expectedPath: 'mlops/axolotl' },
    { name: 'demo-notes', label: 'demo-notes', on: true, openName: 'demo-notes' },
    { name: 'axolotl', label: 'axolotl', note: 'research/axolotl', on: true, openName: 'research/axolotl', expectedPath: 'research/axolotl' },
  ]);
}
// Declared name != directory name: the catalog's relative path basename still identifies the duplicate dirs.
{
  const { client } = fakeSkillClient(() => [
    catalogRow('research/accelerate', 'research'),
    catalogRow('mlops/training/accelerate', 'mlops'),
  ]);
  const rows = await loadSkillRows(client, 'p', [describeRow('accelerate'), describeRow('accelerate')]);
  assert.deepEqual(rows.map((r) => [r.note, r.openName, r.expectedPath]), [
    ['mlops/training/accelerate', 'mlops/training/accelerate', 'mlops/training/accelerate'],
    ['research/accelerate', 'research/accelerate', 'research/accelerate'],
  ]);
}
// Unique declared names that reveal nothing about the duplicated directory: refuse rather than guess.
{
  const { client } = fakeSkillClient(() => [
    catalogRow('alpha', 'cat-a'), catalogRow('beta', 'cat-b'),
  ]);
  const rows = await loadSkillRows(client, 'p', [describeRow('dup'), describeRow('dup')]);
  for (const row of rows) {
    assert.equal(row.blocked, SKILL_DUPLICATE_UNIDENTIFIED_TEXT);
    assert.equal(row.note, SKILL_DUPLICATE_NOTE);
    assert.equal(row.expectedPath, undefined);
    assert.equal(row.path, undefined);
  }
}
// ...but the v1.1.2 directory `path` reveals the shared directory name even for unique declared names.
{
  const pathA = '/home/u/.hermes/profiles/p/skills/cat-a/axolotl';
  const pathB = '/home/u/.hermes/profiles/p/skills/cat-b/axolotl';
  const { client } = fakeSkillClient(() => [
    catalogRow('beta', 'cat-b', pathB), catalogRow('alpha', 'cat-a', pathA),
  ]);
  const rows = await loadSkillRows(client, 'p', [describeRow('axolotl'), describeRow('axolotl')]);
  assert.deepEqual(rows.map((row) => [row.blocked, row.note, row.openName, row.path, row.expectedPath]), [
    [undefined, 'alpha', 'alpha', pathA, undefined],
    [undefined, 'beta', 'beta', pathB, undefined],
  ]);
}
// Top-level duplicate (no category) is paired and labelled with a category/relative hint.
{
  const { client } = fakeSkillClient(() => [
    catalogRow('axolotl', null), catalogRow('mlops/axolotl', 'mlops'),
  ]);
  const rows = await loadSkillRows(client, 'p', [describeRow('axolotl'), describeRow('axolotl')]);
  assert.deepEqual(rows.map((r) => [r.label, r.note, r.openName]), [
    ['axolotl', 'カテゴリなし', 'axolotl'],
    ['axolotl', 'mlops/axolotl', 'mlops/axolotl'],
  ]);
}
// Hermes v1.1.2 catalog directory paths are paired with the rows and carried for exact GET/PUT selection.
{
  const dir1 = '/home/u/.hermes/profiles/p/skills/mlops/axolotl';
  const dir2 = '/home/u/.hermes/profiles/p/skills/research/axolotl';
  const { client } = fakeSkillClient(() => [
    catalogRow('research/axolotl', 'research', dir2),
    catalogRow('mlops/axolotl', 'mlops', dir1),
  ]);
  const rows = await loadSkillRows(client, 'p', [describeRow('axolotl'), describeRow('axolotl')]);
  assert.deepEqual(rows, [
    { name: 'axolotl', label: 'axolotl', note: 'mlops/axolotl', on: true, openName: 'mlops/axolotl', path: dir1 },
    { name: 'axolotl', label: 'axolotl', note: 'research/axolotl', on: true, openName: 'research/axolotl', path: dir2 },
  ]);
  // A catalog without directory paths keeps the old shape (legacy gateway/mock compatibility).
  const legacy = fakeSkillClient(() => [catalogRow('research/axolotl', 'research'), catalogRow('mlops/axolotl', 'mlops')]);
  const legacyRows = await loadSkillRows(legacy.client, 'p', [describeRow('axolotl'), describeRow('axolotl')]);
  assert.equal(legacyRows.some((row) => 'path' in row), false);
  assert.deepEqual(legacyRows.map((row) => row.expectedPath), ['mlops/axolotl', 'research/axolotl']);
}
// Shadowed/hidden copy omitted from /api/skills: one candidate for two describe rows -> block both duplicates only.
{
  const { client } = fakeSkillClient(() => [catalogRow('mlops/axolotl', 'mlops'), catalogRow('demo-notes', 'library')]);
  const rows = await loadSkillRows(client, 'p', [
    describeRow('axolotl'), describeRow('demo-notes'), describeRow('axolotl'),
  ]);
  assert.equal(rows[0].blocked, SKILL_DUPLICATE_UNIDENTIFIED_TEXT);
  assert.equal(rows[2].blocked, SKILL_DUPLICATE_UNIDENTIFIED_TEXT);
  assert.deepEqual(rows[1], { name: 'demo-notes', label: 'demo-notes', on: true, openName: 'demo-notes' });
}
// /api/skills unavailable (old gateway / error) blocks only duplicate rows; non-duplicates keep working.
const catalogFailures: [string, () => unknown, boolean?][] = [
  ['404', () => Object.assign(Error('Gateway HTTP 404'), { status: 404 })],
  ['405', () => Object.assign(Error('Gateway HTTP 405'), { status: 405 })],
  ['network', () => Error('Network request failed')],
  ['invalid', () => ({ nope: [] })],
  ['devAttach', () => { throw Error('must not request'); }, true],
];
for (const [label, handler, opts] of catalogFailures) {
  const fake = fakeSkillClient(handler, !!opts);
  const rows = await loadSkillRows(fake.client, 'p', [
    describeRow('axolotl'), describeRow('demo-notes'), describeRow('axolotl'),
  ]);
  assert.equal(rows[0].blocked, SKILL_DUPLICATE_UNIDENTIFIED_TEXT, label);
  assert.equal(rows[2].blocked, SKILL_DUPLICATE_UNIDENTIFIED_TEXT, label);
  assert.deepEqual(rows[1], { name: 'demo-notes', label: 'demo-notes', on: true, openName: 'demo-notes' }, label);
  if (label === 'devAttach') assert.equal(fake.calls.length, 0);
}
// For an Agent named `current`, /api/skills is refused before reaching the gateway: carry its message to
// duplicate rows instead of the misleading "Gateway を更新…" text; non-duplicates keep working.
{
  const unsafe = new UnsafeProfileTargetError('current');
  const { client } = fakeSkillClient(() => { throw unsafe; });
  const rows = await loadSkillRows(client, 'current', [
    describeRow('axolotl'), describeRow('demo-notes'), describeRow('axolotl'),
  ]);
  assert.equal(rows[0].blocked, unsafe.message);
  assert.equal(rows[2].blocked, unsafe.message);
  assert.match(rows[0].blocked ?? '', /current/);
  assert.match(rows[0].blocked ?? '', /エージェント/);
  assert.deepEqual(rows[1], { name: 'demo-notes', label: 'demo-notes', on: true, openName: 'demo-notes' });
}
// Pure mapping with null catalog leaves non-duplicates unchanged; mapSkillRows keeps row enable flags.
{
  const mapped = mapSkillRows([describeRow('x', false), describeRow('y')], null);
  assert.deepEqual(mapped, [
    { name: 'x', label: 'x', on: false, openName: 'x' },
    { name: 'y', label: 'y', on: true, openName: 'y' },
  ]);
  const carried = mapSkillRows([describeRow('x'), describeRow('x'), describeRow('y')], null, '対象を特定できません');
  assert.deepEqual(carried.map((row) => row.blocked), ['対象を特定できません', '対象を特定できません', undefined]);
}

// ---------------------------------------------------------------- path verification + save refusal
for (const [path, expected, profile, want] of [
  // default profile: the segment immediately before relativePath must be `skills` (<root>/skills/<rel>/SKILL.md)
  ['/home/u/.hermes/skills/mlops/axolotl/SKILL.md', 'mlops/axolotl', 'default', true],
  ['C:\\Users\\u\\.hermes\\skills\\mlops\\axolotl\\SKILL.md', 'mlops/axolotl', 'default', true],
  ['/x/skills/axolotl/SKILL.md', 'axolotl', 'default', true],
  ['demo/profiles/default/skills/mlops/axolotl/SKILL.md', 'mlops/axolotl', 'default', true],
  ['/x/skills/mlops/axolotl/SKILL.md', 'mlops/axolotl', 'Default', true],
  // choosing the top-level axolotl row must reject a nested copy `_find_skill` resolved instead, and vice versa
  ['/home/u/.hermes/skills/mlops/axolotl/SKILL.md', 'axolotl', 'default', false],
  ['/home/u/.hermes/skills/axolotl/SKILL.md', 'mlops/axolotl', 'default', false],
  ['/x/skills/research/axolotl/SKILL.md', 'mlops/axolotl', 'default', false],
  ['/x/skills/mlops/evil/axolotl/SKILL.md', 'mlops/axolotl', 'default', false],
  ['/x/skills/mlops/axolotl/other.md', 'mlops/axolotl', 'default', false],
  // named profile: additionally anchored under `<default home>/profiles/<profile>/skills/`
  ['/home/u/.hermes/profiles/p/skills/mlops/axolotl/SKILL.md', 'mlops/axolotl', 'p', true],
  ['C:\\Users\\u\\.hermes\\profiles\\p\\skills\\mlops\\axolotl\\SKILL.md', 'mlops/axolotl', 'p', true],
  ['demo/profiles/p/skills/mlops/axolotl/SKILL.md', 'mlops/axolotl', 'p', true],
  ['/home/u/.hermes/profiles/p/skills/mlops/axolotl/SKILL.md', 'mlops/axolotl', ' P ', true],
  ['/home/u/.hermes/profiles/p/skills/mlops/axolotl/SKILL.md', 'axolotl', 'p', false],
  ['/home/u/.hermes/profiles/p/skills/axolotl/SKILL.md', 'mlops/axolotl', 'p', false],
  ['/home/u/.hermes/profiles/p/skills/research/axolotl/SKILL.md', 'mlops/axolotl', 'p', false],
  ['/home/u/.hermes/profiles/p/skills/skills/axolotl/SKILL.md', 'axolotl', 'p', false],
  ['/home/u/.hermes/skills/mlops/axolotl/SKILL.md', 'mlops/axolotl', 'p', false],
  ['/home/u/.hermes/profiles/other/skills/mlops/axolotl/SKILL.md', 'mlops/axolotl', 'p', false],
  // invalid input
  ['/x/skills/mlops/axolotl/SKILL.md', 'mlops/axolotl', '', false],
  ['/x/skills/mlops/axolotl/SKILL.md', 'mlops/axolotl', 'p/q', false],
  ['/x/skills/mlops/axolotl/SKILL.md', '', 'default', false],
  [undefined, 'mlops/axolotl', 'default', false],
  [42, 'mlops/axolotl', 'default', false],
  ['/x/skills/axolotl/SKILL.md', '../axolotl', 'default', false],
  ['/x/skills/axolotl/SKILL.md', '/axolotl', 'default', false],
] as const) {
  assert.equal(skillPathMatches(path, expected, profile), want, `${String(path)} vs ${expected} (${profile})`);
}
{
  const mismatch = fakeSkillClient(() => ({
    name: 'mlops/axolotl', content: sample, path: '/home/u/.hermes/profiles/p/skills/research/axolotl/SKILL.md',
  }));
  const res = await loadSkillDocument(mismatch.client, 'p', 'mlops/axolotl', { expectedPath: 'mlops/axolotl' });
  assert.deepEqual(res, { error: SKILL_PATH_MISMATCH_TEXT });
  assert.equal(mismatch.calls[0].path, `/api/skills/content?name=${encodeURIComponent('mlops/axolotl')}&profile=p`);
  await assert.rejects(fetchSkill(mismatch.client, 'p', 'mlops/axolotl', { expectedPath: 'mlops/axolotl' }),
    (e: unknown) => e instanceof SkillTargetError && e.message === SKILL_PATH_MISMATCH_TEXT);
  // Choosing a top-level row while GET resolved a nested copy (and the reverse) is refused before save.
  const nestedResolved = fakeSkillClient(() => ({
    name: 'axolotl', content: sample, path: '/home/u/.hermes/skills/mlops/axolotl/SKILL.md',
  }));
  assert.deepEqual(await loadSkillDocument(nestedResolved.client, 'default', 'axolotl', { expectedPath: 'axolotl' }),
    { error: SKILL_PATH_MISMATCH_TEXT });
  const topResolved = fakeSkillClient(() => ({
    name: 'mlops/axolotl', content: sample, path: '/home/u/.hermes/skills/axolotl/SKILL.md',
  }));
  assert.deepEqual(await loadSkillDocument(topResolved.client, 'default', 'mlops/axolotl', { expectedPath: 'mlops/axolotl' }),
    { error: SKILL_PATH_MISMATCH_TEXT });
  // No path at all on a duplicate choice is also unverifiable.
  const missingPath = fakeSkillClient(() => ({ name: 'mlops/axolotl', content: sample }));
  assert.deepEqual(await loadSkillDocument(missingPath.client, 'p', 'mlops/axolotl', { expectedPath: 'mlops/axolotl' }),
    { error: SKILL_PATH_MISMATCH_TEXT });
  // Matching path passes; without expectedPath the old response shape still works (no path required).
  const good = fakeSkillClient(() => ({
    name: 'mlops/axolotl', content: sample, path: '/home/u/.hermes/profiles/p/skills/mlops/axolotl/SKILL.md',
  }));
  assert.deepEqual(await loadSkillDocument(good.client, 'p', 'mlops/axolotl', { expectedPath: 'mlops/axolotl' }),
    { exists: true, text: sample });
  assert.deepEqual(await fetchSkill(good.client, 'p', 'old-gateway'), { content: sample });
}
// New catalog directory path: GET carries ?path= and the response must be that directory's SKILL.md.
{
  const dir = '/home/u/.hermes/profiles/p/skills/mlops/axolotl';
  const good = fakeSkillClient(() => ({ name: 'mlops/axolotl', content: sample, path: `${dir}/SKILL.md` }));
  assert.deepEqual(await loadSkillDocument(good.client, 'p', 'mlops/axolotl', { path: dir }), { exists: true, text: sample });
  assert.equal(good.calls[0].path,
    `/api/skills/content?name=${encodeURIComponent('mlops/axolotl')}&profile=p&path=${encodeURIComponent(dir)}`);
  const wrong = fakeSkillClient(() => ({
    name: 'mlops/axolotl', content: sample, path: '/home/u/.hermes/profiles/p/skills/mlops/other/SKILL.md',
  }));
  assert.deepEqual(await loadSkillDocument(wrong.client, 'p', 'mlops/axolotl', { path: dir }), { error: SKILL_PATH_MISMATCH_TEXT });
  const missing = fakeSkillClient(() => ({ name: 'mlops/axolotl', content: sample }));
  assert.deepEqual(await loadSkillDocument(missing.client, 'p', 'mlops/axolotl', { path: dir }), { error: SKILL_PATH_MISMATCH_TEXT });
}
// Saving a duplicate choice requires a successfully verified GET; blocked choices stay refused.
assert.equal(skillSaveRefusal({ blocked: SKILL_DUPLICATE_UNIDENTIFIED_TEXT, verified: false }), SKILL_DUPLICATE_UNIDENTIFIED_TEXT);
assert.equal(skillSaveRefusal({ expectedPath: 'mlops/axolotl', verified: false }), SKILL_UNVERIFIED_SAVE_TEXT);
assert.equal(skillSaveRefusal({ expectedPath: 'mlops/axolotl', verified: true }), null);
assert.equal(skillSaveRefusal({ path: '/home/u/.hermes/profiles/p/skills/mlops/axolotl', verified: false }), SKILL_UNVERIFIED_SAVE_TEXT);
assert.equal(skillSaveRefusal({ path: '/home/u/.hermes/profiles/p/skills/mlops/axolotl', verified: true }), null);
assert.equal(skillSaveRefusal({ verified: false }), null);
assert.match(skillSaveRefusal({ expectedPath: 'mlops/axolotl', verified: false }) ?? '', /保存できません/);

// ---------------------------------------------------------------- star map skill identity + demo /api/skills
{
  const unique = fakeSkillClient(
    () => [catalogRow('demo-notes', 'library')], false,
    (params) => {
      assert.deepEqual(params, { name: 'p' });
      return { skills: [describeRow('demo-notes'), describeRow('library-guide')] };
    },
  );
  assert.deepEqual(await verifyMemorySkill(unique.client, 'p', 'demo-notes'), { ok: true });
  assert.equal(unique.rpcCalls.length, 1);
  // Duplicate directory names hidden from /api/skills (e.g. skills/x + skills/a/x, one shadowed): refuse.
  const dupDirs = fakeSkillClient(
    () => [catalogRow('axolotl', 'mlops')], false,
    () => ({ skills: [describeRow('axolotl'), describeRow('demo-notes'), describeRow('axolotl')] }),
  );
  const refusedDirs = await verifyMemorySkill(dupDirs.client, 'p', 'axolotl');
  assert.equal(refusedDirs.ok, false);
  assert.equal(refusedDirs.ok ? '' : refusedDirs.message, SKILL_TARGET_AMBIGUOUS_TEXT);
  // A graph declared name that is not the directory name cannot be tied to one directory: refuse.
  const renamed = fakeSkillClient(
    () => [catalogRow('axolotl', 'mlops')], false,
    () => ({ skills: [describeRow('other-dir')] }),
  );
  const unidentified = await verifyMemorySkill(renamed.client, 'p', 'axolotl');
  assert.equal(unidentified.ok, false);
  assert.equal(unidentified.ok ? '' : unidentified.message, SKILL_TARGET_UNIDENTIFIED_TEXT);
  // profiles.describe unavailable/invalid also refuses (never archive without proof).
  const describeDown = fakeSkillClient(
    () => [catalogRow('axolotl', 'mlops')], false,
    () => { throw Error('Method not found'); },
  );
  const noDescribe = await verifyMemorySkill(describeDown.client, 'p', 'axolotl');
  assert.equal(noDescribe.ok, false);
  assert.equal(noDescribe.ok ? '' : noDescribe.message, SKILL_TARGET_UNAVAILABLE_TEXT);
  const malformed = fakeSkillClient(() => [catalogRow('axolotl', 'mlops')], false, () => ({}));
  assert.equal((await verifyMemorySkill(malformed.client, 'p', 'axolotl')).ok, false);
  // Duplicate declared names (relative-path load names in the catalog) are refused before describe.
  const dup = fakeSkillClient(() => [catalogRow('mlops/axolotl', 'mlops'), catalogRow('research/axolotl', 'research')]);
  const refused = await verifyMemorySkill(dup.client, 'p', 'axolotl');
  assert.equal(refused.ok, false);
  assert.equal(refused.ok ? '' : refused.message, SKILL_TARGET_AMBIGUOUS_TEXT);
  const missing = fakeSkillClient(() => [catalogRow('other')]);
  assert.equal((await verifyMemorySkill(missing.client, 'p', 'axolotl')).ok, false);
  const down = fakeSkillClient(() => { throw Object.assign(Error('Gateway HTTP 404'), { status: 404 }); });
  const unavailable = await verifyMemorySkill(down.client, 'p', 'demo-notes');
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.ok ? '' : unavailable.message, SKILL_TARGET_UNAVAILABLE_TEXT);
  // Exact load_name in the catalog is what `_find_skill` resolves; two rows with it would be ambiguous.
  const double = fakeSkillClient(() => [catalogRow('demo-notes'), catalogRow('demo-notes')]);
  assert.equal((await verifyMemorySkill(double.client, 'p', 'demo-notes')).ok, false);
}
{
  // `fetchSkillCatalog` validates the array and maps errors through SkillUnavailable / ordinary failures.
  const { client } = fakeSkillClient(() => ({ not: 'an array' }));
  await assert.rejects(fetchSkillCatalog(client, 'p'), (e: unknown) => e instanceof Error && !(e instanceof SkillUnavailable));
  const dev = fakeSkillClient(() => [], true);
  await assert.rejects(fetchSkillCatalog(dev.client, 'p'), SkillUnavailable);
  const missing = fakeSkillClient(() => { throw Object.assign(Error('Gateway HTTP 404'), { status: 404 }); });
  await assert.rejects(fetchSkillCatalog(missing.client, 'p'), SkillUnavailable);
  const withPaths = fakeSkillClient(() => [
    { ...catalogRow('a', null), path: '/home/u/.hermes/profiles/p/skills/a' },
    catalogRow('b'),
    { ...catalogRow('c', null), path: '   ' },
    { ...catalogRow('d', null), path: 42 },
  ]);
  const catalog = await fetchSkillCatalog(withPaths.client, 'p');
  assert.equal(catalog[0]?.path, '/home/u/.hermes/profiles/p/skills/a');
  assert.equal('path' in catalog[1]!, false);
  assert.equal('path' in catalog[2]!, false);
  assert.equal('path' in catalog[3]!, false);
}
{
  // Demo backend `/api/skills` mirrors deduplicated vs relative-path load names and resolves chosen duplicates.
  const backend = new DemoBackend();
  const catalog = await (await backend.http('/api/skills?profile=default')).json() as { name: string; category: string | null }[];
  assert(catalog.some((row) => row.name === 'demo-notes' && row.category === 'library'));
  assert(catalog.some((row) => row.name === 'library-guide' && row.category === 'library'));
  // Demo GET/PUT by relative path works like Hermes' `_find_skill` for a mapped duplicate.
  const raw = await (await backend.http('/api/skills/content?name=library-guide&profile=default')).json() as { path: string };
  assert.equal(skillPathMatches(raw.path, 'library-guide', 'default'), true);
  const named = await (await backend.http('/api/skills/content?name=observation-log&profile=research-bot')).json() as { path: string };
  assert.equal(skillPathMatches(named.path, 'observation-log', 'research-bot'), true);
  assert.equal(skillPathMatches(raw.path, 'library-guide', 'research-bot'), false);
}

// Demo backend: catalog carries directory paths; content GET/PUT with path selects one of same-named skills.
{
  const backend = new DemoBackend();
  const state = (backend as unknown as { memoryState: Map<string, { skills: any[] }> }).memoryState.get('default')!;
  state.skills.push({
    name: 'library-guide', category: 'events', related: [],
    content: '---\nname: library-guide\ndescription: 別カテゴリ。\n---\n\n# 別カテゴリの手順',
    age: 0, useCount: 0, state: 'active', createdBy: 'agent',
  });
  const catalog = await (await backend.http('/api/skills?profile=default')).json() as { name: string; path?: string }[];
  const dupes = catalog.filter((row) => row.name.endsWith('library-guide'));
  assert.equal(dupes.length, 2);
  assert.equal(new Set(dupes.map((row) => row.path)).size, 2, 'same-named rows keep distinct directory paths');
  assert.equal(dupes.every((row) => typeof row.path === 'string'), true);
  const byName = new Map(dupes.map((row) => [row.name, row.path!]));
  const libPath = byName.get('library/library-guide')!;
  const evPath = byName.get('events/library-guide')!;
  const libDoc = await (await backend.http(`/api/skills/content?name=${encodeURIComponent('library/library-guide')}&profile=default&path=${encodeURIComponent(libPath)}`)).json() as { content: string; path: string };
  const evDoc = await (await backend.http(`/api/skills/content?name=${encodeURIComponent('events/library-guide')}&profile=default&path=${encodeURIComponent(evPath)}`)).json() as { content: string; path: string };
  assert.notEqual(libDoc.content, evDoc.content);
  assert.equal(skillFilePathMatches(libDoc.path, libPath), true);
  assert.equal(skillFilePathMatches(evDoc.path, evPath), true);
  // PUT with path rewrites only that directory; the other duplicate stays untouched.
  const next = '---\nname: library-guide\ndescription: 更新済み。\n---\n\n# 更新した手順';
  const putRes = await backend.http(`/api/skills/content?profile=default`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'library/library-guide', content: next, path: libPath }),
  });
  assert.equal(putRes.status, 200);
  const afterLib = await (await backend.http(`/api/skills/content?name=${encodeURIComponent('library/library-guide')}&profile=default&path=${encodeURIComponent(libPath)}`)).json() as { content: string };
  const afterEv = await (await backend.http(`/api/skills/content?name=${encodeURIComponent('events/library-guide')}&profile=default&path=${encodeURIComponent(evPath)}`)).json() as { content: string };
  assert.equal(afterLib.content, next);
  assert.equal(afterEv.content, evDoc.content);
  // wrong/missing path → 404 rather than guessing a same-named skill
  await assert.rejects(async () => backend.http(`/api/skills/content?name=${encodeURIComponent('library/library-guide')}&profile=default&path=${encodeURIComponent('/tmp/foo')}`),
    (e: unknown) => (e as { status?: number }).status === 404);
  await assert.rejects(async () => backend.http('/api/skills/content?profile=default', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'library/library-guide', content: next, path: '/tmp/foo' }),
  }), (e: unknown) => (e as { status?: number }).status === 404);
}

console.log('skill safety: current-profile HTTP guard, duplicate mapping, path verification and save refusal OK');
