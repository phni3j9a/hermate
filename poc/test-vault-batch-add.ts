// bun poc/test-vault-batch-add.ts — cross-agent vault rules: owner/all resolution, local-metadata grouping,
// 別のエージェントにも追加 eligibility, sequential batch add (one step-up authorisation, live guard before every send,
// unknown vs failed vs not-sent, secret scrubbing, cache invalidation, retry list) and sequential batch delete.
import assert from 'node:assert/strict';
import type { ProfileRow } from '../src/hermes/transport/client';
import type { VaultAddResult } from '../src/hermes/vendor/gateway-contract.generated';
import type { VaultClient, VaultDraft, VaultEntry } from '../src/hermes/vault/vault-api';
import {
  dedupeProfiles, filterVaultRows, groupVaultEntries, publicVaultSignature, resolveVaultOwner, resolveVaultProfile,
  VAULT_ADD_TO_OTHERS_LABEL, VAULT_ALL_OWNERS, vaultCopyInfo, vaultCopyNote, vaultCopySeed, vaultGroupCopies,
  vaultKindTabsFromRows, vaultMiniFaces, vaultProfileNames,
} from '../src/features/vault/vault-groups';
import {
  isUnknownVaultError, runVaultBatchAdd, VAULT_BATCH_COPY_NOTE, VAULT_BATCH_ERROR_FALLBACK, VAULT_BATCH_STOP_TEXT,
  VAULT_BATCH_UNKNOWN, VAULT_CLEAR_ALL_LABEL, VAULT_SELECT_ALL_LABEL, vaultBatchBlockReason,
  vaultBatchSaveLabel, vaultBatchToggle, vaultDraftSecrets,
  vaultSelectedCountLabel, type VaultBatchGuardSnapshot,
} from '../src/features/vault/vault-batch-add';
import {
  runVaultBatchDelete, VAULT_BATCH_DELETE_FALLBACK, VAULT_BATCH_DELETE_UNKNOWN,
} from '../src/features/vault/vault-batch-delete';
import { vaultReplaceBlock, vaultReplaceGuard, vaultReplaceSeed } from '../src/features/vault/vault-replace';

const profile = (name: string, extra: Partial<ProfileRow> = {}): ProfileRow => ({
  name, path: `/profiles/${name}`, display_name: name, ...extra,
} as ProfileRow);
const profiles = (...names: string[]) => names.map((name) => profile(name));

const entry = (over: Partial<VaultEntry> = {}): VaultEntry => ({
  id: 'v1', kind: 'login', label: '月面カレンダー', origin: 'https://calendar.moon.example', host: 'calendar.moon.example',
  identifier: 'library@moon.example', createdAt: '2026-12-09T00:00:00Z', backend: 'local', local: true, hasOtp: false, ...over,
});

const loginDraft: VaultDraft = {
  kind: 'login', label: '月面カレンダー', site: 'calendar.moon.example', identifier: 'library@moon.example', password: 'pw-secret-9',
};
const cardDraft: VaultDraft = {
  kind: 'payment', label: 'メインのカード', site: 'shop.example.com', cardNumber: '4242 4242 4242 4242',
  expiry: '3 / 29', cvc: '123', holder: 'TARO YAMADA',
};
const addressDraft: VaultDraft = {
  kind: 'address', label: '自宅', site: 'shop.example.com', postalCode: '100-0001', region: '東京都', city: '千代田区',
  line1: '千代田 1-2-3', line2: '101', country: '日本',
};

// ---------------------------------------------------------------- profiles / owner resolution
assert.deepEqual(dedupeProfiles(profiles('a', 'b')).map((p) => p.name), ['a', 'b']);
assert.deepEqual(vaultProfileNames([
  profile('a'), profile('a'), profile('b'), { ...profile('x'), name: '' }, { ...profile('y'), name: '  ' }, profile('b'),
]), ['a', 'b'], 'duplicates and empty real names are dropped');

const two = profiles('a', 'b');
assert.deepEqual(resolveVaultOwner(two, undefined), {
  mode: 'all', owner: VAULT_ALL_OWNERS, profile: null, names: ['a', 'b'], canAll: true,
});
assert.deepEqual(resolveVaultOwner(two, { profile: 'b' }), {
  mode: 'profile', owner: 'b', profile: 'b', names: ['a', 'b'], canAll: true,
}, 'explicit real profile opens that individual vault');
assert.equal(resolveVaultOwner(two, { profile: 'ghost' }).mode, 'all', 'a non-real profile falls back');
assert.deepEqual(resolveVaultOwner(profiles('a'), undefined), {
  mode: 'profile', owner: 'a', profile: 'a', names: ['a'], canAll: false,
});
assert.deepEqual(resolveVaultOwner(two, { profile: 'a' }, { testMode: true }), {
  mode: 'profile', owner: 'hermate-test', profile: 'hermate-test', names: ['hermate-test'], canAll: false,
}, 'test mode never exposes すべて or a non-test route');
assert.equal(resolveVaultOwner([], { profile: 'a' }).profile, 'a');
assert.equal(resolveVaultOwner([], undefined).profile, 'default');

