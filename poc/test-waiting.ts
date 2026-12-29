// bun poc/test-waiting.ts — everything that waits on the person: the one list (order, wording, which card is open),
// what groups / boards / connections report, and the store that keeps them current.
import assert from 'node:assert/strict';
import {
  approvalItemId, buildWaiting, inputItemId, openCard, questionItemId, slipLabels, taskItemId, waitingEyebrow, waitingFrom, waitingTitle,
  type BlockedTask, type RoomAsk,
} from '../src/features/notifications/waiting-model';
import { blockedOf, fetchBlockedTasks, fetchRoomAsks, noteBoardRead, roomAsks, waitingStore, WaitingStore } from '../src/features/notifications/waiting-store';
import { otherWaitingSessions, withoutAnswered, type ApprovalCard } from '../src/features/notifications/inbox-model';
import { enterDemoAccount } from '../src/storage/account-data';

// ---------------------------------------------------------------- the list
const card = (patch: Partial<ApprovalCard> = {}): ApprovalCard => ({
  kind: 'approval', sessionId: 's1', profile: 'luna', requestId: 'r1', command: 'rm x', description: '一時ファイルを消します',
  choices: ['once', 'deny'], routine: false, bot: null, title: 'チャット', since: 1, ...patch,
});
const room = (id: string, name = '観測会'): any => ({
  room_id: id, name, members: [{ member_id: 'm1', profile: 'letter', display_name: '広報' }, { member_id: 'm2', profile: 'mech' }],
});
const rawApproval = (request: string, member = 'm1') => ({
  kind: 'approval', member_id: member, task_id: 't', execution_generation: 1, request_id: request,
  approval: { choices: ['once', 'deny'], command: 'git push', description: '変更を送ります' },
});
const task = (id: string, status = 'blocked', assignee: string | null = 'mech'): any => ({ id, title: `課題 ${id}`, status, assignee });
const items = buildWaiting({
  approvals: [card(), card({ requestId: 'r2', bot: 'mech', routine: true, title: '朝の点検', description: ' ' })],
  questions: [{ profile: 'luna', text: ' 何時にしますか？ ' }, { profile: 'luna', sessionId: 'side', text: '' }],
  rooms: roomAsks(room('g1'), [rawApproval('q1'), { kind: 'retry', member_id: 'm1', task_id: 't', execution_generation: 1 }, rawApproval('q2', 'm2')]),
  tasks: [{ board: 'b', boardName: '仕事', task: task('1') }, { board: 'b', boardName: '仕事', task: task('2', 'blocked', null) }],
  inputs: [{ id: 's9', profile: 'letter' }],
});
assert.deepEqual(items.map((i) => [i.kind, i.profile]), [
  ['approval', 'luna'], ['approval', 'mech'], ['question', 'luna'], ['question', 'luna'],
  ['room', 'letter'], ['room', 'mech'], ['task', 'mech'], ['task', ''], ['input', 'letter'],
]);
assert.equal(new Set(items.map((i) => i.id)).size, items.length);
assert.deepEqual([items[0].id, items[3].id, items[6].id, items[8].id],
  [approvalItemId(card()), questionItemId('luna', 'side'), taskItemId('b', '1'), inputItemId('letter', 's9')]);
