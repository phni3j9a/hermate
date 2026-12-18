// bun poc/test-session-settings.ts — #180 Session Settings: per-conversation display overrides,
// account scoping/storage, title validation & guards, workspace guards & project lookup,
// session.mutate workspace fencing / projects.list fallback, and demo backend behaviour.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { JsonRpcGatewayError } from '../src/hermes/vendor/json-rpc-channel';
import {
  displayOptionsOf, effectiveDisplay, isStaleSessionError, isUnsupportedMutationError, normalizeWorkspacePath,
  parseSessionDisplay, projectForCwd, projectOptions, putSessionDisplay, resolveSessionProject,
  sanitizeSessionDisplay, sessionDisplayEditable, sessionDisplayKey, sessionSettingErrorMessage,
  SESSION_DISPLAY_MAX, titleEditGuard, validateSessionTitle, workspaceEditGuard,
  type DisplayOverride, type SessionDisplayMap,
} from '../src/features/bots/session-settings';
import { mergeSheetLiveInfo, sheetInfoOf } from '../src/features/bots/model-sheet';
import {
  compressSession, contextBreakdown, listProjects, readChatSnapshot, renameSession, setSessionWorkspace,
  type ChatTransport,
} from '../src/features/chat/logic/api';
import { parseBreakdown } from '../src/features/chat/logic/context';
import { DemoBackend } from '../src/hermes/demo/backend';
import type { ProjectInfo } from '../src/hermes/vendor/gateway-contract.generated';
import { SESSION_DISPLAY_KEY, currentAccount, enterDemoAccount, switchAccount } from '../src/storage/account-data';
import { scopedKey } from '../src/storage/account-scope';

// Mock AsyncStorage before importing the store singleton (bun runs this file in its own process).
const disk = new Map<string, string>();
mock.module('@react-native-async-storage/async-storage', () => ({ default: {
  async getItem(key: string) { return disk.get(key) ?? null; },
  async setItem(key: string, value: string) { disk.set(key, value); },
  async removeItem(key: string) { disk.delete(key); },
  async getAllKeys() { return [...disk.keys()]; },
  async multiRemove(keys: string[]) { for (const key of keys) disk.delete(key); },
} }));
const { createSessionDisplayStore, sessionDisplayStore } = await import('../src/features/bots/session-display-store');

// ---------------------------------------------------------------- guards
const sessionBase = { kind: 'session' as const, writable: true, archived: false, online: true, compacting: false };
assert.deepEqual(titleEditGuard(sessionBase), { enabled: true });
for (const [name, patch] of [
  ['main', { kind: 'main' as const }],
  ['draft', { kind: 'draft' as const }],
  ['archived', { archived: true }],
  ['read-only', { writable: false }],
  ['offline', { online: false }],
  ['compacting', { compacting: true }],
] as const) {
  const guard = titleEditGuard({ ...sessionBase, ...patch });
  assert.equal(guard.enabled, false, `title guard blocks ${name}`);
  assert.ok(guard.reason && guard.reason.length > 0, `title guard reason for ${name}`);
}
assert.match(titleEditGuard({ ...sessionBase, kind: 'main' }).reason!, /メイン/);
assert.match(titleEditGuard({ ...sessionBase, archived: true }).reason!, /アーカイブ/);
assert.match(titleEditGuard({ ...sessionBase, compacting: true }).reason!, /圧縮中/);

// `unsupported` here means `session.mutate workspace` itself was refused, never `projects.list` support.
const workspaceBase = { ...sessionBase, running: false, busy: false, unsupported: false };
assert.deepEqual(workspaceEditGuard(workspaceBase), { enabled: true });
for (const [name, patch] of [
  ['main', { kind: 'main' as const }],
  ['draft', { kind: 'draft' as const }],
  ['archived', { archived: true }],
  ['read-only', { writable: false }],
  ['offline', { online: false }],
  ['running', { running: true }],
  ['busy', { busy: true }],
  ['compacting', { compacting: true }],
  ['unsupported', { unsupported: true }],
] as const) {
  const guard = workspaceEditGuard({ ...workspaceBase, ...patch });
  assert.equal(guard.enabled, false, `workspace guard blocks ${name}`);
  assert.ok(guard.reason && guard.reason.length > 0, `workspace guard reason for ${name}`);
}
assert.match(workspaceEditGuard({ ...workspaceBase, unsupported: true }).reason!, /Workspace/);
assert.match(workspaceEditGuard({ ...workspaceBase, running: true }).reason!, /応答中/);

// ---------------------------------------------------------------- title validation
assert.deepEqual(validateSessionTitle('  hello  ', 'old'), { ok: true, title: 'hello', changed: true });
assert.deepEqual(validateSessionTitle('  same  ', 'same'), { ok: true, title: 'same', changed: false });
assert.deepEqual(validateSessionTitle('same', null), { ok: true, title: 'same', changed: true });
const emptyTitle = validateSessionTitle('   ', 'old');
assert.equal(emptyTitle.ok, false);
assert.equal(emptyTitle.ok ? '' : emptyTitle.message, 'タイトルを入力してください');
assert.equal(validateSessionTitle('a'.repeat(100), 'x').ok, true);
assert.equal(validateSessionTitle('a'.repeat(101), 'x').ok, false);
assert.equal(validateSessionTitle('😀'.repeat(100), 'x').ok, true);
const tooLong = validateSessionTitle('😀'.repeat(101), 'x');
assert.equal(tooLong.ok ? '' : tooLong.message, 'タイトルは100文字以内で入力してください');
const duplicate = validateSessionTitle('taken', 'mine', ['other', ' taken ']);
assert.equal(duplicate.ok, false);
assert.equal(duplicate.ok ? '' : duplicate.message, 'そのタイトルは既に使われています');
assert.equal(validateSessionTitle('taken', 'taken', ['taken']).ok, true); // unchanged before duplicate check