// Managers (single real profile, no すべて): route profile wins when real, test mode locks to hermate-test
assert.equal(resolveVaultProfile(two, undefined), 'a');
assert.equal(resolveVaultProfile([...two, { name: 'default', path: '' }], undefined), 'default');
assert.equal(resolveVaultProfile(two, { profile: 'b' }), 'b');
assert.equal(resolveVaultProfile(two, { profile: 'ghost' }), 'a');
assert.equal(resolveVaultProfile(two, { profile: 'a' }, { testMode: true }), 'hermate-test');
assert.equal(resolveVaultProfile([], { profile: 'a' }), 'a');
assert.equal(resolveVaultProfile([], undefined), 'default');

// ---------------------------------------------------------------- grouping (only local identical public metadata)
const aLogin = { profile: 'a', entry: entry({ id: 'a1' }) };
const bLogin = { profile: 'b', entry: entry({ id: 'b1' }) };
const cLogin = { profile: 'c', entry: entry({ id: 'c1', hasOtp: true }) };
const grouped = groupVaultEntries([aLogin, bLogin, cLogin], ['a', 'b', 'c']);
assert.equal(grouped.length, 2, 'OTP difference is not bundled');
const g1 = grouped.find((row) => row.owners.length === 2)!;
assert.deepEqual(g1.owners, ['a', 'b']);
assert.equal(g1.grouped, true);
assert.equal(g1.local, true);
assert.deepEqual(g1.entries.map((x) => x.entry.id), ['a1', 'b1']);
assert.equal(g1.primary.profile, 'a');
assert.equal(grouped.find((row) => row.owners.length === 1)!.owners[0], 'c');

const kindDiff = groupVaultEntries([
  { profile: 'a', entry: entry({ id: 'a1' }) },
  { profile: 'b', entry: entry({ id: 'b1', kind: 'payment', identifier: null }) },
], ['a', 'b']);
assert.equal(kindDiff.length, 2, 'different kinds are not bundled');

const originDiff = groupVaultEntries([
  { profile: 'a', entry: entry({ id: 'a1' }) },
  { profile: 'b', entry: entry({ id: 'b1', origin: 'https://other.example', host: 'other.example' }) },
], ['a', 'b']);
assert.equal(originDiff.length, 2, 'different site metadata is not bundled');

const external = groupVaultEntries([
  { profile: 'a', entry: entry({ id: 'x1', local: false, backend: 'onepassword' }) },
  { profile: 'b', entry: entry({ id: 'x2', local: false, backend: 'onepassword' }) },
], ['a', 'b']);
assert.equal(external.length, 2, 'external manager items are never bundled');
assert.ok(external.every((row) => row.local === false && row.grouped === false));

const duplicateSameOwner = groupVaultEntries([
  { profile: 'a', entry: entry({ id: 'a1' }) },
  { profile: 'a', entry: entry({ id: 'a2' }) },
  { profile: 'b', entry: entry({ id: 'b1' }) },
], ['a', 'b']);
assert.equal(duplicateSameOwner.length, 3, 'same-owner duplicates are shown, never hidden in one row');
assert.ok(duplicateSameOwner.every((row) => row.grouped === false));

const fourOwners = groupVaultEntries([
  ...['a', 'b', 'c', 'd'].map((name) => ({ profile: name, entry: entry({ id: `${name}1` }) })),
], ['a', 'b', 'c', 'd']);
assert.deepEqual(fourOwners.map((row) => row.owners), [['a', 'b', 'c', 'd']]);
assert.deepEqual(vaultMiniFaces(fourOwners[0].owners, 3), { shown: ['a', 'b', 'c'], overflowCount: 1 });
assert.deepEqual(vaultMiniFaces(['a', 'b'], 3), { shown: ['a', 'b'], overflowCount: 0 });

// search / counts use grouped rows
assert.deepEqual(filterVaultRows(grouped, 'login', 'LIBRARY').map((row) => row.owners.length), [2, 1]);
assert.equal(filterVaultRows(grouped, 'payment', '').length, 0);
assert.deepEqual(vaultKindTabsFromRows(grouped), [
  { value: 'login', label: 'ログイン 2' },
  { value: 'payment', label: 'カード' },
  { value: 'address', label: '住所' },
]);

// Detail/destructive operations must never recombine rows that the list kept separate.
const dupItems = [
  { profile: 'a', entry: entry({ id: 'a2' }) },
  { profile: 'b', entry: entry({ id: 'b1' }) },
  { profile: 'a', entry: entry({ id: 'a1' }) },
];
assert.deepEqual(vaultGroupCopies(dupItems, { profile: 'a', entry: entry({ id: 'a1' }) }, ['a', 'b']).map((x) => `${x.profile}:${x.entry.id}`),
  ['a:a1'], 'same-owner duplicates: only the opened ID can be replaced or deleted');
