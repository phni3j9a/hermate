// bun poc/test-skill-content-api.ts — SKILL.md fetch/save, unsupported gateways, 404 distinction, server validation
// details, the shared document contract and the test-profile HTTP write guard; no network.
import assert from 'node:assert/strict';
import {
  DocumentSaveError, MAX_SAVE_FAILURE_CHARS, saveFailureText,
} from '../src/features/documents/document-logic';
import {
  fetchSkill, fetchSkillWithPath, formatSkillSaveError, loadSkillDocument, saveSkill, saveSkillDocument,
  SkillTargetError, SkillUnavailable, skillFilePathMatches, skillReadPath, skillWritePath, type SkillClient,
} from '../src/hermes/bots/skill-content-api';
import { GatewaySession } from '../src/hermes/transport/session';
import { HermesClient, TEST_PROFILE } from '../src/hermes/transport/client';

// ---------------------------------------------------------------- paths
assert.equal(skillReadPath('demo-notes', 'default'), '/api/skills/content?name=demo-notes&profile=default');
assert.equal(skillReadPath('mlops/axolotl', 'a b/星?'),
  `/api/skills/content?name=${encodeURIComponent('mlops/axolotl')}&profile=${encodeURIComponent('a b/星?')}`);
assert.equal(skillReadPath('100%', 'default'), '/api/skills/content?name=100%25&profile=default');
const skillDir = `/home/u/.hermes/profiles/${TEST_PROFILE}/skills/mlops/axolotl`;
assert.equal(skillReadPath('mlops/axolotl', TEST_PROFILE, skillDir),
  `/api/skills/content?name=${encodeURIComponent('mlops/axolotl')}&profile=${TEST_PROFILE}&path=${encodeURIComponent(skillDir)}`);
assert.equal(skillReadPath('demo-notes', 'default', ''), '/api/skills/content?name=demo-notes&profile=default');
assert.equal(skillWritePath('default'), '/api/skills/content?profile=default');
assert.equal(skillWritePath('a b/星?'), `/api/skills/content?profile=${encodeURIComponent('a b/星?')}`);

// ---------------------------------------------------------------- fetch / save over a fake client
type Call = { path: string; init?: RequestInit };
function fake(handler: (path: string, init?: RequestInit) => unknown, opts: { devAttach?: boolean } = {}) {
  const calls: Call[] = [];
  const client: SkillClient = {
    getSnapshot: () => ({ devAttach: !!opts.devAttach }),
    requestJson: async <T>(path: string, init?: RequestInit): Promise<T> => {
      calls.push({ path, init });
      return await handler(path, init) as T;
    },
  };
  return { client, calls };
}

const sample = '---\nname: demo-notes\ndescription: 月面図書館の蔵書メモ。\n---\n\n# 蔵書メモ\n\n- 本の題名と著者\n';

{
  const { client, calls } = fake(() => ({ name: 'demo-notes', content: sample, path: '/skills/demo-notes/SKILL.md' }));
  assert.deepEqual(await fetchSkill(client, 'default', 'demo-notes'), { content: sample });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/skills/content?name=demo-notes&profile=default');
  assert.equal(calls[0].init?.method ?? 'GET', 'GET');
  assert.equal(calls[0].init?.body, undefined);
}
// frontmatter, trailing newlines and empty text are kept verbatim (no trimming or frontmatter rewriting)
for (const content of ['', '  \n', sample, `\ufeff${sample}`, '---\nname: x\ndescription: y\n---\n\n本文  \n\n']) {
  const { client } = fake(() => ({ name: 'demo-notes', content, path: 'p' }));
  assert.deepEqual(await fetchSkill(client, 'p', 'n'), { content }, JSON.stringify(content));
}
// a response without a string content is invalid (not SkillUnavailable)
for (const raw of [
  null, undefined, [], {}, { content: 1 }, { content: null }, { content: [] }, { name: 'x' }, 'text', 42,
]) {
  const { client } = fake(() => raw);
  await assert.rejects(fetchSkill(client, 'default', 'demo-notes'),
    (e: unknown) => e instanceof Error && !(e instanceof SkillUnavailable), JSON.stringify(raw));
}