// ---------------------------------------------------------------- project reverse lookup / options
const projects: ProjectInfo[] = [
  { id: 'p1', slug: 'p1', name: 'Root', primary_path: '/srv/root', created_at: 1,
    folders: [{ path: '/srv/root/shared' }] },
  { id: 'p2', slug: 'p2', name: 'Deep', primary_path: '/srv/root/proj', created_at: 2 },
  { id: 'p3', slug: 'p3', name: 'Archived', primary_path: '/srv/old', archived: true, created_at: 3 },
  { id: 'p4', slug: 'p4', name: 'NoPath', created_at: 4 },
  { id: 'p5', slug: 'p5', name: '', primary_path: ' /srv/blank/ ', created_at: 5 },
];
assert.deepEqual(projectOptions(projects), [
  { id: 'p1', name: 'Root', primary_path: '/srv/root' },
  { id: 'p2', name: 'Deep', primary_path: '/srv/root/proj' },
  { id: 'p5', name: 'p5', primary_path: '/srv/blank' },
]);
assert.equal(projectForCwd('/srv/root/proj', projects)?.id, 'p2');
assert.equal(projectForCwd('/srv/root/proj/sub/dir/', projects)?.id, 'p2');
assert.equal(projectForCwd('/srv/root/projectile', projects)?.id, 'p1'); // /srv/root matches at boundary
assert.equal(projectForCwd('/srv/rootkit', projects), null); // sibling prefix is not a match
assert.equal(projectForCwd('/srv/root/shared/x', projects)?.id, 'p1'); // folder path matches
assert.equal(projectForCwd('/srv/old/x', projects)?.id, 'p3'); // archived project still displays
assert.equal(projectForCwd('', projects), null);
assert.equal(projectForCwd('/srv/root', null), null);
assert.equal(normalizeWorkspacePath('/srv/root///'), '/srv/root');
assert.equal(normalizeWorkspacePath('/'), '/');
assert.equal(normalizeWorkspacePath('  '), '');

const explicitRef = { id: 'p2', slug: 'p2', name: 'Deep', primary_path: '/srv/root/proj' };
assert.deepEqual(resolveSessionProject(explicitRef, '/elsewhere', projects),
  { id: 'p2', name: 'Deep', primary_path: '/srv/root/proj' });
assert.deepEqual(resolveSessionProject({ id: 'p2', slug: 'p2', name: '', primary_path: null }, '/elsewhere', projects),
  { id: 'p2', name: 'Deep', primary_path: '/srv/root/proj' });
assert.deepEqual(resolveSessionProject({ id: 'unknown', slug: 'slug', name: '', primary_path: null }, null, projects),
  { id: 'unknown', name: 'slug' });
assert.equal(resolveSessionProject(null, '/srv/root/proj/a', projects)?.id, 'p2');
assert.equal(resolveSessionProject(null, '/elsewhere', projects), null);

// ---------------------------------------------------------------- display resolution / map bounding
const off = { showToolCalls: false, showThinking: false };
const on = { showToolCalls: true, showThinking: true };
assert.deepEqual(effectiveDisplay(undefined, off), {
  toolCalls: { value: false, overridden: false }, thinking: { value: false, overridden: false },
});
assert.deepEqual(effectiveDisplay(undefined, on), {
  toolCalls: { value: true, overridden: false }, thinking: { value: true, overridden: false },
});
assert.deepEqual(effectiveDisplay({ toolCalls: false }, on), {
  toolCalls: { value: false, overridden: true }, thinking: { value: true, overridden: false },
});
assert.deepEqual(effectiveDisplay({ toolCalls: true, thinking: true }, off), {
  toolCalls: { value: true, overridden: true }, thinking: { value: true, overridden: true },
});
assert.deepEqual(displayOptionsOf(effectiveDisplay({ thinking: true }, off)), { showToolCalls: false, showThinking: true });
assert.deepEqual(displayOptionsOf(effectiveDisplay(undefined, on)), { showToolCalls: true, showThinking: true });

assert.equal(sessionDisplayEditable('default', 's1'), true);
assert.equal(sessionDisplayEditable('default', 's1', true), true);
assert.equal(sessionDisplayEditable('default', 's1', false), false); // unconfirmed stored id (resume still loading)
for (const [profile, sessionId] of [[null, 's1'], ['default', null], ['', 's1'], ['default', ''], [undefined, undefined]] as const) {
  assert.equal(sessionDisplayEditable(profile, sessionId), false);
}
const sKey = sessionDisplayKey('default', 's1');
assert.deepEqual(putSessionDisplay({}, sKey, { toolCalls: true }), { [sKey]: { toolCalls: true } });
assert.deepEqual(putSessionDisplay({ [sKey]: { toolCalls: true, thinking: true } }, sKey, { thinking: false }),
  { [sKey]: { thinking: false } });