assert.deepEqual(vaultGroupCopies([aLogin, bLogin], bLogin, ['a', 'b']), [aLogin, bLogin], 'individual and all views agree');
assert.deepEqual(vaultGroupCopies(dupItems, bLogin, ['a', 'b']), [bLogin]);
assert.deepEqual(vaultGroupCopies([aLogin, bLogin], aLogin, ['a', 'b']), [aLogin, bLogin]);
const extCurrent = { profile: 'a', entry: entry({ id: 'x1', local: false, backend: 'onepassword' }) };
assert.deepEqual(vaultGroupCopies([
  extCurrent, { profile: 'b', entry: entry({ id: 'x2', local: false, backend: 'onepassword' }) },
], extCurrent, ['a', 'b']), [extCurrent]);
assert.equal(publicVaultSignature(entry({ local: false })), null);
assert.notEqual(publicVaultSignature(entry({})), publicVaultSignature(entry({ identifier: 'other@moon.example' })));
assert.notEqual(publicVaultSignature(entry({})), publicVaultSignature(entry({ hasOtp: true })));

// ---------------------------------------------------------------- 別のエージェントにも追加
const statesFor = (items: VaultEntry[]) => [
  { profile: 'a', data: items, error: null, fresh: true },
  { profile: 'b', data: [], error: null, fresh: true },
  { profile: 'c', data: [], error: null, fresh: true },
];
const threeProfiles = profiles('a', 'b', 'c');
const info = vaultCopyInfo(threeProfiles, statesFor([entry({})]), entry({}));
assert.deepEqual(info, { eligible: true, owners: ['a'], unowned: ['b', 'c'], unknown: [], allFresh: true });
assert.equal(VAULT_ADD_TO_OTHERS_LABEL, '別のエージェントにも追加');

const failedOne = vaultCopyInfo(threeProfiles, [
  { profile: 'a', data: [entry({})], error: null, fresh: true },
  { profile: 'b', data: null, error: '読み込めませんでした', fresh: false },
  { profile: 'c', data: [], error: null, fresh: true },
], entry({}));
assert.equal(failedOne.eligible, false, 'a failed load is not treated as unowned');
assert.deepEqual(failedOne.unknown, ['b']);
assert.deepEqual(failedOne.unowned, ['c']);
assert.deepEqual(failedOne.owners, ['a']);

const cachedFailed = vaultCopyInfo(threeProfiles, [
  { profile: 'a', data: [entry({})], error: null, fresh: true },
  { profile: 'b', data: [], error: '読み込めませんでした', fresh: false },
  { profile: 'c', data: [], error: null, fresh: true },
], entry({}));
assert.equal(cachedFailed.eligible, false);
assert.deepEqual(cachedFailed.unknown, ['b'], 'stale cached list without match is unknown, not unowned');

const staleOwner = vaultCopyInfo(threeProfiles, [
  { profile: 'a', data: [entry({})], error: null, fresh: true },
  { profile: 'b', data: [entry({})], error: null, fresh: false },
  { profile: 'c', data: [], error: null, fresh: true },
], entry({}));
assert.equal(staleOwner.eligible, false);
assert.deepEqual(staleOwner.unknown, ['b']);
assert.deepEqual(staleOwner.owners, ['a', 'b']);

const allOwn = vaultCopyInfo(threeProfiles, statesFor([entry({})]).map((s) => ({ ...s, data: [entry({})] })), entry({}));
assert.equal(allOwn.eligible, false);
assert.deepEqual(allOwn.unowned, []);
assert.equal(vaultCopyInfo(threeProfiles, statesFor([entry({})]), entry({}), { testMode: true }).eligible, false);
assert.equal(vaultCopyInfo(threeProfiles, statesFor([entry({})]), entry({ local: false })).eligible, false);

// public metadata only; secrets/holder/address are never seeded
assert.deepEqual(vaultCopySeed(entry({})), {
  kind: 'login', label: '月面カレンダー', site: 'https://calendar.moon.example', identifier: 'library@moon.example',
});
assert.deepEqual(vaultCopySeed(entry({ kind: 'payment', identifier: 'do-not-copy' })), {
  kind: 'payment', label: '月面カレンダー', site: 'https://calendar.moon.example', identifier: '',
});
assert.deepEqual(vaultCopySeed(entry({ kind: 'address', origin: null, host: '静かの海 1-2-3', identifier: 'x' })), {
  kind: 'address', label: '月面カレンダー', site: '静かの海 1-2-3', identifier: '',
});
assert.equal(vaultCopySeed(entry({ kind: 'other' })), null);
assert.equal(vaultCopySeed(entry({ local: false })), null);
for (const [kind, word] of [['login', 'パスワード'], ['payment', 'カード番号'], ['address', '住所']] as const) {
  const note = vaultCopyNote(entry({ kind }));
  assert.ok(note.includes(word) && note.includes('再入力') && note.includes('取得できません'));
}
assert.ok(vaultCopyNote(entry({ hasOtp: true })).includes('OTP'));

