// bun poc/test-attachments-dictation.ts — Phase 2B (D-ChatRich attachments, D-ChatDictate dictation) on fakes: limits
// and labels, the Hermes v0.23.6 staging flow (image.attach_bytes / file-upload + file.attach / prompt.submit
// attachments), attachments named by stored rows, transcription, and the TEST_PROFILE_ONLY HTTP guard.
import assert from 'node:assert/strict';
import { installFormDataPatch } from '../node_modules/expo/src/winter/FormData';
import { convertFormDataAsync } from '../node_modules/expo/src/winter/fetch/convertFormData';
import * as A from '../src/features/chat/logic/attachments';
import { dayLabel } from '../src/features/chat/logic/history';
import * as D from '../src/features/chat/logic/dictation';
import * as api from '../src/features/chat/logic/api';
import * as T from '../src/features/chat/logic/thread';
import { buildChatItems } from '../src/hermes/bots/canonical-chat';
import { HermesClient, TEST_PROFILE, TEST_PROFILE_ONLY } from '../src/hermes/transport/client';
import { GatewaySession } from '../src/hermes/transport/session';
import type { TranscriptMessage } from '../src/hermes/vendor/gateway-contract.generated';

assert.equal(TEST_PROFILE_ONLY, false);
const att = (kind: A.AttachKind, name: string, size: number | null = 10, mime = A.guessMime(name)): A.Attachment =>
  ({ id: name, kind, uri: 'file:///cache/' + name, name, mime, size });

// --- labels and limits ---
assert.equal(A.formatSize(312), '312 B');
assert.equal(A.formatSize(48 * 1024), '48 KB');
assert.equal(A.formatSize(1.25 * 1024 * 1024), '1.3 MB');
assert.equal(A.formatSize(null), '');
assert.equal(A.badgeOf('build.log'), 'LOG');
assert.equal(A.badgeOf('Makefile'), 'FILE');
assert.equal(A.describe(att('file', 'build.log', 48 * 1024)), 'ログ · 48 KB');
assert.equal(A.describe({ kind: 'file', name: 'x.bin', size: null }), 'ファイル');
assert.equal(A.guessMime('a.JPG'), 'image/jpeg');
assert.equal(A.baseName('/home/u/.hermes/profiles/t/cache/images/upload_1.jpg'), 'upload_1.jpg');
{
  const many = Array.from({ length: 12 }, (_, i) => att('image', `p${i}.jpg`));
  const r = A.admit([], many);
  assert.equal(r.items.length, A.MAX_ATTACHMENTS);
  assert.match(r.error!, /10 件まで/);
  const big = A.admit([], [att('file', 'big.zip', A.FILE_MAX_BYTES + 1), att('file', 'ok.txt')]);
  assert.deepEqual(big.items.map((a) => a.name), ['ok.txt']);
  assert.match(big.error!, /big\.zip は大きすぎます（16 MB まで）/);
  assert.equal(A.admit([], [att('image', 'p.jpg', A.FILE_MAX_BYTES + 1)]).error, null); // images may be up to 25 MB
  assert.match(A.admit([], [att('image', 'p.heic')]).error!, /この形式では送れません/);
}

