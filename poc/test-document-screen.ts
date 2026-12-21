// bun poc/test-document-screen.ts — pure decisions of the shared document screen and SOUL.md load/save mapping.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDocumentDirty, isDocumentEmpty, resolveBack, saveFailureText } from '../src/features/documents/document-logic';
import { DocumentSaveError, MAX_SAVE_FAILURE_CHARS, SAVE_FAILED_TEXT, splitFrontmatter } from '../src/features/documents/document-logic';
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

// ---------------------------------------------------------------- demo backend: unknown profiles and saved empties
{
  const { DemoBackend } = await import('../src/hermes/demo/backend');
  const { soulPath } = await import('../src/hermes/bots/soul-api');
  const backend = new DemoBackend();

  // only profiles that do not exist are 404
  assert.throws(() => backend.http(soulPath('ghost-bot')), (e: unknown) => (e as { status?: number }).status === 404);
  assert.throws(() => backend.http(soulPath('ghost-bot'), { method: 'PUT', body: JSON.stringify({ content: '' }) }),
    (e: unknown) => (e as { status?: number }).status === 404);

  // a demo Agent saved empty still exists (the screen shows its empty state), and describe sees the same text
  assert.deepEqual(await backend.http(soulPath('default'), { method: 'PUT', body: JSON.stringify({ content: '' }) }).json(), { ok: true });
  assert.deepEqual(await backend.http(soulPath('default')).json(), { content: '', exists: true });
  assert.equal((backend.rpc('profiles.describe', { name: 'default' }) as { soul?: string }).soul, '');
}

// ---------------------------------------------------------------- save failure text for the editor
assert.equal(SAVE_FAILED_TEXT, '保存できませんでした');
for (const error of [
  Error('Network request failed'),
  Object.assign(Error('Gateway HTTP 500'), { status: 500 }),
  'not an error',
  new DocumentSaveError(''),
  new DocumentSaveError('   \n '),
]) {
  assert.equal(saveFailureText(error), SAVE_FAILED_TEXT, String(error));
}
{
  const message = 'frontmatter の終わりの --- がありません。\nSKILL.md frontmatter is not closed.';
  assert.equal(saveFailureText(new DocumentSaveError(message)), message);
  assert.equal(saveFailureText(new DocumentSaveError(`  ${message}  `)), message);
}
// a long server error is clipped with an ellipsis so it cannot push the editor away
{
  const long = 'あ'.repeat(MAX_SAVE_FAILURE_CHARS * 2);
  const shown = saveFailureText(new DocumentSaveError(long));
  assert.equal(shown.length, MAX_SAVE_FAILURE_CHARS);
  assert(shown.endsWith('…'));
  assert(shown.slice(0, -1) === long.slice(0, MAX_SAVE_FAILURE_CHARS - 1));
  const exact = 'x'.repeat(MAX_SAVE_FAILURE_CHARS);
  assert.equal(saveFailureText(new DocumentSaveError(exact)), exact, 'a message at the limit stays verbatim');
}

// ---------------------------------------------------------------- SKILL.md frontmatter (view only)
{
  const view = splitFrontmatter('---\nname: a\ndescription: b\n---\n\n# Body\n');
  assert.deepEqual(view, {
    fields: [
      { key: 'name', label: '名前', value: 'a', nested: false },
      { key: 'description', label: '説明', value: 'b', nested: false },
    ],
    raw: 'name: a\ndescription: b',
    body: '\n# Body\n',
  });
}
assert.equal(splitFrontmatter('---\r\nname: a\r\n---\r\nBody')?.body, 'Body', 'CRLF frontmatter');
{
  // the shape of Hermes' bundled skills: quoted/flow values, a nested metadata map, a list and folded/literal scalars
  const view = splitFrontmatter([
    '---',
    'name: linux-health-snapshot',
    'description: "Use when: checking \\"health\\""  ',
    'version: 1.0.0 # semver',
    "author: 'Hermes ''Agent'''",
    'platforms: [linux, macos]',
    'tags:',
    '  - a',
    '  - "b"',
    'metadata:',
    '  hermes:',
    '    tags: [linux, diagnostics]',
    '',
    'summary: >',
    '  first line',
    '  same paragraph',
    '',
    '  second',
    'steps: |',
    '  one',
    '  two',
    'note: plain words',
    '  continued',
    '---',
    'Body',
  ].join('\n'))!;
  assert.deepEqual(view.fields!.map((f) => [f.label, f.value, f.nested]), [
    ['名前', 'linux-health-snapshot', false],
    ['説明', 'Use when: checking "health"', false],
    ['バージョン', '1.0.0', false],
    ['作成者', "Hermes 'Agent'", false],
    ['対応環境', 'linux, macos', false],
    ['tags', 'a, b', false],
    ['metadata', 'hermes:\n  tags: [linux, diagnostics]', true],
    ['summary', 'first line same paragraph\nsecond', false],
    ['steps', 'one\ntwo', false],
    ['note', 'plain words continued', false],
  ]);
  assert.equal(view.body, 'Body');
}
// YAML the shallow reader does not follow keeps the raw text for display
for (const yaml of ['- a\n- b', '"quoted key": x', 'name a']) {
  const view = splitFrontmatter(`---\n${yaml}\n---\nBody`)!;
  assert.equal(view.fields, null, yaml);
  assert.equal(view.raw, yaml);
}
assert.equal(splitFrontmatter('---\n# only a comment\n---\nBody')?.fields, null);
for (const text of ['# No frontmatter\n', 'intro\n---\nname: a\n---\n', '---\nname: unclosed\n', '']) {
  assert.equal(splitFrontmatter(text), null, text);
}

// ---------------------------------------------------------------- generic edit footer hook in the shared screen
{
  const screen = readFileSync(new URL('../src/features/documents/DocumentScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /renderEditFooter\?: \(draft: string\) => React\.ReactNode/);
  const input = screen.indexOf('ref={inputRef}');
  const footer = screen.indexOf('renderEditFooter ? renderEditFooter(draft) : null', input);
  const failure = screen.indexOf('saveFailure ? (', input);
  assert(input >= 0 && footer > input, 'edit footer sits directly under the TextInput');
  assert(failure > footer, 'edit footer is above the existing save error');
}

console.log('document screen: empty, dirty, back outcomes, footer hook and SOUL.md load/save mapping OK');