// ---------------------------------------------------------------- selection / labels
assert.ok(VAULT_BATCH_COPY_NOTE.includes('選択した各保管庫に同じ内容を保存します。保存後の変更や削除は個別に行います。'));
assert.deepEqual(vaultBatchSaveLabel(0), { label: '保存先を選んでください', disabled: true });
assert.deepEqual(vaultBatchSaveLabel(1), { label: '保存', disabled: false });
assert.deepEqual(vaultBatchSaveLabel(2), { label: '2人の保管庫に保存', disabled: false });
assert.equal(vaultSelectedCountLabel(3), '3人選択中');
assert.equal(VAULT_SELECT_ALL_LABEL, '全員を選ぶ');
assert.equal(VAULT_CLEAR_ALL_LABEL, 'すべて解除');
assert.deepEqual(vaultBatchToggle(['a'], 'b', ['a', 'b', 'c']), ['a', 'b']);
assert.deepEqual(vaultBatchToggle(['a', 'b'], 'a', ['a', 'b', 'c']), ['b']);
assert.deepEqual(vaultBatchToggle([], 'ghost', ['a', 'b']), [], 'non-real names cannot be selected');
assert.deepEqual(vaultBatchToggle([], 'b', ['a', 'b']), ['b']);

// ---------------------------------------------------------------- guard reasons before each send
const open = (names: readonly string[] = ['a', 'b', 'c']): VaultBatchGuardSnapshot => ({
  accountMatches: true, connected: true, focused: true, unlocked: true, profiles: names,
});
assert.equal(vaultBatchBlockReason(open(), 'a'), null);
assert.equal(vaultBatchBlockReason({ ...open(), accountMatches: false }, 'a'), 'account');
assert.equal(vaultBatchBlockReason({ ...open(), connected: false }, 'a'), 'disconnected');
assert.equal(vaultBatchBlockReason({ ...open(), focused: false }, 'a'), 'not-focused');
assert.equal(vaultBatchBlockReason({ ...open(), unlocked: false }, 'a'), 'locked');
assert.equal(vaultBatchBlockReason(open(['a']), 'b'), 'profile-missing');
for (const reason of ['account', 'disconnected', 'not-focused', 'locked', 'profile-missing', 'unverified'] as const) {
  assert.ok(VAULT_BATCH_STOP_TEXT[reason].length > 0, reason);
}
assert.equal(isUnknownVaultError(Error('request timed out after 30s: vault.add')), true);
assert.equal(isUnknownVaultError(Object.assign(Error('x'), { name: 'FlowTimeout' })), true);
assert.equal(isUnknownVaultError(Error('WebSocket closed during request')), true);
assert.equal(isUnknownVaultError(Error('Not connected')), true);
assert.equal(isUnknownVaultError(Error('Disconnected')), true);
assert.equal(isUnknownVaultError(Object.assign(Error('x'), { status: 504 })), true);
assert.equal(isUnknownVaultError(Error('Test authority required')), false);
assert.equal(isUnknownVaultError(Object.assign(Error('x'), { code: 5095 })), false);

// ---------------------------------------------------------------- default path calls the real add wrapper sequentially
type Call = { method: string; params: Record<string, unknown> };
function clientWith(write: (method: string, params: Record<string, unknown>) => Promise<unknown>) {
  const calls: Call[] = [];
  const client = {
    readRpc: async (method: string, params: Record<string, unknown>) => { calls.push({ method, params }); throw Error('readRpc must not be used'); },
    writeRpc: async (method: string, params: Record<string, unknown>) => { calls.push({ method, params }); return write(method, params); },
  } as unknown as VaultClient;
  return { client, calls };
}

let active = 0, maxActive = 0;
const { client: realClient, calls: realCalls } = clientWith(async (method, params) => {
  active++;
  maxActive = Math.max(maxActive, active);
  await Promise.resolve();
  active--;
  return { id: `new-${String(params.profile)}` };
});
const snapshots: string[] = [];
const result1 = await runVaultBatchAdd({
  client: realClient,
  profiles: ['a', 'b'],
  draft: cardDraft,
  billingPostalCode: '100-0001',
  snapshot: (target) => {
    snapshots.push(target);
    return open(['a', 'b']);
  },
});
// the real wrapper is async, so record write order separately from the fake client
assert.deepEqual(result1.saved, ['a', 'b']);
assert.equal(result1.allSaved, true);
assert.equal(result1.outcomes.length, 2);
assert.equal(maxActive, 1, 'adds are strictly sequential');
assert.deepEqual(realCalls.map((c) => [c.method, c.params.profile, c.params.label]), [
  ['vault.add', 'a', 'メインのカード'], ['vault.add', 'b', 'メインのカード'],
]);
assert.equal((realCalls[0].params.secret as Record<string, string>).billing_postal_code, '100-0001');
assert.equal((realCalls[1].params.secret as Record<string, string>).card_number, '4242424242424242');
assert.deepEqual(snapshots, ['a', 'b']);
assert.deepEqual(result1.invalidated, ['a', 'b']);
assert.ok(!JSON.stringify(result1).includes('4242'));
assert.ok(!JSON.stringify(result1).includes('100-0001'));
assert.deepEqual(result1.failed, []);