assert.deepEqual(items.map((i) => waitingEyebrow(i, i.profile)), [
  'lunaが許可を待っています', 'mechが許可を待っています', 'lunaからの質問', 'lunaからの質問',
  'letterが許可を待っています', 'mechが許可を待っています', 'mechのタスクが止まっています', 'タスクが止まっています', 'letterが入力を待っています',
]);
assert.deepEqual(items.map(waitingTitle), [
  '一時ファイルを消します', 'rm x', '何時にしますか？', '確認したいことがあります',
  '変更を送ります', '変更を送ります', '課題 1', '課題 2', '入力が必要です',
]);
assert.deepEqual(items.map(waitingFrom), [
  '会話', 'ルーティン「朝の点検」', 'メインチャット', 'サイドチャット', 'グループ「観測会」', 'グループ「観測会」', 'タスク・仕事', 'タスク・仕事', '会話',
]);
const peerRoom = room('g9');
peerRoom.members[0].target = { kind: 'peer' };
const [peer] = buildWaiting({ approvals: [], questions: [], rooms: roomAsks(peerRoom, [rawApproval('q')]), tasks: [], inputs: [] });
assert.deepEqual([peer.profile, waitingEyebrow(peer, (peer as any).name)], ['', '広報が許可を待っています'], "a peer never borrows a local Agent's face");
assert.equal(waitingFrom({ ...items[0], card: card({ title: '旅の相談' }) } as any), '会話「旅の相談」');
// a waiting session is an input only when nothing here can answer it
const waiting = [{ id: 's1', profile: 'luna' }, { id: 's2', profile: 'luna' }, { id: 's3', profile: 'luna' }, { id: 's4', profile: 'mech' }];
assert.deepEqual(otherWaitingSessions(waiting, [waiting[1]], [card()], (s) => s.id === 's3'), [waiting[3]]);
// answered: its conversation does not turn into an unknown input until the next list
const two = { approvals: [card(), card({ requestId: 'r2' }), card({ sessionId: 's2' })], waiting };
const first = withoutAnswered(two, card());
assert.deepEqual([first.approvals.map((a) => a.requestId), first.waiting.length], [['r2', 'r1'], 4], 'its other approval still waits');
const both = withoutAnswered(first, card({ requestId: 'r2' }));
assert.deepEqual(both.waiting.map((s) => s.id), ['s2', 's3', 's4']);
assert.deepEqual(otherWaitingSessions(both.waiting, [], both.approvals, (s) => s.id === 's3'), [waiting[3]]);

// ---------------------------------------------------------------- the slip and the open card
assert.deepEqual(slipLabels(3, 2, 1), { sub: '新着 2', label: '受信トレイを開く。対応待ち 3件、新着 2件' });
assert.deepEqual(slipLabels(1, 0, 4), { sub: '', label: '受信トレイを開く。対応待ち 1件' });
assert.deepEqual(slipLabels(0, 0, 4), { sub: '連携の確認 4', label: '受信トレイを開く。対応待ち 0件、連携の確認 4件' });
assert.deepEqual(slipLabels(0, 0, 0), { sub: '', label: '受信トレイを開く。対応待ち 0件' });
assert.equal(openCard(undefined, ['a', 'b']), 'a', 'the first is open');
assert.equal(openCard('b', ['a', 'b']), 'b');
assert.equal(openCard('b', ['a']), 'a', 'answered: the next one opens');
assert.equal(openCard('', ['a', 'b']), '', 'closed by hand stays closed');
assert.equal(openCard(undefined, []), '');

// ---------------------------------------------------------------- groups and boards
const states: Record<string, any> = { g1: { driver_status: { pending_actions: [rawApproval('q1')] } }, g2: { driver_status: null } };
const stateReads: string[] = [];
const groups: any = {
  list: async () => [room('g1'), room('g2'), room('g3')],
  state: async (id: string) => { stateReads.push(id); if (!states[id]) throw Error('timeout'); return states[id]; },
};
const known: RoomAsk[] = roomAsks(room('g3'), [rawApproval('old')]);
assert.deepEqual((await fetchRoomAsks(groups, known)).map((a) => [a.room.room_id, a.action.request]), [['g1', 'q1'], ['g3', 'old']],
  'a room that cannot be read keeps what was known');
stateReads.length = 0;
assert.deepEqual((await fetchRoomAsks(groups, known, ['g1'])).map((a) => a.room.room_id), ['g1', 'g3']);
assert.deepEqual(stateReads, ['g1'], 'only the named rooms are read');
assert.deepEqual(roomAsks(room('g'), null), []);

