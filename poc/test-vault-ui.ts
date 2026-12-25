// bun poc/test-vault-ui.ts — pure presentation logic of the Vault / Managers / API key screens: kind tab labels / counts / bottom add labels, search visibility and
// key-name filtering, metadata-only item detail fields (never made-up secret values), storage notes, manager state
// words / CLI setup commands, and the two-stage local replace guards (add first, never auto-remove the old item on
// cancel/failure/unknown/same-id/missing-old/owner-change).
import assert from 'node:assert/strict';
import type { EnvKey } from '../src/hermes/vault/providers-api';
import type { VaultClient, VaultDraft, VaultEntry } from '../src/hermes/vault/vault-api';
import {
  apiKeySearchVisible, filterApiKeys, managerSetupCommand, managerStatusText, SECRET_NOUN, VAULT_BILLING_POSTAL_LABEL,
  VAULT_KIND_LABEL, VAULT_KIND_NOTES, VAULT_REPLACE_PAYMENT_REENTER, vaultItemFields, vaultItemNote, vaultKindAddLabel,
  vaultKindTabs, vaultReplaceLabel, vaultSearchVisible,
} from '../src/features/vault/vault-ui-logic';
import { addVaultItemWithBillingPostalCode } from '../src/features/vault/vault-payment';
import {
  addReplacementVaultItem, removeOldVaultItem, VAULT_REPLACE_BOTH_REMAIN, VAULT_REPLACE_KEEP_OLD, vaultReplaceBlock,
  vaultReplaceGuard, vaultReplaceGuardMessage, vaultReplaceSeed,
} from '../src/features/vault/vault-replace';

const entry = (over: Partial<VaultEntry>): VaultEntry => ({
  id: 'v1', kind: 'login', label: '月面カレンダー', origin: 'https://calendar.moon.example', host: 'calendar.moon.example',
  identifier: 'library@moon.example', createdAt: '2026-12-09T00:00:00Z', backend: 'local', local: true, hasOtp: false, ...over,
});
const key = (name: string, preview: string | null = '••••1234'): EnvKey => ({
  name, isSet: true, preview, description: '', category: 'tool', isPassword: true, tools: [], advanced: false, custom: false,
  provider: '', providers: [], providerLabel: '', primary: false, channelManaged: false,
});

// kinds: mock labels, counts only when the owner has items of that kind, in VAULT_KINDS order
assert.deepEqual(VAULT_KIND_LABEL, { login: 'ログイン', payment: 'カード', address: '住所' });
assert.deepEqual(['login', 'payment', 'address'].map(vaultKindAddLabel), ['ログインを追加', 'カードを追加', '住所を追加']);
assert.equal(Object.keys(VAULT_KIND_NOTES).length, 3);
const items = [entry({}), entry({ id: 'v2', kind: 'login' }), entry({ id: 'v3', kind: 'payment', label: 'メインのカード', host: 'shop.moon.example', origin: 'https://shop.moon.example' })];
assert.deepEqual(vaultKindTabs(items), [
  { value: 'login', label: 'ログイン 2' },
  { value: 'payment', label: 'カード 1' },
  { value: 'address', label: '住所' },
]);
assert.deepEqual(vaultKindTabs([]).map((t) => t.label), ['ログイン', 'カード', '住所']);

// search thresholds from the mock (vault > 1 item, keys > 2)
assert.deepEqual([0, 1, 2, 3].map(vaultSearchVisible), [false, false, true, true]);
assert.deepEqual([0, 1, 2, 3, 4].map(apiKeySearchVisible), [false, false, false, true, true]);

// API key search: trims, ignores case, matches the name, keeps order; empty query returns a copy
const keys = [key('WEATHER_API_KEY'), key('MAPS_TOKEN'), key('SPEECH_KEY')];
assert.deepEqual(filterApiKeys(keys, '  ').map((k) => k.name), ['WEATHER_API_KEY', 'MAPS_TOKEN', 'SPEECH_KEY']);
assert.notEqual(filterApiKeys(keys, ''), keys);
assert.deepEqual(filterApiKeys(keys, ' map ').map((k) => k.name), ['MAPS_TOKEN']);
assert.deepEqual(filterApiKeys(keys, 'key').map((k) => k.name), ['WEATHER_API_KEY', 'SPEECH_KEY']);
assert.deepEqual(filterApiKeys(keys, 'api_key').map((k) => k.name), ['WEATHER_API_KEY']);
assert.deepEqual(filterApiKeys(keys, 'nothing'), []);