// logged-in login draft with no billing postal: login secret carries identifier/password only
const loginClient = clientWith(async () => ({ id: 'login-1' }));
const loginResult = await runVaultBatchAdd({
  client: loginClient.client, profiles: ['a'], draft: loginDraft, snapshot: () => open(['a']),
});
assert.equal(loginResult.allSaved, true);
assert.equal((loginClient.calls[0].params.secret as Record<string, string>).password, 'pw-secret-9');
assert.ok(!('billing_postal_code' in (loginClient.calls[0].params.secret as Record<string, unknown>)));

// address draft also passes no billing postal
const addressClient = clientWith(async () => ({ id: 'addr-1' }));
await runVaultBatchAdd({ client: addressClient.client, profiles: ['a'], draft: addressDraft, snapshot: () => open(['a']) });
assert.equal((addressClient.calls[0].params.secret as Record<string, string>).postal_code, '100-0001');
assert.ok(!('billing_postal_code' in (addressClient.calls[0].params.secret as Record<string, unknown>)));

// draft secrets cover every secret field for scrubbing
const cardSecrets = vaultDraftSecrets(cardDraft, '100-0001').join(' ');
for (const secret of ['4242 4242 4242 4242', '4242424242424242', '3 / 29', '03', '2029', '123', 'TARO YAMADA', '100-0001']) {
  assert.ok(cardSecrets.includes(secret), secret);
}
assert.ok(vaultDraftSecrets(addressDraft).some((secret) => secret.includes('100-0001')));
assert.ok(vaultDraftSecrets(addressDraft).some((secret) => secret.includes('千代田')));

// ---------------------------------------------------------------- live guard changes stop the rest as not-sent
const accountStop = await runVaultBatchAdd({
  client: realClient, profiles: ['a', 'b', 'c'], draft: loginDraft,
  snapshot: (target) => ({ ...open(), accountMatches: target !== 'b' }),
  add: async (_c, _d, _b, target) => { return { id: `id-${target}` }; },
});
assert.deepEqual(accountStop.outcomes, [
  { profile: 'a', status: 'saved' },
  { profile: 'b', status: 'not-sent', reason: 'account' },
  { profile: 'c', status: 'not-sent', reason: 'account' },
]);
assert.deepEqual(accountStop.saved, ['a']);
assert.deepEqual(accountStop.notSent, ['b', 'c']);
assert.deepEqual(accountStop.invalidated, ['a']);
assert.equal(accountStop.allSaved, false);

for (const [reason, patch] of [
  ['disconnected', { connected: false }],
  ['not-focused', { focused: false }],
  ['locked', { unlocked: false }],
  ['profile-missing', { profiles: ['a', 'c'] }],
] as const) {
  let addCount = 0;
  const stopped = await runVaultBatchAdd({
    client: realClient, profiles: ['a', 'b', 'c'], draft: loginDraft,
    snapshot: (target) => (target === 'b' ? { ...open(), ...patch } : open()),
    add: async (_c, _d, _b, target) => { addCount++; return { id: `id-${target}` }; },
  });
  assert.deepEqual(stopped.outcomes.map((o) => o.status), ['saved', 'not-sent', 'not-sent'], reason);
  assert.deepEqual(stopped.outcomes[1], { profile: 'b', status: 'not-sent', reason }, reason);
  assert.equal(addCount, 1, `no further send after ${reason}`);
  assert.deepEqual(stopped.invalidated, ['a']);
}

let snapshotThrowsAdds = 0;
const unverified = await runVaultBatchAdd({
  client: realClient, profiles: ['a', 'b'], draft: loginDraft,
  snapshot: (target) => { if (target === 'b') throw Error('profiles.list failed'); return open(); },
  add: async () => { snapshotThrowsAdds++; return { id: 'id' }; },
});
assert.deepEqual(unverified.outcomes, [
  { profile: 'a', status: 'saved' },
  { profile: 'b', status: 'not-sent', reason: 'unverified' },
]);
assert.equal(snapshotThrowsAdds, 1);

// guard is checked before the first send too: nothing is written
let neverCalled = 0;
const firstStopped = await runVaultBatchAdd({
  client: realClient, profiles: ['a', 'b'], draft: loginDraft,
  snapshot: () => ({ ...open(), focused: false }),
  add: async () => { neverCalled++; return { id: 'id' }; },
});
assert.equal(neverCalled, 0);
assert.deepEqual(firstStopped.notSent, ['a', 'b']);
assert.deepEqual(firstStopped.invalidated, []);