assert.deepEqual(putSessionDisplay({ [sKey]: { toolCalls: true } }, sKey, null), {});
let bounded: SessionDisplayMap = {};
for (let i = 0; i < SESSION_DISPLAY_MAX + 5; i++) bounded = putSessionDisplay(bounded, `k${i}`, { toolCalls: i % 2 === 0 });
assert.equal(Object.keys(bounded).length, SESSION_DISPLAY_MAX);
assert(!('k0' in bounded) && !('k4' in bounded));
assert('k5' in bounded && `k${SESSION_DISPLAY_MAX + 4}` in bounded);
const sanitized = sanitizeSessionDisplay({
  [sKey]: { toolCalls: true, thinking: false, args: { command: 'secret' }, result: 'raw output' },
  bad: { toolCalls: 'true' }, junk: [], empty: {},
});
assert.deepEqual(sanitized, { [sKey]: { toolCalls: true, thinking: false } });
assert.deepEqual(parseSessionDisplay(JSON.stringify(sanitized)), sanitized);
assert.deepEqual(parseSessionDisplay('not-json'), {});
assert.deepEqual(parseSessionDisplay(null), {});
const tooMany: Record<string, DisplayOverride> = {};
for (let i = 0; i < SESSION_DISPLAY_MAX + 10; i++) tooMany[`k${i}`] = { thinking: true };
assert.equal(Object.keys(parseSessionDisplay(JSON.stringify(tooMany))).length, SESSION_DISPLAY_MAX);

// ---------------------------------------------------------------- error mapping
const rpcError = (reason: string, extra: Record<string, unknown> = {}, message = reason) =>
  Object.assign(Error(message), { code: 4001, data: { reason, ...extra } });
const busyErr = rpcError('session_busy');
assert.match(sessionSettingErrorMessage(busyErr, 'workspace'), /応答中/);
assert.match(sessionSettingErrorMessage(busyErr, 'title'), /処理中/);
const cwdErr = rpcError('invalid_params', { field: 'cwd' });
assert.match(sessionSettingErrorMessage(cwdErr, 'workspace'), /フォルダが見つかりません/);
const dupErr = rpcError('title_conflict', { field: 'title' });
assert.equal(sessionSettingErrorMessage(dupErr, 'title'), 'そのタイトルは既に使われています');
assert.equal(sessionSettingErrorMessage(Error("Title 'x' is already in use by session s1"), 'title'),
  'そのタイトルは既に使われています');
assert.equal(sessionSettingErrorMessage(rpcError('canonical_title_locked', { field: 'title' }), 'title'),
  'メインチャットの名前は変更できません');
assert.equal(sessionSettingErrorMessage(Error('Title too long (120 chars, max 100)'), 'title'),
  'タイトルは100文字以内で入力してください');
assert.match(sessionSettingErrorMessage(rpcError('invalid_params', { field: 'cwd', detail: 'must be an absolute path' }), 'workspace'), /フォルダ/);
const notFoundErr = new JsonRpcGatewayError('Method not found', { code: -32601 });
assert.equal(sessionSettingErrorMessage(notFoundErr, 'workspace'), 'このサーバーでは Workspace を変更できません');
assert.equal(sessionSettingErrorMessage(notFoundErr, 'title'), 'このサーバーでは名前を変更できません');
// Unsupported session.mutate shapes: -32601 or an unknown/unsupported operation reason/message/detail.
for (const e of [
  notFoundErr, { code: -32601 }, Error('Method not found'),
  rpcError('unknown_operation'), rpcError('unsupported_operation'),
  rpcError('invalid_params', { detail: 'unknown operation: workspace' }),
  Error('Unsupported mutation: workspace'),
]) assert.equal(isUnsupportedMutationError(e), true);
for (const e of [
  rpcError('invalid_params', { field: 'cwd' }), rpcError('session_busy'), rpcError('title_conflict'),
  rpcError('revision_conflict'), Error('network down'),
]) assert.equal(isUnsupportedMutationError(e), false);
assert.equal(sessionSettingErrorMessage(rpcError('unknown_operation'), 'workspace'),
  'このサーバーでは Workspace を変更できません');
assert.equal(sessionSettingErrorMessage(rpcError('invalid_params', { detail: 'unknown operation: workspace' }), 'workspace'),
  'このサーバーでは Workspace を変更できません');
assert.match(sessionSettingErrorMessage(rpcError('revision_conflict'), 'workspace'), /更新されました/);
assert.equal(isStaleSessionError(rpcError('stale_generation')), true);
assert.equal(isStaleSessionError(rpcError('invalid_params', { field: 'cwd' })), false);
assert.equal(sessionSettingErrorMessage(rpcError('not_found'), 'title'), '会話が見つかりませんでした（開き直してください）');
assert.equal(sessionSettingErrorMessage(rpcError('weird'), 'workspace'), 'Workspace を変更できませんでした');
assert.equal(sessionSettingErrorMessage(rpcError('weird'), 'title'), '名前を変更できませんでした');

// ---------------------------------------------------------------- sheetInfoOf cwd / project
assert.deepEqual(sheetInfoOf({
  reasoning_effort: 'high', cwd: ' /demo/moon-library ', project: { id: 'p1', slug: 'lib', name: '図書館', primary_path: '/demo/moon-library' },
}), {
  reasoning: 'high', cwd: '/demo/moon-library',
  project: { id: 'p1', slug: 'lib', name: '図書館', primary_path: '/demo/moon-library' },
});
assert.deepEqual(sheetInfoOf({ cwd: '', project: null }), { cwd: null, project: null });
assert.deepEqual(sheetInfoOf({ cwd: '   ' }), { cwd: null });
assert.deepEqual(sheetInfoOf({ project: { id: '', name: 'x' } }), { project: null });
assert.deepEqual(sheetInfoOf({ project: { id: 'p9', slug: 's9' } }), { project: { id: 'p9', slug: 's9', name: 's9' } });