{
  const { client, calls } = fake(() => ({ success: true, message: "Skill 'demo-notes' updated" }));
  await saveSkill(client, '研究/係 1', 'demo-notes', sample);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, `/api/skills/content?profile=${encodeURIComponent('研究/係 1')}`);
  assert.equal(calls[0].init?.method, 'PUT');
  assert.equal(new Headers(calls[0].init?.headers).get('content-type'), 'application/json');
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { name: 'demo-notes', content: sample });
  assert.deepEqual(Object.keys(JSON.parse(String(calls[0].init?.body))).sort(), ['content', 'name']);
}
{
  const { client, calls } = fake(() => ({ success: true }));
  await saveSkill(client, 'default', 'demo-notes', '');
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { name: 'demo-notes', content: '' });
}
// same-named selection: the catalog's directory path is forwarded to GET ?path= and PUT body.path; the
// content response's SKILL.md file path is only verified, never reused as the directory path.
{
  const { client, calls } = fake(() => ({ name: 'mlops/axolotl', content: sample, path: `${skillDir}/SKILL.md` }));
  assert.deepEqual(await fetchSkill(client, TEST_PROFILE, 'mlops/axolotl', { path: skillDir }), { content: sample });
  assert.equal(calls[0].path,
    `/api/skills/content?name=${encodeURIComponent('mlops/axolotl')}&profile=${TEST_PROFILE}&path=${encodeURIComponent(skillDir)}`);
  assert.equal(calls[0].init?.method ?? 'GET', 'GET');
}
{
  const { client } = fake(() => ({ name: 'mlops/axolotl', content: sample, path: `${skillDir}/SKILL.md` }));
  assert.deepEqual(await fetchSkillWithPath(client, TEST_PROFILE, 'mlops/axolotl', skillDir),
    { content: sample, path: `${skillDir}/SKILL.md` });
}
for (const wrongPath of [
  undefined,
  `${skillDir.replace('mlops/axolotl', 'mlops/other')}/SKILL.md`,
  `${skillDir}/other.md`,
  `${skillDir}/nested/SKILL.md`,
  '/home/u/.hermes/profiles/hermate-test/skills/mlops/axolotl/SKILL.md/..',
]) {
  const { client } = fake(() => ({ name: 'mlops/axolotl', content: sample, ...(wrongPath !== undefined ? { path: wrongPath } : {}) }));
  await assert.rejects(fetchSkill(client, TEST_PROFILE, 'mlops/axolotl', { path: skillDir }),
    (e: unknown) => e instanceof SkillTargetError, String(wrongPath));
}
for (const [filePath, dir, want] of [
  [`${skillDir}/SKILL.md`, skillDir, true],
  ['C:\\Users\\u\\.hermes\\profiles\\hermate-test\\skills\\x\\SKILL.md', 'C:\\Users\\u\\.hermes\\profiles\\hermate-test\\skills\\x', true],
  [`${skillDir}/SKILL.md`, `${skillDir}/`, true],
  [`${skillDir}/SKILL.md`, '/home/u/.hermes/profiles/hermate-test/skills/other', false],
  [`${skillDir}/other.md`, skillDir, false],
  [`${skillDir}/nested/SKILL.md`, skillDir, false],
  [`${skillDir}/../x/SKILL.md`, `${skillDir}/../x`, false],
  [undefined, skillDir, false],
  [`${skillDir}/SKILL.md`, '', false],
] as const) {
  assert.equal(skillFilePathMatches(filePath, dir), want, `${String(filePath)} vs ${dir}`);
}
{
  const { client, calls } = fake(() => ({ success: true }));
  await saveSkill(client, TEST_PROFILE, 'mlops/axolotl', sample, skillDir);
  assert.equal(calls[0].path, `/api/skills/content?profile=${TEST_PROFILE}`);
  assert.equal(calls[0].init?.method, 'PUT');
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { name: 'mlops/axolotl', content: sample, path: skillDir });
  assert.deepEqual(Object.keys(JSON.parse(String(calls[0].init?.body))).sort(), ['content', 'name', 'path']);
}
{
  const { client, calls } = fake(() => ({ success: true }));
  assert.deepEqual(await saveSkillDocument(client, TEST_PROFILE, 'mlops/axolotl', sample, skillDir), { exists: true, text: sample });
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { name: 'mlops/axolotl', content: sample, path: skillDir });
}
// loadSkillDocument forwards the path option and reports a mismatch as a user-facing error
{
  const { client, calls } = fake(() => ({ name: 'mlops/axolotl', content: sample, path: `${skillDir}/SKILL.md` }));
  assert.deepEqual(await loadSkillDocument(client, TEST_PROFILE, 'mlops/axolotl', { path: skillDir }), { exists: true, text: sample });
  assert.equal(calls[0].path.includes(`path=${encodeURIComponent(skillDir)}`), true);
  const mismatch = fake(() => ({ name: 'mlops/axolotl', content: sample, path: '/home/u/.hermes/profiles/hermate-test/skills/other/SKILL.md' }));
  assert.deepEqual(await loadSkillDocument(mismatch.client, TEST_PROFILE, 'mlops/axolotl', { path: skillDir }), { error: (await import('../src/hermes/bots/skill-content-api')).SKILL_PATH_MISMATCH_TEXT });
}