// ---------------------------------------------------------------- failure / unknown / missing id / scrubbing
const addCalls: string[] = [];
const mixed = await runVaultBatchAdd({
  client: realClient, profiles: ['a', 'b', 'c'], draft: loginDraft,
  snapshot: () => open(['a', 'b', 'c']),
  add: async (_c, _d, _b, target) => {
    addCalls.push(target);
    if (target === 'b') throw Error('login items require identifier and password: pw-secret-9');
    if (target === 'c') return {} as VaultAddResult;
    return { id: 'new-a' };
  },
});
assert.deepEqual(addCalls, ['a', 'b', 'c'], 'each target is attempted once, no automatic retry');
assert.deepEqual(mixed.outcomes, [
  { profile: 'a', status: 'saved' },
  { profile: 'b', status: 'failed', message: VAULT_BATCH_ERROR_FALLBACK },
  { profile: 'c', status: 'unknown', message: VAULT_BATCH_UNKNOWN },
]);
assert.equal(VAULT_BATCH_UNKNOWN, '保存結果を確認できませんでした。保管庫を確認してください');
assert.deepEqual(mixed.failed, ['b']);
assert.deepEqual(mixed.unknown, ['c']);
assert.deepEqual(mixed.saved, ['a']);
assert.deepEqual(mixed.invalidated, ['a', 'c'], 'saved + unknown invalidate cache; failed does not');
assert.deepEqual(mixed.failed, ['b'], 'only failed stays for retry');
assert.ok(!JSON.stringify(mixed).includes('pw-secret-9'));

// timeout and disconnect are unknown and never auto-retried; a disconnect stops the rest at the next guard
let timeoutCalls = 0;
const timeoutResult = await runVaultBatchAdd({
  client: realClient, profiles: ['a'], draft: loginDraft,
  snapshot: () => open(['a']),
  add: async () => { timeoutCalls++; throw Error('request timed out after 30s: vault.add'); },
});
assert.equal(timeoutCalls, 1);
assert.deepEqual(timeoutResult.outcomes, [{ profile: 'a', status: 'unknown', message: VAULT_BATCH_UNKNOWN }]);
assert.deepEqual(timeoutResult.invalidated, ['a']);
assert.deepEqual(timeoutResult.failed, []);

let disconnectAdds = 0;
const disconnectResult = await runVaultBatchAdd({
  client: realClient, profiles: ['a', 'b'], draft: loginDraft,
  snapshot: (target) => (target === 'a' ? open(['a', 'b']) : { ...open(['a', 'b']), connected: false }),
  add: async () => { disconnectAdds++; throw Error('WebSocket closed'); },
});
assert.equal(disconnectAdds, 1);
assert.deepEqual(disconnectResult.outcomes, [
  { profile: 'a', status: 'unknown', message: VAULT_BATCH_UNKNOWN },
  { profile: 'b', status: 'not-sent', reason: 'disconnected' },
]);
assert.deepEqual(disconnectResult.invalidated, ['a']);

// raw exceptions never escape: every secret value is scrubbed from failed messages, no raw error object remains
const leaky = await runVaultBatchAdd({
  client: realClient, profiles: ['a'], draft: cardDraft, billingPostalCode: '100-0001',
  snapshot: () => open(['a']),
  add: async () => { throw new Error('拒否 4242 4242 4242 4242 4242424242424242 3 / 29 03 2029 123 TARO YAMADA 100-0001'); },
});
const leakyOutcome = leaky.outcomes[0];
assert.equal(leakyOutcome.status, 'failed');
assert.deepEqual(Object.keys(leakyOutcome).sort(), ['message', 'profile', 'status'], 'raw exception is not kept');
assert.equal(leakyOutcome.message, VAULT_BATCH_ERROR_FALLBACK);
assert.ok(!JSON.stringify(leaky).includes('4242'));
assert.ok(!JSON.stringify(leaky).includes('TARO'));
assert.ok(!JSON.stringify(leaky).includes('100-0001'));

// a one-character secret cannot be safely scrubbed, so the message is withheld (not echoed)
const shortSecret = await runVaultBatchAdd({
  client: realClient, profiles: ['a'], draft: { ...loginDraft, password: 'q' },
  snapshot: () => open(['a']),
  add: async () => { throw new Error('拒否: q'); },
});
assert.equal(shortSecret.outcomes[0].status, 'failed');
assert.ok(!JSON.stringify(shortSecret).includes('q'));
assert.equal((shortSecret.outcomes[0] as { message: string }).message, VAULT_BATCH_ERROR_FALLBACK);

