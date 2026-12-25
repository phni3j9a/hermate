// bun poc/test-vault-providers.ts — Vault / AI providers / API keys (Phase 2C-2) logic against fakes behind the real
// HermesClient guards (readRpc's read-only list, writeRpc's profile check, requestHttp's HTTP-write refusal); no network.
import assert from 'node:assert/strict';
import { HermesClient, TEST_PROFILE, TEST_PROFILE_ONLY } from '../src/hermes/transport/client';
import { JsonRpcGatewayError } from '../src/hermes/vendor/json-rpc-channel';
import type { ModelOptionsResult } from '../src/hermes/vendor/gateway-contract.generated';
import {
  addVaultItem, dateLabel, draftParams, draftProblem, entrySub, filterEntries, hostOf, identifierType, listVault, lockSource,
  normalizeSite, parseExpiry, removeVaultItem, setSourceEnabled, sourceState, unlockSource, vaultProfile, vaultSources,
  type VaultDraft,
} from '../src/hermes/vault/vault-api';
import {
  apiKeyGroups, checkKey, connectsHere, deleteEnvKey, deviceCodeForClipboard, disconnectProvider, envNameProblem, HTTP_WRITES_GUARDED,
  joinProviders, keyUse, loadEnvKeys, loadProviders, providerActions, providerBadge, providerCliCommand, providerSub, runProviderOauth, saveEnvKey, saveProviderKey,
  secretValueProblem, settingsProfile, signOutProvider, startProviderOauth, submitProviderOauthCode, toEnvKeys,
  type ProvidersClient,
} from '../src/hermes/vault/providers-api';
import { describeError, guardSecrets, isRedactedPreview, NO_HTTP_TEXT, previewText, scrubSecrets, TEST_GUARD_TEXT } from '../src/hermes/vault/secrets';

assert.equal(TEST_PROFILE_ONLY, false, 'production profiles are unlocked by default');
assert.equal(HTTP_WRITES_GUARDED, false);
const DEFAULT_PROFILE = 'default';

// ---------------------------------------------------------------- a real HermesClient over a fake RPC and a fake HTTP session
type Call = { method: string; params: Record<string, unknown> };
type Http = { path: string; method: string; body?: unknown };
const calls: Call[] = [];
const http: Http[] = [];
let handler: (method: string, params: Record<string, unknown>) => unknown = () => ({});
let httpHandler: (path: string, method: string, body: unknown) => unknown = () => ({});
const respond = (value: unknown) => ({ ok: true, status: 200, json: async () => value }) as unknown as Response;
const session = {
  request: async (path: string, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    http.push({ path, method, body });
    return respond(await httpHandler(path, method, body));
  },
};
const fakeRpc = { request: async (method: string, params: Record<string, unknown>) => { calls.push({ method, params }); return handler(method, params); } };
const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
const internals = client as unknown as Record<string, unknown> & { snap: { writable: boolean } };
Object.assign(internals, { rpc: fakeRpc, session, snap: { ...client.getSnapshot(), state: 'connected', writable: true } });
const guarded = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} }, testProfileOnly: true });
const guardedInternals = guarded as unknown as Record<string, unknown> & { snap: { writable: boolean } };
Object.assign(guardedInternals, { rpc: fakeRpc, session, snap: { ...guarded.getSnapshot(), state: 'connected', writable: true } });
const reset = (h: typeof handler = () => ({}), hh: typeof httpHandler = () => ({})) => {
  calls.length = 0; http.length = 0; handler = h; httpHandler = hh;
};
const last = () => calls[calls.length - 1];

// Production client itself now allows HTTP writes directly (keep `open` alias pointing at the real production client).
const open: ProvidersClient = client;

// ---------------------------------------------------------------- profile targeting
assert.equal(vaultProfile(), DEFAULT_PROFILE);
assert.equal(vaultProfile(''), DEFAULT_PROFILE);
assert.equal(vaultProfile('haru'), 'haru');
assert.equal(settingsProfile(), DEFAULT_PROFILE);

// ---------------------------------------------------------------- vault.list: metadata only, mapped and sorted
reset(() => ({
  items: [
    { id: 'v2', kind: 'login', label: '図書館', origin: 'https://library.example.org', identifier: '0012345', identifier_type: 'username', created_at: '2026-12-09T03:00:00+00:00', backend: 'local' },
    { id: 'v1', kind: 'login', label: 'ネットスーパー', origin: 'https://super.example.org', identifier: 'hana', backend: 'onepassword' },
    { id: 'v3', kind: 'payment', label: 'メインのカード', origin: 'https://shop.example.com', backend: 'local' },
    { id: 'v4', kind: 'address', label: '自宅', origin: null, backend: 'local', has_otp: false },
    { id: 'v5', kind: 'note', label: '', origin: 'https://x.example.com', backend: 'local' },
  ],
}));
const entries = await listVault(client);
assert.deepEqual(last(), { method: 'vault.list', params: { profile: DEFAULT_PROFILE } });
assert.deepEqual(entries.map((e) => e.id), ['v5', 'v1', 'v3', 'v4', 'v2'], 'sorted by label (ja); a nameless item shows its host');
const lib = entries.find((e) => e.id === 'v2')!;
assert.equal(lib.host, 'library.example.org');
assert.equal(lib.local, true);
assert.equal(entries.find((e) => e.id === 'v1')!.local, false, 'a password manager item is read-only');
assert.equal(entries.find((e) => e.id === 'v5')!.kind, 'other');
assert.equal(entries.find((e) => e.id === 'v5')!.label, 'x.example.com');
assert.deepEqual(filterEntries(entries, 'login').map((e) => e.id), ['v1', 'v2']);
assert.deepEqual(filterEntries(entries, 'login', 'LIBRARY').map((e) => e.id), ['v2'], 'search: host, case-insensitive');
assert.deepEqual(filterEntries(entries, 'login', 'hana').map((e) => e.id), ['v1'], 'search: identifier');
assert.equal(entrySub(lib), '0012345 · library.example.org');
assert.equal(entrySub(entries.find((e) => e.id === 'v1')!, (b) => (b === 'onepassword' ? '1Password' : b)), 'hana · super.example.org · 1Password');
assert.equal(entrySub(entries.find((e) => e.id === 'v4')!), '住所');
assert.equal(hostOf('not a url'), 'not a url');
assert.equal(dateLabel('2026-12-09T03:00:00+00:00', new Date('2026-12-10T00:00:00Z')), '12/9 (水)');
assert.equal(dateLabel('2025-01-02T03:00:00+00:00', new Date('2026-12-10T00:00:00Z')), '2025/1/2 (木)');
assert.equal(dateLabel(null), '');
reset(() => ({}));
assert.deepEqual(await listVault(client), [], 'no items key = empty');