// --- staging on a fake transport ---
type Call = { m: string; p: Record<string, unknown> };
function fakeTransport({ http = true, status = 200 } = {}) {
  const writes: Call[] = [], posts: { path: string; init?: RequestInit }[] = [];
  const t = {
    async writeRpc<R>(m: string, p: Record<string, unknown>): Promise<R> {
      writes.push({ m, p });
      if (m === 'image.attach_bytes') return { attached: true, path: '/h/cache/images/upload_1.jpg', mime: 'image/jpeg' } as R;
      if (m === 'file.attach') return { attached: true, name: String(p.name), ref_text: '@file:attachments/' + String(p.name) } as R;
      if (m === 'prompt.submit') return { status: 'queued', admission_id: 'ad' } as R;
      throw Error('unexpected ' + m);
    },
    async requestHttp(path: string, init?: RequestInit) {
      if (!http) throw Error('No HTTP session');
      posts.push({ path, init });
      if (status !== 200) throw Object.assign(Error(`Gateway HTTP ${status}`), { status });
      return Response.json({ ok: true, path: '/h/uploads/x', size: 48, staged_upload: { install_id: 'i', path: 'uploads/x', profile_home: '/h' } });
    },
  };
  return { t, writes, posts };
}
const io: A.AttachIO = {
  bytes: async (uri) => Buffer.from('bytes of ' + uri),
  base64: async (uri) => Buffer.from('bytes of ' + uri).toString('base64'),
};
{
  // Bun can't parse RN's Flow source. Supply only its storage; Expo installs append and entries.
  const original = globalThis.FormData;
  class NativeFormData { _parts = []; }
  installFormDataPatch(NativeFormData as typeof FormData);
  globalThis.FormData = NativeFormData as typeof FormData;
  try {
    const json = Buffer.from(JSON.stringify({ text: 'あ'.repeat(109_495) + '!' }));
    assert.equal(json.length, 328_497);
    for (const [name, mime, data] of [
      ['会話ログ.json', 'application/json', json],
      ['notes.txt', 'text/plain', Buffer.from('メモ\r\n')],
    ] as const) {
      const file = { ...att('file', name, data.length, mime), uri: 'file:///cache/random-id' };
      const { t } = fakeTransport();
      const post = t.requestHttp;
      let multipart: Uint8Array | undefined;
      t.requestHttp = async (path, init) => {
        assert(init?.body instanceof FormData);
        multipart = (await convertFormDataAsync(init.body, 'test-boundary')).body;
        return post(path, init);
      };
      const staged = await A.stageAttachments(t, TEST_PROFILE, 'sess', [file], {
        ...io, bytes: async (uri) => { assert.equal(uri, file.uri); return data; },
      });
      assert(multipart);
      assert.deepEqual(Buffer.from(multipart), Buffer.concat([
        Buffer.from(`--test-boundary\r\ncontent-disposition: form-data; name="file"; filename="${encodeURIComponent(name)}"\r\ncontent-type: ${mime}\r\n\r\n`),
        data, Buffer.from('\r\n--test-boundary--\r\n'),
      ]));
      assert.equal(A.promptText('', staged), `@file:attachments/${name}`);
      assert.equal(A.promptText('要約して', staged), `@file:attachments/${name}\n\n要約して`);
    }
  } finally {
    globalThis.FormData = original;
  }
}
{
  const { t, writes, posts } = fakeTransport();
  const staged = await A.stageAttachments(t, TEST_PROFILE, 'sess', [att('image', 'p.jpg'), att('file', 'build.log')], io);
  assert.deepEqual(staged, { attachments: [{ path: '/h/cache/images/upload_1.jpg', mime: 'image/jpeg' }], refs: ['@file:attachments/build.log'] });
  assert.deepEqual(writes[0], { m: 'image.attach_bytes', p: { session_id: 'sess', profile: TEST_PROFILE,
    content_base64: Buffer.from('bytes of file:///cache/p.jpg').toString('base64'), filename: 'p.jpg' } });
  assert.equal(posts[0].path, `/api/chat/file-upload?profile=${TEST_PROFILE}`);
  assert.equal(posts[0].init?.method, 'POST');
  assert(posts[0].init?.body instanceof FormData && posts[0].init.signal);
  // the upload receipt alone names the source: no path / data_url beside it
  assert.deepEqual(writes[1], { m: 'file.attach', p: { session_id: 'sess', profile: TEST_PROFILE, name: 'build.log',
    staged_upload: { install_id: 'i', path: 'uploads/x', profile_home: '/h' } } });
  assert.equal(A.promptText('直して', staged), '@file:attachments/build.log\n\n直して');
  assert.equal(A.promptText('', { attachments: staged.attachments, refs: [] }), A.IMAGE_ONLY_TEXT);
  assert.equal(A.promptText(' hi ', { attachments: [], refs: [] }), 'hi');

  // prompt.submit carries the staged images; a text-only prompt carries no attachments key
  await api.submitPrompt(t as unknown as api.ChatTransport, 'sess', 'look', 'sub1', staged.attachments);
  await api.submitPrompt(t as unknown as api.ChatTransport, 'sess', 'plain', 'sub2');
  const submits = writes.filter((w) => w.m === 'prompt.submit');
  assert.deepEqual(submits[0].p, { session_id: 'sess', submission_id: 'sub1', text: 'look', attachments: staged.attachments, profile: 'default' });
  assert(!('attachments' in submits[1].p));
}
{
  // dev-attach: no HTTP session, so the bytes ride on file.attach as a data URL
  const { t, writes } = fakeTransport({ http: false });
  const staged = await A.stageAttachments(t, TEST_PROFILE, 'sess', [att('file', 'a.txt', 3, 'text/plain')], io);
  assert.equal(staged.refs[0], '@file:attachments/a.txt');
  assert.equal(writes[0].p.data_url, 'data:text/plain;base64,' + Buffer.from('bytes of file:///cache/a.txt').toString('base64'));
  assert(!('staged_upload' in writes[0].p));
}
{
  const { t } = fakeTransport({ status: 413 });
  await assert.rejects(A.stageAttachments(t, TEST_PROFILE, 's', [att('file', 'huge.zip')], io), /huge\.zip は大きすぎてサーバーが受け付けませんでした/);
  const { t: t2 } = fakeTransport({ status: 500 });
  await assert.rejects(A.stageAttachments(t2, TEST_PROFILE, 's', [att('file', 'x.txt')], io), /^Error: x\.txt を送れませんでした$/);
}

