// bun poc/test-settings-pages.ts — dedicated checks for the #258 settings pages: Settings cleanup, the provider
// list/detail split, and the standalone LockSettings page with a lock-screen preview kept apart from the real lock.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const settings = read('../src/features/settings/SettingsScreen.tsx');
const providers = read('../src/features/settings/ProvidersScreen.tsx');
const detail = read('../src/features/settings/ProviderDetailScreen.tsx');
const lockScreen = read('../src/features/lock/LockSettingsScreen.tsx');
const appLock = read('../src/features/lock/AppLock.tsx');
const lockStore = read('../src/features/lock/lock-store.ts');

// ---------------------------------------------------------------- Settings: duplicates moved to their own places
assert.match(settings, /navigation\.navigate\('LockSettings'\)/);
assert.match(settings, /lockSummary\(lock\.settings\)/);
assert.doesNotMatch(settings, /label="アカウント"|label="サインイン方法"/, 'no duplicate account / sign-in rows');
assert.doesNotMatch(settings, /label="利用枠"|navigate\('RateLimits'\)/, 'usage lives on Hub / RateLimits');
assert.doesNotMatch(settings, /LockSettingsSection|BottomSheet/, 'lock settings are a page, not a sheet');
assert.match(settings, /デモ中は変更不可/);

// ---------------------------------------------------------------- Providers list: search + two sections, rows open detail
assert.match(providers, /MockPage/);
assert.match(providers, /SearchField flat/);
assert.match(providers, /接続済み/);
assert.match(providers, /追加できる/);
assert.match(providers, /navigation\.navigate\('ProviderDetail', \{ slug: e\.slug \}\)/);
assert.match(providers, /providerSub\(e\)/);
assert.match(providers, /TEST_PROFILE_ONLY/);
assert.match(providers, /export type Outcome/);
assert.match(providers, /export function OutcomeLine/);
assert.doesNotMatch(providers, /useStepUp|useProviderOauth|saveProviderKey|SecretField|SheetConfirm/);

// ---------------------------------------------------------------- Provider detail: real capabilities only
assert.match(detail, /MockPage/);
assert.match(detail, /providerActions\(entry, writable\)/);
assert.match(detail, /!HTTP_WRITES_GUARDED && !!data\?\.httpRead/);
assert.match(detail, /providerCliCommand/);
assert.match(detail, /providerBadge/);
assert.match(detail, /actions\.saveKey/);
assert.match(detail, /actions\.signIn/);
assert.match(detail, /act\.disconnect \|\| act\.signOut/);
assert.match(detail, /actions\.note/);
assert.match(detail, /SecretField/);
assert.match(detail, /secretValueProblem\(draft\)/);
assert.match(detail, /checkKey\(client, entry\.keyEnv, value\)/);
assert.match(detail, /const forget = [\s\S]*?keyGeneration\.current\+\+/);
assert.match(detail, /useFocusEffect\(useCallback\([\s\S]*?forget\(\);/);
assert.match(detail, /const leave = [\s\S]*?forget\(\);\s*navigation\.goBack\(\)/);
const saving = detail.slice(detail.indexOf('const saveKey ='), detail.indexOf('const turnOff ='));
assert.match(saving, /generation === keyGeneration\.current && navigation\.isFocused\(\)/);
assert.match(saving, /await checkKey\(.*\);\s*if \(!active\(\)\) return;[\s\S]*?await saveProviderKey\(/,
  'leaving while validation is pending must prevent the follow-up write');
assert.match(detail, /setDraft\(''\)/);
assert.match(detail, /setCode\(''\)/);
assert.match(detail, /useStepUp/);
assert.match(detail, /useProviderOauth/);
assert.match(detail, /useFocusEffect/);
assert.match(detail, /cancelOauth\(\);/);
assert.match(detail, /epoch === now\.epoch && scope === now\.scope/);
assert.match(detail, /TEST_PROFILE_ONLY/);
assert.match(detail, /SheetConfirm/);
assert.match(detail, /OutcomeLine/);
assert.match(detail, /deviceCodeForClipboard/);
assert.match(detail, /openInBrowser/);
assert.match(detail, /保存して確認/);
assert.match(detail, /ブラウザでサインイン/);
assert.match(detail, /コマンドをコピー/);
assert.match(detail, /接続を解除/);
assert.match(detail, /サインアウト/);
assert.doesNotMatch(detail, /fontStyle\('800'\)/);

// ---------------------------------------------------------------- Lock settings: independent MockPage, shared rows
assert.match(lockScreen, /MockPage/);
assert.match(lockScreen, /title="ロックと本人確認"/);
assert.match(lockScreen, /SwitchRow/);
assert.match(lockScreen, /SegmentedControl/);
assert.match(lockScreen, /<SwitchRow label="アプリロック"/);
assert.match(lockScreen, /ロックまで/);
assert.match(lockScreen, /重要な操作の前に本人確認/);
assert.match(lockScreen, /ロック画面を見る/);
assert.match(lockScreen, /readStepUp/);
assert.match(lockScreen, /setStepUp/);
assert.match(lockScreen, /changeLock/);
assert.match(lockScreen, /snap\.demo/);
assert.match(lockScreen, /デモ中は、アプリロックと本人確認を変更できません。/);
assert.match(lockScreen, /if \(preview\) return <LockPreview onClose=\{\(\) => setPreview\(false\)\} \/>/);

// The preview renders its own static picture (no shared host / frame loop) and never calls the lock store.
const preview = lockScreen.slice(lockScreen.indexOf('function useLockPreviewPicture'), lockScreen.indexOf('function SettingsRow'))
  .replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
assert.ok(preview.includes('renderWorldPicture'));
assert.ok(preview.includes('new AgentWorld'));
assert.ok(preview.includes('new LockGateScene'));
assert.ok(preview.includes('ロック中'));
assert.ok(preview.includes('ロックを解除'));
assert.ok(lockScreen.includes('プレビューです。実際のロックや本人確認は行われません。'));
for (const forbidden of [
  'Modal', 'AgentWorldHost', 'useAgentWorld', 'useSharedPicture', 'frameLoop', 'useWorldVisibility',
  'changeLock', 'setStepUp', 'authenticateStepUp', 'useLock(', 'expo-local-authentication',
]) assert.ok(!preview.includes(forbidden), `lock preview must stay separate from ${forbidden}`);

// Real AppLock / lock store keep their protection and do not reference the preview page.
assert.match(appLock, /AgentWorldHost/);
assert.match(appLock, /lockPresentation/);
assert.match(appLock, /Modal/);
assert.match(appLock, /lockWindow/);
assert.doesNotMatch(appLock, /LockPreview|LockSettings/);
assert.match(lockStore, /currentAccount\(\)\.demo/);
assert.match(lockStore, /useLockCovered/);

console.log('OK: settings cleanup, provider pages and isolated lock-settings preview');