for (const raw of [{ success: false }, {}, { success: 'true' }, { success: 1 }, { ok: true }, null, undefined, 'ok', []]) {
  const { client } = fake(() => raw);
  await assert.rejects(saveSkill(client, 'default', 'demo-notes', sample),
    (e: unknown) => e instanceof Error && !(e instanceof SkillUnavailable), JSON.stringify(raw));
}

// ---------------------------------------------------------------- unavailable answers and pass-through errors
for (const act of [
  (c: SkillClient) => fetchSkill(c, 'default', 'demo-notes'),
  (c: SkillClient) => saveSkill(c, 'default', 'demo-notes', sample),
]) {
  const { client, calls } = fake(() => { throw Error('should not request'); }, { devAttach: true });
  await assert.rejects(act(client), SkillUnavailable);
  assert.equal(calls.length, 0, 'dev-attach sends no HTTP request');
}
// old gateways, missing HTTP session and non-JSON SPA fallbacks are "unsupported", not validation errors
for (const error of [
  Error('No HTTP session'),
  Object.assign(Error('Gateway HTTP 405'), { status: 405 }),
  Object.assign(Error('Gateway HTTP 501'), { status: 501 }),
  Object.assign(Error('Gateway HTTP 404'), { status: 404 }), // no detail (HTML / empty body)
  Object.assign(Error('Gateway HTTP 404'), { status: 404, detail: 'Not Found' }),
  new SyntaxError('Unexpected token \'<\', "<!doctype "... is not valid JSON'),
  Object.assign(new SyntaxError('JSON Parse error: Unexpected identifier "<"'), {}),
]) {
  const { client: fc } = fake(() => { throw error; });
  await assert.rejects(fetchSkill(fc, 'default', 'demo-notes'), SkillUnavailable, String(error));
  const { client: sc } = fake(() => { throw error; });
  await assert.rejects(saveSkill(sc, 'default', 'demo-notes', sample), SkillUnavailable, String(error));
}
// a 404 from the skill route itself names the skill: a load error (or save error), not "Gateway unsupported"
for (const detail of [
  "Skill 'demo-notes' not found.",
  "Skill 'demo-notes' has no SKILL.md.",
  "Skill 'demo-notes' not found in active profile 'default'. A skill by that name exists in profile 'other'.",
  "Profile 'gone' does not exist.", // the Agent was deleted elsewhere after the list loaded
]) {
  const error = Object.assign(Error('Gateway HTTP 404'), { status: 404, detail });
  const { client: fc } = fake(() => { throw error; });
  await assert.rejects(fetchSkill(fc, 'default', 'demo-notes'), (e: unknown) => e === error);
  const { client: sc } = fake(() => { throw error; });
  await assert.rejects(saveSkill(sc, 'default', 'demo-notes', sample), (e: unknown) => e === error);
}
for (const error of [
  Object.assign(Error('Gateway HTTP 500'), { status: 500 }),
  Object.assign(Error('Gateway HTTP 400'), { status: 400, detail: 'Content cannot be empty.' }),
  Object.assign(Error('Gateway HTTP 422'), { status: 422, detail: 'name and content are required.' }),
  Error('Network request failed'),
  Error('Test authority required'),
]) {
  const { client: fc } = fake(() => { throw error; });
  await assert.rejects(fetchSkill(fc, 'default', 'demo-notes'), (e: unknown) => e === error);
  const { client: sc } = fake(() => { throw error; });
  await assert.rejects(saveSkill(sc, 'default', 'demo-notes', sample), (e: unknown) => e === error);
}

