// bun poc/test-agent-artifacts.ts — #184 Artifacts hub: extraction/classification (MEDIA,
// fenced code/data, Markdown images/links, bare URLs), safeExternalUrl, dedupe/sort/filter/grouping,
// bounded session+transcript collection (caps, failures, unavailable detection, no-store header)
// and the demo backend round trip.
import assert from 'node:assert/strict';
import {
  ARTIFACT_KINDS, ARTIFACT_KIND_LABELS, ARTIFACTS_OFFLINE_MESSAGE, ARTIFACTS_UNAVAILABLE_MESSAGE,
  artifactFileRef, artifactIdentity, artifactsConnectionKey, artifactsErrorMessage, artifactsOfflineUpdate,
  chatJumpParams, classify, classifyFence, classifyFile, dedupeArtifacts, extractArtifacts, filterArtifacts,
  groupByKind, matchesArtifactQuery, safeExternalUrl, sortArtifacts,
} from '../src/features/artifacts-hub/logic';
import { canonicalIds } from '../src/hermes/bots/roster';
import {
  ArtifactsRequestError, ArtifactsUnavailableError, collectArtifacts, isArtifactsUnavailableError,
  type ArtifactsClient,
} from '../src/features/artifacts-hub/api';
import type { ArtifactItem } from '../src/features/artifacts-hub/types';
import { HermesClient } from '../src/hermes/transport/client';
import { DemoBackend } from '../src/hermes/demo/backend';

// ---------------------------------------------------------------- classification
assert.deepEqual(ARTIFACT_KINDS, ['code', 'data', 'link', 'image', 'file']);
assert.deepEqual(ARTIFACT_KIND_LABELS, { code: 'コード', data: 'データ', link: 'リンク', image: '画像', file: 'ファイル' });
assert.equal(classifyFile('monthly-guide.pdf'), 'file');
assert.equal(classifyFile('star-map.png'), 'image');
assert.equal(classifyFile('chart.jpeg'), 'image');
assert.equal(classifyFile('observations.csv'), 'data');
assert.equal(classifyFile('export.json'), 'data');
assert.equal(classifyFile('data.parquet'), 'data');
assert.equal(classifyFile('query.sql'), 'data');
assert.equal(classifyFence('json'), 'data');
assert.equal(classifyFence('CSV'), 'data');
assert.equal(classifyFence('yaml'), 'data');
assert.equal(classifyFence('xml'), 'data');
assert.equal(classifyFence('tsv'), 'data');
assert.equal(classifyFence('python'), 'code');
assert.equal(classifyFence(''), 'code');
assert.equal(classify('python'), 'code');
assert.equal(classify('json'), 'data');
assert.equal(classify('photo.webp'), 'image');
assert.equal(classify('notes.md'), 'file');
assert.equal(classify(''), 'file');

// ---------------------------------------------------------------- extraction per kind
const sampleText = [
  'MEDIA:/demo/moon-library/monthly-guide.pdf',
  'MEDIA:/demo/moon-library/monthly-guide.pdf', // duplicate path
  'MEDIA:/demo/moon-library/star-map.png',
  'MEDIA:/demo/observatory/observations.csv',
  '```python',
  'def greet(name: str) -> str:',
  '    # https://inside-code.example.org/not-a-link',
  '    return f"こんにちは、{name}さん"',
  '```',
  '```json',
  '{"theme": "moon", "readings": 3}',
  '```',
  '![星図](https://cdn.example.org/moon-map.png)',
  '[観測記録](https://observatory.example.org/moon-map)',
  '[観測記録](https://observatory.example.org/moon-map)', // duplicate link
  '詳しくは https://observatory.example.org/notes). をご覧ください。',
].join('\n');

const extracted = extractArtifacts(sampleText);
const ofKind = (kind: string) => extracted.filter((item) => item.kind === kind);
assert.equal(ofKind('file').length, 1, 'duplicate MEDIA path deduped');
assert.equal(ofKind('image').length, 2, 'MEDIA raster image + Markdown image');
assert.equal(ofKind('data').length, 2, 'MEDIA csv + json fence');
assert.equal(ofKind('code').length, 1);
assert.equal(ofKind('link').length, 2, 'Markdown link + bare URL');

const fileDraft = ofKind('file')[0];
assert.equal(fileDraft.title, 'monthly-guide.pdf');
assert.equal(fileDraft.ref?.path, '/demo/moon-library/monthly-guide.pdf');
assert.equal(fileDraft.ref?.name, 'monthly-guide.pdf');
assert.equal(fileDraft.ref?.mime, 'application/pdf');

const images = ofKind('image');
const mediaImage = images.find((item) => item.ref)!;
assert.equal(mediaImage.ref?.path, '/demo/moon-library/star-map.png');
assert.equal(mediaImage.ref?.mime, 'image/png');
assert.equal(mediaImage.title, 'star-map.png');
const mdImage = images.find((item) => item.url)!;
assert.equal(mdImage.url, 'https://cdn.example.org/moon-map.png');
assert.equal(mdImage.title, '星図');