// ---------------------------------------------------------------- vault.sources
reset(() => ({ sources: [
  { name: 'local', display_name: 'Hermes vault', enabled: true, needs_unlock: false, unlocked: true, installed: true },
  { name: 'onepassword', display_name: '1Password', enabled: true, needs_unlock: true, unlocked: false, installed: true },
  { name: 'bitwarden', display_name: 'Bitwarden', enabled: false, needs_unlock: true, unlocked: false, installed: false },
  { name: 'keeper', display_name: 'Keeper', enabled: false, needs_unlock: true, unlocked: false, installed: true },
  { name: 'pass', display_name: 'pass', enabled: true, needs_unlock: true, unlocked: true, installed: true },
] }));
const sources = await vaultSources(client);
assert.deepEqual(last(), { method: 'vault.sources', params: { profile: DEFAULT_PROFILE } });
assert.deepEqual(sources.map((s) => [s.name, s.state, s.external]), [
  ['local', 'ready', false], ['onepassword', 'locked', true], ['bitwarden', 'missing', true], ['keeper', 'off', true], ['pass', 'unlocked', true],
]);
assert.equal(sources[0].displayName, 'この保管庫');
assert.equal(sourceState({ name: 'x', display_name: 'x', enabled: true, needs_unlock: true, unlocked: true, installed: false }), 'missing');

// ---------------------------------------------------------------- vault writes: shapes (default profile)
reset(() => ({}));
await setSourceEnabled(client, 'onepassword', false);
assert.deepEqual(last(), { method: 'vault.source.set', params: { name: 'onepassword', enabled: false, profile: DEFAULT_PROFILE } });
await lockSource(client, 'onepassword');
assert.deepEqual(last(), { method: 'vault.lock', params: { name: 'onepassword', profile: DEFAULT_PROFILE } });
await lockSource(client);
assert.deepEqual(last(), { method: 'vault.lock', params: { profile: DEFAULT_PROFILE } }, 'no name = every manager');
await removeVaultItem(client, 'v2');
assert.deepEqual(last(), { method: 'vault.remove', params: { id: 'v2', profile: DEFAULT_PROFILE } });
await unlockSource(client, 'onepassword', 'master-pass-1');
assert.deepEqual(last(), { method: 'vault.unlock', params: { name: 'onepassword', password: 'master-pass-1', profile: DEFAULT_PROFILE } });
await assert.rejects(unlockSource(client, 'onepassword', ''), /マスターパスワードを入れてください/);

const login: VaultDraft = { kind: 'login', label: ' レストラン予約 ', site: 'reserve.example.com/path', identifier: ' hana@example.com ', password: 'pw secret 9' };
reset(() => ({ id: 'vault_abc' }));
assert.deepEqual(await addVaultItem(client, login), { id: 'vault_abc' });
assert.deepEqual(last(), { method: 'vault.add', params: {
  kind: 'login', label: 'レストラン予約', origin: 'https://reserve.example.com',
  secret: { identifier_type: 'email', identifier: 'hana@example.com', password: 'pw secret 9' }, profile: DEFAULT_PROFILE,
} });
const card: VaultDraft = { kind: 'payment', label: 'カード', site: 'shop.example.com', cardNumber: '4242 4242 4242 4242', expiry: '3 / 29', cvc: '123', holder: '' };
await addVaultItem(client, card);
assert.deepEqual(last().params, { kind: 'payment', label: 'カード', origin: 'https://shop.example.com', secret: { card_number: '4242424242424242', exp_month: '03', exp_year: '2029', cvc: '123' }, profile: DEFAULT_PROFILE });
const home: VaultDraft = { kind: 'address', label: '自宅', site: 'https://shop.example.com', postalCode: '100-0001', region: '東京都', city: '千代田区', line1: '千代田 1-1', line2: ' ', country: '日本' };
await addVaultItem(client, home);
assert.deepEqual(last().params.secret, { postal_code: '100-0001', state: '東京都', city: '千代田区', address_line1: '千代田 1-1', country: '日本' });

// drafts: validation never quotes a value, and an invalid one never reaches the gateway
reset(() => ({ id: 'x' }));
assert.equal(draftProblem(login), null);
assert.equal(draftProblem({ ...login, label: ' ' }), '名前を入れてください');
assert.equal(draftProblem({ ...login, site: '' }), '使うサイトを入れてください');
assert.equal(draftProblem({ ...login, site: 'ftp://x.example.com' }), 'サイトのアドレスを確かめてください');
assert.equal(draftProblem({ ...login, identifier: '' }), 'ユーザー名を入れてください');
assert.equal(draftProblem({ ...login, password: '' }), 'パスワードを入れてください');
assert.equal(draftProblem({ ...card, cardNumber: '4242' }), 'カード番号を確かめてください');
// cards and addresses are filled only on their saved site too (browser_vault_tool _bound_page_origin)
assert.equal(draftProblem({ ...card, site: ' ' }), '使うサイトを入れてください');
assert.equal(draftProblem({ ...home, site: '' }), '使うサイトを入れてください');
assert.equal(draftProblem({ ...card, expiry: '13/29' }), '有効期限を「月 / 年」で入れてください');
assert.equal(draftProblem({ ...card, cvc: '12' }), 'セキュリティコードを確かめてください');
assert.equal(draftProblem({ ...home, city: '' }), '市区町村を入れてください');
assert.equal(draftProblem({ ...home, country: '' }), '国を入れてください');
await assert.rejects(addVaultItem(client, { ...card, cvc: '1' }), (e: Error) => !e.message.includes('4242') && /セキュリティコード/.test(e.message));
assert.equal(calls.length, 0);
assert.equal(normalizeSite('https://Reserve.Example.com:8443/a?b'), 'https://reserve.example.com:8443');
assert.equal(normalizeSite('http://localhost:3000'), 'http://localhost:3000');
assert.equal(normalizeSite('intranet'), null);
assert.equal(normalizeSite('javascript:alert(1)'), null);
assert.equal(normalizeSite('a b.example.com'), null);
assert.deepEqual(parseExpiry('12/2031'), { month: '12', year: '2031' });
assert.equal(parseExpiry('0/31'), null);
assert.equal(identifierType('+81 90-1234-5678'), 'phone');
assert.equal(identifierType('hana'), 'username');
assert.deepEqual(draftParams({ ...login, site: 'https://reserve.example.com' }).origin, 'https://reserve.example.com');

