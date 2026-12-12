// Run: bun poc/test-artifacts-download.ts (no device or live gateway required).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseMediaRefs, safeName, saveOnly, type GatewayFileRef, type GroupAttachmentRef } from '../src/hermes/artifacts/refs';
import { ArtifactError, ARTIFACT_MAX_BYTES, fetchGatewayFile, fetchGroupAttachment } from '../src/hermes/artifacts/download';
import { timeline } from '../src/hermes/groups/group-format';
import { HermesClient } from '../src/hermes/transport/client';
import { JsonRpcGatewayError } from '../src/hermes/vendor/json-rpc-channel';
import { GatewaySession } from '../src/hermes/transport/session';

const parse = (text: string, complete = true) => parseMediaRefs(text, { complete });
const invalid = 'MEDIA: nothing\nMEDIA: /tmp/hack.exe\n/tmp/a.pdf\nMEDIA: https://host/test.png\nMEDIA: /tmp/file.jpg?key=1\nNOTMEDIA: foo.txt';
assert.deepEqual(parse(invalid), { text: invalid, refs: [] });
const parsed = parse('資料\nMEDIA: "/tmp/a b.jpg"。\n`MEDIA:/tmp/a b.jpg`\nMEDIA: `files/a.pdf`\nMEDIA:\'x y.txt\'\nMEDIA: /tmp/a b.jpg.\n完了');
assert.equal(parsed.text, '資料\n完了');
assert.deepEqual(parsed.refs.map(r => r.path), ['/tmp/a b.jpg', 'files/a.pdf', 'x y.txt']);
assert.equal(parse('open MEDIA:/tmp/a.pdf.').refs[0].path, '/tmp/a.pdf');
assert.deepEqual(parse('MEDIA:a.pdf\nMEDIA:b.jpg', false).refs.map(r => r.path), ['a.pdf']);
assert.equal(parse('MEDIA:b.jpg', false).text, 'MEDIA:b.jpg');
for (const text of ['**MEDIA:/a.pdf**', '_MEDIA:/a.pdf_']) {
  assert.equal(parse(text).refs[0].path, '/a.pdf');
  assert.equal(parse(text).text, '');
}
assert.equal(parse('MEDIA:/tmp/report.pdf_ (1).pdf').refs[0].path, '/tmp/report.pdf_ (1).pdf');
for (const text of ['MEDIA:/tmp/report.pdf_', 'MEDIA:/tmp/report.pdf*', '**MEDIA:/a.pdf*', '_MEDIA:/a.pdf__']) {
  assert.deepEqual(parse(text), { text, refs: [] });
}
assert.equal(parse('MEDIA:/tmp/final.pdf_v2.pdf').refs[0].path, '/tmp/final.pdf_v2.pdf');
assert.deepEqual(parse('MEDIA:/tmp/final.pdf_bak.exe').refs, []);
for (const char of ['あ', '😀']) {
  const name = safeName(char.repeat(90) + '.pdf');
  assert(Buffer.byteLength(name) <= 200 && name.endsWith('.pdf'));
  assert.equal(Buffer.from(name).toString(), name);
}
assert.equal(safeName(' .../a:*?"<>|\\\x00  b    c.pdf '), 'a b c.pdf');
assert.equal(safeName('...'), 'file');
assert.equal(safeName('a'.repeat(150) + '.docx'), 'a'.repeat(115) + '.docx');
assert(saveOnly({ name: 'setup.APK', mime: 'application/octet-stream' }));
assert(saveOnly({ name: 'setup.jpg', mime: 'application/vnd.android.package-archive' }));

const seen: string[] = [];
let respond: (signal: AbortSignal) => Response | Promise<Response> = () => new Response('abc', { headers: { 'Content-Type': 'application/pdf' } });
let requestSignal: AbortSignal;
const fetchImpl: typeof fetch = async (input, init) => {
  seen.push(String(input));
  assert.equal(init?.redirect, 'error');
  assert.equal(new Headers(init?.headers).get('Cookie'), 'session=mock');
  assert(init?.signal);
  requestSignal = init.signal;
  return respond(init.signal);
};
const origin = 'https://gw.example.test';
const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} }, fetchImpl, testProfileOnly: true });
const connect = () => Object.assign(client as object, { session: new GatewaySession(origin, { fetchImpl, cookies: { session: 'mock' } }) });
const gateway = (path: string): GatewayFileRef => ({ ...parse(`MEDIA:"${path}"`).refs[0], profile: 'bot +', sessionId: 's?1' });
const pdf = gateway('/出 力/a&b.pdf'), image = gateway('/tmp/a b.jpg');
const error = (code: ArtifactError['code']) => (e: unknown) => e instanceof ArtifactError && e.code === code;
await assert.rejects(fetchGatewayFile(client, pdf), error('no-http'));
connect();
await assert.rejects(fetchGatewayFile({ requestHttp: client.requestHttp.bind(client),
  getSnapshot: () => ({ ...client.getSnapshot(), devAttach: true }) }, image), error('no-http'));