// --- attachments named by stored rows ---
{
  const v = A.splitAttachments('@file:attachments/build.log\n@file:`attachments/my notes.txt`\n\nビルドが落ちる。');
  assert.equal(v.text, 'ビルドが落ちる。');
  assert.deepEqual(v.attachments.map((a) => [a.kind, a.name]), [['file', 'build.log'], ['file', 'my notes.txt']]);
  const img = A.splitAttachments(`${A.IMAGE_ONLY_TEXT}\n\n@image:/h/cache/images/upload_1.jpg`);
  assert.equal(img.text, '');
  assert.deepEqual(img.attachments.map((a) => [a.kind, a.name, a.mime]), [['image', 'upload_1.jpg', 'image/jpeg']]);
  const hint = A.splitAttachments('この警告は？\n\n[Image attached at: /h/cache/images/u.png]\ndata:image/png;base64,iVBORw0K');
  assert.equal(hint.text, 'この警告は？');
  assert.equal(hint.attachments.length, 1);
  assert.equal(hint.attachments[0].uri, 'data:image/png;base64,iVBORw0K');
  assert.equal(A.splitAttachments('[image]\nどう？').attachments[0].kind, 'image');
  // an image-only post read without bytes: its hint and its [image] part are one image
  const only = A.splitAttachments(`${A.IMAGE_ONLY_TEXT}\n\n[Image attached at: /h/a.jpg]\n[image]`);
  assert.deepEqual([only.text, only.attachments.map((a) => a.name)], ['', ['a.jpg']]);
  // several hints, then their URLs in the same order
  const two = A.splitAttachments('x\n\n[Image attached at: /h/1.jpg]\n[Image attached at: /h/2.jpg]\ndata:image/jpeg;base64,AA==\ndata:image/jpeg;base64,BB==');
  assert.deepEqual(two.attachments.map((a) => [a.name, a.uri]), [['1.jpg', 'data:image/jpeg;base64,AA=='], ['2.jpg', 'data:image/jpeg;base64,BB==']]);
  const plain = 'mention @file:x inline stays text';
  assert.deepEqual(A.splitAttachments(plain), { text: plain, attachments: [] });
}
{
  // D-Chat: transcript rows and local sends keep their attachments on the user item
  let st = T.threadReducer(T.initialThread, { type: 'snapshot', snapshot: { session_id: 's' } });
  st = T.threadReducer(st, { type: 'transcriptPage', replace: true, page: { rows: [
    { role: 'user', text: '@file:attachments/build.log\n\n直して', row_id: 1 },
    { role: 'assistant', text: 'ok', row_id: 2 },
  ], next_cursor: null } as never });
  const u = st.items[0];
  assert(u.type === 'user' && u.text === '直して' && u.attachments?.[0].name === 'build.log');
  const local = [att('image', 'p.jpg')];
  st = T.threadReducer(st, { type: 'submitLocal', id: 'n', text: '', attachments: local });
  const n = st.items.at(-1)!;
  assert(n.type === 'user' && n.status === 'sending' && n.attachments === local);
  // D-BotChat: the canonical transcript's user row too
  const items = buildChatItems([{ role: 'user', text: 'これ\n@image:/h/cache/images/a.jpg', row_id: 7 } as TranscriptMessage], new Date());
  const b = items.find((i) => i.kind === 'user');
  assert(b?.kind === 'user' && b.text === 'これ' && b.attachments?.[0].kind === 'image');
}
{
  // Home → Chat handoff goes only with the same first words, once
  const list = [att('file', 'h.txt')];
  A.setHandoff('hi', list);
  assert.deepEqual(A.takeHandoff(undefined), []);
  A.setHandoff('hi', list);
  assert.equal(A.takeHandoff('hi'), list);
  assert.deepEqual(A.takeHandoff('hi'), []);
}

