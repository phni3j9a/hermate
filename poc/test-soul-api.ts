// bun poc/test-soul-api.ts — SOUL.md fetch/save, the test-profile HTTP write guard and the demo backend; no network.
import assert from 'node:assert/strict';
import { DemoBackend } from '../src/hermes/demo/backend';
import { souls } from '../src/hermes/demo/data';
import { fetchSoul, saveSoul, SoulUnavailable, soulPath, type SoulClient, type SoulDocument } from '../src/hermes/bots/soul-api';
import { HermesClient, isTestHttpWrite, TEST_PROFILE } from '../src/hermes/transport/client';

// ---------------------------------------------------------------- path encoding
assert.equal(soulPath('default'), '/api/profiles/default/soul');
assert.equal(soulPath('hermate-test'), '/api/profiles/hermate-test/soul');
assert.equal(soulPath('a b/星?'), `/api/profiles/${encodeURIComponent('a b/星?')}/soul`);
assert.equal(soulPath('100%'), '/api/profiles/100%25/soul');

// ---------------------------------------------------------------- fetch / save over a fake client
type Call = { path: string; init?: RequestInit };
function fake(handler: (path: string, init?: RequestInit) => unknown, opts: { devAttach?: boolean } = {}) {
  const calls: Call[] = [];
  const client: SoulClient = {
    getSnapshot: () => ({ devAttach: !!opts.devAttach }),
    requestJson: async <T>(path: string, init?: RequestInit): Promise<T> => {
      calls.push({ path, init });
      return await handler(path, init) as T;
    },
  };
  return { client, calls };
}

{
  const { client, calls } = fake(() => ({ content: '# SOUL\n\n本文', exists: true }));
  assert.deepEqual(await fetchSoul(client, 'default'), { content: '# SOUL\n\n本文', exists: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/profiles/default/soul');
  assert.equal(calls[0].init?.method ?? 'GET', 'GET');
}

// exists is kept when boolean; a missing/non-boolean exists is inferred from content
for (const [raw, expected] of [
  [{ content: 'body' }, { content: 'body', exists: true }],
  [{ content: '' }, { content: '', exists: false }],
  [{ content: 'body', exists: 'yes' }, { content: 'body', exists: true }],
  [{ content: '', exists: null }, { content: '', exists: false }],
  [{ content: 'body', exists: false }, { content: 'body', exists: false }],
] as const) {
  const { client } = fake(() => raw);
  assert.deepEqual(await fetchSoul(client, 'default'), expected satisfies SoulDocument, JSON.stringify(raw));
}

// a response without a string content is invalid (not SoulUnavailable)
for (const raw of [null, undefined, [], {}, { content: 1 }, { content: null }, { content: [] }, 'text', 42]) {
  const { client } = fake(() => raw);
  await assert.rejects(
    fetchSoul(client, 'default'),
    (e: unknown) => e instanceof Error && !(e instanceof SoulUnavailable),
    JSON.stringify(raw),
  );
}

{
  const { client, calls } = fake(() => ({ ok: true }));
  const text = '# 新しい SOUL\n\n- 箇条書き「テスト」';
  assert.equal(await saveSoul(client, '研究/係 1', text), undefined);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, `/api/profiles/${encodeURIComponent('研究/係 1')}/soul`);
  assert.equal(calls[0].init?.method, 'PUT');
  assert.equal(new Headers(calls[0].init?.headers).get('content-type'), 'application/json');
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { content: text });
}

// an empty document is still a valid save
{
  const { client, calls } = fake(() => ({ ok: true }));
  await saveSoul(client, 'default', '');
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { content: '' });
}

for (const raw of [{ ok: false }, {}, { ok: 'true' }, { ok: 1 }, null, undefined, 'ok', []]) {
  const { client } = fake(() => raw);
  await assert.rejects(
    saveSoul(client, 'default', '# SOUL'),
    (e: unknown) => e instanceof Error && !(e instanceof SoulUnavailable),
    JSON.stringify(raw),
  );
}