// ---------------------------------------------------------------- the guard: writes to anything but the test profile
reset(() => ({ ok: true }));
const refused: [string, () => Promise<unknown>][] = [
  ['vault.add', () => addVaultItem(guarded, login, 'default')],
  ['vault.remove', () => removeVaultItem(guarded, 'v2', 'default')],
  ['vault.lock', () => lockSource(guarded, 'onepassword', 'default')],
  ['vault.unlock', () => unlockSource(guarded, 'onepassword', 'master-pass-1', 'default')],
  ['vault.source.set', () => setSourceEnabled(guarded, 'onepassword', true, 'default')],
];
for (const [what, run] of refused) await assert.rejects(run(), /Test authority required/, what);
assert.equal(calls.length, 0, 'nothing reached the gateway');
// a write method cannot be sent as a read when guarded
for (const m of ['vault.add', 'vault.remove', 'vault.lock', 'vault.unlock', 'vault.source.set', 'model.save_key', 'model.disconnect']) {
  await assert.rejects(guarded.readRpc(m, { profile: TEST_PROFILE }), /Use writeRpc/, m);
}
// without the test authority (connected to another profile) even the test profile is refused when guarded
guardedInternals.snap.writable = false;
await assert.rejects(removeVaultItem(guarded, 'v2', TEST_PROFILE), /Test authority required/);
// model.save_key / model.disconnect name no profile (their contracts forbid it, 4000): they act on the connection's
// profile, which the guarded ticket locks to the test one — so they go out only while that authority is confirmed
await assert.rejects(saveProviderKey(guarded, 'anthropic', 'sk-ant-secret-value'), (e: Error) => /Test authority required/.test(e.message) && !e.message.includes('sk-ant'));
await assert.rejects(disconnectProvider(guarded, 'anthropic'), /Test authority required/);
guardedInternals.snap.writable = true;
assert.equal(calls.length, 0);
reset(() => ({ ok: true }));
await saveProviderKey(guarded, 'anthropic', 'sk-ant-secret-value');
assert.deepEqual(last(), { method: 'model.save_key', params: { slug: 'anthropic', api_key: 'sk-ant-secret-value' } });
await disconnectProvider(guarded, 'anthropic');
assert.deepEqual(last(), { method: 'model.disconnect', params: { slug: 'anthropic' } });
// production client writes carry only the contract's keys (no `profile`)
reset(() => ({ provider: { slug: 'anthropic', name: 'Anthropic', authenticated: true } }));
await saveProviderKey(client, 'anthropic', '  sk-ant-secret-value  ');
assert.deepEqual(last(), { method: 'model.save_key', params: { slug: 'anthropic', api_key: 'sk-ant-secret-value' } });
reset(() => ({ slug: 'anthropic', name: 'Anthropic', disconnected: true }));
await disconnectProvider(client, 'anthropic');
assert.deepEqual(last(), { method: 'model.disconnect', params: { slug: 'anthropic' } });

// HTTP writes are refused by HermesClient when testProfileOnly: true before anything is sent
reset(() => ({}), () => ({ ok: true }));
const httpRefused: [string, () => Promise<unknown>][] = [
  ['PUT /api/env', () => saveEnvKey(guarded, 'WEATHER_API_KEY', 'wx-secret-1234')],
  ['DELETE /api/env', () => deleteEnvKey(guarded, 'WEATHER_API_KEY')],
  ['oauth start', () => startProviderOauth(guarded, 'nous')],
  ['oauth flow', () => runProviderOauth(guarded, 'nous', { openUrl: async () => {} })],
  ['oauth submit', () => submitProviderOauthCode(guarded, 'xai-oauth', 's1', 'code-secret-1')],
  ['oauth sign-out', () => signOutProvider(guarded, 'nous')],
];
for (const [what, run] of httpRefused) {
  await assert.rejects(run(), (e: Error) => /Test authority required/.test(e.message) && !/wx-secret|code-secret/.test(e.message), what);
}
assert.equal(http.length, 0, 'no HTTP write was sent');
assert.deepEqual(await checkKey(guarded, 'OPENAI_API_KEY', 'sk-live-1234567'), { ok: true, reachable: false }, 'the guarded probe gives no verdict');
assert.equal(http.length, 0);
assert.equal(describeError(Error('Test authority required')), TEST_GUARD_TEXT);

// ---------------------------------------------------------------- secrets never come back in errors
const echo = (text: string) => () => { throw new JsonRpcGatewayError(text, { code: 5095, data: { reason: `bad ${text}`, params: { leaked: text } } }); };
reset(echo('unlock failed for master-pass-1 (op said: master-pass-1 invalid)'));
await assert.rejects(unlockSource(client, 'onepassword', 'master-pass-1'), (e: Error & { code?: number; data?: unknown; reason?: string }) => {
  assert.equal(e.message, 'unlock failed for •••• (op said: •••• invalid)');
  assert.equal(e.code, 5095);
  assert.equal(e.data, undefined, 'data (which may echo params) is dropped');
  assert.ok(!String(e.reason).includes('master-pass-1'));
  return true;
});
reset(echo('could not store 4242424242424242 / cvc 123 for 4242 4242 4242 4242'));
await assert.rejects(addVaultItem(client, card), (e: Error) => !/4242|123/.test(e.message));
reset(echo('login items require identifier and password: pw secret 9'));
await assert.rejects(addVaultItem(client, login), (e: Error) => !e.message.includes('pw secret 9'));
reset(echo('bad key sk-ant-secret-value'));
await assert.rejects(saveProviderKey(client, 'anthropic', ' sk-ant-secret-value '), (e: Error) => !e.message.includes('sk-ant-secret-value'));
assert.equal(scrubSecrets('a xx b x', ['xx', 'x', null, '']), 'a •••• b x', 'one-character values are left alone');
await assert.rejects(guardSecrets(Promise.reject(Object.assign(Error('HTTP 500 secret-9'), { status: 500 })), ['secret-9']),
  (e: Error & { status?: number }) => e.message === 'HTTP 500 ••••' && e.status === 500);