// #180 finding 1: a session.info with a moved cwd but no project key clears the stale project ref;
// a same cwd or an explicit project keeps/uses it, and unrelated patches keep cwd/project.
const oldProject = { id: 'p1', slug: 'p1', name: 'Old', primary_path: '/demo/moon-library' };
const newProject = { id: 'p2', slug: 'p2', name: 'New', primary_path: '/demo/observatory' };
assert.deepEqual(mergeSheetLiveInfo({ cwd: '/demo/moon-library', project: oldProject }, { cwd: '/demo/observatory' }),
  { cwd: '/demo/observatory', project: null });
assert.deepEqual(mergeSheetLiveInfo({ cwd: '/demo/moon-library', project: oldProject }, { cwd: '/demo/observatory', project: newProject }),
  { cwd: '/demo/observatory', project: newProject });
assert.deepEqual(mergeSheetLiveInfo({ cwd: '/demo/moon-library', project: oldProject }, { cwd: '/demo/moon-library' }),
  { cwd: '/demo/moon-library', project: oldProject });
assert.deepEqual(mergeSheetLiveInfo({ cwd: '/demo/moon-library/', project: oldProject }, { cwd: '/demo/moon-library' }),
  { cwd: '/demo/moon-library', project: oldProject });
assert.deepEqual(mergeSheetLiveInfo({ cwd: '/demo/moon-library', project: oldProject }, { reasoning: 'high' }),
  { cwd: '/demo/moon-library', project: oldProject, reasoning: 'high' });
assert.deepEqual(mergeSheetLiveInfo({ cwd: '/demo/moon-library', project: oldProject }, { cwd: null }),
  { cwd: null, project: null });

// ---------------------------------------------------------------- API: workspace fencing, projects fallback
const calls: { m: string; p: Record<string, unknown>; via: 'read' | 'write'; timeoutMs?: number }[] = [];
let counters = { runtime_revision: 7, runtime_generation: 3 };
const transport = {
  async readRpc(m: string, p: Record<string, unknown> = {}) { calls.push({ m, p, via: 'read' }); return {}; },
  async writeRpc(m: string, p: Record<string, unknown> = {}, timeoutMs?: number) {
    calls.push({ m, p, via: 'write', timeoutMs });
    if (m === 'session.mutate') return { session_id: p.session_id, operation: p.operation, revision: 8, execution_generation: 4, cwd: '/demo/observatory' };
    if (m === 'session.resume') return { session_id: p.session_id, stored_session_id: p.session_id, revision: 7, execution_generation: 3, info: {} };
    return {};
  },
  async requestJson(path: string) {
    if (path.includes('mutation-snapshot')) return counters;
    throw Error('No HTTP session');
  },
  async requestHttp() { throw Error('No HTTP session'); },
  getSnapshot() { return {}; },
  onEvent() { return () => {}; },
} as unknown as ChatTransport;

calls.length = 0;
const moved = await setSessionWorkspace(transport, 's1', '/demo/observatory', { revision: 7, generation: 3 }, 'default');
assert.equal(moved.operation, 'workspace');
assert.deepEqual(calls.map((c) => [c.via, c.m]), [['write', 'session.mutate']]);
const moveParams = calls[0].p;
assert.equal(typeof moveParams.request_id, 'string');
assert.deepEqual({ ...moveParams, request_id: 'id' }, {
  session_id: 's1', request_id: 'id', expected_revision: 7, expected_generation: 3,
  operation: 'workspace', payload: { cwd: '/demo/observatory' }, profile: 'default',
});

// Missing expected_generation on the fenced workspace mutation is fetched from mutation-snapshot first.
calls.length = 0;
await setSessionWorkspace(transport, 's1', '/demo/observatory', { revision: 7 }, 'default');
assert.equal(calls[0].m, 'session.mutate');
assert.equal(calls[0].p.expected_generation, 3);
// Missing revision also reads counters.
calls.length = 0;
await setSessionWorkspace(transport, 's1', '/demo/observatory', { generation: 3 }, 'default');
assert.equal(calls[0].p.expected_revision, 7);
assert.equal(calls[0].p.expected_generation, 3);

const projectCalls: { m: string; p: Record<string, unknown> }[] = [];
const listTransport = {
  async readRpc(m: string, p: Record<string, unknown>) {
    projectCalls.push({ m, p });
    return { projects: [
      { id: 'p1', slug: 'p1', name: 'P1', created_at: 1, primary_path: '/p1' },
      { id: '', slug: 'bad', name: 'Bad', created_at: 2 },
      null,
      { id: 'p2', slug: 'p2', name: 'P2', created_at: 3 },
    ], active_id: 'p1' };
  },
} as unknown as ChatTransport;
const listed = await listProjects(listTransport, 'research-bot');
assert.deepEqual(projectCalls, [{ m: 'projects.list', p: { profile: 'research-bot' } }]);
assert.equal(listed.supported, true);
assert.deepEqual(listed.supported ? listed.projects.map((p) => p.id) : [], ['p1', 'p2']);

