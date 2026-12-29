// bun poc/test-nano-ui.ts — #288 UI milestone: multi-server list copy/confirmation, nanoHermes naming and
// update-warning suppression, capability gates and the non-destructive add/sign-in entry contract.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  backendKindLabel, featureUnavailableCopy, serverBackendName, supportsFeature,
} from '../src/features/backend-features';
import { connectionStatus, serverName } from '../src/features/connection';
import {
  SAVED_DELETE_ERROR, SAVED_LOAD_ERROR, SAVED_SWITCH_ERROR, canSwitchToConnection, connectionHost,
  deleteConnectionCopy, savedServerAccessibilityLabel, savedServerDeleteLabel,
} from '../src/features/settings/saved-servers-logic';
import type { SavedConnection } from '../src/storage/auth-record';
import type { HermesSnapshot } from '../src/hermes/transport/client';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

// ---------------------------------------------------------------- server naming / update warning surfaces
const server = { version: '1.1.1', authRequired: true, authProviders: ['basic'], authFlows: ['password'], latencyMs: 1 };
const hermes = { server, kind: 'hermes' as const };
const nano = { server: { ...server, backend: 'nanohermes' as const }, kind: 'nanohermes' as const };
assert.equal(serverName(hermes), 'Hermes Agent 1.1.1');
assert.equal(serverName(nano), 'nanoHermes 1.1.1');
assert.equal(serverName({ server: { ...server, backend: 'nanohermes' }, kind: 'hermes' }), 'nanoHermes 1.1.1');
assert.equal(serverBackendName('hermes'), 'Hermes Agent');
assert.equal(serverBackendName('nanohermes'), 'nanoHermes');
assert.equal(backendKindLabel('hermes'), 'Hermes');
assert.equal(backendKindLabel('nanohermes'), 'nanoHermes');
assert.equal(connectionStatus({ state: 'connected', ...hermes } as Pick<HermesSnapshot, 'state' | 'server'> & { kind: 'hermes' }).label,
  '接続中 · Hermes Agent 1.1.1');
assert.equal(connectionStatus({ state: 'connected', ...nano }).label, '接続中 · nanoHermes 1.1.1');
assert.equal(connectionStatus({ state: 'signed_out', ...hermes }).label, 'サインインしていません');

const gateLogic = read('../src/features/auth/gate-logic.ts');
assert.match(gateLogic, /serverUpdateNotice\(version, kind\)/);
assert.match(gateLogic, /serverBackendName\(options\.server\.backend \?\? fallbackKind\)/);
const serverScreen = read('../src/features/settings/ServerScreen.tsx');
const aboutScreen = read('../src/features/settings/AboutScreen.tsx');
assert.match(serverScreen, /serverUpdateNotice\(snap\)/);
assert.match(aboutScreen, /serverUpdateNotice\(snap\)/);
assert.match(aboutScreen, /isNanoHermes\(snap\)/);
assert.match(aboutScreen, /nano \? 'nanoHermes'/);

// ---------------------------------------------------------------- nano feature capability gates
const snap = (kind: 'hermes' | 'nanohermes', capabilities: string[]) => ({ kind, capabilities } as Pick<HermesSnapshot, 'kind' | 'capabilities'>);
assert.equal(supportsFeature(snap('hermes', []), 'kanban'), true, 'legacy Hermes keeps every feature');
assert.equal(supportsFeature(snap('hermes', []), 'groups'), true);
assert.equal(supportsFeature(snap('hermes', []), 'display'), true);
assert.equal(supportsFeature(snap('nanohermes', []), 'kanban'), false);
assert.equal(supportsFeature(snap('nanohermes', []), 'groups'), false);
assert.equal(supportsFeature(snap('nanohermes', []), 'display'), false);
assert.equal(supportsFeature(snap('nanohermes', ['nanohermes.kanban']), 'kanban'), true);
assert.equal(supportsFeature(snap('nanohermes', ['nanohermes.kanban']), 'groups'), false);
assert.equal(supportsFeature(snap('nanohermes', ['nanohermes.groups', 'nanohermes.display']), 'groups'), true);
assert.equal(supportsFeature(snap('nanohermes', ['nanohermes.groups', 'nanohermes.display']), 'display'), true);
for (const feature of ['kanban', 'groups', 'display'] as const) {
  const copy = featureUnavailableCopy(feature);
  assert.match(copy.title, /対応していません/);
  assert.match(copy.body, /nanoHermes/);
}