// a one-character secret cannot be scrubbed: the text is withheld (client refusals stay readable)
reset(echo('wrong password: q'));
await assert.rejects(unlockSource(client, 'onepassword', 'q'), (e: Error & { code?: number; reason?: string }) => {
  assert.equal(e.message, 'Request failed');
  assert.equal(e.code, 5095);
  assert.equal(e.reason, undefined);
  assert.ok(!JSON.stringify(e).includes('q'));
  assert.equal(describeError(e), 'マスターパスワードが正しくありません', 'a short password hides the message but not the diagnosis');
  return true;
});
await assert.rejects(unlockSource(guarded, 'onepassword', 'q', 'default'), /Test authority required/);
// a fixed client text stays readable, but a reason that may quote the short secret is still dropped
reset(() => { throw new JsonRpcGatewayError('Not connected', { code: 1, data: { reason: 'echo: q' } }); });
await assert.rejects(unlockSource(client, 'onepassword', 'q'), (e: Error & { reason?: string }) => e.message === 'Not connected' && e.reason === undefined);
// describeError never shows a gateway's English text (it may carry details)
assert.equal(describeError(Error('unlock failed: something'), '解除できませんでした'), '解除できませんでした');
assert.equal(describeError(Error('No HTTP session')), NO_HTTP_TEXT);
assert.equal(describeError(Error('Cancelled')), 'サーバーにつながっていません');
for (const message of ['Not connected', 'gateway NOT CONNECTED', 'WebSocket closed: 1006', 'disconnected']) {
  assert.equal(describeError(Error(message)), 'サーバーにつながっていません');
  reset(() => { throw Error(`${message} (echo: 秘)`); });
  const err = await unlockSource(client, 'onepassword', '秘').catch((e) => e);
  assert.ok(!err.message.includes('秘'));
  assert.equal(describeError(err), 'サーバーにつながっていません');
}
// 5095 carries both vault validation failures and manager CLI stderr. Only fixed messages may reach the sheet.
const unlockFallback = '解除できませんでした';
for (const [message, text] of [
  ['Bitwarden unlock failed: Invalid master password.', 'マスターパスワードが正しくありません'],
  ['1Password unlock failed: wrong password', 'マスターパスワードが正しくありません'],
  ['The account password is incorrect.', 'マスターパスワードが正しくありません'],
  ['onepassword is not an enabled password manager', 'このパスワード管理アプリは有効になっていません'],
  ['Bitwarden CLI (bw) not found — install it or set vault.bitwarden.binary_path', 'サーバーにパスワード管理アプリのコマンドが見つかりません'],
  ['1Password CLI not installed', 'サーバーにパスワード管理アプリのコマンドが見つかりません'],
  ['CLI missing', 'サーバーにパスワード管理アプリのコマンドが見つかりません'],
  ['failed to invoke op: permission denied', 'サーバーでパスワード管理アプリのコマンドを実行できませんでした'],
  ['Bitwarden unlock failed: not logged in — run `bw login` once in a terminal first', 'サーバーでパスワード管理アプリにサインインしてください'],
  ['no saved login with this handle', '保存済みのログイン情報が見つかりません'],
  ['master password is required', 'マスターパスワードを入れてください'],
  ['secret payload is required', '必須項目が不足しています'],
  ['handle and target are required', '必須項目が不足しています'],
  ['login items require identifier and password', '必須項目が不足しています'],
  ['op unlock timed out after 30s', '保管庫の操作がタイムアウトしました。もう一度お試しください'],
  ['Bitwarden was locked while unlocking; try again', '解除中にロックされました。もう一度お試しください'],
  ['1Password is locked', 'パスワード管理アプリがロックされています。「外部パスワード管理」でロックを解除してください'],
  ['Bitwarden is locked', 'パスワード管理アプリがロックされています。「外部パスワード管理」でロックを解除してください'],
  ['1Password is locked and this session cannot prompt for the master password', 'パスワード管理アプリがロックされています。「外部パスワード管理」でロックを解除してください'],
  ['1Password locked again; call browser_vault action=unlock.', 'パスワード管理アプリがロックされています。「外部パスワード管理」でロックを解除してください'],
  ['unknown vault source: custom', '指定された保管庫が見つかりません'],
  ['1Password unlock failed: no session token', unlockFallback],
]) {
  reset(echo(`${message} (非公開: master-pass-1)`));
  const err = await unlockSource(client, 'onepassword', 'master-pass-1').catch((e) => e);
  assert.equal(describeError(err, unlockFallback), text, message);
  assert.ok(!err.message.includes('master-pass-1') && !JSON.stringify(err).includes('master-pass-1'));
}
reset(echo('不明なエラー: 秘'));
const shortError = await unlockSource(client, 'onepassword', '秘').catch((e) => e);
assert.equal(describeError(shortError, unlockFallback), unlockFallback);
assert.ok(!shortError.message.includes('秘') && !JSON.stringify(shortError).includes('秘'));
reset(() => { throw Error('サーバーの詳細: master-pass-1'); });
assert.equal(describeError(await unlockSource(client, 'onepassword', 'master-pass-1').catch((e) => e), unlockFallback), unlockFallback);
assert.equal(describeError(Object.assign(Error('x'), { status: 401 })), 'サインインし直してください');
assert.equal(describeError(Object.assign(Error('x'), { code: 4006 })), 'このサーバーでは鍵を変更できません（管理されたインストール）');
// the gateway's codes survive guardSecrets and get their own words instead of the fallback
for (const [code, words] of [[4000, /バージョン.*最新/], [4002, /登録されていない/], [4003, /API キーではつなげません/], [4004, /保存先がありません/]] as const) {
  reset(() => { throw new JsonRpcGatewayError(`refused sk-ant-secret-value (${code})`, { code }); });
  const text = describeError(await saveProviderKey(client, 'anthropic', 'sk-ant-secret-value').catch((e) => e), '保存できませんでした');
  assert.match(text, words, String(code));
  assert.ok(!text.includes('sk-ant'));
}
for (const code of [4002, 4003, 4004]) {
  reset(() => { throw new JsonRpcGatewayError('詳細は非公開', { code }); });
  assert.equal(describeError(await unlockSource(client, 'onepassword', 'master-pass-1').catch((e) => e), unlockFallback), unlockFallback);
}
assert.equal(describeError(Object.assign(Error('x'), { code: 4001 }), '保存できませんでした'), '保存できませんでした', 'other codes keep the fallback');
assert.equal(describeError(Error('名前を入れてください')), '名前を入れてください');