// ---------------------------------------------------------------- document screen load/save contract
{
  const { client } = fake(() => ({ name: 'demo-notes', content: sample, path: 'p' }));
  assert.deepEqual(await loadSkillDocument(client, 'default', 'demo-notes'), { exists: true, text: sample });
}
{
  const { client } = fake(() => ({ name: 'demo-notes', content: '', path: 'p' }));
  assert.deepEqual(await loadSkillDocument(client, 'default', 'demo-notes'), { exists: true, text: '' });
}
for (const error of [
  Object.assign(Error('Gateway HTTP 404'), { status: 404, detail: 'Not Found' }),
  Object.assign(Error('Gateway HTTP 405'), { status: 405 }),
  new SyntaxError('Unexpected token <'),
]) {
  const { client } = fake(() => { throw error; });
  assert.deepEqual(await loadSkillDocument(client, 'default', 'demo-notes'), { unsupported: true });
}
{
  const missing = Object.assign(Error('Gateway HTTP 404'), { status: 404, detail: "Skill 'demo-notes' not found." });
  const { client } = fake(() => { throw missing; });
  await assert.rejects(loadSkillDocument(client, 'default', 'demo-notes'), (e: unknown) => e === missing);
}
{
  const { client } = fake(() => ({ content: 3 }));
  await assert.rejects(loadSkillDocument(client, 'default', 'demo-notes'),
    (e: unknown) => e instanceof Error && !(e instanceof SkillUnavailable));
}
{
  const { client, calls } = fake(() => ({ success: true }));
  assert.deepEqual(await saveSkillDocument(client, 'default', 'demo-notes', sample), { exists: true, text: sample });
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { name: 'demo-notes', content: sample });
}
// unsupported save becomes a clear user-facing message
for (const error of [
  Object.assign(Error('Gateway HTTP 405'), { status: 405 }),
  Object.assign(Error('Gateway HTTP 404'), { status: 404, detail: 'Not Found' }),
  new SyntaxError('Unexpected token <'),
]) {
  const { client } = fake(() => { throw error; });
  await assert.rejects(saveSkillDocument(client, 'default', 'demo-notes', sample),
    (e: unknown) => e instanceof DocumentSaveError && /SKILL\.md の保存に対応していません/.test(e.message));
}