const noProjects = { async readRpc() { throw new JsonRpcGatewayError('Method not found', { code: -32601 }); } } as unknown as ChatTransport;
assert.deepEqual(await listProjects(noProjects, 'default'), { supported: false });
const plainNoProjects = { async readRpc() { throw Object.assign(Error('Method not found'), { code: -32601 }); } } as unknown as ChatTransport;
assert.deepEqual(await listProjects(plainNoProjects, 'default'), { supported: false });
const brokenProjects = { async readRpc() { throw Error('network down'); } } as unknown as ChatTransport;
await assert.rejects(listProjects(brokenProjects, 'default'), /network down/);

// ---------------------------------------------------------------- account-scoped display override store
{
  const kvData = new Map<string, string>();
  let kvWrites = 0;
  const kv = {
    async getItem(key: string) { return kvData.get(key) ?? null; },
    async setItem(key: string, value: string) { kvWrites++; kvData.set(key, value); },
  };
  const store = createSessionDisplayStore(kv);
  let notified = 0;
  const off = store.subscribe(() => { notified++; });
  const cleanup = {
    storage: {
      async getAllKeys() { return [...kvData.keys(), ...disk.keys()]; },
      async multiRemove(keys: string[]) { for (const key of keys) { kvData.delete(key); disk.delete(key); } },
    },
    drafts: { async retain() {} },
    sweepCache() {},
  };
  const a = 'acct-a', b = 'acct-b';
  await switchAccount(a, cleanup);
  await store.load();
  assert.deepEqual(store.get(), {});

  // Select override wins per field; stored JSON only keeps booleans; reset clears → follows global again.
  await store.setDisplay('default', 's1', 'toolCalls', true);
  let map = store.get();
  assert.deepEqual(map, { [sKey]: { toolCalls: true } });
  assert.deepEqual(effectiveDisplay(map[sKey], off).toolCalls, { value: true, overridden: true });
  assert.deepEqual(effectiveDisplay(map[sKey], off).thinking, { value: false, overridden: false });
  await store.setDisplay('default', 's1', 'thinking', true);
  map = store.get();
  assert.deepEqual(map[sKey], { toolCalls: true, thinking: true });
  assert.equal(kvData.has(scopedKey(SESSION_DISPLAY_KEY, a)), true);
  const saved = JSON.parse(kvData.get(scopedKey(SESSION_DISPLAY_KEY, a))!);
  assert.deepEqual(saved, { [sKey]: { toolCalls: true, thinking: true } });
  assert.deepEqual(Object.keys(saved[sKey]), ['toolCalls', 'thinking']);
  await store.resetDisplay('default', 's1');
  assert.equal(store.get()[sKey], undefined);
  assert.deepEqual(JSON.parse(kvData.get(scopedKey(SESSION_DISPLAY_KEY, a))!), {});
  // After reset the conversation follows the global prefs again (including default OFF).
  assert.deepEqual(effectiveDisplay(store.get()[sKey], off), {
    toolCalls: { value: false, overridden: false }, thinking: { value: false, overridden: false },
  });

  // Profile is part of the key; the same session id under another profile is separate.
  await store.setDisplay('default', 's1', 'thinking', false);
  await store.setDisplay('research-bot', 's1', 'toolCalls', true);
  assert.deepEqual(store.get(), {
    [sessionDisplayKey('default', 's1')]: { thinking: false },
    [sessionDisplayKey('research-bot', 's1')]: { toolCalls: true },
  });

  // Switching accounts resets memory, purges the previous scope's key and starts empty for the new account.
  await switchAccount(b, cleanup);
  await store.load();
  assert.deepEqual(store.get(), {});
  assert.equal(kvData.has(scopedKey(SESSION_DISPLAY_KEY, a)), false);
  await store.setDisplay('default', 's2', 'toolCalls', true);
  assert.deepEqual(store.get(), { [sessionDisplayKey('default', 's2')]: { toolCalls: true } });
  assert.equal(kvData.has(scopedKey(SESSION_DISPLAY_KEY, b)), true);
  assert.deepEqual(JSON.parse(kvData.get(scopedKey(SESSION_DISPLAY_KEY, b))!), {
    [sessionDisplayKey('default', 's2')]: { toolCalls: true },
  });
  await switchAccount(a, cleanup);
  await store.load();
  assert.deepEqual(store.get(), {});
  assert.equal(kvData.has(scopedKey(SESSION_DISPLAY_KEY, b)), false);

  // Demo mode keeps overrides in memory only and clears them when the demo exits.
  const writesBeforeDemo = kvWrites;
  const exitDemo = enterDemoAccount();
  await store.setDisplay('default', 'demo-s', 'thinking', true);
  assert.deepEqual(store.get(), { [sessionDisplayKey('default', 'demo-s')]: { thinking: true } });
  assert.equal(kvWrites, writesBeforeDemo);
  exitDemo();
  assert.deepEqual(store.get(), {});
  await store.load();
  assert.deepEqual(store.get(), {});
  assert.ok(notified > 0);
  off();
}