// ---------------------------------------------------------------- env keys (GET /api/env): previews only
const envWire = {
  TAVILY_API_KEY: { is_set: true, redacted_value: '«redacted:tvly...wxyz»', description: 'Tavily key', category: 'tool', is_password: true, tools: ['web_search'] },
  ELEVENLABS_API_KEY: { is_set: false, redacted_value: null, category: 'tool', is_password: true, tools: ['text_to_speech'] },
  FIRECRAWL_API_URL: { is_set: false, category: 'tool', is_password: false, advanced: true },
  MY_TOKEN: { is_set: true, redacted_value: '«redacted:abcd...7890»', category: 'custom', is_password: true, custom: true },
  ANTHROPIC_API_KEY: { is_set: true, redacted_value: '«redacted:sk-a...beef»', category: 'provider', is_password: true, provider: 'anthropic', provider_label: 'Anthropic', provider_primary: true },
  DASHSCOPE_API_KEY: { is_set: false, category: 'provider', is_password: true, provider: 'alibaba', provider_profiles: [{ provider: 'alibaba' }, { provider: 'alibaba-cn' }], provider_primary: true },
  TELEGRAM_BOT_TOKEN: { is_set: true, redacted_value: '«redacted:1234...abcd»', category: 'messaging', is_password: true, channel_managed: true },
  SKILL_KEY: { is_set: false, category: 'skill', is_password: true, description: 'Some skill. Extra words' },
  HERMES_DEBUG: { is_set: true, redacted_value: '«redacted:1»', category: 'setting', is_password: false },
};
reset(() => ({}), (path) => (path.startsWith('/api/env') ? envWire : {}));
const keys = await loadEnvKeys(client);
assert.deepEqual(http, [{ path: `/api/env?profile=${DEFAULT_PROFILE}`, method: 'GET', body: undefined }]);
const tavily = keys.find((k) => k.name === 'TAVILY_API_KEY')!;
assert.equal(tavily.preview, 'tvly...wxyz');
assert.equal(keys.find((k) => k.name === 'ELEVENLABS_API_KEY')!.preview, null);
assert.deepEqual(keys.find((k) => k.name === 'DASHSCOPE_API_KEY')!.providers, ['alibaba', 'alibaba-cn']);
const groups = apiKeyGroups(keys);
assert.deepEqual(groups.set.map((k) => k.name), ['MY_TOKEN', 'TAVILY_API_KEY'], 'no provider, channel or non-secret setting rows');
assert.deepEqual(groups.available.map((k) => k.name), ['ELEVENLABS_API_KEY', 'SKILL_KEY'], 'known tool / skill secrets not set yet');
assert.equal(keyUse(tavily), 'Web 検索');
assert.equal(keyUse(keys.find((k) => k.name === 'MY_TOKEN')!), '自分で追加');
assert.equal(keyUse(keys.find((k) => k.name === 'SKILL_KEY')!), 'スキル');
assert.equal(toEnvKeys({ X_KEY: { is_set: true, redacted_value: 'abcd...wxyz' } })[0].preview, 'abcd...wxyz');
assert.equal(previewText('«redacted»'), '••••');

// names and values; a redacted preview never gains write authority
assert.equal(envNameProblem('WEATHER_API_KEY'), null);
assert.match(envNameProblem('weather') ?? '', /英大文字/);
assert.match(envNameProblem('A1') ?? '', /3 文字以上/);
for (const v of ['«redacted:sk-a...beef»', '«redacted-secret»', '***', 'sk-a...beef', '••••••', '  «redacted:x»  ']) {
  assert.ok(isRedactedPreview(v), v);
  assert.match(secretValueProblem(v) ?? '', /伏せ字/, v);
}
assert.equal(isRedactedPreview('sk-ant-api03-real-key'), false);
assert.equal(secretValueProblem('   '), '値を入れてください');
reset(() => ({}), () => ({ ok: true }));
await assert.rejects(saveEnvKey(open, 'ANTHROPIC_API_KEY', '«redacted:sk-a...beef»'), /伏せ字/);
await assert.rejects(saveEnvKey(open, 'ANTHROPIC_API_KEY', 'sk-a...beef'), /伏せ字/);
await assert.rejects(saveProviderKey(open, 'anthropic', '«redacted:sk-a...beef»'), /伏せ字/);
await assert.rejects(saveEnvKey(open, 'bad name', 'value-1234'), /英大文字/);
assert.equal(http.length + calls.length, 0, 'refused before any request');

// the real write path (runs directly on the production client now that TEST_PROFILE_ONLY is false)
await saveEnvKey(open, ' WEATHER_API_KEY ', '  wx-secret-1234  ');
assert.deepEqual(http.pop(), { path: `/api/env?profile=${DEFAULT_PROFILE}`, method: 'PUT', body: { key: 'WEATHER_API_KEY', value: 'wx-secret-1234' } });
await deleteEnvKey(open, 'WEATHER_API_KEY');
assert.deepEqual(http.pop(), { path: `/api/env?profile=${DEFAULT_PROFILE}`, method: 'DELETE', body: { key: 'WEATHER_API_KEY' } });
await signOutProvider(open, 'nous');
assert.deepEqual(http.pop(), { path: `/api/providers/oauth/nous?profile=${DEFAULT_PROFILE}`, method: 'DELETE', body: undefined });
reset(() => ({}), () => { throw Object.assign(Error('Gateway HTTP 400 wx-secret-1234'), { status: 400 }); });
await assert.rejects(saveEnvKey(open, 'WEATHER_API_KEY', 'wx-secret-1234'), (e: Error & { status?: number }) => !e.message.includes('wx-secret') && e.status === 400);

// the live key probe: only a definite refusal blocks
reset(() => ({}), () => ({ ok: false, reachable: true, message: 'That API key was rejected.' }));
assert.deepEqual(await checkKey(open, 'OPENAI_API_KEY', ' sk-live-1234567 '), { ok: false, reachable: true });
assert.deepEqual(http.pop(), { path: '/api/providers/validate', method: 'POST', body: { key: 'OPENAI_API_KEY', value: 'sk-live-1234567' } });
reset(() => ({}), () => ({ ok: false, reachable: false }));
assert.deepEqual(await checkKey(open, 'OPENAI_API_KEY', 'sk-live-1234567'), { ok: true, reachable: false });
reset(() => ({}), () => ({ ok: true, reachable: true }));
assert.deepEqual(await checkKey(open, 'OPENAI_API_KEY', 'sk-live-1234567'), { ok: true, reachable: true });
assert.deepEqual(await checkKey(open, null, 'sk-live-1234567'), { ok: true, reachable: false });
// a probe cut short by a connection switch (requestHttp's 'Cancelled') stops the save instead of giving no verdict
reset(() => ({}), () => { throw Error('Cancelled'); });
await assert.rejects(checkKey(open, 'OPENAI_API_KEY', 'sk-live-1234567'), /Cancelled/);