// ---------------------------------------------------------------- server validation details as user-facing text
const validationCases: [string, RegExp][] = [
  ['Content cannot be empty.', /SKILL\.md の内容が空です/],
  ['SKILL.md must start with YAML frontmatter (---). See existing skills for format.', /YAML frontmatter（---）で始める必要があります/],
  ["SKILL.md frontmatter is not closed. Ensure you have a closing '---' line.", /frontmatter の終わりの --- がありません/],
  ['YAML frontmatter parse error: mapping values are not allowed here', /frontmatter の YAML を読み取れませんでした/],
  ['Frontmatter must be a YAML mapping (key: value pairs).', /key: value の形式/],
  ["Frontmatter must include 'name' field.", /frontmatter に name がありません/],
  ["Frontmatter must include 'description' field.", /frontmatter に description がありません/],
  ['Description exceeds 1024 characters.', /description が 1024 文字を超えています/],
  [
    'Description is 65 chars; a skill description must fit the 60-char skill index (one sentence, trigger first, ends with a period, without repeating the category name). The index clips anything longer. Move detail into the skill body.',
    /description がスキル一覧に表示できる長さを超えています/,
  ],
  ['SKILL.md must have content after the frontmatter (instructions, procedures, etc.).', /frontmatter の後に本文がありません/],
  [
    'SKILL.md content is 100,001 characters (limit: 100,000). Consider splitting into a smaller SKILL.md with supporting files in references/ or templates/.',
    /10 万字を超えています/,
  ],
  ["Skill 'demo-notes' not found in active profile 'default'.", /スキルが見つかりません/],
  ["Skill 'demo-notes' has no SKILL.md.", /SKILL\.md がありません/],
];
for (const [detail, summary] of validationCases) {
  const error = Object.assign(Error('Gateway HTTP 400'), { status: 400, detail });
  const { client } = fake(() => { throw error; });
  await assert.rejects(saveSkillDocument(client, 'default', 'demo-notes', sample), (e: unknown) => {
    assert(e instanceof DocumentSaveError);
    assert.match(e.message, summary);
    assert(e.message.includes(`\n${detail}`), `keeps the server detail: ${e.message}`);
    assert(saveFailureText(e).length <= MAX_SAVE_FAILURE_CHARS);
    return true;
  }, detail);
}
// an unknown detail is kept with the generic heading; no detail falls back to the fixed screen line
{
  const detail = 'Security scan blocked this skill (dangerous): found a secret-like token';
  const { client } = fake(() => { throw Object.assign(Error('Gateway HTTP 400'), { status: 400, detail }); });
  await assert.rejects(saveSkillDocument(client, 'default', 'demo-notes', sample),
    (e: unknown) => e instanceof DocumentSaveError && e.message === `保存できませんでした。\n${detail}`);
  assert.equal(formatSkillSaveError(''), '');
  assert.equal(formatSkillSaveError(`  ${detail}  `), `保存できませんでした。\n${detail}`);
}
{
  const failure = Object.assign(Error('Gateway HTTP 500'), { status: 500 });
  const { client } = fake(() => { throw failure; });
  await assert.rejects(saveSkillDocument(client, 'default', 'demo-notes', sample), (e: unknown) => e === failure);
}
{
  const failure = Object.assign(Error('Gateway HTTP 400'), { status: 400, detail: '' });
  const { client } = fake(() => { throw failure; });
  await assert.rejects(saveSkillDocument(client, 'default', 'demo-notes', sample), (e: unknown) => e === failure);
}
// a very long detail still formats and is clipped by the document screen
{
  const detail = `Unknown server error: ${'x'.repeat(2000)}`;
  const { client } = fake(() => { throw Object.assign(Error('Gateway HTTP 400'), { status: 400, detail }); });
  await assert.rejects(saveSkillDocument(client, 'default', 'demo-notes', sample), (e: unknown) => {
    assert(e instanceof DocumentSaveError);
    const shown = saveFailureText(e);
    assert.equal(shown.length, MAX_SAVE_FAILURE_CHARS);
    assert(shown.endsWith('…'));
    return true;
  });
}