const boardReads: string[] = [];
let disposed = 0;
const boards = [
  { slug: 'work', name: '仕事', counts: { blocked: 1, ready: 4 } }, { slug: 'home', name: '', counts: { blocked: 2 } },
  { slug: 'calm', name: '静か', counts: { ready: 1 } }, { slug: 'old', name: '前', archived: true, counts: { blocked: 1 } },
  { slug: 'plain', name: '数なし', is_current: true }, { slug: 'other', name: '数なし2' },
];
const kanban = (slug: string): any => ({
  fetchBoards: async () => ({ boards }),
  fetchBoard: async () => {
    boardReads.push(slug);
    if (slug === 'home') throw Error('timeout');
    return { columns: [{ tasks: [task(`${slug}-1`), task(`${slug}-2`, 'ready')] }, {}] };
  },
  dispose: () => { disposed++; },
});
const lastTasks: BlockedTask[] = [{ board: 'home', boardName: 'home', task: task('h') }, { board: 'gone', boardName: 'x', task: task('g') }];
const blocked = await fetchBlockedTasks(kanban, lastTasks);
assert.deepEqual(blocked.map((b) => [b.board, b.boardName, b.task.id]), [['work', '仕事', 'work-1'], ['home', 'home', 'h'], ['plain', '数なし', 'plain-1']]);
assert.deepEqual(boardReads.sort(), ['home', 'plain', 'work'], 'boards without blocked tasks are not read');
assert.equal(disposed, 4);
assert.deepEqual(blockedOf(null, 'b', 'B'), []);

// ---------------------------------------------------------------- the store
const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout, realInterval = globalThis.setInterval, realClearInterval = globalThis.clearInterval;
const timers = new Map<number, { run: () => void; ms: number; every?: boolean }>();
let timerId = 0;
(globalThis as any).setTimeout = (run: () => void, ms: number) => { timers.set(++timerId, { run, ms }); return timerId; };
(globalThis as any).clearTimeout = (id: number) => { timers.delete(id); };
(globalThis as any).setInterval = (run: () => void, ms: number) => { timers.set(++timerId, { run, ms, every: true }); return timerId; };
(globalThis as any).clearInterval = (id: number) => { timers.delete(id); };
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const fire = async (ms: number) => {
  const due = [...timers].filter(([, t]) => t.ms === ms);
  assert.ok(due.length, `a ${ms} ms timer`);
  for (const [id, t] of due) { if (!t.every) timers.delete(id); t.run(); }
  await flush();
};
const handlers = new Map<string, (e: any) => void>();
let follow = () => {}, state = 'offline', live = true;
const client: any = {
  on: (type: string, fn: any) => { handlers.set(type, fn); return () => handlers.delete(type); },
  subscribe: (fn: () => void) => { follow = fn; return () => { follow = () => {}; }; },
  getSnapshot: () => ({ state, origin: 'https://gw.example', username: 'u' }),
};
const asked: (readonly string[] | undefined)[] = [];
let taskReads = 0, linkReads = 0;
let rooms: () => Promise<RoomAsk[]> = async () => [], tasks: () => Promise<BlockedTask[]> = async () => [];
const store = new WaitingStore(client, {
  rooms: (_last, only) => { asked.push(only); return rooms(); },
  tasks: () => { taskReads++; return tasks(); },
  links: async () => { linkReads++; return []; },
}, () => live);
let changes = 0;
const off = store.subscribe(() => { changes++; });
await flush();
assert.deepEqual([asked.length, taskReads], [0, 0], 'nothing is read while offline');
rooms = async () => roomAsks(room('g1'), [rawApproval('q1')]);
tasks = async () => [{ board: 'a', boardName: 'A', task: task('1') }, { board: 'b', boardName: 'B', task: task('2') }];
state = 'connected';
follow(); follow();
await flush();
assert.deepEqual([asked.splice(0), taskReads, linkReads], [[undefined], 1, 1], 'one full read on connecting');
assert.deepEqual([store.getSnapshot().rooms.length, store.getSnapshot().tasks.length], [1, 2]);

// events name rooms; a burst is one read, and a run's many writes are one read of the tasks
const say = (type: string, payload: any = {}) => handlers.get(type)!({ type, payload });
say('groups.changed', { room_ids: ['g1'] });
say('groups.changed', { room_ids: ['g2'] });
for (let i = 0; i < 5; i++) say('sessions.changed');
await fire(500);
assert.deepEqual(asked.splice(0), [['g1', 'g2']]);
await fire(4000);
assert.equal(taskReads, 2);
say('groups.changed');
await fire(500);
assert.deepEqual(asked.splice(0), [undefined], 'an event without names is about all of them');