const dataDrafts = ofKind('data');
const csv = dataDrafts.find((item) => item.ref)!;
assert.equal(csv.ref?.path, '/demo/observatory/observations.csv');
assert.equal(csv.ref?.mime, 'text/csv');
const jsonFence = dataDrafts.find((item) => item.lang === 'json')!;
assert.equal(jsonFence.code, '{"theme": "moon", "readings": 3}');
assert.match(jsonFence.title, /^json · \{"theme": "moon"/);
assert.equal('ref' in jsonFence, false);

const code = ofKind('code')[0];
assert.equal(code.lang, 'python');
assert.match(code.code ?? '', /def greet/);
assert.match(code.title, /^python · def greet/);
// Links inside fences are ignored.
assert.equal(extracted.some((item) => item.url?.includes('inside-code')), false);

const links = ofKind('link');
assert.deepEqual(links.map((item) => item.url).sort(), [
  'https://observatory.example.org/moon-map',
  'https://observatory.example.org/notes',
]);
assert.equal(links.find((item) => item.url?.endsWith('/moon-map'))?.title, '観測記録');
assert.equal(links.find((item) => item.url?.endsWith('/notes'))?.title, 'observatory.example.org/notes');

// Unsafe links / credentials never become artifacts.
assert.deepEqual(extractArtifacts('[bad](javascript:alert(1)) https://user:pass@evil.example/x'), []);
assert.deepEqual(extractArtifacts(''), []);
assert.deepEqual(extractArtifacts('plain text with no artifacts'), []);
// Unclosed fence still extracts as code.
const unclosed = extractArtifacts('```bash\necho hi');
assert.equal(unclosed.length, 1);
assert.equal(unclosed[0].kind, 'code');
assert.equal(unclosed[0].lang, 'bash');

// Balanced parentheses in Markdown destinations survive; bare URLs only drop unmatched `)`.
{
  const markdownParens = extractArtifacts(
    '[Functions](https://en.wikipedia.org/wiki/Function_(mathematics)) and ![plot](https://cdn.example.org/a_(b).png)',
  );
  assert.deepEqual(markdownParens.map((item) => [item.kind, item.url, item.title]), [
    ['link', 'https://en.wikipedia.org/wiki/Function_(mathematics)', 'Functions'],
    ['image', 'https://cdn.example.org/a_(b).png', 'plot'],
  ]);
  const bareParens = extractArtifacts(
    'See https://en.wikipedia.org/wiki/Function_(mathematics) and https://example.org/notes). plus https://example.org/x))、',
  );
  assert.deepEqual(bareParens.map((item) => item.url), [
    'https://en.wikipedia.org/wiki/Function_(mathematics)',
    'https://example.org/notes',
    'https://example.org/x',
  ]);
}

// Fences follow CommonMark closing rules and the chat renderer's blockquote/list fence structure.
{
  const indented = extractArtifacts([
    '```text',
    '    ```',
    'MEDIA:/demo/inside.pdf',
    'https://inside.example/indented',
    '```',
    'https://outside.example/indented',
  ].join('\n'));
  assert.equal(indented.filter((item) => item.kind === 'code').length, 1);
  assert.match(indented.find((item) => item.kind === 'code')?.code ?? '', /    ```\nMEDIA:\/demo\/inside\.pdf/);
  assert.equal(indented.some((item) => item.ref?.path === '/demo/inside.pdf'), false);
  assert.equal(indented.some((item) => item.url?.includes('/indented') && item.url.includes('inside')), false);
  assert.equal(indented.some((item) => item.url === 'https://outside.example/indented'), true);

  const tilde = extractArtifacts(['~~~~text', '```', 'https://inside.example/tilde', '~~~~'].join('\n'));
  assert.equal(tilde.filter((item) => item.kind === 'code').length, 1);
  assert.match(tilde.find((item) => item.kind === 'code')?.code ?? '', /```\nhttps:\/\/inside\.example\/tilde/);
  assert.equal(tilde.some((item) => item.kind === 'link'), false);

  const quoted = extractArtifacts([
    '> ```text',
    '> MEDIA:/demo/quoted.pdf',
    '> https://quoted.example/inside',
    '> ```',
    '> https://quoted.example/outside',
  ].join('\n'));
  assert.equal(quoted.filter((item) => item.kind === 'code').length, 1);
  assert.match(quoted.find((item) => item.kind === 'code')?.code ?? '', /MEDIA:\/demo\/quoted\.pdf/);
  assert.equal(quoted.some((item) => item.ref?.path === '/demo/quoted.pdf'), false);
  assert.equal(quoted.some((item) => item.url?.includes('/inside')), false);
  assert.equal(quoted.some((item) => item.url === 'https://quoted.example/outside'), true);

  const listed = extractArtifacts([
    '- 項目',
    '  ```json',
    '  {"url": "https://listed.example/inside"}',
    '  MEDIA:/demo/listed.pdf',
    '  ```',
    '  https://listed.example/outside',
  ].join('\n'));
  assert.equal(listed.filter((item) => item.kind === 'data').length, 1);
  assert.match(listed.find((item) => item.kind === 'data')?.code ?? '', /listed\.example\/inside/);
  assert.equal(listed.some((item) => item.ref?.path === '/demo/listed.pdf'), false);
  assert.equal(listed.some((item) => item.url?.includes('/inside')), false);
  assert.equal(listed.some((item) => item.url === 'https://listed.example/outside'), true);
}

// ---------------------------------------------------------------- safeExternalUrl
assert.equal(safeExternalUrl('https://example.org/path?q=1#frag'), 'https://example.org/path?q=1#frag');
assert.equal(safeExternalUrl('  http://example.org  '), 'http://example.org/');
assert.equal(safeExternalUrl('https://example.org/x', 'https://gateway.example'), 'https://example.org/x');
assert.equal(safeExternalUrl('https://gateway.example:8443/x'), 'https://gateway.example:8443/x', 'no gateway base → accepted');
assert.equal(safeExternalUrl('https://gateway.example:8443/x', 'https://gateway.example'), 'https://gateway.example:8443/x');
assert.equal(safeExternalUrl('https://sub.gateway.example/x', 'https://gateway.example'), 'https://sub.gateway.example/x');
for (const [raw, base] of [
  ['javascript:alert(1)', undefined],
  ['data:image/png;base64,AAAA', undefined],
  ['file:///etc/passwd', undefined],
  ['intent://scan/#Intent;scheme=zxing;end', undefined],
  ['//example.org/path', undefined],
  ['ftp://example.org/file', undefined],
  ['https://', undefined],
  ['not a url', undefined],
  ['https://user:pass@example.org/x', undefined],
  ['https://user@example.org/x', undefined],
  ['https://@example.org/x', undefined],
  ['https://example.org/a b', undefined],
  ['https://example.org/a\nb', undefined],
  ['https://example.org\\@evil.example/', undefined],
  ['', undefined],
  ['https://gateway.example/api/sessions', 'https://gateway.example'],
  ['https://GATEWAY.example:443/api', 'https://gateway.example'],
  ['https://demo.gateway.invalid/x', 'wss://demo.gateway.invalid/ws'],
] as [string, string | undefined][]) {
  assert.equal(safeExternalUrl(raw, base), null, `reject ${JSON.stringify(raw)} with base ${base}`);
}
assert.equal(safeExternalUrl(null), null);
assert.equal(safeExternalUrl(42), null);
// Invalid gateway base does not break a valid URL.
assert.equal(safeExternalUrl('https://example.org/x', 'not a base'), 'https://example.org/x');

// ---------------------------------------------------------------- items: sort / dedupe / filter / group
const refOf = (path: string, name: string, mime = 'application/pdf') => ({
  kind: 'gateway-file' as const, path, name, mime, profile: 'default', sessionId: 's1',
});
const makeItem = (patch: Partial<ArtifactItem> & Pick<ArtifactItem, 'id' | 'kind' | 'title' | 'at'>): ArtifactItem => ({
  profile: 'default', sessionId: 's1', sessionTitle: '月面図書館メモ', ...patch,
});
const itemCode = makeItem({ id: 'i-code', kind: 'code', title: 'python · print("hi")', lang: 'python', at: 4000, code: 'print("hi")' });
const itemData = makeItem({ id: 'i-data', kind: 'data', title: 'json · {"a":1}', lang: 'json', at: 3000, code: '{"a":1}' });
const itemLink = makeItem({ id: 'i-link', kind: 'link', title: 'observatory', url: 'https://observatory.example.org/moon', at: 2000 });
const itemImage = makeItem({ id: 'i-image', kind: 'image', title: 'star-map.png', at: 1500,
  ref: refOf('/demo/star-map.png', 'star-map.png', 'image/png') });
const itemFile = makeItem({ id: 'i-file', kind: 'file', title: 'monthly-guide.pdf', at: 5000,
  ref: refOf('/demo/monthly-guide.pdf', 'monthly-guide.pdf') });
const items = [itemCode, itemData, itemLink, itemImage, itemFile];

const sorted = sortArtifacts(items);
assert.deepEqual(sorted.map((item) => item.id), ['i-file', 'i-code', 'i-data', 'i-link', 'i-image']);
assert.deepEqual(items.map((item) => item.id), ['i-code', 'i-data', 'i-link', 'i-image', 'i-file'], 'sort does not mutate');

assert.equal(matchesArtifactQuery(itemData, 'JSON'), true);
assert.equal(matchesArtifactQuery(itemImage, '/demo/star'), true);
assert.equal(matchesArtifactQuery(itemData, '月面図書館'), true);
assert.equal(matchesArtifactQuery(itemLink, 'observatory.example'), true);
assert.equal(matchesArtifactQuery(itemCode, 'python'), true);
assert.equal(matchesArtifactQuery(itemCode, 'nothing'), false);
assert.deepEqual(filterArtifacts(items, '', 'code').map((item) => item.id), ['i-code']);
assert.deepEqual(filterArtifacts(items, 'json', 'data').map((item) => item.id), ['i-data']);
assert.deepEqual(filterArtifacts(items, 'json', 'code'), []);
assert.deepEqual(filterArtifacts(items, 'observatory').map((item) => item.id), ['i-link']);
assert.deepEqual(filterArtifacts(items, 'MONTHLY-GUIDE').map((item) => item.id), ['i-file']);
assert.deepEqual(filterArtifacts(items, '月面図書館', 'all').map((item) => item.id),
  ['i-file', 'i-code', 'i-data', 'i-link', 'i-image']);
assert.equal(filterArtifacts(items, '', 'all').length, 5);

const groups = groupByKind(items);
assert.deepEqual(groups.map((group) => [group.kind, group.label]), [
  ['code', 'コード'], ['data', 'データ'], ['link', 'リンク'], ['image', '画像'], ['file', 'ファイル'],
]);
assert.deepEqual(groups.map((group) => group.items.map((item) => item.id)), [
  ['i-code'], ['i-data'], ['i-link'], ['i-image'], ['i-file'],
]);
assert.deepEqual(groupByKind([]), []);
assert.deepEqual(groupByKind([itemLink]).map((group) => group.kind), ['link'], 'empty groups omitted');

// Dedupe keeps newest occurrence (same kind + path/url/code hash), newest-first result.
const dupFileOld = { ...itemFile, id: 'old-file', at: 100 };
const dupFileSame = { ...itemFile, id: 'same-file', at: 100 };
const dupLinkOld = { ...itemLink, id: 'old-link', at: 10 };
const dupCodeNew = { ...itemCode, id: 'new-code', at: 9000, sessionTitle: '別セッション' };
const deduped = dedupeArtifacts([dupFileOld, itemLink, dupLinkOld, itemFile, dupFileSame, itemCode, dupCodeNew, itemImage]);
assert.deepEqual(deduped.map((item) => item.id), ['new-code', 'i-file', 'i-link', 'i-image']);
assert.equal(deduped.find((item) => item.id === 'i-file')?.at, 5000, 'newest file wins');
assert.equal(deduped.find((item) => item.id === 'new-code')?.sessionTitle, '別セッション');
assert.equal(artifactIdentity(itemFile), artifactIdentity(dupFileOld));
assert.notEqual(artifactIdentity(itemFile), artifactIdentity({ ...itemFile, kind: 'image' }));
assert.equal(artifactIdentity(itemLink), `link:url:${itemLink.url}`);
assert.equal(artifactIdentity(itemCode), `code:code:${artifactIdentity(itemCode).split(':').pop()}`);
assert.equal(artifactIdentity(itemCode), artifactIdentity(dupCodeNew));

assert.deepEqual(chatJumpParams({ profile: 'research-bot', sessionId: 's2' }), { profile: 'research-bot', sessionId: 's2' });
assert.deepEqual(chatJumpParams({ profile: 'research-bot', sessionId: 'main', isMain: true }), { profile: 'research-bot' });
assert.equal(artifactFileRef(itemFile), itemFile.ref);
assert.equal(artifactFileRef(itemLink), null);

// ---------------------------------------------------------------- error helpers / connection key
assert.equal(isArtifactsUnavailableError(new ArtifactsUnavailableError()), true);
assert.equal(isArtifactsUnavailableError(new ArtifactsRequestError('x')), false);
assert.equal(artifactsErrorMessage(new ArtifactsUnavailableError()), ARTIFACTS_UNAVAILABLE_MESSAGE);
assert.equal(artifactsErrorMessage(Object.assign(Error('HTTP 404'), { status: 404 })), ARTIFACTS_UNAVAILABLE_MESSAGE);
assert.equal(artifactsErrorMessage(Error('No HTTP session')), ARTIFACTS_UNAVAILABLE_MESSAGE);
assert.equal(artifactsErrorMessage(Error('Not connected')), ARTIFACTS_OFFLINE_MESSAGE);
assert.equal(artifactsErrorMessage(new ArtifactsRequestError('特別なエラー')), '特別なエラー');
assert.equal(artifactsErrorMessage(Error('weird')), '成果物を読み込めませんでした');
{
  const baseAuth = { demo: false, origin: 'https://hermes.example', username: 'owner', subject: 'sub-1', issuer: 'local' };
  const owner = { demo: false, scope: 'acct-1' };
  const key = artifactsConnectionKey(baseAuth, owner, 'default');
  assert.equal(artifactsConnectionKey({ ...baseAuth, state: 'reconnecting' }, owner, 'default'), key);
  assert.notEqual(artifactsConnectionKey(baseAuth, owner, 'research-bot'), key);
  assert.notEqual(artifactsConnectionKey({ ...baseAuth, origin: 'https://other.example' }, owner, 'default'), key);
  assert.notEqual(artifactsConnectionKey(baseAuth, { demo: false, scope: 'acct-2' }, 'default'), key);
}

// Disconnect while refreshing keeps loaded data but clears the spinner.
{
  const loaded = { loaded: true, unavailable: false, error: null, refreshing: true, items: ['keep'] };
  const offline = artifactsOfflineUpdate(loaded, ARTIFACTS_OFFLINE_MESSAGE);
  assert.deepEqual(offline, { loaded: true, unavailable: false, error: null, refreshing: false, items: ['keep'] });
  assert.equal(artifactsOfflineUpdate(offline, ARTIFACTS_OFFLINE_MESSAGE), offline);
  const fresh = artifactsOfflineUpdate({ loaded: false, unavailable: false, error: null, refreshing: false }, ARTIFACTS_OFFLINE_MESSAGE);
  assert.deepEqual(fresh, { loaded: false, unavailable: false, error: ARTIFACTS_OFFLINE_MESSAGE, refreshing: false });
  assert.equal(artifactsOfflineUpdate(fresh, ARTIFACTS_OFFLINE_MESSAGE), fresh);
  const unavailable = artifactsOfflineUpdate({ loaded: false, unavailable: true, error: 'x', refreshing: true }, 'offline');
  assert.equal(unavailable.refreshing, false);
  assert.equal(unavailable.unavailable, true);
}

// ---------------------------------------------------------------- collectArtifacts: fake client
interface RecordedCall {
  kind: 'http' | 'rpc';
  path?: string;
  method?: string;
  params?: Record<string, unknown>;
  init?: RequestInit;
}
interface FakeConfig {
  http?: (path: string, init?: RequestInit) => unknown;
  rpc?: (method: string, params: Record<string, unknown>) => unknown;
}
function fakeClient(config: FakeConfig) {
  const calls: RecordedCall[] = [];
  const client = {
    async requestJson(path: string, init?: RequestInit) {
      calls.push({ kind: 'http', path, init });
      if (!config.http) throw Error('unconfigured http');
      return config.http(path, init);
    },
    async readRpc(method: string, params: Record<string, unknown> = {}) {
      calls.push({ kind: 'rpc', method, params });
      if (config.rpc) return await config.rpc(method, params);
      if (method === 'session.list') return { sessions: [] };
      if (method === 'session.transcript') {
        return { session_id: String(params.session_id ?? ''), rows: [], next_cursor: null, reset: false };
      }
      throw Object.assign(Error('Method not found'), { code: -32601 });
    },
  };
  return { client: client as unknown as ArtifactsClient, calls };
}
const transcriptCalls = (calls: RecordedCall[]) => calls.filter((call) => call.method === 'session.transcript');

// Successful collection: assistant rows only, cursor paging, timestamp fallback, no-store headers.
{
  const sessions = [
    { id: 's1', title: 'セッション1', message_count: 2, last_active: 1_700_000_000, source: 'gui' },
    { id: 's2', title: 'セッション2', message_count: 1, last_active: 1_700_000_100, source: 'gui' },
    { id: 'empty', title: '空', message_count: 0, last_active: 1_700_000_200, source: 'gui' },
  ];
  const { client, calls } = fakeClient({
    http: () => ({ sessions, total: sessions.length }),
    rpc: (method, params) => {
      if (method === 'session.list') return { sessions: [] };
      if (method !== 'session.transcript') throw Error('unexpected rpc ' + method);
      if (params.session_id === 's1') {
        if (!params.cursor) {
          return { session_id: 's1', rows: [
            { role: 'user', text: 'MEDIA:/ignored/user.png', timestamp: 1_700_000_001, row_id: 1 },
            { role: 'assistant', text: '結果は https://example.org/a です', timestamp: 1_700_000_002, row_id: 2 },
          ], next_cursor: 'page-2', reset: false };
        }
        return { session_id: 's1', rows: [
          { role: 'assistant', text: '```json\n{"ok":true}\n```', timestamp: 1_700_000_003, row_id: 3 },
        ], next_cursor: null, reset: false };
      }
      if (params.session_id === 's2') {
        return { session_id: 's2', rows: [
          { role: 'assistant', text: 'MEDIA:/demo/file.pdf', row_id: 1 }, // no timestamp → session lastActive
        ], next_cursor: null, reset: false };
      }
      throw Error('unexpected session ' + String(params.session_id));
    },
  });
  const result = await collectArtifacts(client, 'default');
  assert.equal(result.truncated, false);
  assert.deepEqual(result.failedSessions, []);
  assert.deepEqual(result.items.map((item) => item.kind).sort(), ['data', 'file', 'link']);
  const link = result.items.find((item) => item.kind === 'link')!;
  assert.equal(link.url, 'https://example.org/a');
  assert.equal(link.sessionId, 's1');
  assert.equal(link.sessionTitle, 'セッション1');
  assert.equal(link.at, 1_700_000_002_000);
  assert.equal(link.profile, 'default');
  const data = result.items.find((item) => item.kind === 'data')!;
  assert.equal(data.lang, 'json');
  assert.equal(data.sessionId, 's1');
  const file = result.items.find((item) => item.kind === 'file')!;
  assert.equal(file.at, 1_700_000_100_000, 'missing row timestamp falls back to session lastActive');
  assert.deepEqual(file.ref, {
    kind: 'gateway-file', path: '/demo/file.pdf', name: 'file.pdf', mime: 'application/pdf',
    profile: 'default', sessionId: 's2',
  });
  assert.equal(result.items.some((item) => item.title === 'user.png'), false, 'user rows ignored');
  assert.equal(transcriptCalls(calls).some((call) => call.params?.session_id === 'empty'), false, 'empty session skipped');

  const listCall = calls.find((call) => call.kind === 'http')!;
  const url = new URL(listCall.path!, 'https://gw.test');
  assert.equal(url.pathname, '/api/sessions');
  assert.equal(url.searchParams.get('limit'), '20');
  assert.equal(url.searchParams.get('archived'), 'exclude');
  assert.equal(url.searchParams.get('profile'), 'default');
  const headers = new Headers(listCall.init?.headers);
  assert.equal(headers.get('cache-control'), 'no-store');
  assert.equal(headers.get('pragma'), 'no-cache');

  const s1Calls = transcriptCalls(calls).filter((call) => call.params?.session_id === 's1');
  assert.equal(s1Calls.length, 2);
  assert.equal(s1Calls[0].params?.limit, 50);
  assert.equal(s1Calls[0].params?.order, 'latest');
  assert.equal(s1Calls[0].params?.profile, 'default');
  assert.equal(s1Calls[0].params?.cursor, undefined);
  assert.equal(s1Calls[1].params?.cursor, 'page-2');
}

// Canonical main chat is collected even when hidden from /api/sessions; jump omits sessionId.
{
  const { client, calls } = fakeClient({
    http: () => ({ sessions: [], total: 0 }),
    rpc: (method, params) => {
      if (method === 'session.list') return { sessions: [] };
      if (params.session_id === 'main-tip') return { session_id: 'main-tip', rows: [
        { role: 'assistant', text: 'MEDIA:/demo/main.pdf\nhttps://main.example/doc', row_id: 1, timestamp: 1_700_000_600 },
      ], next_cursor: null, reset: false };
      throw Error('unexpected session ' + String(params.session_id));
    },
  });
  const result = await collectArtifacts(client, 'default', { canonicalSessionIds: ['main-tip', 'main-root'] });
  assert.equal(result.truncated, false);
  assert.deepEqual(result.items.map((item) => item.kind).sort(), ['file', 'link']);
  assert.ok(result.items.every((item) => item.isMain === true && item.sessionTitle === 'メインチャット'));
  assert.ok(result.items.every((item) => item.sessionId === 'main-tip'));
  const file = result.items.find((item) => item.kind === 'file')!;
  assert.deepEqual(file.ref, {
    kind: 'gateway-file', path: '/demo/main.pdf', name: 'main.pdf', mime: 'application/pdf',
    profile: 'default', sessionId: 'main-tip',
  });
  assert.deepEqual(chatJumpParams(result.items[0]), { profile: 'default' });
  assert.deepEqual(transcriptCalls(calls).map((call) => call.params?.session_id), ['main-tip']);
}

// A listed row matching canonical ids (e.g. compressed main chat via lineageRoot) dedupes the main candidate.
{
  const sessions = [
    { id: 'main-v3', lineage_root: 'main-root', title: 'Bot Chat', message_count: 1, last_active: 1_700_000_900, source: 'gui' },
    { id: 'side-1', title: 'サイド1', message_count: 1, last_active: 1_700_000_800, source: 'gui' },
  ];
  const { client, calls } = fakeClient({
    http: () => ({ sessions: sessions.map((row) => ({ ...row })), total: sessions.length }),
    rpc: (method, params) => {
      if (method === 'session.list') return { sessions: [] };
      return { session_id: String(params.session_id), rows: [
        { role: 'assistant', text: `https://example.org/${String(params.session_id)}`, row_id: 1 },
      ], next_cursor: null, reset: false };
    },
  });
  const result = await collectArtifacts(client, 'default', { canonicalSessionIds: ['main-tip', 'main-root'] });
  assert.deepEqual(transcriptCalls(calls).map((call) => call.params?.session_id).sort(), ['main-v3', 'side-1']);
  const main = result.items.find((item) => item.sessionId === 'main-v3')!;
  assert.equal(main.isMain, true);
  assert.equal(main.sessionTitle, 'メインチャット');
  const side = result.items.find((item) => item.sessionId === 'side-1')!;
  assert.equal(side.isMain, undefined);
  assert.equal(side.sessionTitle, 'サイド1');
  assert.deepEqual(chatJumpParams(side), { profile: 'default', sessionId: 'side-1' });
  assert.equal(result.items.some((item) => item.sessionId === 'main-tip'), false);
}

// Session cap keeps the hidden main chat first and marks truncation when a listed session is displaced.
{
  const sessions = [1, 2].map((n) => ({
    id: `s${n}`, title: `S${n}`, message_count: 1, last_active: 1_700_000_000 + n, source: 'gui',
  }));
  const { client, calls } = fakeClient({
    http: () => ({ sessions, total: sessions.length }),
    rpc: (method, params) => {
      if (method === 'session.list') return { sessions: [] };
      return { session_id: String(params.session_id), rows: [
        { role: 'assistant', text: `https://example.org/${String(params.session_id)}`, row_id: 1 },
      ], next_cursor: null, reset: false };
    },
  });
  const result = await collectArtifacts(client, 'default', { maxSessions: 2, canonicalSessionIds: ['main-tip'] });
  assert.equal(result.truncated, true);
  assert.deepEqual(transcriptCalls(calls).map((call) => call.params?.session_id).sort(), ['main-tip', 's1']);
  assert.equal(result.items.length, 2);
  assert.ok(result.items.find((item) => item.sessionId === 'main-tip')?.isMain);
  assert.ok(result.items.find((item) => item.sessionId === 's1'));
}

// Session cap → truncated, only maxSessions transcripts requested.
{
  const sessions = [1, 2, 3].map((n) => ({
    id: `s${n}`, title: `S${n}`, message_count: 1, last_active: 1_700_000_000 + n, source: 'gui',
  }));
  const { client, calls } = fakeClient({
    http: (path) => {
      const limit = Number(new URL(path, 'https://gw.test').searchParams.get('limit'));
      return { sessions: sessions.slice(0, limit), total: sessions.length };
    },
    rpc: (method, params) => {
      if (method === 'session.list') return { sessions: [] };
      return { session_id: String(params.session_id), rows: [
        { role: 'assistant', text: `https://example.org/${String(params.session_id)}`, row_id: 1 },
      ], next_cursor: null, reset: false };
    },
  });
  const result = await collectArtifacts(client, 'default', { maxSessions: 2 });
  assert.equal(result.truncated, true);
  assert.equal(transcriptCalls(calls).length, 2);
  assert.equal(result.items.length, 2);
  const listLimit = new URL(calls.find((call) => call.kind === 'http')!.path!, 'https://gw.test').searchParams.get('limit');
  assert.equal(listLimit, '2');
}

// Transcript page cap → truncated; no cursor → not truncated.
{
  const run = async (pagesPerSession: number, secondNext: string | null) => {
    const sessions = [{ id: 's1', title: 'S1', message_count: 2, last_active: 1_700_000_000, source: 'gui' }];
    const { client, calls } = fakeClient({
      http: () => ({ sessions, total: 1 }),
      rpc: (method, params) => {
        if (method === 'session.list') return { sessions: [] };
        const page = params.cursor ? 2 : 1;
        return {
          session_id: 's1',
          rows: [{ role: 'assistant', text: `\`\`\`sh\nls ${page}\n\`\`\``, row_id: page }],
          next_cursor: page === 1 ? 'p2' : secondNext,
          reset: false,
        };
      },
    });
    const result = await collectArtifacts(client, 'default', { pagesPerSession });
    return { result, calls: transcriptCalls(calls).length };
  };
  const capped = await run(1, null);
  assert.equal(capped.result.truncated, true);
  assert.equal(capped.calls, 1);
  assert.equal(capped.result.items.length, 1);
  const twoPagesMore = await run(2, 'p3');
  assert.equal(twoPagesMore.result.truncated, true);
  assert.equal(twoPagesMore.calls, 2);
  assert.equal(twoPagesMore.result.items.length, 2);
  const done = await run(2, null);
  assert.equal(done.result.truncated, false);
  assert.equal(done.calls, 2);
}

// Per-session failure → failedSessions, other sessions still collected.
{
  const sessions = [
    { id: 'bad', title: 'Bad', message_count: 1, last_active: 1_700_000_000, source: 'gui' },
    { id: 'good', title: 'Good', message_count: 1, last_active: 1_700_000_001, source: 'gui' },
  ];
  const { client } = fakeClient({
    http: () => ({ sessions, total: 2 }),
    rpc: (method, params) => {
      if (method === 'session.list') return { sessions: [] };
      if (params.session_id === 'bad') throw Error('transcript backend exploded');
      return { session_id: 'good', rows: [
        { role: 'assistant', text: 'MEDIA:/demo/good.pdf', row_id: 1, timestamp: 1_700_000_010 },
      ], next_cursor: null, reset: false };
    },
  });
  const result = await collectArtifacts(client, 'default');
  assert.deepEqual(result.failedSessions, ['bad']);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].sessionId, 'good');
  assert.equal(result.truncated, false);
}