// vault detail fields are metadata only: a login lists its site, identifier, stored-password status and OTP if present
const loginFields = vaultItemFields(entry({ hasOtp: true }));
assert.deepEqual(loginFields, [
  { label: '使うサイト', value: 'https://calendar.moon.example', mono: true },
  { label: 'ユーザー名', value: 'library@moon.example', mono: true },
  { label: 'パスワード', value: '保存済み', locked: true },
  { label: 'ワンタイムコード', value: '使えます' },
]);
assert.deepEqual(vaultItemFields(entry({ identifier: null, hasOtp: false })), [
  { label: '使うサイト', value: 'https://calendar.moon.example', mono: true },
  { label: 'パスワード', value: '保存済み', locked: true },
]);
// card / address have no server-side field values: only the site and the stored-secret status (no made-up last 4 / expiry)
const cardFields = vaultItemFields(entry({ kind: 'payment', identifier: null, label: 'メインのカード', origin: 'https://shop.moon.example', host: 'shop.moon.example' }));
assert.deepEqual(cardFields, [
  { label: 'カード情報', value: '保存済み', locked: true },
  { label: '使うサイト', value: 'https://shop.moon.example', mono: true },
]);
assert.ok(!JSON.stringify(cardFields).match(/4242|08 \/ 28|末尾|\d{4}/));
const addressFields = vaultItemFields(entry({ kind: 'address', identifier: null, origin: null, host: '静かの海 1-2-3' }));
assert.deepEqual(addressFields, [
  { label: '住所', value: '保存済み', locked: true },
  { label: '使うサイト', value: '静かの海 1-2-3', mono: true },
]);
assert.deepEqual(vaultItemFields(entry({ kind: 'other', identifier: null, origin: null, host: '' })), [
  { label: '中身', value: '保存済み', locked: true },
]);
assert.equal(SECRET_NOUN.other, '中身');

// where an item is kept / how to change it
assert.equal(vaultItemNote(entry({}), null),
  '保存したパスワードは表示できません。\n入れ替えるときは、新しい内容を保存してから\n元の項目を削除します。途中でやめると、\n両方の項目が残ることがあります。');
assert.equal(vaultItemNote(entry({ kind: 'payment' }), '1Password'), '1Password の項目です。\n変えるときは 1Password で行います。');
assert.equal(vaultItemNote(entry({ kind: 'other', identifier: null, origin: null, host: '' }), null),
  '保存した中身は表示できません。\nこの種類の項目は入れ替えられません。');

// managers: state words supported by vault.sources only (no unlock timeout), and the supported CLI commands
assert.equal(managerStatusText('unlocked'), '解除中');
assert.equal(managerStatusText('locked'), 'ロックされています');
assert.equal(managerStatusText('off'), '使いません');
assert.equal(managerStatusText('missing'), 'サーバーに入っていません');
assert.equal(managerStatusText('ready'), '使えます');
assert.equal(managerSetupCommand('onepassword'), 'op signin');
assert.equal(managerSetupCommand('bitwarden'), 'bw login');
assert.equal(managerSetupCommand('keeper'), null);

// replace: local, known kind, no OTP, neither test nor demo
assert.equal(vaultReplaceBlock(entry({})), null);
assert.equal(vaultReplaceBlock(entry({ kind: 'payment' })), null);
assert.equal(vaultReplaceBlock(entry({ kind: 'address' })), null);
assert.match(vaultReplaceBlock(entry({ local: false })) ?? '', /外部/);
assert.match(vaultReplaceBlock(entry({ kind: 'other' })) ?? '', /種類/);
assert.match(vaultReplaceBlock(entry({ hasOtp: true })) ?? '', /OTP.*引き継げない/);
assert.match(vaultReplaceBlock(entry({}), { testMode: true }) ?? '', /テスト/);
assert.match(vaultReplaceBlock(entry({}), { demo: true }) ?? '', /デモ/);

// replace initializes only public metadata, fixes the kind, and leaves non-login identifiers out
assert.deepEqual(vaultReplaceSeed(entry({})), {
  kind: 'login', label: '月面カレンダー', site: 'https://calendar.moon.example', identifier: 'library@moon.example',
});
assert.deepEqual(vaultReplaceSeed(entry({ kind: 'payment', identifier: 'do-not-copy' })), {
  kind: 'payment', label: '月面カレンダー', site: 'https://calendar.moon.example', identifier: '',
});
assert.deepEqual(vaultReplaceSeed(entry({ kind: 'address', origin: null, host: '静かの海 1-2-3', identifier: 'x' })), {
  kind: 'address', label: '月面カレンダー', site: '静かの海 1-2-3', identifier: '',
});
assert.equal(vaultReplaceSeed(entry({ kind: 'other' })), null);
assert.equal(vaultReplaceLabel(entry({})), 'パスワードを入れ替える');
assert.equal(vaultReplaceLabel(entry({ kind: 'payment' })), 'カード情報を入れ替える');
assert.equal(vaultReplaceLabel(entry({ kind: 'address' })), '住所を入れ替える');
assert.equal(vaultReplaceLabel(entry({ kind: 'other' })), '入れ替える');