const kanbanScreen = read('../src/features/kanban/KanbanScreen.tsx');
const kanbanQuery = read('../src/features/kanban/use-kanban.ts');
const kanbanTask = read('../src/features/kanban/KanbanTaskScreen.tsx');
assert.match(kanbanScreen, /supported !== false/);
assert.match(kanbanScreen, /FeatureUnavailable feature="kanban"/);
assert.match(kanbanQuery, /supportsFeature\(snapRef\.current, 'kanban'\)/);
assert.match(kanbanTask, /supportsFeature\(snap, 'kanban'\)/);
for (const file of ['../src/features/groups/GroupScreen.tsx', '../src/features/groups/GroupNewScreen.tsx',
  '../src/features/groups/GroupDetailScreen.tsx']) {
  const source = read(file);
  assert.match(source, /supportsFeature\(snap, 'groups'\)/);
  assert.match(source, /FeatureUnavailable feature="groups"/);
}
const bots = read('../src/features/bots/BotsScreen.tsx');
assert.match(bots, /groupsSupported = supportsFeature\(auth, 'groups'\)/);
assert.match(bots, /displaySupported = supportsFeature\(auth, 'display'\)/);
assert.match(bots, /\{groupsSupported \? <PopRow icon="users" label="グループを作成"/);
assert.match(bots, /onComputer=\{displaySupported \?/);
for (const file of ['../src/features/hub/use-hub-search.ts', '../src/features/bots/use-unified-search.ts']) {
  assert.match(read(file), /supportsFeature\(auth, 'groups'\)/);
}
const computer = read('../src/features/computer/ComputerScreen.tsx');
const viewer = read('../src/features/computer/use-display-viewer.ts');
assert.match(computer, /supportsFeature\(snap, 'display'\)/);
assert.match(computer, /FeatureUnavailable feature="display"/);
assert.match(viewer, /supportsFeature\(snap, 'display'\)/);
assert.match(viewer, /if \(!displaySupported\)/);
const botDetail = read('../src/features/bots/BotDetailScreen.tsx');
assert.match(botDetail, /kanbanSupported = supportsFeature\(auth, 'kanban'\)/);
assert.match(botDetail, /displaySupported = supportsFeature\(auth, 'display'\)/);
assert.match(botDetail, /\{displaySupported \? <QuickAction icon="monitor" label="画面"/);
assert.match(botDetail, /\{kanbanSupported \? <CardRow paper icon="board" label="担当タスク"/);

// ---------------------------------------------------------------- shared saved-server list logic & markup
const hostWithPort = { origin: 'https://my-pc.tailnet.ts.net:8444', name: 'ignored' };
assert.equal(connectionHost(hostWithPort), 'my-pc.tailnet.ts.net:8444');
assert.equal(connectionHost({ origin: 'http://127.0.0.1:9120', name: '' }), '127.0.0.1:9120');
assert.equal(connectionHost({ origin: 'https://my-pc.ts.net', name: 'fallback' }), 'my-pc.ts.net');
assert.equal(connectionHost({ origin: '', name: 'saved-name' }), 'saved-name');

const hermesConn: SavedConnection = {
  id: 'a', name: 'my-pc.tailnet.ts.net:8444', kind: 'hermes', origin: 'https://my-pc.tailnet.ts.net:8444',
  username: 'alice', scope: 'acct1|x|gateway|alice', lastConnectedAt: 1, active: true,
};
const nanoConn: SavedConnection = {
  id: 'b', name: 'nano.local:9120', kind: 'nanohermes', origin: 'http://nano.local:9120',
  username: 'bob', scope: 'acct1|y|gateway|bob', lastConnectedAt: 2, active: false,
};
assert.match(savedServerAccessibilityLabel(hermesConn), /my-pc\.tailnet\.ts\.net:8444/);
assert.match(savedServerAccessibilityLabel(hermesConn), /ユーザー名 alice/);
assert.match(savedServerAccessibilityLabel(hermesConn), /Hermes/);
assert.match(savedServerAccessibilityLabel(hermesConn), /使用中/);
assert.match(savedServerAccessibilityLabel(nanoConn), /nano\.local:9120/);
assert.match(savedServerAccessibilityLabel(nanoConn), /nanoHermes/);
assert.match(savedServerAccessibilityLabel(nanoConn), /タップして切り替え/);
assert.equal(savedServerDeleteLabel(nanoConn), 'nano.local:9120 を削除');
assert.equal(canSwitchToConnection(hermesConn, 'connected'), false);
assert.equal(canSwitchToConnection(hermesConn, 'auth_expired'), true, 'active expired row can retry restore');
assert.equal(canSwitchToConnection(hermesConn, 'offline'), true);
assert.equal(canSwitchToConnection(nanoConn, 'connected'), true);

const inactiveCopy = deleteConnectionCopy(nanoConn);
assert.match(inactiveCopy.title, /nano\.local:9120/);
assert.match(inactiveCopy.title, /削除しますか/);
assert.match(inactiveCopy.body, /nano\.local:9120/);
assert.match(inactiveCopy.body, /この端末/);
assert.match(inactiveCopy.body, /ローカルデータ/);
assert.match(inactiveCopy.body, /下書き・検索履歴・通知の設定/);
assert.match(inactiveCopy.body, /ほかの保存したサーバーも消えません/);
const activeCopy = deleteConnectionCopy(hermesConn);
assert.match(activeCopy.title, /my-pc\.tailnet\.ts\.net:8444 からサインアウトして削除/);
assert.match(activeCopy.body, /使用中の接続/);
for (const message of [SAVED_SWITCH_ERROR, SAVED_DELETE_ERROR, SAVED_LOAD_ERROR]) assert.match(message, /サーバー/);

const saved = read('../src/features/settings/SavedServers.tsx');
assert.match(saved, /SavedServersList/);
assert.match(saved, /client\.listConnections\(\)/);
assert.match(saved, /client\.switchConnection\(connection\.id\)/);
assert.match(saved, /client\.deleteConnection\(connection\.id\)/);
assert.match(saved, /ConfirmDialog/);
assert.match(saved, /deleteConnectionCopy/);
assert.match(saved, /SAVED_LOAD_ERROR/);
assert.match(saved, /SAVED_SWITCH_ERROR/);
assert.match(saved, /SAVED_DELETE_ERROR/);
assert.match(saved, /accessibilityState=\{\{ selected: connection\.active/);
assert.match(saved, /savedServerAccessibilityLabel\(connection\)/);
assert.match(saved, /savedServerDeleteLabel\(connection\)/);
assert.match(saved, /if \(snap\.demo\) return null/);
assert.match(saved, /if \(snap\.demo\) \{\s*setItems\(\[\]\)/);
assert.match(saved, /requestSignInEntry\(\)/);

const signIn = read('../src/features/auth/SignInScreen.tsx');
assert.match(signIn, /import \{ SavedServersList \} from '\.\.\/settings\/SavedServers'/);
assert.match(signIn, /<SavedServersList heading="gate" disabled=\{busy\} \/>/);
assert.doesNotMatch(signIn, /client\.signOut\(/);
assert.match(signIn, /showAuth \? \(options\.server\.backend \?\? restoredKind\) : undefined/);
assert.match(signIn, /serverOptionsLine\(options, restoredKind\)/);

assert.match(serverScreen, /import \{ SavedServersList \}/);
assert.match(serverScreen, /<SavedServersList heading="page" emptyText="保存したサーバーはありません"/);
assert.match(serverScreen, /requestAddServer\(\)/);
assert.match(serverScreen, /client\.beginAddConnection\(\)/);
assert.match(serverScreen, /requestSignInEntry\(\)/);
assert.match(serverScreen, /別のサーバーを追加/);
assert.match(serverScreen, /使用中のサーバーからサインアウト/);
assert.match(serverScreen, /使用中の接続（/);
assert.match(serverScreen, /別のサーバーを追加しても、ほかの接続先や会話は消えません/);
assert.match(serverScreen, /client\.ping\(\)/);
assert.match(serverScreen, /const locked = snap\.demo/);
assert.doesNotMatch(serverScreen, /setAsk\('switch'\)|signOutBody\(snap, true\)|つなげるサーバーは 1 つ|別のサーバーに接続/);

// ---------------------------------------------------------------- entry request never opens onboarding
const appNav = read('../src/navigation/AppNavigator.tsx');
assert.match(appNav, /authEntry\(initial\)/);
assert.match(appNav, /addingServer/);
assert.match(appNav, /clearSignInEntryRequest\(\)/);
assert.match(appNav, /isSignInEntryRequested\(\)/);

console.log('nano UI: naming/warnings, capability gates, saved servers and add/sign-in entry checks passed');