// ---------------------------------------------------------------- providers: model.options + OAuth cards + env
const options: ModelOptionsResult = {
  provider: 'anthropic', model: 'claude-x',
  providers: [
    { slug: 'nous', name: 'Nous Portal', models: ['a', 'b'], total_models: 43, authenticated: true, source: 'hermes' },
    { slug: 'openrouter', name: 'OpenRouter', models: [], total_models: 0, authenticated: false, auth_type: 'api_key', key_env: '', source: 'canonical' },
    { slug: 'anthropic', name: 'Anthropic', models: ['m'], total_models: 14, authenticated: true, is_current: true, source: 'hermes' },
    { slug: 'alibaba-cn', name: 'DashScope (China)', models: [], authenticated: false, auth_type: 'api_key', key_env: 'DASHSCOPE_API_KEY', source: 'canonical' },
    { slug: 'xai-oauth', name: 'xAI Grok OAuth', models: [], authenticated: false, auth_type: 'oauth_external', source: 'canonical' },
    { slug: 'bedrock', name: 'AWS Bedrock', models: [], authenticated: false, auth_type: 'aws_sdk', source: 'canonical' },
    { slug: 'llamacpp', name: 'Local', models: ['q'], authenticated: true, auth_type: 'local', source: 'local-runtime' },
    { slug: 'moa', name: 'Mixture', models: ['moa'], authenticated: true, auth_type: 'virtual', source: 'virtual' },
    { slug: 'mystery', name: 'Mystery', models: ['z'], authenticated: true, source: 'hermes' },
    { slug: 'nous', name: 'dup', models: [], authenticated: false },
  ],
};
const oauthWire = [
  { id: 'nous', name: 'Nous Portal', flow: 'device_code', disconnectable: true, status: { logged_in: true, source_label: 'Nous Portal', account_email: 'hana@example.com' } },
  { id: 'xai-oauth', name: 'xAI Grok', flow: 'pkce', disconnectable: true, status: { logged_in: false } },
  { id: 'anthropic', name: 'Anthropic (Claude)', flow: 'external', disconnectable: false, disconnect_hint: 'Managed by that provider\'s CLI', status: { logged_in: false } },
  { id: 'claude-code', name: 'Claude Code', flow: 'external', cli_command: 'claude login', status: { logged_in: true, inherited: false } },
  { id: 'openai-codex', name: 'ChatGPT', flow: 'device_code', status: { logged_in: true, inherited: true } },
];
const joined = joinProviders(options, oauthWire, keys);
const by = Object.fromEntries(joined.map((p) => [p.slug, p]));
assert.deepEqual(joined.map((p) => p.slug), ['anthropic', 'nous', 'llamacpp', 'mystery', 'claude-code', 'openai-codex', 'openrouter', 'alibaba-cn', 'xai-oauth', 'bedrock'],
  'current first, then connected, then the rest in gateway order; virtual and duplicate rows dropped');
assert.deepEqual([by.anthropic.kind, by.anthropic.connected, by.anthropic.current, by.anthropic.keyPreview, by.anthropic.keyEnv],
  ['api_key', true, true, 'sk-a...beef', 'ANTHROPIC_API_KEY'], 'a saved env key coexists with the external OAuth card');
assert.equal(providerCliCommand(by.anthropic), 'hermes model', 'external card without a command');
assert.equal(providerCliCommand(by.openrouter), null, 'API key alone');
assert.equal(providerCliCommand(by['claude-code']), null, 'external card alone');
const anthropic = { slug: 'anthropic', name: 'Anthropic', authenticated: false, auth_type: 'api_key', key_env: 'ANTHROPIC_API_KEY' };
const external = { id: 'anthropic', flow: 'external', cli_command: 'hermes auth add anthropic' };
const [unset] = joinProviders({ providers: [anthropic] }, [external], []);
assert.equal(providerCliCommand(unset), external.cli_command);
assert.equal(providerCliCommand(joinProviders({ providers: [anthropic] }, [{ ...external, cli_command: 'hermes login --provider anthropic' }], [])[0]),
  'hermes model', 'the deprecated hermes login is never shown');
assert.equal(providerSub(unset), 'API キー / サーバー側の CLI');
assert.equal(connectsHere(unset, true), true);
assert.equal(providerActions(unset, true).signIn, false);
const status = { logged_in: true, source: 'hermes_oauth', source_label: 'Hermes CLI' };
const [viaCli] = joinProviders({ providers: [anthropic] }, [{ ...external, status }], []);
assert.deepEqual([viaCli.kind, viaCli.keyEnv, viaCli.keySet, viaCli.connected], ['api_key', 'ANTHROPIC_API_KEY', false, true]);
assert.deepEqual([viaCli.oauth?.source, viaCli.oauth?.sourceLabel, providerCliCommand(viaCli)], ['hermes_oauth', 'Hermes CLI', external.cli_command]);
assert.equal(providerSub(viaCli), 'サーバーで設定済み');
assert.equal(providerBadge(viaCli), 'サーバー');
assert.deepEqual(providerActions(viaCli, true), { saveKey: true, disconnect: true, signIn: false, signOut: false, note: null });
assert.equal(connectsHere(viaCli, true), false);
const [connectedCli] = joinProviders({ providers: [{ ...anthropic, authenticated: true, auth_type: null }] }, [{ ...external, status }], []);
assert.equal(providerCliCommand(connectedCli), external.cli_command, 'connected row still names its key env');
assert.deepEqual([by.nous.kind, by.nous.connected, by.nous.oauth?.account, by.nous.models], ['oauth', true, 'hana@example.com', 43]);
assert.deepEqual([by.openrouter.kind, by.openrouter.connected, by.openrouter.keyEnv], ['api_key', false, null]);
assert.deepEqual([by['alibaba-cn'].kind, by['alibaba-cn'].keyEnv], ['api_key', 'DASHSCOPE_API_KEY'], 'shared env var (provider_profiles)');
assert.equal(by['xai-oauth'].kind, 'oauth', 'an in-app PKCE card makes it a sign-in');
assert.equal(by.bedrock.kind, 'external');
assert.equal(by.llamacpp.kind, 'local');
assert.equal(by.mystery.kind, 'unknown');
assert.deepEqual([by['claude-code'].kind, by['claude-code'].connected, by['claude-code'].models], ['external', true, null], 'OAuth-only card');
assert.equal(providerSub(by.anthropic), 'API キー · 設定済み');
assert.equal(providerSub(by.nous), 'サインイン済み');
assert.equal(providerSub(by.openrouter), 'API キー');
assert.equal(providerSub(by['xai-oauth']), 'サインイン');
assert.equal(providerSub(by.bedrock), 'サーバーで設定');
assert.deepEqual([by.anthropic, by.nous, by.llamacpp, by.openrouter].map(providerBadge), ['API キー', 'サインイン済み', 'ローカル', '未設定']);