// replace stage 1: add only; a distinct id is saved, same-id / unknown / failure never mark it ready
assert.deepEqual(await addReplacementVaultItem(async () => ({ id: 'new-1' }), 'old-1'), { status: 'saved', newId: 'new-1' });
assert.deepEqual(await addReplacementVaultItem(async () => ({ id: 'old-1' }), 'old-1'), { status: 'same-id' });
assert.deepEqual(await addReplacementVaultItem(async () => ({}), 'old-1'), { status: 'unknown' });
assert.deepEqual(await addReplacementVaultItem(async () => null, 'old-1'), { status: 'unknown' });
const addErr = new Error('timeout');
assert.deepEqual(await addReplacementVaultItem(async () => { throw addErr; }, 'old-1'), { status: 'failed', error: addErr });

// replace stage 2: guard blocks same-id, profile/owner change, unreadable list, missing/changed old, missing/wrong new
const old = entry({ id: 'old-1' });
const freshNew = entry({ id: 'new-1' });
const fresh = { profile: 'default', owner: 'acct:1', entries: [old, freshNew] as VaultEntry[] | null };
assert.equal(vaultReplaceGuard(old, 'new-1', 'default', 'acct:1', fresh), 'ok');
assert.equal(vaultReplaceGuard(old, 'old-1', 'default', 'acct:1', fresh), 'same-id');
assert.equal(vaultReplaceGuard(old, '', 'default', 'acct:1', fresh), 'same-id');
assert.equal(vaultReplaceGuard(old, 'new-1', 'default', 'acct:1', { ...fresh, profile: 'other' }), 'profile-changed');
assert.equal(vaultReplaceGuard(old, 'new-1', 'default', 'acct:1', { ...fresh, owner: 'acct:2' }), 'owner-changed');
assert.equal(vaultReplaceGuard(old, 'new-1', 'default', 'acct:1', { ...fresh, entries: null }), 'unverified');
assert.equal(vaultReplaceGuard(old, 'new-1', 'default', 'acct:1', { ...fresh, entries: [freshNew] }), 'old-missing');
assert.equal(vaultReplaceGuard(old, 'new-1', 'default', 'acct:1', { ...fresh, entries: [entry({ id: 'old-1', kind: 'payment' }), freshNew] }), 'old-changed');
assert.equal(vaultReplaceGuard(old, 'new-1', 'default', 'acct:1', { ...fresh, entries: [{ ...old, local: false, backend: 'onepassword' }, freshNew] }), 'old-changed');
assert.equal(vaultReplaceGuard(old, 'new-1', 'default', 'acct:1', { ...fresh, entries: [{ ...old, hasOtp: true }, freshNew] }), 'old-changed');
assert.equal(vaultReplaceGuard(old, 'new-1', 'default', 'acct:1', { ...fresh, entries: [old] }), 'new-missing');
assert.equal(vaultReplaceGuard(old, 'new-1', 'default', 'acct:1', { ...fresh, entries: [old, entry({ id: 'new-1', kind: 'payment' })] }), 'new-mismatch');

// replace stage 2: remove is called once, only after the guard passes and only when the server confirms removed: true
for (const reason of [
  'same-id', 'profile-changed', 'owner-changed', 'unverified', 'old-missing', 'old-changed', 'new-missing', 'new-mismatch',
] as const) {
  let called = 0;
  const blocked = await removeOldVaultItem(async () => { called++; return { removed: true }; }, reason, 'old-1');
  assert.equal(called, 0, `vault.remove must not run for ${reason}`);
  assert.deepEqual(blocked, { status: 'blocked', reason });
  assert.ok(vaultReplaceGuardMessage(reason).length > 0);
}
let removedId = '';
assert.deepEqual(await removeOldVaultItem(async (id) => { removedId = id; return { removed: true }; }, 'ok', 'old-1'), { status: 'removed' });
assert.equal(removedId, 'old-1');
assert.deepEqual(await removeOldVaultItem(async () => ({ removed: false }), 'ok', 'old-1'), { status: 'not-removed' });
assert.deepEqual(await removeOldVaultItem(async () => ({}), 'ok', 'old-1'), { status: 'not-removed' });
let removeAttempts = 0;
const removeErr = new Error('disconnected');
assert.deepEqual(await removeOldVaultItem(async () => { removeAttempts++; throw removeErr; }, 'ok', 'old-1'), { status: 'failed', error: removeErr });
assert.equal(removeAttempts, 1, 'remove is not retried automatically after a failure');
assert.ok(VAULT_REPLACE_BOTH_REMAIN.includes('両方'));
assert.ok(VAULT_REPLACE_KEEP_OLD.includes('元の項目'));

