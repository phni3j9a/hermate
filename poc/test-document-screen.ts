// bun poc/test-document-screen.ts — pure decisions of the shared document screen and SOUL.md load/save mapping.
import assert from 'node:assert/strict';
import { isDocumentDirty, isDocumentEmpty, resolveBack } from '../src/features/documents/document-logic';
import { loadSoulDocument, saveSoulDocument, SoulUnavailable, type SoulClient } from '../src/hermes/bots/soul-api';

// ---------------------------------------------------------------- empty detection
for (const [doc, expected] of [
  [{ exists: false, text: '' }, true],
  [{ exists: false, text: '既存の本文' }, true],
  [{ exists: true, text: '' }, true],
  [{ exists: true, text: '  \n\t ' }, true],
  [{ exists: true, text: '本文' }, false],
  [{ exists: true, text: ' 本文 ' }, false],
] as const) {
  assert.equal(isDocumentEmpty(doc), expected, JSON.stringify(doc));
}

// ---------------------------------------------------------------- dirty comparison (verbatim, no trim)
assert.equal(isDocumentDirty('本文', '本文'), false);
assert.equal(isDocumentDirty('', ''), false);
assert.equal(isDocumentDirty('本文\n', '本文'), true);
assert.equal(isDocumentDirty('本文 ', '本文'), true);
assert.equal(isDocumentDirty('  本文', '本文'), true);
assert.equal(isDocumentDirty('', '本文'), true);
assert.equal(isDocumentDirty('本文', ''), true);
assert.equal(isDocumentDirty('一行目\n二行目', '一行目\r\n二行目'), true);

// ---------------------------------------------------------------- back behaviour
const back = (p: Partial<Parameters<typeof resolveBack>[0]>) =>
  resolveBack({ editing: false, saving: false, dirty: false, confirming: false, ...p });

assert.equal(back({}), 'leave');
assert.equal(back({ saving: true }), 'leave');
assert.equal(back({ editing: true }), 'close-edit');
assert.equal(back({ editing: true, dirty: true }), 'confirm-discard');
assert.equal(back({ editing: true, saving: true }), 'ignore');
assert.equal(back({ editing: true, dirty: true, saving: true }), 'ignore');
assert.equal(back({ editing: true, dirty: true, confirming: true }), 'ignore');
assert.equal(back({ editing: true, confirming: true }), 'ignore');

// ---------------------------------------------------------------- SOUL.md load/save mapping
function fakeClient(result: () => unknown, opts: { devAttach?: boolean } = {}) {
  const calls: { path: string; init?: RequestInit }[] = [];
  const client: SoulClient = {
    getSnapshot: () => ({ devAttach: !!opts.devAttach }),
    requestJson: async <T>(path: string, init?: RequestInit): Promise<T> => {
      calls.push({ path, init });
      return await result() as T;
    },
  };
  return { client, calls };
}

{
  const { client } = fakeClient(() => ({ content: '# 方針\n\n本文', exists: true }));
  assert.deepEqual(await loadSoulDocument(client, 'default'), { exists: true, text: '# 方針\n\n本文' });
}
{
  const { client } = fakeClient(() => ({ content: '', exists: false }));
  assert.deepEqual(await loadSoulDocument(client, 'default'), { exists: false, text: '' });
}
{
  const { client } = fakeClient(() => ({ content: '', exists: true }));
  assert.deepEqual(await loadSoulDocument(client, 'default'), { exists: true, text: '' });
}
// dev-attach and old gateways (404/405/501) are "unsupported", not a load error
for (const opts of [{ devAttach: true }, { error: Object.assign(Error('HTTP 404'), { status: 404 }) },
  { error: Object.assign(Error('HTTP 405'), { status: 405 }) }, { error: Object.assign(Error('HTTP 501'), { status: 501 }) }]) {
  const { client, calls } = fakeClient(() => {
    if ('error' in opts) throw opts.error;
    throw Error('should not request');
  }, { devAttach: 'devAttach' in opts });
  assert.deepEqual(await loadSoulDocument(client, 'default'), { unsupported: true }, JSON.stringify(opts));
  if ('devAttach' in opts) assert.equal(calls.length, 0);
}
// every other failure stays a rejection
for (const error of [
  Object.assign(Error('HTTP 500'), { status: 500 }),
  Object.assign(Error('HTTP 400'), { status: 400 }),
  Error('Network request failed'),
]) {
  const { client } = fakeClient(() => { throw error; });
  await assert.rejects(loadSoulDocument(client, 'default'), (e: unknown) => e === error);
}
{
  const { client } = fakeClient(() => ({ exists: true }));
  await assert.rejects(loadSoulDocument(client, 'default'), (e: unknown) => e instanceof Error && !(e instanceof SoulUnavailable));
}