// Local midnight, across month/year boundaries (the elapsed hours need not divide by 24).
const today = new Date(2026, 0, 2, 0, 5);
for (const [date, label] of [[2, '今日'], [1, '昨日'], [-2, '月曜'], [-29, '12/2']] as const) {
  assert.equal(dayLabel(+new Date(2026, 0, date, 23), today), label);
}
assert.equal(dayLabel(0), '');

// --- dictation ---
assert.equal(D.audioDataUrl('QUJD'), 'data:audio/mp4;base64,QUJD');
assert.equal(D.insertTranscript('', ' 出張の持ち物 '), '出張の持ち物');
assert.equal(D.insertTranscript('メモ:', '牛乳'), 'メモ: 牛乳');
assert.equal(D.insertTranscript('メモ\n', '牛乳'), 'メモ\n牛乳');
assert.equal(D.elapsedLabel(4200), '0:04');
assert.equal(D.elapsedLabel(65_000), '1:05');
assert.equal(D.levelOf(undefined), 0);
assert.equal(D.levelOf(-160), 0);
assert.equal(D.levelOf(0), 1);
{
  const seen: { path: string; init?: RequestInit }[] = [];
  const answer = (body: unknown, status = 200) => ({
    async requestHttp(path: string, init?: RequestInit) {
      seen.push({ path, init });
      if (status !== 200) throw Object.assign(Error(`Gateway HTTP ${status}`), { status });
      return Response.json(body);
    },
  });
  assert.equal(await D.transcribe(answer({ ok: true, transcript: ' 出張の持ち物リスト ' }), TEST_PROFILE, 'QUJD'), '出張の持ち物リスト');
  assert.equal(seen[0].path, `/api/audio/transcribe?profile=${TEST_PROFILE}`);
  assert.equal(seen[0].init?.method, 'POST');
  assert.equal(new Headers(seen[0].init?.headers).get('content-type'), 'application/json');
  assert.deepEqual(JSON.parse(String(seen[0].init?.body)), { data_url: 'data:audio/mp4;base64,QUJD', mime_type: 'audio/mp4' });
  await assert.rejects(D.transcribe(answer({ ok: true, transcript: '' }), TEST_PROFILE, 'QUJD'), { message: D.NOTHING_HEARD });
  await assert.rejects(D.transcribe(answer({}), TEST_PROFILE, ''), { message: D.NOTHING_HEARD });
  await assert.rejects(D.transcribe(answer({}, 400), TEST_PROFILE, 'QUJD'), /音声認識の設定/);
  const unavailable = { ...answer({}, 400), writeRpc: async <R>(method: string, params?: Record<string, unknown>) => {
    assert.equal(method, 'voice.toggle');
    assert.deepEqual(params, { profile: TEST_PROFILE, action: 'status' });
    return { stt_available: false } as R;
  } };
  await assert.rejects(D.transcribe(unavailable, TEST_PROFILE, 'QUJD'), { message: D.STT_UNAVAILABLE });
  assert.equal(D.dictationError({ status: 400 }, false), D.STT_UNAVAILABLE);
  assert.notEqual(D.dictationError({ status: 400 }, true), D.STT_UNAVAILABLE);
  await assert.rejects(D.transcribe(answer({}, 413), TEST_PROFILE, 'QUJD'), /録音が長すぎます/);
  const noHttp = { requestHttp: async () => { throw Error('No HTTP session'); } };
  await assert.rejects(D.transcribe(noHttp, TEST_PROFILE, 'QUJD'), { message: D.NEED_SIGN_IN });
}