// ---------------------------------------------------------------- unavailable answers and pass-through errors
for (const act of [
  (c: SoulClient) => fetchSoul(c, 'default'),
  (c: SoulClient) => saveSoul(c, 'default', '# SOUL'),
]) {
  const { client, calls } = fake(() => { throw Error('should not request'); }, { devAttach: true });
  await assert.rejects(act(client), SoulUnavailable);
  assert.equal(calls.length, 0, 'dev-attach sends no HTTP request');
}
for (const error of [
  Error('No HTTP session'),
  Object.assign(Error('Gateway HTTP 404'), { status: 404 }),
  Object.assign(Error('Gateway HTTP 405'), { status: 405 }),
  Object.assign(Error('Gateway HTTP 501'), { status: 501 }),
]) {
  const { client: fc } = fake(() => { throw error; });
  await assert.rejects(fetchSoul(fc, 'default'), SoulUnavailable);
  const { client: sc } = fake(() => { throw error; });
  await assert.rejects(saveSoul(sc, 'default', '# SOUL'), SoulUnavailable);
}
for (const error of [
  Object.assign(Error('Gateway HTTP 500'), { status: 500 }),
  Object.assign(Error('Gateway HTTP 400'), { status: 400 }),
  Error('Network request failed'),
  Error('Test authority required'),
]) {
  const { client: fc } = fake(() => { throw error; });
  await assert.rejects(fetchSoul(fc, 'default'), (e: unknown) => e === error);
  const { client: sc } = fake(() => { throw error; });
  await assert.rejects(saveSoul(sc, 'default', '# SOUL'), (e: unknown) => e === error);
}