await assert.rejects(fetchGatewayFile(client, { ...image, sessionId: '' }), error('bad-response'));
assert.equal(seen.length, 0);
assert.equal((await fetchGatewayFile(client, pdf)).size, 3);
assert.equal(seen[0], origin + '/api/fs/download?path=%2F%E5%87%BA%20%E5%8A%9B%2Fa%26b.pdf&profile=bot%20%2B&session_id=s%3F1');
respond = () => Response.json({ data_url: 'data:image/jpeg;base64,YWJj' });
const media = origin + '/api/media?path=%2Ftmp%2Fa%20b.jpg';
assert.deepEqual(await fetchGatewayFile(client, image), { name: 'a b.jpg', mime: 'image/jpeg', size: 3, saveOnly: false, bytes: new Uint8Array([97,98,99]) });
assert.equal(seen[1], media);
for (const status of [403, 415]) {
  respond = () => seen.at(-1) === media ? new Response(null, { status }) : new Response(new Uint8Array(3));
  assert.equal((await fetchGatewayFile(client, image)).size, 3);
  assert.deepEqual(seen.slice(-2), [media, origin + '/api/fs/download?path=%2Ftmp%2Fa%20b.jpg&profile=bot%20%2B&session_id=s%3F1']);
}
respond = () => Response.json({ data_url: 'data:text/html;base64,YWJj' });
await assert.rejects(fetchGatewayFile(client, image), error('bad-response'));
for (const mime of ['image/svg+xml', 'image/png']) {
  respond = () => Response.json({ data_url: `data:${mime};base64,YWJj` });
  assert.equal((await fetchGatewayFile(client, image)).saveOnly, true);
}
for (const [ref, mime] of [[gateway('app.apk'), 'application/vnd.android.package-archive'], [pdf, 'application/zip'],
  [pdf, 'application/vnd.android.package-archive'], [pdf, 'image/png'], [pdf, 'application/x-executable'], [image, 'image/svg+xml']] as const) {
  respond = () => seen.at(-1) === media ? new Response(null, { status: 403 }) : new Response('abc', { headers: { 'Content-Type': mime } });
  const data = await fetchGatewayFile(client, ref);
  assert.equal(data.size, 3);
  assert.equal(data.saveOnly, true, mime);
}
for (const [ext, mime] of [['wav','audio/x-wav'], ['bmp','image/x-ms-bmp'], ['md','text/x-markdown'], ['yaml','application/x-yaml'],
  ['csv.gz','text/csv'], ['3gp','audio/3gpp'], ['zip','application/x-zip-compressed'], ['m4a','audio/x-m4a'], ['xml','text/xml'], ['pdf','application/octet-stream']]) {
  respond = () => seen.at(-1)?.includes('/api/media?') ? new Response(null, { status: 415 }) : new Response('abc', { headers: { 'Content-Type': mime } });
  const data = await fetchGatewayFile(client, gateway('a.' + ext));
  assert.equal(data.size, 3);
  assert.equal(data.saveOnly, false, mime);
}
for (const [status, code] of [[403,'forbidden'], [404,'not-found'], [409,'busy'], [413,'too-large'], [401,'unauthorized']] as const) {
  respond = () => new Response(null, { status });
  const before = seen.length;
  await assert.rejects(fetchGatewayFile(client, status === 404 ? image : pdf), error(code));
  assert.equal(seen.length, before + 1);
}
connect();
respond = () => new Response('small', { headers: { 'Content-Length': String(ARTIFACT_MAX_BYTES + 1) } });
await assert.rejects(fetchGatewayFile(client, pdf), error('too-large'));
assert(requestSignal!.aborted);
respond = () => new Response(new ReadableStream({ start(stream) {
  stream.enqueue(new Uint8Array(ARTIFACT_MAX_BYTES));
  stream.enqueue(new Uint8Array(1)); // Do not close: must stop immediately, before EOF.
} }));
await assert.rejects(fetchGatewayFile(client, pdf, { timeoutMs: 1000 }), error('too-large'));
assert(requestSignal!.aborted);
const legacy = (size: number) => Object.defineProperty(new Response(new Uint8Array(size)), 'body', { value: undefined });
respond = () => legacy(3);
assert.equal((await fetchGatewayFile(client, pdf)).size, 3);
respond = () => legacy(ARTIFACT_MAX_BYTES + 1);
await assert.rejects(fetchGatewayFile(client, pdf), error('too-large'));
assert(requestSignal!.aborted);
respond = () => new Response(null, { headers: { 'Content-Length': String(ARTIFACT_MAX_BYTES * 2) } });
await assert.rejects(fetchGatewayFile(client, image), error('too-large'));
assert(requestSignal!.aborted);
respond = () => new Response('login', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
await assert.rejects(fetchGatewayFile(client, pdf), error('bad-response'));
assert.equal((await fetchGatewayFile(client, gateway('page.htm'))).mime, 'text/html');
respond = () => { throw Error('offline'); };
await assert.rejects(fetchGatewayFile(client, pdf), error('network'));
respond = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('stopped'))));
const cancel = new AbortController();
const pending = fetchGatewayFile(client, pdf, { signal: cancel.signal });
cancel.abort();
await assert.rejects(pending, error('aborted'));
await assert.rejects(fetchGatewayFile(client, pdf, { timeoutMs: 5 }), error('timeout'));
await assert.rejects(client.requestHttp('/api/files/ticket', { method: 'POST' }), /Test authority required/);
assert(!seen.some(url => url.includes('/api/files/ticket')));

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const group: GroupAttachmentRef = { kind: 'group-attachment', roomId: 'r', eventId: 'e', attachmentId: 'a', profile: 'p', name: 'old', mime: 'text/plain', size: 2 };
const manifest = { attachment_id: 'a', name: 'old', mime: 'text/plain', size: 2, kind: 'file' };
for (const kind of ['message.member', 'message.user']) {
  const event = { room_id: 'r', seq: 1, actor: { id: 'u', kind: 'user' }, kind, event_id: 'e', payload: { attachments: [manifest] }, created_at: 1 };
  assert.deepEqual(timeline([event], [])[0].attachments, [manifest]);
  assert.deepEqual(timeline([{ ...event, event_id: '' }], []), []);
}
const bytes = new Uint8Array([97,98]);
const good = { ...manifest, name: 'new?.pdf', mime: 'application/pdf', event_id: 'e', data_base64: 'YWI=', sha256: sha256(bytes) };
let result = good;
// Stub only the send step, so the real TEST_PROFILE_ONLY readRpc regex and groupsApi routing run.
Object.assign(client as object, { send: async (method: string, params: unknown) => {
  assert.equal(method, 'groups.attachment.download');
  assert.deepEqual(params, { room_id: 'r', event_id: 'e', attachment_id: 'a', profile: 'p' });
  return result;
} });
assert.deepEqual(await fetchGroupAttachment(client, group, { sha256 }), { name: 'new.pdf', mime: good.mime, size: 2, bytes, saveOnly: true });
for (const [name, mime, restricted] of [['old', 'text/plain', false], ['renamed', 'text/plain', true], ['old', 'text/html', true]] as const) {
  result = { ...good, name, mime };
  assert.equal((await fetchGroupAttachment(client, group, { sha256 })).saveOnly, restricted);
}
for (const name of ['app.apk', 'a.jpg']) {
  result = { ...good, name, mime: 'image/png' };
  assert.equal((await fetchGroupAttachment(client, { ...group, name, mime: result.mime }, { sha256 })).saveOnly, true);
}
for (const patch of [{ event_id: 'x' }, { attachment_id: 'x' }, { size: 1 }, { data_base64: 'YQ==' }, { data_base64: '!WI=' },
  { data_base64: 'YWJ=' }, { data_base64: 'YWI' }, { sha256: '0'.repeat(64) }, { sha256: good.sha256.toUpperCase() }]) {
  result = { ...good, ...patch };
  await assert.rejects(fetchGroupAttachment(client, group, { sha256 }), error('integrity'));
}
await assert.rejects(fetchGroupAttachment(client, { ...group, size: 15_000_001 }, { sha256 }), error('too-large'));
for (const [reason, code] of [['permission_denied','forbidden'], ['attachment_not_found','not-found'], ['expired','not-found'], ['refused','unavailable']] as const) {
  Object.assign(client, { send: async () => { throw new JsonRpcGatewayError('refused', { data: { reason } }); } });
  await assert.rejects(fetchGroupAttachment(client, group, { sha256 }), error(code));
}
console.log('artifact downloads: ok');