// --- the HTTP guard under testProfileOnly: true vs unlocked production mode ---
{
  const sent: string[] = [];
  const gatewayFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    sent.push(`${init?.method} ${url.pathname}${url.search}`);
    if (url.pathname === '/api/chat/file-upload') {
      assert(init?.body instanceof FormData);
      return Response.json({ ok: true, path: '/h/uploads/x', size: 3, staged_upload: { install_id: 'i', path: 'uploads/x', profile_home: '/h' } });
    }
    if (url.pathname === '/api/audio/transcribe') return Response.json({ ok: true, transcript: 'はい' });
    return Response.json({ detail: 'Not Found' }, { status: 404 });
  }) as typeof fetch;
  const guarded = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} }, fetchImpl: gatewayFetch, testProfileOnly: true });
  Object.assign(guarded as object, { session: new GatewaySession('https://gw.example.test', { fetchImpl: gatewayFetch }) });
  const writes: Call[] = [];
  const t = { requestHttp: guarded.requestHttp.bind(guarded), writeRpc: async <R>(m: string, p: Record<string, unknown>) => {
    writes.push({ m, p });
    return { ref_text: '@file:attachments/n.txt' } as R;
  } };
  await A.stageAttachments(t, TEST_PROFILE, 's', [att('file', 'n.txt')], io);
  assert.equal(await D.transcribe(guarded, TEST_PROFILE, 'QUJD'), 'はい');
  assert.deepEqual(sent, [`POST /api/chat/file-upload?profile=${TEST_PROFILE}`, `POST /api/audio/transcribe?profile=${TEST_PROFILE}`]);
  await assert.rejects(A.stageAttachments(t, 'default', 's', [att('file', 'n.txt')], io), /Test authority required/);
  await assert.rejects(D.transcribe(guarded, 'default', 'QUJD'), /テスト用のプロファイル以外では使えません/);
  assert.equal(sent.length, 2); // nothing refused reached the gateway
  assert.equal(writes.length, 1);
  // and the socket side: the guarded client refuses an attach RPC until the test authority is connected
  await assert.rejects(A.stageAttachments(guarded, TEST_PROFILE, 's', [att('image', 'p.jpg')], io), /Test authority required/);
  // production client (default TEST_PROFILE_ONLY === false) allows default profile uploads & dictation
  const prod = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} }, fetchImpl: gatewayFetch });
  Object.assign(prod as object, { session: new GatewaySession('https://gw.example.test', { fetchImpl: gatewayFetch }) });
  const pt = { requestHttp: prod.requestHttp.bind(prod), writeRpc: t.writeRpc };
  await A.stageAttachments(pt, 'default', 's', [att('file', 'n.txt')], io);
  assert.equal(await D.transcribe(prod, 'default', 'QUJD'), 'はい');
  assert.deepEqual(sent.slice(2), ['POST /api/chat/file-upload?profile=default', 'POST /api/audio/transcribe?profile=default']);
}
console.log('attachments + dictation: ok');
