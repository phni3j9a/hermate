// bun poc/test-drafts-scroll.ts — real AES-GCM and sign-out, in-memory native storage.
import assert from 'node:assert/strict';
import { mock, spyOn } from 'bun:test';
import { HermesClient } from '../src/hermes/transport/client';
import { composerText, draftKey, MAX_DRAFTS, readingAt, restoreIndex, TTL } from '../src/storage/drafts-logic';

const secure = new Map<string, string>(), disk = new Map<string, string>();
let unavailable = false;
function storage(map: Map<string, string>) {
  return {
    getItem: async (k: string) => { if (unavailable) throw Error(); return map.get(k) ?? null; },
    setItem: async (k: string, v: string) => { if (unavailable) throw Error(); map.set(k, v); },
    removeItem: async (k: string) => { map.delete(k); },
  };
}
const keys = storage(secure);
mock.module('expo-secure-store', () => ({ getItemAsync: keys.getItem, setItemAsync: keys.setItem, deleteItemAsync: keys.removeItem }));
mock.module('@react-native-async-storage/async-storage', () => ({ default: storage(disk) }));
mock.module('expo-crypto', () => ({ getRandomBytesAsync: async (n: number) => crypto.getRandomValues(new Uint8Array(n)) }));
const { createDraftStore } = await import('../src/storage/drafts-store');
const scope = { origin: 'https://one.example', username: 'alice' };
const id = draftKey(scope, 'chat:abc')!;
const text = '書きかけのメッセージ';
const reading = { id: 'row:9', offset: 230 };
const store = createDraftStore();
await store.load();
store.open(id).update({ text, reading });
for (const key of [draftKey({ ...scope, username: 'bob' }, 'chat:abc'), draftKey({ ...scope, origin: 'https://two.example' }, 'chat:abc'),
  draftKey(scope, 'bot:abc'), draftKey(scope, 'group:abc'), draftKey(scope, 'new')]) assert.equal(store.open(key).read(), undefined);
await store.flush();
assert.equal(disk.size, 1);
assert.equal(Buffer.from([...secure.values()][0], 'base64').length, 32);
const [[blob, wire]] = disk;
for (const s of [scope.origin, scope.username, text, reading.id]) {
  assert.ok(!blob.includes(s) && !wire.includes(s) && !Buffer.from(wire, 'base64').includes(s));
}
// Boot may find a blob with multiple owners. Removing one scope keeps the other owner's draft.
const { scopeOf } = await import('../src/storage/account-scope');
const other = draftKey({ ...scope, username: 'bob' }, 'chat:abc');
store.open(other).update({ text: '別の下書き' });
await store.flush();
const mixed = createDraftStore();
await mixed.load();
assert.equal(mixed.open(other).read()?.text, '別の下書き');
await mixed.removeScope(scopeOf({ ...scope, username: 'bob' }));
assert.equal(mixed.open(other).read(), undefined);
assert.equal(mixed.open(id).read()?.text, text, 'removing one scope keeps another scope draft');
await mixed.flush();
unavailable = true;
const unreadable = createDraftStore();
await unreadable.load();
unavailable = false;
assert.equal(unreadable.open(id).read(), undefined, 'a failed read does not retry behind the caller');
unreadable.open(id).update({ reading });
unreadable.open(id).update({ text: 'memory only' });
await unreadable.flush();
const reload = createDraftStore();
await reload.load();
assert.equal(reload.open(other).read(), undefined);
const entry = reload.open(id);
assert.equal(entry.read()?.text, text, 'a transient load failure preserves the encrypted draft');
assert.deepEqual(entry.read()?.reading, reading);
entry.update({ text: undefined }); // sent / emptied: keep independent scroll position
assert.equal(entry.read()?.text, undefined);
assert.deepEqual(entry.read()?.reading, reading);
entry.update({ reading: undefined });
assert.equal(entry.read(), undefined);
await reload.flush();
assert.equal(disk.size, 0);

const clock = spyOn(Date, 'now').mockReturnValue(1000);
for (let n = 0; n <= MAX_DRAFTS; n++) reload.open(String(n)).update({ text });
assert.equal(reload.open('0').read(), undefined);
assert.equal(reload.open('1').read()?.text, text);
await reload.flush();
clock.mockReturnValue(1000 + TTL);
const expired = createDraftStore();
await expired.load();
assert.equal(expired.open('1').read(), undefined);
await expired.flush();
assert.equal(disk.size, 0);
clock.mockRestore();

// Sign-out races an in-flight save and a stale screen callback.
entry.update({ text });
void reload.flush();
const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} }, onSignOut: reload.clear });
await client.signOut();
entry.update({ text });
await reload.flush();
assert.equal(reload.open(id).read(), undefined);
assert.equal(disk.size + secure.size, 0);