// save sends the draft verbatim and returns it as the saved body, even when empty
{
  const { client, calls } = fakeClient(() => ({ ok: true }));
  const text = '# 新しい SOUL\n\n- 末尾の空白もそのまま \n';
  assert.deepEqual(await saveSoulDocument(client, '研究/係 1', text), { exists: true, text });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, `/api/profiles/${encodeURIComponent('研究/係 1')}/soul`);
  assert.equal(calls[0].init?.method, 'PUT');
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { content: text });
}
{
  const { client, calls } = fakeClient(() => ({ ok: true }));
  assert.deepEqual(await saveSoulDocument(client, 'default', ''), { exists: true, text: '' });
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { content: '' });
}
// save failures reject: unsupported and other errors are not silenced
for (const error of [
  new SoulUnavailable(),
  Object.assign(Error('HTTP 500'), { status: 500 }),
  Error('Network request failed'),
  Error('SOUL.md was not saved'),
]) {
  const { client } = fakeClient(() => { throw error; });
  await assert.rejects(saveSoulDocument(client, 'default', '# SOUL'), (e: unknown) => e === error);
}
{
  const { client } = fakeClient(() => { throw Object.assign(Error('HTTP 404'), { status: 404 }); });
  await assert.rejects(saveSoulDocument(client, 'default', '# SOUL'), SoulUnavailable);
}
{
  const { client } = fakeClient(() => ({ ok: false }));
  await assert.rejects(saveSoulDocument(client, 'default', '# SOUL'), (e: unknown) => e instanceof Error && !(e instanceof SoulUnavailable));
}

// ---------------------------------------------------------------- demo backend: created profiles, clone_from and exists
{
  const { DemoBackend } = await import('../src/hermes/demo/backend');
  const { soulPath } = await import('../src/hermes/bots/soul-api');
  const backend = new DemoBackend();

  // an existing profile with no SOUL.md is an empty document, not 404
  backend.rpc('profiles.create', { name: 'bare-bot', description: 'まだ方針のない係' });
  assert.ok(backend.profiles.some((p) => p.name === 'bare-bot'), 'created profile is listed');
  const bare = backend.http(soulPath('bare-bot'));
  assert.equal(bare.status, 200);
  assert.deepEqual(await bare.json(), { content: '', exists: false });

  // only profiles that do not exist are 404
  assert.throws(() => backend.http(soulPath('ghost-bot')), (e: unknown) => (e as { status?: number }).status === 404);
  assert.throws(() => backend.http(soulPath('ghost-bot'), { method: 'PUT', body: JSON.stringify({ content: '' }) }),
    (e: unknown) => (e as { status?: number }).status === 404);

  // once saved (even empty) it exists
  assert.deepEqual(await backend.http(soulPath('bare-bot'), { method: 'PUT', body: JSON.stringify({ content: '' }) }).json(), { ok: true });
  assert.deepEqual(await (backend.http(soulPath('bare-bot'))).json(), { content: '', exists: true });

  // cloning a profile without a SOUL.md keeps it without one
  backend.rpc('profiles.create', { name: 'bare-source' });
  backend.rpc('profiles.create', { name: 'bare-copy', clone_from: 'bare-source' });
  assert.deepEqual(await (backend.http(soulPath('bare-copy'))).json(), { content: '', exists: false });

  // cloning a profile with a SOUL.md inherits its text; an explicit soul wins
  assert.deepEqual(await backend.http(soulPath('bare-source'), { method: 'PUT', body: JSON.stringify({ content: '# 静かな方針' }) }).json(), { ok: true });
  backend.rpc('profiles.create', { name: 'soul-copy', clone_from: 'bare-source' });
  assert.deepEqual(await (backend.http(soulPath('soul-copy'))).json(), { content: '# 静かな方針', exists: true });
  backend.rpc('profiles.create', { name: 'own-copy', clone_from: 'bare-source', soul: '# 独自の方針' });
  assert.deepEqual(await (backend.http(soulPath('own-copy'))).json(), { content: '# 独自の方針', exists: true });

  // describe sees the same soul
  assert.equal(backend.rpc('profiles.describe', { name: 'soul-copy' }).soul, '# 静かな方針');
  // an unknown clone source is refused, not silently created soul-less
  assert.throws(() => backend.rpc('profiles.create', { name: 'bad-copy', clone_from: 'ghost-bot' }));
}

console.log('document screen: empty, dirty, back outcomes and SOUL.md load/save mapping OK');