// Exercise the real double scrub: guardSecrets replaces timeout text if even one secret is a single character.
for (const draft of [{ ...loginDraft, password: 'x' }, { ...loginDraft, identifier: 'y' }, { ...addressDraft, line1: '1' }]) {
  const timeout = clientWith(async () => { throw Error('request timed out after 30s: vault.add'); });
  const result = await runVaultBatchAdd({ client: timeout.client, profiles: ['a'], draft, snapshot: () => open() });
  assert.deepEqual(result.unknown, ['a']);
  assert.deepEqual(result.invalidated, ['a']);
  assert.deepEqual(result.failed, []);
  assert.equal(timeout.calls.length, 1);
}
const echo = clientWith(async () => ({ id: loginDraft.password }));
assert.ok(!JSON.stringify(await runVaultBatchAdd({
  client: echo.client, profiles: ['a'], draft: loginDraft, snapshot: () => open(),
})).includes(loginDraft.password), 'the response id never escapes into results');

// Copy targets may have acquired a matching item while the user was entering the new password.
for (const scenario of ['owned', 'unverified', 'locked', 'new'] as const) {
  let locked = false;
  const copy = clientWith(async () => ({ id: 'new-copy' }));
  copy.client.readRpc = (async (method: string, params: Record<string, unknown>) => {
    assert.equal(method, 'vault.list');
    assert.equal(params.profile, 'b');
    if (scenario === 'unverified') throw Error('list unavailable');
    if (scenario === 'locked') locked = true;
    return { items: scenario === 'owned' ? [{ ...entry(), id: 'other-device' }] : [] };
  }) as VaultClient['readRpc'];
  const result = await runVaultBatchAdd({
    client: copy.client, profiles: ['b'], draft: loginDraft, copyFrom: entry(), snapshot: () => ({ ...open(), unlocked: !locked }),
  });
  assert.equal(copy.calls.length, scenario === 'new' ? 1 : 0);
  if (scenario !== 'new') assert.deepEqual(result.outcomes, [
    { profile: 'b', status: 'not-sent', reason: scenario === 'owned' ? 'already-owned' : scenario },
  ]);
}

// gateway 5095 validation message is mapped to fixed words after scrubbing
const mapped = await runVaultBatchAdd({
  client: realClient, profiles: ['a'], draft: loginDraft,
  snapshot: () => open(['a']),
  add: async () => { throw Object.assign(Error('login items require identifier and password (pw-secret-9)'), { code: 5095 }); },
});
assert.equal((mapped.outcomes[0] as { message: string }).message, '必須項目が不足しています');
assert.ok(!JSON.stringify(mapped).includes('pw-secret-9'));

// duplicate profiles in input are sent once only
const deduped = await runVaultBatchAdd({
  client: realClient, profiles: ['a', 'a'], draft: loginDraft,
  snapshot: () => open(['a']),
  add: async () => ({ id: 'one' }),
});
assert.equal(deduped.outcomes.length, 1);

// ---------------------------------------------------------------- replace target safety (multi storage picks one copy)
const oldCopy = entry({ id: 'old-b' });
const newCopy = entry({ id: 'new-b' });
assert.equal(vaultReplaceGuard(oldCopy, 'new-b', 'b', 'owner-1', {
  profile: 'b', owner: 'owner-1', entries: [oldCopy, newCopy],
}), 'ok');
assert.equal(vaultReplaceGuard(oldCopy, 'new-b', 'b', 'owner-1', {
  profile: 'a', owner: 'owner-1', entries: [oldCopy, newCopy],
}), 'profile-changed', 'a changed route / target profile blocks deletion');
assert.equal(vaultReplaceGuard(oldCopy, 'new-b', 'b', 'owner-1', {
  profile: 'b', owner: 'owner-2', entries: [oldCopy, newCopy],
}), 'owner-changed');
assert.equal(vaultReplaceGuard(oldCopy, 'new-b', 'b', 'owner-1', {
  profile: 'b', owner: 'owner-1', entries: null,
}), 'unverified');
assert.equal(vaultReplaceGuard(oldCopy, 'new-b', 'b', 'owner-1', {
  profile: 'b', owner: 'owner-1', entries: [newCopy],
}), 'old-missing');
assert.equal(vaultReplaceGuard(oldCopy, 'new-b', 'b', 'owner-1', {
  profile: 'b', owner: 'owner-1', entries: [oldCopy],
}), 'new-missing');
assert.equal(vaultReplaceGuard(oldCopy, 'new-b', 'b', 'owner-1', {
  profile: 'b', owner: 'owner-1', entries: [oldCopy, entry({ id: 'new-b', kind: 'payment' })],
}), 'new-mismatch');
assert.deepEqual(vaultReplaceSeed(oldCopy), {
  kind: 'login', label: '月面カレンダー', site: 'https://calendar.moon.example', identifier: 'library@moon.example',
});
assert.match(vaultReplaceBlock(entry({ kind: 'other' })) ?? '', /種類/);
assert.match(vaultReplaceBlock(entry({ hasOtp: true })) ?? '', /OTP/);