disk.set(blob, wire);
secure.set('hermate.drafts.key.v1', Buffer.alloc(32).toString('base64'));
const corrupt = createDraftStore();
await corrupt.load();
assert.equal(corrupt.open(id).read(), undefined);
assert.equal(disk.size, 0);
unavailable = true;
const noKey = createDraftStore();
noKey.open(id).update({ text });
await noKey.flush();
assert.equal(noKey.open(id).read()?.text, text);
assert.equal(disk.size, 0);
const memory = createDraftStore();
await memory.load();
memory.open(id).update({ text });
await memory.flush();
assert.equal(memory.open(id).read()?.text, text);
assert.equal(disk.size, 0);
// A failed write stays due: the next flush saves it.
unavailable = false;
const retrying = createDraftStore();
await retrying.load();
unavailable = true;
retrying.open(id).update({ text });
await retrying.flush();
assert.equal(disk.size, 0);
unavailable = false;
await retrying.flush();
assert.equal(disk.size, 1);
// A failed read keeps other scopes' on-disk drafts intact when a different scope is removed.
await memory.removeScope(scopeOf({ ...scope, username: 'bob' }));
assert.equal(disk.size, 1, 'removing another scope does not overwrite drafts after a failed read');
await retrying.clear();
assert.equal(disk.size + secure.size, 0);

assert.equal(composerText(text), text);
assert.equal(composerText(text, 'quick'), '');
assert.equal(composerText(text, undefined, '編集'), '編集');
assert.equal(composerText(text, undefined, ''), '');
const cells = new Map([['new', { y: 0, height: 300 }], [reading.id, { y: 300, height: 700 }]]);
assert.deepEqual(readingAt(530, cells), reading);
const rows = [{ key: 'new' }, { key: reading.id }];
assert.equal(restoreIndex(rows, reading, false), 1);
assert.equal(restoreIndex(rows, readingAt(80, cells), false), -1);
assert.equal(restoreIndex(rows.slice(0, 1), reading, false), -1);
assert.equal(restoreIndex(rows, reading, true), -1);

// Run the real hook's scroll handlers and restore retries without a native list.
const react = await import('react');
const transitions: boolean[] = [];
const refs: { current: unknown }[] = [];
let slot = 0;
mock.module('react', () => ({
  ...react,
  useRef: (current: unknown) => refs[slot++] ??= { current },
  useCallback: (fn: Function) => fn,
  useEffect: (fn: Function) => fn(),
  useLayoutEffect: (fn: Function) => fn(),
  useState: (initial: boolean) => [transitions.at(-1) ?? initial, (v: boolean) => transitions.push(v)],
}));
mock.module('react-native', () => ({ View: 'View' }));
mock.module('@react-navigation/native', () => ({ useFocusEffect: () => {} }));
mock.module('../src/hermes/client-context', () => ({ useAuthState: () => scope }));
const { useReading } = await import('../src/storage/use-drafts');
const position = { text, reading: reading as typeof reading | undefined };
const draft = { read: () => position, update: (patch: Partial<typeof position>) => Object.assign(position, patch) };
const list = { current: { scrollToOffset: mock(() => {}), scrollToIndex: mock(() => {}) } };
const scroll = (y: number) => ({ nativeEvent: { contentOffset: { y } } } as any);
function render(searching = false) {
  slot = 0;
  return useReading(draft as any, list as any, rows, true, searching);
}

const timers = new Set<() => void>();
const schedule = spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void) => {
  timers.add(fn);
  return fn;
}) as any);
const cancel = spyOn(globalThis, 'clearTimeout').mockImplementation(((fn: () => void) => timers.delete(fn)) as any);
try {
  const hook = render();
  assert.equal(hook.awayFromLatest, false);
  const [restore] = timers;
  timers.delete(restore);
  restore(); // no cell yet: first estimate by index, then retry
  assert.deepEqual(list.current.scrollToIndex.mock.calls, [[{ index: 1, animated: false }]]);
  assert.equal(timers.size, 1);
  const { onScroll, onScrollBeginDrag, onScrollEndDrag, onMomentumScrollEnd } = hook.props;
  onScroll(scroll(80));
  onScroll(scroll(81));
  onScroll(scroll(530));
  assert.deepEqual(transitions, [true], 'restoration before any drag still crosses the threshold once');
  assert.equal(render().awayFromLatest, true);
  hook.jumpToLatest();
  assert.equal(timers.size, 0, 'the measured restore must not race the jump');
  assert.equal(hook.onFailed({ index: 1, averageItemLength: 120 }), false);
  assert.deepEqual(list.current.scrollToOffset.mock.calls, [[{ offset: 0, animated: true }]]);
  assert.deepEqual(position, { text, reading: undefined });

  const cell = hook.props.CellRendererComponent({ cellKey: reading.id } as any);
  cell.props.onLayout({ nativeEvent: { layout: cells.get(reading.id) } });
  onScrollBeginDrag();
  onScroll(scroll(530));
  assert.deepEqual(position.reading, reading, 'the next drag saves normally');
  hook.jumpToLatest();
  onScroll(scroll(490));
  onScrollEndDrag(scroll(400));
  assert.equal(position.reading, undefined, 'intermediate events cannot recreate the cleared position');
  onScroll(scroll(80));
  onMomentumScrollEnd(scroll(0));
  assert.deepEqual(transitions, [true, false], '80 is still following latest');
  assert.equal(render().awayFromLatest, false);
  const search = render(true);
  search.props.onScrollBeginDrag();
  search.props.onScroll(scroll(530));
  assert.equal(position.reading, undefined, 'search still leaves the stored reading alone');
} finally {
  schedule.mockRestore();
  cancel.mockRestore();
}
console.log('drafts and reading positions: ok');