// Transcript -32601 → ArtifactsUnavailableError.
{
  const sessions = [{ id: 's1', title: 'S1', message_count: 1, last_active: 1_700_000_000, source: 'gui' }];
  const { client } = fakeClient({
    http: () => ({ sessions, total: 1 }),
    rpc: (method) => {
      if (method === 'session.list') return { sessions: [] };
      throw Object.assign(Error('Method not found'), { code: -32601 });
    },
  });
  await assert.rejects(collectArtifacts(client, 'default'), (error: unknown) =>
    error instanceof ArtifactsUnavailableError && error.message === ARTIFACTS_UNAVAILABLE_MESSAGE);
}

// HTTP list 404 plus RPC list -32601 → unavailable (both list paths failed).
{
  const { client } = fakeClient({
    http: () => { throw Object.assign(Error('HTTP 404'), { status: 404 }); },
    rpc: () => { throw Object.assign(Error('Method not found'), { code: -32601 }); },
  });
  await assert.rejects(collectArtifacts(client, 'default'), ArtifactsUnavailableError);
}
// "No HTTP session" then RPC list -32601 → unavailable.
{
  const { client } = fakeClient({
    http: () => { throw Error('No HTTP session'); },
    rpc: () => { throw Object.assign(Error('Method not found'), { code: -32601 }); },
  });
  await assert.rejects(collectArtifacts(client, 'default'), ArtifactsUnavailableError);
}
// "No HTTP session" both paths fail with the same message → unavailable.
{
  const { client } = fakeClient({
    http: () => { throw Error('No HTTP session'); },
    rpc: () => { throw Error('No HTTP session'); },
  });
  await assert.rejects(collectArtifacts(client, 'default'), ArtifactsUnavailableError);
}
// HTTP list unavailable but live RPC list works → collection succeeds.
{
  const calls: RecordedCall[] = [];
  const rpcSessions = [
    { id: 'live1', session_id: 'live1', title: 'ライブ', message_count: 1, last_active: 1_700_000_000, archived: false },
  ];
  const { client } = fakeClient({
    http: () => { throw Error('No HTTP session'); },
    rpc: (method, params) => {
      calls.push({ kind: 'rpc', method, params });
      if (method === 'session.list') return { sessions: rpcSessions };
      if (method === 'session.transcript') return { session_id: 'live1', rows: [
        { role: 'assistant', text: 'https://example.org/live', row_id: 1, timestamp: 1_700_000_000 },
      ], next_cursor: null, reset: false };
      throw Error('unexpected ' + method);
    },
  });
  const result = await collectArtifacts(client, 'default');
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].sessionId, 'live1');
  assert.equal(result.items[0].sessionTitle, 'ライブ');
}
// Non-unsupported list failure → normal Japanese error.
{
  const { client } = fakeClient({
    http: () => { throw Error('Not connected'); },
    rpc: () => { throw Error('unexpected'); },
  });
  await assert.rejects(collectArtifacts(client, 'default'), (error: unknown) =>
    error instanceof ArtifactsRequestError && error.message === ARTIFACTS_OFFLINE_MESSAGE);
}
// shouldContinue false stops before any request.
{
  const { client, calls } = fakeClient({ http: () => ({ sessions: [], total: 0 }) });
  let checks = 0;
  const result = await collectArtifacts(client, 'default', { shouldContinue: () => { checks++; return false; } });
  assert.deepEqual(result, { items: [], truncated: false, failedSessions: [] });
  assert.equal(calls.length, 0);
  assert.equal(checks, 1);
}
// Concurrency cap respected.
{
  const sessions = [1, 2, 3, 4].map((n) => ({
    id: `s${n}`, title: `S${n}`, message_count: 1, last_active: 1_700_000_000 + n, source: 'gui',
  }));
  let active = 0, maxActive = 0;
  const { client } = fakeClient({
    http: () => ({ sessions, total: sessions.length }),
    rpc: async (method, params) => {
      if (method === 'session.list') return { sessions: [] };
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return { session_id: String(params.session_id), rows: [
        { role: 'assistant', text: 'MEDIA:/demo/x.pdf', row_id: 1, timestamp: 1_700_000_000 },
      ], next_cursor: null, reset: false };
    },
  });
  const result = await collectArtifacts(client, 'default', { concurrency: 2 });
  assert.equal(result.items.length, 1, 'same path deduped across sessions');
  assert.ok(maxActive <= 2, `max concurrent ${maxActive} <= 2`);
  assert.ok(maxActive >= 2, `expected parallel requests, got ${maxActive}`);
}