// ---------------------------------------------------------------- TEST_PROFILE_ONLY HTTP write guard
const soulRoute = `/api/profiles/${TEST_PROFILE}/soul`;
for (const body of [
  JSON.stringify({ content: '' }),
  JSON.stringify({ content: '# 見出し\n\n**強調**' }),
  JSON.stringify({ content: 'x'.repeat(1000) }),
]) {
  assert.equal(isTestHttpWrite(soulRoute, 'PUT', body), true, body);
  assert.equal(isTestHttpWrite(soulRoute, 'put', body), true, body);
}
{
  const rejected: [string, string, unknown?][] = [
    // wrong profile / path shape; compared raw, no normalization
    ['/api/profiles/default/soul', 'PUT', JSON.stringify({ content: 'x' })],
    ['/api/profiles/research-bot/soul', 'PUT', JSON.stringify({ content: 'x' })],
    [`/api/profiles/${TEST_PROFILE}/soul/`, 'PUT', JSON.stringify({ content: 'x' })],
    [`/api/profiles/${TEST_PROFILE}/souls`, 'PUT', JSON.stringify({ content: 'x' })],
    [`/api/profiles/${TEST_PROFILE}/other`, 'PUT', JSON.stringify({ content: 'x' })],
    [`/api/profiles/${TEST_PROFILE}/../${TEST_PROFILE}/soul`, 'PUT', JSON.stringify({ content: 'x' })],
    [`/api/profiles/${TEST_PROFILE}/./soul`, 'PUT', JSON.stringify({ content: 'x' })],
    [`/api/profiles/${TEST_PROFILE}//soul`, 'PUT', JSON.stringify({ content: 'x' })],
    [`//api/profiles/${TEST_PROFILE}/soul`, 'PUT', JSON.stringify({ content: 'x' })],
    ['/api/profiles/%2e%2e/profiles/' + TEST_PROFILE + '/soul', 'PUT', JSON.stringify({ content: 'x' })],
    [`/api/profiles/${TEST_PROFILE}/%2e/soul`, 'PUT', JSON.stringify({ content: 'x' })],
    [`/api/profiles/${TEST_PROFILE}/soul%2e`, 'PUT', JSON.stringify({ content: 'x' })],
    ['/api/profiles/hermate%2dtest/soul', 'PUT', JSON.stringify({ content: 'x' })],
    ['/api/profiles/%68ermate-test/soul', 'PUT', JSON.stringify({ content: 'x' })],
    [`/api/profiles/${TEST_PROFILE}%2fsoul`, 'PUT', JSON.stringify({ content: 'x' })],
    // query / fragment
    [`${soulRoute}?`, 'PUT', JSON.stringify({ content: 'x' })],
    [`${soulRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ content: 'x' })],
    [`${soulRoute}?x=1`, 'PUT', JSON.stringify({ content: 'x' })],
    [`${soulRoute}#x`, 'PUT', JSON.stringify({ content: 'x' })],
    [`${soulRoute}?profile=${TEST_PROFILE}#x`, 'PUT', JSON.stringify({ content: 'x' })],
    [`${soulRoute}#x?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ content: 'x' })],
    // methods
    [soulRoute, 'POST', JSON.stringify({ content: 'x' })],
    [soulRoute, 'GET', JSON.stringify({ content: 'x' })],
    [soulRoute, 'DELETE', undefined],
    [soulRoute, 'PATCH', JSON.stringify({ content: 'x' })],
    // body shape: exactly one key `content`, a string
    [soulRoute, 'PUT', JSON.stringify({ content: 'x', profile: 'default' })],
    [soulRoute, 'PUT', JSON.stringify({ content: 'x', extra: true })],
    [soulRoute, 'PUT', JSON.stringify({ content: 1 })],
    [soulRoute, 'PUT', JSON.stringify({ content: null })],
    [soulRoute, 'PUT', JSON.stringify({ content: ['x'] })],
    [soulRoute, 'PUT', JSON.stringify({ content: {} })],
    [soulRoute, 'PUT', JSON.stringify({})],
    [soulRoute, 'PUT', JSON.stringify({ text: 'x' })],
    [soulRoute, 'PUT', JSON.stringify([])],
    [soulRoute, 'PUT', JSON.stringify('x')],
    [soulRoute, 'PUT', JSON.stringify(null)],
    [soulRoute, 'PUT', 'not json'],
    [soulRoute, 'PUT', ''],
    [soulRoute, 'PUT', undefined],
    [soulRoute, 'PUT', { content: 'x' }],
  ];
  for (const [path, method, body] of rejected) {
    assert.equal(isTestHttpWrite(path, method, body), false, `${method} ${path} ${String(body)}`);
  }
}
// ---------------------------------------------------------------- SKILL.md content write guard
const skillRoute = '/api/skills/content';
const skillBody = (name: string, content: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ name, content, ...extra });
const testSkillDir = `/home/u/.hermes/profiles/${TEST_PROFILE}/skills/mlops/axolotl`;
const testSkillWinDir = `C:\\Users\\u\\.hermes\\profiles\\${TEST_PROFILE}\\skills\\mlops\\axolotl`;
for (const [path, body] of [
  [`${skillRoute}?profile=${TEST_PROFILE}`, skillBody('demo-notes', '---\nname: demo-notes\ndescription: x\n---\n\n# body')],
  [`${skillRoute}?profile=${TEST_PROFILE}`, skillBody('demo-notes', '')],
  [`${skillRoute}?profile=${TEST_PROFILE}`, skillBody('mlops/axolotl', '# 全文')],
  [`${skillRoute}?profile=${TEST_PROFILE}`, skillBody('demo-notes', 'x', { profile: TEST_PROFILE })],
  [skillRoute, skillBody('demo-notes', 'x', { profile: TEST_PROFILE })],
] as const) {
  assert.equal(isTestHttpWrite(path, 'PUT', body), true, `${path} ${body}`);
  assert.equal(isTestHttpWrite(path, 'put', body), true, `${path} ${body}`);
}
const testRoot = `/home/u/.hermes/profiles/${TEST_PROFILE}`;
for (const [path, body, root] of [
  [`${skillRoute}?profile=${TEST_PROFILE}`, skillBody('mlops/axolotl', 'x', { path: testSkillDir }), testRoot],
  [skillRoute, skillBody('mlops/axolotl', 'x', { profile: TEST_PROFILE, path: testSkillDir }), testRoot],
  [`${skillRoute}?profile=${TEST_PROFILE}`, skillBody('mlops/axolotl', 'x', { path: testSkillWinDir }), `C:\\Users\\u\\.hermes\\profiles\\${TEST_PROFILE}`],
] as const) {
  assert.equal(isTestHttpWrite(path, 'PUT', body, root), true);
  assert.equal(isTestHttpWrite(path, 'PUT', body), false, 'no trusted profile root');
}
{
  const rejected: [string, string, unknown?][] = [
    // target profile: query and body must both name the test profile
    [`${skillRoute}?profile=default`, 'PUT', skillBody('demo-notes', 'x')],
    [`${skillRoute}?profile=research-bot`, 'PUT', skillBody('demo-notes', 'x')],
    [skillRoute, 'PUT', skillBody('demo-notes', 'x')],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('demo-notes', 'x', { profile: 'default' })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('demo-notes', 'x', { profile: '' })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('demo-notes', 'x', { profile: null })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('demo-notes', 'x', { profile: 1 })],
    [`${skillRoute}?profile=default`, 'PUT', skillBody('demo-notes', 'x', { profile: TEST_PROFILE })],
    [`${skillRoute}?`, 'PUT', skillBody('demo-notes', 'x')],
    // query extras / shape
    [`${skillRoute}?profile=${TEST_PROFILE}&name=demo-notes`, 'PUT', skillBody('demo-notes', 'x')],
    [`${skillRoute}?x=1&profile=${TEST_PROFILE}`, 'PUT', skillBody('demo-notes', 'x')],
    [`${skillRoute}?profile=${TEST_PROFILE}&x=1`, 'PUT', skillBody('demo-notes', 'x')],
    [`${skillRoute}?profile=${TEST_PROFILE}&profile=${TEST_PROFILE}`, 'PUT', skillBody('demo-notes', 'x')],
    [`${skillRoute}?profile=${TEST_PROFILE}&profile=default`, 'PUT', skillBody('demo-notes', 'x')],
    [`${skillRoute}?profile=${TEST_PROFILE}?x=1`, 'PUT', skillBody('demo-notes', 'x')],
    [`${skillRoute}?profile=${TEST_PROFILE}#x`, 'PUT', skillBody('demo-notes', 'x')],
    [`${skillRoute}#x?profile=${TEST_PROFILE}`, 'PUT', skillBody('demo-notes', 'x')],
    // path shape (raw path, no normalization)
    [`${skillRoute}/?profile=${TEST_PROFILE}`, 'PUT', skillBody('demo-notes', 'x')],
    [`${skillRoute}/../content?profile=${TEST_PROFILE}`, 'PUT', skillBody('demo-notes', 'x')],
    [`/api/skills//content?profile=${TEST_PROFILE}`, 'PUT', skillBody('demo-notes', 'x')],
    [`//api/skills/content?profile=${TEST_PROFILE}`, 'PUT', skillBody('demo-notes', 'x')],
    [`/api/skills/%63ontent?profile=${TEST_PROFILE}`, 'PUT', skillBody('demo-notes', 'x')],
    [`/api/skills/content%2f?profile=${TEST_PROFILE}`, 'PUT', skillBody('demo-notes', 'x')],
    [`/api/skills/content?profile=hermate%2dtest`, 'PUT', skillBody('demo-notes', 'x')],
    // methods
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'POST', skillBody('demo-notes', 'x')],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'GET', skillBody('demo-notes', 'x')],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'DELETE', undefined],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PATCH', skillBody('demo-notes', 'x')],
    // body shape: name + content strings, optional profile = TEST_PROFILE only
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ name: 'demo-notes' })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ content: 'x' })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ name: 'demo-notes', content: 'x', extra: true })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('demo-notes', 'x', { profile: TEST_PROFILE, extra: true })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ name: 1, content: 'x' })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ name: 'demo-notes', content: 1 })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ name: 'demo-notes', content: null })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ name: 'demo-notes', content: ['x'] })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ name: 'demo-notes', content: {} })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({})],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify([])],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify('x')],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify(null)],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', 'not json'],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', ''],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', undefined],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', { name: 'demo-notes', content: 'x' }],
    // path: only an absolute child under the selected test profile's skills tree
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('x', 'x', { path: `/tmp/profiles/${TEST_PROFILE}/skills/x` })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('x', 'x', { path: `${testRoot}\\skills\\x` })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: '/home/u/.hermes/skills/mlops/axolotl' })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: '/home/u/.hermes/profiles/default/skills/mlops/axolotl' })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: `/home/u/.hermes/profiles/${TEST_PROFILE}2/skills/mlops/axolotl` })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: '/tmp/evil' })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: `/home/u/.hermes/profiles/${TEST_PROFILE}/skills/../default/skills/x` })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: `/home/u/.hermes/profiles/${TEST_PROFILE}/skills/a/../../b` })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: `/profiles/${TEST_PROFILE}/skills/x` })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: `profiles/${TEST_PROFILE}/skills/x` })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: `/home/u/.hermes/profiles/${TEST_PROFILE}/skills/x/` })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: `/home/u/.hermes/profiles/${TEST_PROFILE}/skills//x` })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: `/home/u/.hermes/profiles/${TEST_PROFILE}/skills` })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: `/home/u/.hermes/profiles/${TEST_PROFILE}/skills/./x` })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: null })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: 1 })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: '' })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: {} })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: [`/home/u/.hermes/profiles/${TEST_PROFILE}/skills/x`] })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: testSkillDir, extra: true })],
    [`${skillRoute}?profile=${TEST_PROFILE}`, 'PUT', skillBody('mlops/axolotl', 'x', { path: testSkillDir, profile: 'default' })],
    [`${skillRoute}?profile=default`, 'PUT', skillBody('mlops/axolotl', 'x', { path: `/home/u/.hermes/profiles/${TEST_PROFILE}/skills/x` })],
    [`${skillRoute}?profile=${TEST_PROFILE}&path=${encodeURIComponent(testSkillDir)}`, 'PUT', skillBody('mlops/axolotl', 'x')],
  ];
  for (const [path, method, body] of rejected) {
    assert.equal(isTestHttpWrite(path, method, body, testRoot), false, `${method} ${path} ${String(body)}`);
  }
}
// existing routes keep their own rules
assert.equal(isTestHttpWrite(`/api/config?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ config: {} })), true);
assert.equal(isTestHttpWrite(`/api/cron/jobs/abc123?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ updates: {} })), true);
assert.equal(isTestHttpWrite(`/api/plugins/hermes-mobile-app-connector/pair?profile=${TEST_PROFILE}`, 'POST'), true);
assert.equal(isTestHttpWrite(`/api/profiles/${TEST_PROFILE}/soul?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ content: 'x' })), false);

// ---------------------------------------------------------------- demo backend: GET -> PUT -> GET
{
  const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
  await client.startDemo(new DemoBackend());
  assert.equal(client.getSnapshot().demo, true);
  assert.equal(client.getSnapshot().devAttach, false);

  for (const [name, text] of Object.entries(souls)) {
    const doc = await fetchSoul(client, name);
    assert.deepEqual(doc, { content: text, exists: true }, name);
    const lines = text.split('\n').length;
    assert(lines >= 15 && lines <= 40, `${name} has ${lines} lines`);
    assert.match(text, /^# /m, name);
    assert.match(text, /^- /m, name);
    assert.match(text, /\*\*.+\*\*/, name);
  }
  assert.equal((await client.readRpc<{ soul?: string }>('profiles.describe', { name: 'research-bot' })).soul, souls['research-bot']);

  const next = '# 更新した SOUL\n\n- 新しい方針\n- 朝のたよりを短く';
  await saveSoul(client, 'research-bot', next);
  assert.deepEqual(await fetchSoul(client, 'research-bot'), { content: next, exists: true });
  assert.equal((await client.readRpc<{ soul?: string }>('profiles.describe', { name: 'research-bot' })).soul, next);
  assert.equal((await fetchSoul(client, 'default')).content, souls.default, 'other profiles are untouched');

  await saveSoul(client, 'daily-helper', '');
  assert.deepEqual(await fetchSoul(client, 'daily-helper'), { content: '', exists: true }, 'saved empty file still exists');

  await assert.rejects(fetchSoul(client, 'missing-bot'), SoulUnavailable);
  await assert.rejects(saveSoul(client, 'missing-bot', '# x'), SoulUnavailable);

  await client.writeRpc('profiles.configure', { name: 'default', soul: '# 設定経由' });
  assert.deepEqual(await fetchSoul(client, 'default'), { content: '# 設定経由', exists: true });

  client.stopDemo();

  const backend = new DemoBackend();
  const rawGet = backend.http(soulPath('default'));
  assert.equal(rawGet.status, 200);
  assert.deepEqual(await rawGet.json(), { content: souls.default, exists: true });
  const badBody = (body?: string) => () => backend.http(soulPath('default'), { method: 'PUT', body });
  assert.throws(badBody('not json'), (e: unknown) => (e as { status?: number }).status === 400);
  assert.throws(badBody(JSON.stringify({ content: 3 })), (e: unknown) => (e as { status?: number }).status === 400);
  assert.throws(badBody(JSON.stringify({ profile: 'default' })), (e: unknown) => (e as { status?: number }).status === 400);
  assert.throws(badBody(undefined), (e: unknown) => (e as { status?: number }).status === 400);
  assert.throws(() => backend.http(soulPath('missing-bot')), (e: unknown) => (e as { status?: number }).status === 404);
  assert.throws(() => backend.http(soulPath('missing-bot'), { method: 'PUT', body: JSON.stringify({ content: '' }) }),
    (e: unknown) => (e as { status?: number }).status === 404);
  assert.throws(() => backend.http(soulPath('default'), { method: 'POST' }),
    (e: unknown) => (e as { status?: number }).status === 405);
  const rawPut = backend.http(soulPath('default'), { method: 'PUT', body: JSON.stringify({ content: '# 直接更新' }) });
  assert.deepEqual(await rawPut.json(), { ok: true });
  assert.deepEqual(await (backend.http(soulPath('default'))).json(), { content: '# 直接更新', exists: true });
}

console.log('soul api: paths, validation, errors, guard and demo round trip OK');