// payment billing postal code (Hermes PAYMENT_FIELDS.billing_postal_code): only a payment with an input adds it
assert.equal(VAULT_BILLING_POSTAL_LABEL, '請求先郵便番号（任意）');
for (const word of ['名義', '請求先郵便番号', '再入力']) assert.ok(VAULT_REPLACE_PAYMENT_REENTER.includes(word), word);

type Call = { method: string; params: Record<string, unknown> };
const paymentCalls: Call[] = [];
let paymentReply: (method: string, params: Record<string, unknown>) => Promise<unknown> = async () => ({ id: 'new-card' });
const paymentClient = {
  readRpc: async (method: string, params: Record<string, unknown>) => {
    paymentCalls.push({ method, params });
    throw Error('readRpc must not run');
  },
  writeRpc: async (method: string, params: Record<string, unknown>) => {
    paymentCalls.push({ method, params });
    return paymentReply(method, params);
  },
} as unknown as VaultClient;
const cardDraft: VaultDraft = {
  kind: 'payment', label: 'メインのカード', site: 'shop.example.com', cardNumber: '4242 4242 4242 4242',
  expiry: '3 / 29', cvc: '123', holder: 'TARO YAMADA',
};
const noBilling = () => ({ card_number: '4242424242424242', exp_month: '03', exp_year: '2029', cvc: '123', cardholder_name: 'TARO YAMADA' });

// with a billing postal code: exactly one vault.add carrying the profile and all payment secrets
paymentCalls.length = 0;
paymentReply = async () => ({ id: 'new-card' });
assert.deepEqual(await addVaultItemWithBillingPostalCode(paymentClient, cardDraft, ' 100-0001 ', 'research'), { id: 'new-card' });
assert.equal(paymentCalls.length, 1, 'only vault.add is sent');
assert.deepEqual(paymentCalls[0], {
  method: 'vault.add',
  params: {
    kind: 'payment', label: 'メインのカード', origin: 'https://shop.example.com',
    secret: { ...noBilling(), billing_postal_code: '100-0001' }, profile: 'research',
  },
});
// no billing input (or a non-payment): existing addVaultItem path, no billing_postal_code key
paymentCalls.length = 0;
await addVaultItemWithBillingPostalCode(paymentClient, cardDraft, '   ', 'research');
assert.deepEqual(paymentCalls[0], {
  method: 'vault.add',
  params: { kind: 'payment', label: 'メインのカード', origin: 'https://shop.example.com', secret: noBilling(), profile: 'research' },
});
paymentCalls.length = 0;
const addressDraft: VaultDraft = {
  kind: 'address', label: '自宅', site: 'https://shop.example.com', postalCode: '100-0001', city: '千代田区', line1: '千代田 1-1', country: '日本',
};
await addVaultItemWithBillingPostalCode(paymentClient, addressDraft, '999-9999');
assert.equal('billing_postal_code' in (paymentCalls[0].params.secret as Record<string, unknown>), false);
assert.equal(paymentCalls[0].params.profile, 'default');

// validation still uses draftProblem first: no write, and no secret is quoted
paymentCalls.length = 0;
await assert.rejects(addVaultItemWithBillingPostalCode(paymentClient, { ...cardDraft, cvc: '1' }, '100-0001'),
  (e: Error) => /セキュリティコード/.test(e.message) && !e.message.includes('4242'));
assert.equal(paymentCalls.length, 0);

// scrub: every payment secret (billing code included) is masked and gateway data / reason leaks are dropped
paymentCalls.length = 0;
const echoed = 'failed 4242 4242 4242 4242 / 4242424242424242 / 123 / TARO YAMADA / 100-0001 / 03 / 2029';
paymentReply = async () => {
  throw Object.assign(new Error(echoed), { code: 5095, data: { params: { leaked: echoed } }, reason: `bad ${echoed}` });
};
const scrubError = await addVaultItemWithBillingPostalCode(paymentClient, cardDraft, '100-0001', 'research').catch((e) => e);
for (const secret of ['4242 4242 4242 4242', '4242424242424242', '123', 'TARO YAMADA', '100-0001', '03', '2029']) {
  assert.ok(!scrubError.message.includes(secret), secret);
}
assert.ok(scrubError.message.includes('••••'));
assert.equal(scrubError.code, 5095);
assert.equal(scrubError.data, undefined);
assert.ok(!String(scrubError.reason).includes('100-0001'));

console.log('OK: vault / managers / API key UI logic');