// ---------------------------------------------------------------- demo round trip
{
  const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
  await client.startDemo(new DemoBackend());
  try {
    const defaultRow = client.getSnapshot().profiles.find((row) => row.name === 'default')!;
    assert(defaultRow.canonical_session, 'demo default profile exposes canonical_session');
    const result = await collectArtifacts(client, 'default', { canonicalSessionIds: canonicalIds(defaultRow) });
    assert.equal(result.truncated, false);
    assert.deepEqual(result.failedSessions, []);
    const kinds = new Set(result.items.map((item) => item.kind));
    for (const kind of ['code', 'data', 'link', 'image', 'file'] as const) {
      assert.equal(kinds.has(kind), true, `demo artifacts include ${kind}`);
    }
    // The hidden canonical main chat (`bot-default`) is collected and jumps without sessionId.
    const mainItems = result.items.filter((item) => item.sessionId === 'bot-default');
    assert.equal(mainItems.length, 1, 'demo main chat artifact included');
    assert.equal(mainItems[0].isMain, true);
    assert.equal(mainItems[0].sessionTitle, 'メインチャット');
    assert.equal(mainItems[0].ref?.path, '/demo/moon-library/reading-room/friday-reading.pdf');
    assert.deepEqual(chatJumpParams(mainItems[0]), { profile: 'default' });
    const showcase = result.items.filter((item) => item.sessionId === 'demo-artifacts');
    assert.ok(showcase.length >= 5);
    assert.ok(showcase.every((item) => item.sessionTitle === '成果物サンプル'));
    const file = showcase.find((item) => item.kind === 'file')!;
    assert.equal(file.ref?.profile, 'default');
    assert.equal(file.ref?.sessionId, 'demo-artifacts');
    assert.equal(file.ref?.path, '/demo/moon-library/monthly-guide.pdf');
    const image = showcase.find((item) => item.kind === 'image' && item.ref)!;
    assert.equal(image.ref?.path, '/demo/moon-library/star-map.png');
    const data = showcase.find((item) => item.kind === 'data')!;
    assert.ok(data.lang === 'json' || data.lang === 'csv');
    const link = showcase.find((item) => item.kind === 'link' && item.url?.includes('observatory.example.org'))!;
    assert.ok(link);
  } finally {
    client.stopDemo();
  }
}

console.log('agent artifacts: extraction, safety, filters, bounded collection and demo OK');