// ---------------------------------------------------------------- display store: failed read stays unloaded
{
  // #180 finding 4: a failed getItem must not mark an empty map loaded (then overwrite saved overrides).
  const owner = currentAccount();
  assert.equal(owner.demo, false);
  const key = scopedKey(SESSION_DISPLAY_KEY, owner.scope!);
  const saved = { [sessionDisplayKey('default', 'saved')]: { toolCalls: true } };
  const data = new Map([[key, JSON.stringify(saved)]]);
  let failReads = 1, writes = 0;
  const store = createSessionDisplayStore({
    async getItem(k) {
      if (failReads > 0) { failReads--; throw Error('read failed'); }
      return data.get(k) ?? null;
    },
    async setItem(k, v) { writes++; data.set(k, v); },
  });
  await store.load();
  assert.deepEqual(store.get(), {}); // stayed unloaded after the read failure
  // The next access (a write) retries the read first, restores saved overrides and applies on top.
  await store.setDisplay('default', 'new', 'thinking', true);
  assert.equal(failReads, 0);
  assert.equal(writes, 1);
  assert.deepEqual(store.get(), {
    [sessionDisplayKey('default', 'saved')]: { toolCalls: true },
    [sessionDisplayKey('default', 'new')]: { thinking: true },
  });
  assert.deepEqual(JSON.parse(data.get(key)!), store.get());
}

{
  // While reads keep failing, overrides still apply in memory but are never persisted over saved data;
  // a later successful load retries and restores the saved map.
  const owner = currentAccount();
  const key = scopedKey(SESSION_DISPLAY_KEY, owner.scope!);
  const saved = { [sessionDisplayKey('default', 'saved')]: { thinking: true } };
  const data = new Map([[key, JSON.stringify(saved)]]);
  let fail = true, writes = 0;
  const store = createSessionDisplayStore({
    async getItem(k) { if (fail) throw Error('read failed'); return data.get(k) ?? null; },
    async setItem(k, v) { writes++; data.set(k, v); },
  });
  await store.load();
  await store.setDisplay('default', 'mem', 'toolCalls', true);
  assert.deepEqual(store.get(), { [sessionDisplayKey('default', 'mem')]: { toolCalls: true } });
  assert.equal(writes, 0); // no persist until a successful load
  fail = false;
  await store.load(); // retry on next access
  assert.deepEqual(store.get(), saved);
  assert.equal(writes, 0);
}

// ---------------------------------------------------------------- demo backend
{
  const backend = new DemoBackend();
  const events: { type: string; session_id?: string; payload?: Record<string, unknown> }[] = [];
  backend.dispatch = (event) => { events.push(event as typeof events[number]); };
  const projectsPayload = backend.rpc('projects.list', { profile: 'default' }) as { projects: ProjectInfo[]; active_id?: string };
  assert.equal(projectsPayload.active_id, 'demo-project-library');
  assert.equal(projectsPayload.projects.length, 3);
  assert.deepEqual(projectOptions(projectsPayload.projects).map((p) => p.id), ['demo-project-library', 'demo-project-observatory']);
  assert.equal(projectOptions(projectsPayload.projects).some((p) => p.id === 'demo-project-archive'), false);

  const resume = (id: string, profile = 'default') =>
    backend.rpc('session.resume', { session_id: id, profile }) as {
      session_id: string; revision: number; execution_generation: number;
      info: { cwd?: string; project?: { id: string; name: string } | null; title?: string };
    };
  const snapBefore = resume('demo-books');
  assert.equal(snapBefore.info.cwd, '/demo/moon-library');
  assert.equal(snapBefore.info.project?.id, 'demo-project-library');
  const list = backend.rpc('session.list', { profile: 'default' }) as { sessions: { id: string; cwd?: string }[] };
  assert.equal(list.sessions.find((s) => s.id === 'demo-books')?.cwd, '/demo/moon-library');

  // Workspace move to a project folder: updates snapshot/info event/session list and project ref.
  const moveTo = (cwd: string, from = snapBefore, id = 'demo-books') => backend.rpc('session.mutate', {
    session_id: id, profile: 'default', request_id: `req-${Math.random().toString(36).slice(2)}`,
    expected_revision: from.revision, expected_generation: from.execution_generation,
    operation: 'workspace', payload: { cwd },
  });
  const moved = moveTo('/demo/observatory/') as { cwd: string; operation: string; revision: number };
  assert.equal(moved.operation, 'workspace');
  assert.equal(moved.cwd, '/demo/observatory');
  const infoEvent = events.find((e) => e.type === 'session.info' && e.session_id === 'demo-books');
  assert.equal(infoEvent?.payload?.cwd, '/demo/observatory');
  assert.equal((infoEvent?.payload?.project as { id?: string } | undefined)?.id, 'demo-project-observatory');
  const snapAfter = resume('demo-books');
  assert.equal(snapAfter.info.cwd, '/demo/observatory');
  assert.equal(snapAfter.info.project?.id, 'demo-project-observatory');
  assert.equal((backend.rpc('session.list', { profile: 'default' }) as { sessions: { id: string; cwd?: string }[] })
    .sessions.find((s) => s.id === 'demo-books')?.cwd, '/demo/observatory');

  // Invalid cwd and running session refusals map to short Japanese messages.
  let invalidDir: unknown;
  try { moveTo('/no/such/folder', snapAfter); } catch (e) { invalidDir = e; }
  assert.equal((invalidDir as { data?: { reason?: string } })?.data?.reason, 'invalid_params');
  assert.match(sessionSettingErrorMessage(invalidDir, 'workspace'), /フォルダが見つかりません/);
  const approvalSnap = resume('demo-approval');
  let busy: unknown;
  try { moveTo('/demo/moon-library', approvalSnap, 'demo-approval'); } catch (e) { busy = e; }
  assert.equal((busy as { data?: { reason?: string } })?.data?.reason, 'session_busy');
  assert.match(sessionSettingErrorMessage(busy, 'workspace'), /応答中/);

  // Rename: duplicate rejected, valid rename reflected; canonical main title locked; empty rejected.
  let duplicate: unknown;
  try {
    backend.rpc('session.mutate', {
      session_id: 'demo-books', profile: 'default', request_id: 'rename-dup',
      expected_revision: snapAfter.revision, expected_generation: snapAfter.execution_generation,
      operation: 'rename', payload: { title: '星空ピクニック' },
    });
  } catch (e) { duplicate = e; }
  assert.equal((duplicate as { data?: { reason?: string } })?.data?.reason, 'title_conflict');
  assert.equal(sessionSettingErrorMessage(duplicate, 'title'), 'そのタイトルは既に使われています');
  const current = resume('demo-books');
  const renamed = backend.rpc('session.mutate', {
    session_id: 'demo-books', profile: 'default', request_id: 'rename-ok',
    expected_revision: current.revision, expected_generation: current.execution_generation,
    operation: 'rename', payload: { title: ' 月面図書館メモ ' },
  }) as { title: string };
  assert.equal(renamed.title, '月面図書館メモ');
  assert.equal(resume('demo-books').info.title, '月面図書館メモ');
  const mainSnap = resume('bot-default');
  let locked: unknown;
  try {
    backend.rpc('session.mutate', {
      session_id: 'bot-default', profile: 'default', request_id: 'rename-main',
      expected_revision: mainSnap.revision, expected_generation: mainSnap.execution_generation,
      operation: 'rename', payload: { title: '別名' },
    });
  } catch (e) { locked = e; }
  assert.equal((locked as { data?: { reason?: string } })?.data?.reason, 'canonical_title_locked');
  assert.equal(sessionSettingErrorMessage(locked, 'title'), 'メインチャットの名前は変更できません');
  let emptyRename: unknown;
  try {
    backend.rpc('session.mutate', {
      session_id: 'demo-books', profile: 'default', request_id: 'rename-empty',
      expected_revision: current.revision, expected_generation: current.execution_generation,
      operation: 'rename', payload: { title: '   ' },
    });
  } catch (e) { emptyRename = e; }
  assert.equal((emptyRename as { data?: { reason?: string } })?.data?.reason, 'invalid_params');

  // Context breakdown returns parseable categories; compaction still works for the sheet's context card.
  const breakdownRaw = backend.rpc('session.context_breakdown', { session_id: 'demo-books', profile: 'default' });
  const breakdown = parseBreakdown(breakdownRaw, 8192);
  assert.ok(breakdown && breakdown.categories.length === 4);
  assert.equal(breakdown.categories.reduce((sum, c) => sum + c.tokens, 0), 128);
  assert.equal(breakdown.categories.find((c) => c.id === 'conversation')?.label, '会話');
  const beforeCompress = resume('demo-books');
  const compressed = backend.rpc('session.mutate', {
    session_id: 'demo-books', profile: 'default', request_id: 'compress-1',
    expected_revision: beforeCompress.revision, expected_generation: beforeCompress.execution_generation,
    operation: 'compress', payload: {},
  }) as { status: string };
  assert.equal(compressed.status, 'compressed');
}