// ---------------------------------------------------------------- real session keeps FastAPI detail on HTTP errors
{
  const jsonError = new GatewaySession('https://gw.invalid', {
    fetchImpl: (async () => new Response(JSON.stringify({ detail: 'Content cannot be empty.' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch,
  });
  await assert.rejects(jsonError.request('/api/skills/content', { method: 'PUT', body: '{}' }), (e: unknown) => {
    const err = e as Error & { status?: number; detail?: string };
    assert.equal(err.message, 'Gateway HTTP 400');
    assert.equal(err.status, 400);
    assert.equal(err.detail, 'Content cannot be empty.');
    return true;
  });
  const html404 = new GatewaySession('https://gw.invalid', {
    fetchImpl: (async () => new Response('<!doctype html><html>Not here</html>', { status: 404 })) as unknown as typeof fetch,
  });
  await assert.rejects(html404.request('/api/skills/content?name=x'), (e: unknown) => {
    const err = e as Error & { status?: number; detail?: string };
    assert.equal(err.message, 'Gateway HTTP 404');
    assert.equal(err.status, 404);
    assert.equal(err.detail, undefined);
    return true;
  });
  const empty404 = new GatewaySession('https://gw.invalid', {
    fetchImpl: (async () => new Response(null, { status: 404 })) as unknown as typeof fetch,
  });
  await assert.rejects(empty404.request('/api/skills/content?name=x'), (e: unknown) => {
    const err = e as Error & { status?: number; detail?: string };
    assert.equal(err.status, 404);
    assert.equal(err.detail, undefined);
    return true;
  });
  const nonStringDetail = new GatewaySession('https://gw.invalid', {
    fetchImpl: (async () => new Response(JSON.stringify({ detail: [{ msg: 'bad' }] }), { status: 422 })) as unknown as typeof fetch,
  });
  await assert.rejects(nonStringDetail.request('/api/x'), (e: unknown) => {
    const err = e as Error & { status?: number; detail?: unknown };
    assert.equal(err.status, 422);
    assert.equal(err.detail, undefined);
    return true;
  });
}

// ---------------------------------------------------------------- guarded HermesClient: skill PUT targets TEST_PROFILE only
{
  const httpCalls: { path: string; init?: RequestInit }[] = [];
  const session = {
    request: async (path: string, init?: RequestInit) => {
      httpCalls.push({ path, init });
      const body = init?.method === 'PUT' ? { success: true } : { content: sample, name: 'demo-notes', path: 'p' };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  };
  const guarded = new HermesClient({
    storage: { load: async () => null, save: async () => {}, clear: async () => {} }, testProfileOnly: true,
  });
  const testProfileHome = `/home/u/.hermes/profiles/${TEST_PROFILE}`;
  Object.assign(guarded as unknown as Record<string, unknown>, {
    rpc: {}, session, snap: {
      ...guarded.getSnapshot(), state: 'connected', writable: true,
      profiles: [{ name: TEST_PROFILE, path: testProfileHome }],
    },
  });
  // GET is a read: any profile is allowed
  assert.deepEqual(await fetchSkill(guarded, 'default', 'demo-notes'), { content: sample });
  assert.equal(httpCalls[0].path, '/api/skills/content?name=demo-notes&profile=default');
  httpCalls.length = 0;
  const text = '---\nname: demo-notes\ndescription: 更新\n---\n\n# 更新';
  await saveSkill(guarded, TEST_PROFILE, 'demo-notes', text);
  assert.equal(httpCalls.length, 1);
  assert.equal(httpCalls[0].path, `/api/skills/content?profile=${TEST_PROFILE}`);
  assert.equal(httpCalls[0].init?.method, 'PUT');
  assert.deepEqual(JSON.parse(String(httpCalls[0].init?.body)), { name: 'demo-notes', content: text });
  await assert.rejects(saveSkill(guarded, 'default', 'demo-notes', text), /Test authority required/);
  assert.equal(httpCalls.length, 1, 'a non-test profile write is refused before the request');
  // a directory path from GET /api/skills is allowed only under the snapshot's test-profile skills tree
  const testSkillsDir = `${testProfileHome}/skills/mlops/axolotl`;
  await saveSkill(guarded, TEST_PROFILE, 'mlops/axolotl', text, testSkillsDir);
  assert.equal(httpCalls.length, 2);
  assert.equal(httpCalls[1].path, `/api/skills/content?profile=${TEST_PROFILE}`);
  assert.deepEqual(JSON.parse(String(httpCalls[1].init?.body)), { name: 'mlops/axolotl', content: text, path: testSkillsDir });
  for (const badPath of [
    `/home/u/.hermes/skills/mlops/axolotl`,
    `/home/u/.hermes/profiles/default/skills/mlops/axolotl`,
    `/home/u/.hermes/profiles/other/skills/mlops/axolotl`,
    `/home/u/.hermes/profiles/${TEST_PROFILE}2/skills/mlops/axolotl`,
    `/tmp/profiles/${TEST_PROFILE}/skills/mlops/axolotl`,
    `${testProfileHome}/skills/../default/skills/x`,
    `${testProfileHome}/skills`,
    `${testProfileHome}/skills/mlops/axolotl/`,
    'profiles/hermate-test/skills/x',
  ]) {
    await assert.rejects(saveSkill(guarded, TEST_PROFILE, 'mlops/axolotl', text, badPath), /Test authority required/, badPath);
  }
  assert.equal(httpCalls.length, 2, 'bad paths are refused before the request');
  // no snapshot profile path -> a path-bearing write is refused (only the old pathless body is allowed)
  (guarded as unknown as { snap: { profiles: unknown[] } }).snap = { profiles: [] };
  await assert.rejects(saveSkill(guarded, TEST_PROFILE, 'mlops/axolotl', text, testSkillsDir), /Test authority required/);
  await saveSkill(guarded, TEST_PROFILE, 'demo-notes', text);
  assert.equal(httpCalls.length, 3);
}

console.log('skill content api: paths, frontmatter, unavailable/404, validation details, guard and session detail OK');