// what the sheet offers (HTTP writes allowed vs guarded)
assert.deepEqual(providerActions(by.anthropic, false), { saveKey: true, disconnect: true, signIn: false, signOut: false, note: null });
assert.deepEqual(providerActions(by.openrouter, false), { saveKey: true, disconnect: false, signIn: false, signOut: false, note: null });
assert.deepEqual(providerActions(by.nous, true), { saveKey: false, disconnect: false, signIn: false, signOut: true, note: null });
assert.match(providerActions(by.nous, false).note ?? '', /サインインして接続してください/);
assert.equal(providerActions(by.nous, false).signOut, false);
assert.equal(providerActions(by['xai-oauth'], true).signIn, true);
assert.equal(providerActions(by['xai-oauth'], false).signIn, false);
assert.match(providerActions(by['openai-codex'], true).note ?? '', /default/, 'an inherited login is signed out on default');
assert.equal(providerActions(by['openai-codex'], true).signOut, false);
assert.match(providerActions(by.bedrock, true).note ?? '', /hermes model/);
assert.ok(!(providerActions(by.bedrock, true).note ?? '').includes('`'), 'notes are plain words, no markdown backticks');
// つなぐ is drawn only for what the sheet can connect: a key, or a browser sign-in while HTTP writes are open
assert.equal(connectsHere(by.openrouter, false), true, 'a key needs no HTTP write');
assert.equal(connectsHere(by.anthropic, true), false, 'already connected');
assert.equal(connectsHere(by.bedrock, true), false, 'set up on the server');
assert.equal(connectsHere(by.llamacpp, true), false, 'a local model');
assert.equal(connectsHere(by['xai-oauth'], true), true);
assert.equal(connectsHere(by['xai-oauth'], false), false, 'no in-app sign-in without HTTP writes');
assert.equal(connectsHere(by.mystery, true), false);
assert.match(providerActions(by['claude-code'], true).note ?? '', /サーバーで設定されています/);
// model.disconnect also drops OAuth grants: an unknown auth kind gets nothing destructive
assert.equal(providerActions(by.mystery, true).disconnect, false);
assert.match(providerActions(by.mystery, true).note ?? '', /確かめられない/);

// loadProviders: three reads; HTTP unavailable (dev-attach) still lists from model.options
reset((method) => (method === 'model.options' ? options : {}), (path) => (path.startsWith('/api/env') ? envWire : { providers: oauthWire }));
const loaded = await loadProviders(client);
assert.deepEqual(calls, [{ method: 'model.options', params: { profile: DEFAULT_PROFILE, include_unconfigured: true } }]);
assert.deepEqual(http.map((h) => `${h.method} ${h.path}`).sort(), [`GET /api/env?profile=${DEFAULT_PROFILE}`, `GET /api/providers/oauth?profile=${DEFAULT_PROFILE}`]);
assert.equal(loaded.httpRead, true);
assert.equal(loaded.currentProvider, 'anthropic');
assert.equal(loaded.providers[0].slug, 'anthropic');
internals.session = undefined;
reset((method) => (method === 'model.options' ? options : {}));
const attached = await loadProviders(client);
assert.equal(attached.httpRead, false);
assert.equal(attached.providers.find((p) => p.slug === 'nous')!.kind, 'unknown', 'no OAuth cards: the kind is unknown, still connected');
assert.equal(attached.providers.find((p) => p.slug === 'nous')!.connected, true);
await assert.rejects(loadEnvKeys(client), /No HTTP session/);
assert.equal(describeError(await loadEnvKeys(client).catch((e) => e)), NO_HTTP_TEXT);
internals.session = session;
reset(() => { throw Error('Not connected'); });
await assert.rejects(loadProviders(client), /Not connected/, 'model.options failing fails the load');

// ---------------------------------------------------------------- OAuth sign-in flow (the real path, unguarded fake)
assert.equal(deviceCodeForClipboard('openai-codex', ' ABCD-12345 '), 'ABCD12345');
assert.equal(deviceCodeForClipboard('openai-codex', '\tA B- C\nD-1 2345\u3000'), 'ABCD12345');
assert.equal(deviceCodeForClipboard('openai-codex', '  \t\n'), '');
assert.equal(deviceCodeForClipboard('nous', '\t ABCD-12 345 \n'), 'ABCD-12 345');
assert.equal(deviceCodeForClipboard('nous', '  '), '');
const fast = { sleep: async () => {}, intervalMs: 1 };
let polls = 0;
const flowHttp = (statuses: (string | Error)[], start: { flow: string; user_code?: string } = { flow: 'device_code', user_code: 'ABCD-1234' }) => (path: string, method: string) => {
  if (method === 'POST' && path.endsWith(`/start?profile=${DEFAULT_PROFILE}`)) {
    return { session_id: 's1', ...start, verification_url: 'https://portal.example.com/device', expires_in: 600, poll_interval: 5 };
  }
  if (method === 'GET' && path.includes('/poll/')) {
    const status = statuses[Math.min(polls++, statuses.length - 1)];
    if (status instanceof Error) throw status;
    return { status, account_email: 'hana@example.com' };
  }
  if (method === 'DELETE') return { ok: true };
  return {};
};
polls = 0;
reset(() => ({}), flowHttp(['pending', 'pending', 'approved']));
const opened: string[] = [];
let started: unknown = null;
let isWaiting = () => false;
const outcome = await runProviderOauth(open, 'nous', {
  ...fast, openUrl: async (u) => { opened.push(u); },
  onStarted: (s, active) => { started = s; isWaiting = active; assert.ok(active()); },
});
assert.deepEqual(outcome, { account: 'hana@example.com' });
assert.deepEqual(opened, [], 'show the code before the user opens the browser');
assert.equal(isWaiting(), false, 'late clipboard completion after approval must not open the page');
assert.deepEqual(started, { sessionId: 's1', flow: 'device_code', url: 'https://portal.example.com/device', userCode: 'ABCD-1234', expiresIn: 600, pollInterval: 5 });
assert.equal(http.filter((h) => h.path === `/api/providers/oauth/nous/poll/s1?profile=${DEFAULT_PROFILE}`).length, 3);
assert.ok(!http.some((h) => h.method === 'DELETE'), 'an approved flow is not cancelled');