// ---------------------------------------------------------------- API layer over demo backend
{
  const backend = new DemoBackend();
  const transport = {
    async readRpc(method: string, params: Record<string, unknown> = {}) { return backend.rpc(method, params); },
    async writeRpc(method: string, params: Record<string, unknown> = {}) { return backend.rpc(method, params); },
    async requestJson() { throw Error('No HTTP session'); },
    async requestHttp() { throw Error('No HTTP session'); },
    getSnapshot() { return {}; },
    onEvent() { return () => {}; },
  } as unknown as ChatTransport;
  const projects = await listProjects(transport, 'default');
  assert.equal(projects.supported, true);
  assert.deepEqual(projects.supported ? projectOptions(projects.projects).map((p) => p.name) : [], ['月面図書館', '月面天文台']);
  const snap = await readChatSnapshot(transport, 'demo-books', 'default');
  assert.equal(snap.info?.cwd, '/demo/moon-library');
  assert.equal(snap.info?.project?.id, 'demo-project-library');
  const moved = await setSessionWorkspace(transport, 'demo-books', '/demo/observatory',
    { revision: snap.revision, generation: snap.execution_generation }, 'default');
  assert.equal(moved.cwd, '/demo/observatory');
  assert.equal(moved.revision, snap.revision + 1);
  const renamed = await renameSession(transport, 'demo-books', 'デモ設定メモ',
    { revision: Number(moved.revision), generation: snap.execution_generation }, 'default');
  assert.equal(renamed.title, 'デモ設定メモ');
  const after = await readChatSnapshot(transport, 'demo-books', 'default');
  assert.equal(after.info?.title, 'デモ設定メモ');
  assert.equal(after.info?.project?.id, 'demo-project-observatory');
  let duplicateText = '';
  try {
    await renameSession(transport, 'demo-books', '星空ピクニック',
      { revision: after.revision, generation: after.execution_generation }, 'default');
  } catch (e) { duplicateText = sessionSettingErrorMessage(e, 'title'); }
  assert.equal(duplicateText, 'そのタイトルは既に使われています');
  const parsedBreakdown = parseBreakdown(await contextBreakdown(transport, 'demo-books', 'default'), 8192);
  assert.ok(parsedBreakdown && parsedBreakdown.categories.length > 0);
  const compressed = await compressSession(transport, 'demo-books', '',
    { revision: after.revision, generation: after.execution_generation }, 'default');
  assert.equal(compressed.status, 'compressed');
}