// ---------------------------------------------------------------- sequential batch delete
assert.equal(VAULT_BATCH_DELETE_UNKNOWN, '削除結果を確認できませんでした。保管庫を確認してください');
assert.equal(VAULT_BATCH_DELETE_FALLBACK, '削除できませんでした');
let deleteActive = 0, deleteMax = 0;
const deleteOrder: string[] = [];
const deleted = await runVaultBatchDelete({
  client: realClient,
  targets: [{ profile: 'a', id: 'a1' }, { profile: 'b', id: 'b1' }, { profile: 'a', id: 'a1' }],
  snapshot: (target) => { deleteOrder.push(`check:${target}`); return open(['a', 'b']); },
  remove: async (_c, id, target) => {
    deleteActive++;
    deleteMax = Math.max(deleteMax, deleteActive);
    deleteOrder.push(`remove:${target}:${id}`);
    await Promise.resolve();
    deleteActive--;
    return { removed: true };
  },
});
assert.equal(deleteMax, 1, 'deletes are sequential');
assert.deepEqual(deleteOrder, [
  'check:a', 'remove:a:a1',
  'check:b', 'remove:b:b1',
]);
assert.equal(deleted.allRemoved, true);
assert.deepEqual(deleted.removed, [{ profile: 'a', id: 'a1' }, { profile: 'b', id: 'b1' }]);
assert.deepEqual(deleted.invalidated, ['a', 'b']);

// delete guard change stops the rest as not-sent; no automatic retry
let deleteCalls = 0;
const stoppedDelete = await runVaultBatchDelete({
  client: realClient,
  targets: [{ profile: 'a', id: 'a1' }, { profile: 'b', id: 'b1' }, { profile: 'c', id: 'c1' }],
  snapshot: (target) => (target === 'b' ? { ...open(), accountMatches: false } : open()),
  remove: async () => { deleteCalls++; return { removed: true }; },
});
assert.equal(deleteCalls, 1);
assert.deepEqual(stoppedDelete.outcomes.map((o) => o.status), ['removed', 'not-sent', 'not-sent']);
assert.deepEqual(stoppedDelete.outcomes[1], { profile: 'b', id: 'b1', status: 'not-sent', reason: 'account' });
assert.deepEqual(stoppedDelete.invalidated, ['a']);

for (const [reason, patch] of [
  ['disconnected', { connected: false }],
  ['not-focused', { focused: false }],
  ['locked', { unlocked: false }],
  ['profile-missing', { profiles: [] }],
] as const) {
  let calls = 0;
  const result = await runVaultBatchDelete({
    client: realClient, targets: [{ profile: 'a', id: 'a1' }, { profile: 'b', id: 'b1' }],
    snapshot: (target) => (target === 'b' ? { ...open(), ...patch } : open()),
    remove: async () => { calls++; return { removed: true }; },
  });
  assert.equal(calls, 1, reason);
  assert.deepEqual(result.outcomes[1], { profile: 'b', id: 'b1', status: 'not-sent', reason }, reason);
}

// unknown (timeout / disconnect), failed (removed:false), no cache invalidation on failure, unknown message fixed
const partialDelete = await runVaultBatchDelete({
  client: realClient,
  targets: [
    { profile: 'a', id: 'a1' }, { profile: 'b', id: 'b1' }, { profile: 'c', id: 'c1' }, { profile: 'd', id: 'd1' },
  ],
  snapshot: () => open(['a', 'b', 'c', 'd']),
  remove: async (_c, id) => {
    if (id === 'a1') return { removed: false };
    if (id === 'b1') throw Error('request timed out after 30s: vault.remove');
    if (id === 'c1') throw Error('拒否');
    return { removed: true };
  },
});
assert.deepEqual(partialDelete.outcomes, [
  { profile: 'a', id: 'a1', status: 'failed', message: VAULT_BATCH_DELETE_FALLBACK },
  { profile: 'b', id: 'b1', status: 'unknown', message: VAULT_BATCH_DELETE_UNKNOWN },
  { profile: 'c', id: 'c1', status: 'failed', message: VAULT_BATCH_DELETE_FALLBACK },
  { profile: 'd', id: 'd1', status: 'removed' },
]);
assert.deepEqual(partialDelete.invalidated, ['b', 'd'], 'removed + unknown invalidate; failed does not');
assert.equal(partialDelete.allRemoved, false);
assert.deepEqual(partialDelete.removed, [{ profile: 'd', id: 'd1' }]);
assert.deepEqual(partialDelete.unknown, [{ profile: 'b', id: 'b1' }]);

// empty id is rejected without calling the server; retry/removed false handling
let emptyIdCalls = 0;
const emptyDelete = await runVaultBatchDelete({
  client: realClient, targets: [{ profile: 'a', id: '  ' }], snapshot: () => open(['a']),
  remove: async () => { emptyIdCalls++; return { removed: true }; },
});
assert.equal(emptyIdCalls, 0);
assert.equal(emptyDelete.outcomes[0].status, 'failed');

console.log('OK: vault batch add / delete / cross-agent groups');