// a read overtaken by another hands its rooms over, and its own late answer is dropped
let land: (v: RoomAsk[]) => void = () => {};
rooms = () => new Promise((r) => { land = r; });
say('groups.changed', { room_ids: ['g1'] });
await fire(500);
const lateLand = land;
rooms = async () => [];
say('groups.changed', { room_ids: ['g2'] });
await fire(500);
assert.deepEqual(asked.splice(0), [['g1'], ['g1', 'g2']]);
lateLand(roomAsks(room('g1'), [rawApproval('late')]));
await flush();
assert.deepEqual(store.getSnapshot().rooms, []);
// one that failed is asked for again with the next
rooms = async () => { throw Error('timeout'); };
say('groups.changed', { room_ids: ['g3'] });
await fire(500);
rooms = async () => [];
say('groups.changed', { room_ids: ['g4'] });
await fire(500);
assert.deepEqual(asked.splice(0), [['g3'], ['g3', 'g4']]);
say('groups.changed', { room_ids: ['g5'] });
await fire(500);
assert.deepEqual(asked.splice(0), [['g5']], 'and not after it landed');

// answered here: gone at once, and an older read cannot bring it back
rooms = async () => roomAsks(room('g1'), [rawApproval('q1')]);
await store.refresh();
rooms = () => new Promise((r) => { land = r; });
say('groups.changed', { room_ids: ['g2'] });
await fire(500);
store.dropRoomAsk('g1', 'q1');
assert.deepEqual(store.getSnapshot().rooms, []);
land(roomAsks(room('g1'), [rawApproval('q1')]));
await flush();
assert.deepEqual(store.getSnapshot().rooms, []);
asked.length = 0;
rooms = async () => [];
await fire(4000);
assert.deepEqual(asked.splice(0), [['g2', 'g1']], 'the next read confirms it and still reads the other room');
store.dropTask('a', '1');
assert.deepEqual(store.getSnapshot().tasks.map((t) => t.board), ['b']);
tasks = async () => [{ board: 'b', boardName: 'B', task: task('2') }];
await fire(4000);

// a board read by its screen counts at once, also over a read that is still under way
let landTasks: (v: BlockedTask[]) => void = () => {};
tasks = () => new Promise((r) => { landTasks = r; });
say('sessions.changed');
await fire(4000);
store.noteBoard('b', []);
assert.deepEqual(store.getSnapshot().tasks, []);
landTasks([{ board: 'b', boardName: 'B', task: task('2') }, { board: 'c', boardName: 'C', task: task('3') }]);
await flush();
assert.deepEqual(store.getSnapshot().tasks.map((t) => t.board), ['c'], 'the other boards still arrive');
const before = changes;
store.noteBoard('z', []);
assert.equal(changes, before, 'nothing changed, nothing is drawn');

// the account behind it is gone: no more reads or answers
live = false;
const readsBefore = taskReads;
await store.refresh();
assert.equal(taskReads, readsBefore);
live = true;
off();
assert.equal(timers.size, 0, 'nothing runs while no one listens');
assert.equal(handlers.size, 0);
Object.assign(globalThis, { setTimeout: realSet, clearTimeout: realClear, setInterval: realInterval, clearInterval: realClearInterval });

// one store per account, and a board read finds it
const { accountKey } = await import('../src/hermes/routines/routines-api');
const key = accountKey(client.getSnapshot());
const make = () => new WaitingStore(client, { rooms: async () => [], tasks: async () => [], links: async () => [] });
const mine = waitingStore(client, key, make);
assert.equal(waitingStore(client, key, make), mine);
assert.notEqual(waitingStore(client, 'someone else', make), mine);
noteBoardRead(client, 'work', '仕事', { columns: [{ tasks: [task('9')] }] } as any);
assert.deepEqual(mine.getSnapshot().tasks.map((t) => [t.board, t.boardName, t.task.id]), [['work', '仕事', '9']]);
noteBoardRead({ getSnapshot: client.getSnapshot }, 'work', '仕事', { columns: [] } as any); // no store yet: nothing to tell
const exit = enterDemoAccount();
assert.notEqual(waitingStore(client, key, make), mine, 'another account starts empty');
exit();
console.log('OK: 対応待ちの一覧・言葉・グループとボードからの収集・更新の取りこぼし');