// ---------------------------------------------------------------- hook: workspace support independent of projects.list
{
  type Slot = { kind: string; value?: unknown; deps?: unknown[]; cleanup?: unknown };
  const slots: Slot[] = [];
  let hookIndex = 0;
  const changed = (a?: unknown[], b?: unknown[]) =>
    !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
  const hooks = {
    useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
      const pos = hookIndex++;
      if (!slots[pos]) slots[pos] = { kind: 'state', value: typeof initial === 'function' ? (initial as () => T)() : initial };
      const slot = slots[pos];
      return [slot.value as T, (next) => {
        slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value as T) : next;
      }];
    },
    useRef<T>(initial: T): { current: T } {
      const pos = hookIndex++;
      if (!slots[pos]) slots[pos] = { kind: 'ref', value: { current: initial } };
      return slots[pos].value as { current: T };
    },
    useMemo<T>(fn: () => T, deps: unknown[]): T {
      const pos = hookIndex++;
      const prev = slots[pos];
      if (!prev || prev.kind !== 'memo' || changed(prev.deps, deps)) slots[pos] = { kind: 'memo', value: fn(), deps };
      return slots[pos].value as T;
    },
    useCallback<T>(fn: T, deps: unknown[]): T {
      const pos = hookIndex++;
      const prev = slots[pos];
      if (!prev || prev.kind !== 'callback' || changed(prev.deps, deps)) slots[pos] = { kind: 'callback', value: fn, deps };
      return slots[pos].value as T;
    },
    useEffect(effect: () => void | (() => void), deps: unknown[]): void {
      const pos = hookIndex++;
      const prev = slots[pos];
      if (!prev || prev.kind !== 'effect' || changed(prev.deps, deps)) {
        if (typeof prev?.cleanup === 'function') (prev.cleanup as () => void)();
        slots[pos] = { kind: 'effect', deps, cleanup: effect() };
      }
    },
    useSyncExternalStore(_subscribe: unknown, get: () => unknown): unknown {
      return get();
    },
  };
  mock.module('react', () => hooks);
  let listCalls = 0, mutateCalls = 0;
  const hookTransport = {
    async readRpc(method: string) {
      if (method === 'projects.list') {
        listCalls++;
        throw new JsonRpcGatewayError('Method not found', { code: -32601 });
      }
      throw Error(`unexpected read ${method}`);
    },
    async writeRpc(method: string) {
      if (method === 'session.mutate') {
        mutateCalls++;
        throw new JsonRpcGatewayError('Method not found', { code: -32601 });
      }
      throw Error(`unexpected write ${method}`);
    },
    async requestJson() { throw Error('No HTTP session'); },
    async requestHttp() { throw Error('No HTTP session'); },
    getSnapshot() { return {}; },
    onEvent() { return () => {}; },
  } as unknown as ChatTransport;
  const { useSessionSettings } = await import('../src/features/bots/useSessionSettings');
  const input: Parameters<typeof useSessionSettings>[0] = {
    profile: 'default', kind: 'session', sessionId: 's-hook', title: '設定テスト',
    live: { cwd: '/demo/moon-library' }, setLive: () => {}, fallbackCwd: null,
    writable: true, archived: false, online: true, running: false, compacting: false,
    takenTitles: [], client: hookTransport, fence: { current: { revision: 3, generation: 2 } },
  };
  const render = () => { hookIndex = 0; return useSessionSettings(input); };
  const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));
  let view = render();
  await flush();
  view = render();
  assert.equal(view.kind, 'session');
  assert.equal(listCalls, 1);
  assert.equal(view.projects.state, 'unsupported');
  assert.deepEqual(view.workspaceEdit, { enabled: true }); // projects.list unsupported does not disable workspace edits
  assert.equal(view.display.editable, true);

  const moveResult = await view.setWorkspace('/demo/observatory');
  assert.equal(mutateCalls, 1);
  assert.deepEqual(moveResult, { ok: false, message: 'このサーバーでは Workspace を変更できません' });
  view = render();
  assert.equal(view.workspaceEdit.enabled, false);
  assert.match(view.workspaceEdit.reason ?? '', /Workspace/);
  assert.equal(view.projects.state, 'unsupported');

  // #180 finding 5: an unconfirmed stored id (snapshot/resume still loading) offers no override key.
  input.sessionConfirmed = false;
  view = render();
  assert.equal(view.display.editable, false);
  const storeBefore = sessionDisplayStore.get();
  view.setDisplay('toolCalls', true);
  view.resetDisplay();
  await flush();
  assert.deepEqual(sessionDisplayStore.get(), storeBefore);
  input.sessionConfirmed = true;
  view = render();
  assert.equal(view.display.editable, true);

  // #180 finding 2: compaction disables title editing and the rename action refuses at call time.
  input.compacting = true;
  view = render();
  assert.equal(view.titleEdit.enabled, false);
  assert.match(view.titleEdit.reason ?? '', /圧縮中/);
  assert.deepEqual(await view.rename('新しい名前'), { ok: false, message: '圧縮中は変更できません' });
  input.compacting = false;
  view = render();
  assert.deepEqual(view.titleEdit, { enabled: true });

  // A draft / unresolved session has no stored-session key, so display edits are not offered.
  input.kind = 'draft';
  input.sessionId = null;
  view = render();
  assert.equal(view.kind, 'draft');
  assert.equal(view.display.editable, false);
}

console.log('session settings: display overrides, guards, projects, API and demo OK');