for (const flow of ['pkce', 'device_code']) {
  polls = 0;
  reset(() => ({}), flowHttp(['approved'], { flow }));
  await runProviderOauth(open, 'nous', { ...fast, openUrl: async (u) => { opened.push(u); } });
  assert.deepEqual(opened.splice(0), ['https://portal.example.com/device'], `${flow} without a code opens automatically`);
}

// More than pollUntil's usual three failed polls can pass while the browser is in front.
const httpError = (status: number) => Object.assign(Error(`Gateway HTTP ${status}`), { status });
const fastFlow = { ...fast, openUrl: async () => {} };
for (const failure of [TypeError('Network request failed'), Error('request timed out'), httpError(500), httpError(503)]) {
  polls = 0;
  reset(() => ({}), flowHttp([failure, failure, failure, failure, 'approved']));
  assert.deepEqual(await runProviderOauth(open, 'nous', fastFlow), { account: 'hana@example.com' });
  assert.equal(polls, 5);
  assert.ok(!http.some((h) => h.method === 'DELETE'));
}
polls = 0;
reset(() => ({}), flowHttp([httpError(404), 'approved']));
await assert.rejects(runProviderOauth(open, 'nous', fastFlow), /時間内にサインインされませんでした/);
assert.deepEqual(http.map((h) => h.method), ['POST', 'GET'], 'a missing session is neither retried nor cancelled');
polls = 0;
reset(() => ({}), flowHttp([Error('Cancelled'), 'approved']));
await assert.rejects(runProviderOauth(open, 'nous', fastFlow), /Cancelled/);
assert.deepEqual(http.map((h) => h.method), ['POST', 'GET'], 'never send an old session ID to a new connection');
polls = 0;
reset(() => ({}), flowHttp([httpError(403)]));
await assert.rejects(runProviderOauth(open, 'nous', fastFlow), /HTTP 403/);
assert.equal(polls, 4, 'other HTTP errors keep the retry limit');
assert.equal(http.at(-1)?.method, 'DELETE');

polls = 0;
const denied = flowHttp(['pending', 'denied']);
let waitingDuringDelete = true;
reset(() => ({}), (path, method) => {
  if (method === 'DELETE') waitingDuringDelete = isWaiting();
  return denied(path, method);
});
await assert.rejects(runProviderOauth(open, 'nous', { ...fastFlow, onStarted: (_, active) => { isWaiting = active; } }), /サインインが拒否されました/);
assert.equal(waitingDuringDelete, false, 'invalidate before cancellation finishes');
assert.deepEqual(http.at(-1), { path: `/api/providers/oauth/sessions/s1?profile=${DEFAULT_PROFILE}`, method: 'DELETE', body: undefined });

polls = 0;
reset(() => ({}), flowHttp(['pending']));
const ac = new AbortController();
const cancelled = runProviderOauth(open, 'nous', {
  onStarted: (_, active) => { isWaiting = active; },
  sleep: async () => { assert.ok(isWaiting()); ac.abort(); assert.equal(isWaiting(), false); },
  intervalMs: 1, signal: ac.signal, openUrl: async () => {},
});
await assert.rejects(cancelled, (e: Error) => e.name === 'FlowCancelled');
assert.equal(describeError(await cancelled.catch((e) => e)), 'キャンセルしました');
assert.equal(http.at(-1)?.method, 'DELETE', 'cancel ends the server session');

polls = 0;
reset(() => ({}), flowHttp(['pending'], { flow: 'pkce' }));
await assert.rejects(runProviderOauth(open, 'nous', { ...fast, openUrl: async () => { throw Error('no browser'); } }), /ブラウザを開けませんでした/);
assert.equal(http.at(-1)?.method, 'DELETE');

for (const waiting of ['pending', Error('request timed out'), httpError(502)]) {
  polls = 0;
  let t = 0;
  reset(() => ({}), flowHttp([waiting]));
  await assert.rejects(runProviderOauth(open, 'nous', {
    onStarted: (_, active) => { isWaiting = active; },
    sleep: async () => { t += 1000; assert.equal(isWaiting(), t < 4000, 'deadline holds even before the next poll'); },
    now: () => t, timeoutMs: 4000, openUrl: async () => {},
  }), (e: Error) => e.name === 'FlowTimeout');
  assert.equal(t, 4000);
  assert.equal(http.at(-1)?.method, 'DELETE', 'the deadline still cancels the session');
}

const pre = new AbortController();
pre.abort();
reset(() => ({}), flowHttp(['pending']));
await assert.rejects(runProviderOauth(open, 'nous', { signal: pre.signal, openUrl: async () => {} }), (e: Error) => e.name === 'FlowCancelled');
assert.equal(http.length, 0, 'an already-cancelled flow starts nothing');

reset(() => ({}), () => ({ session_id: 's2', flow: 'pkce' }));
await assert.rejects(startProviderOauth(open, 'xai-oauth'), /サインインを始められませんでした/, 'no page to open');

// PKCE: the pasted code goes to /submit and is scrubbed from errors
reset(() => ({}), () => ({ ok: true, status: 'approved' }));
await submitProviderOauthCode(open, 'xai-oauth', 's2', '  https://127.0.0.1/cb?code=abc-secret&state=x  ');
assert.deepEqual(http.pop(), {
  path: `/api/providers/oauth/xai-oauth/submit?profile=${DEFAULT_PROFILE}`, method: 'POST',
  body: { session_id: 's2', code: 'https://127.0.0.1/cb?code=abc-secret&state=x' },
});
reset(() => ({}), () => ({ ok: false, status: 'error', message: 'bad code abc-secret' }));
await assert.rejects(submitProviderOauthCode(open, 'xai-oauth', 's2', 'abc-secret'), (e: Error) => !e.message.includes('abc-secret'));
await assert.rejects(submitProviderOauthCode(open, 'xai-oauth', 's2', '  '), /貼り付けてください/);
reset(() => ({}), () => { throw Object.assign(Error('Gateway HTTP 400 abc-secret'), { status: 400 }); });
await assert.rejects(submitProviderOauthCode(open, 'xai-oauth', 's2', 'abc-secret'), (e: Error) => !e.message.includes('abc-secret'));

console.log('vault / providers / API keys: all checks passed');
