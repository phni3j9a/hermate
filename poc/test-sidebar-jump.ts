// bun poc/test-sidebar-jump.ts — #165 sidebar pin ordering/action labels, demo pin round-trip, and the
// jump-to-latest scroll-distance / hysteresis policy; no device or network.
import assert from 'node:assert/strict';
import { HermesClient } from '../src/hermes/transport/client';
import { DemoBackend } from '../src/hermes/demo/backend';
import * as chat from '../src/features/chat/logic/api';
import { orderPinnedSideChats, pinAction } from '../src/features/bots/sidebar-logic';
import {
  JUMP_HIDE_DISTANCE, JUMP_SHOW_DISTANCE, distanceFromLatest, nextJumpToLatestVisible,
} from '../src/features/chat/logic/jump-latest';

// --- pinned ordering: stable partition, pinned rows keep their relative order and so do the rest ---
{
  const rows = [
    { id: 'a', pinned: false },
    { id: 'b', pinned: true },
    { id: 'c', pinned: false },
    { id: 'd', pinned: true },
    { id: 'e', pinned: false },
  ];
  assert.deepEqual(orderPinnedSideChats(rows).map((r) => r.id), ['b', 'd', 'a', 'c', 'e']);
  assert.deepEqual(orderPinnedSideChats([]), []);
  const allPinned = rows.map((r) => ({ ...r, pinned: true }));
  assert.deepEqual(orderPinnedSideChats(allPinned).map((r) => r.id), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(orderPinnedSideChats(rows).map((r) => r.id).slice(0, 2), ['b', 'd']);
  // helper returns the same row objects (no accidental mutation/clone identity loss)
  assert.equal(orderPinnedSideChats(rows)[0], rows[1]);
}

// --- pin/unpin menu & accessibility action wording/icon choice ---
assert.deepEqual(pinAction({ pinned: false }), { name: 'pin', label: 'ピン留め', icon: 'pin', next: true });
assert.deepEqual(pinAction({ pinned: true }), { name: 'pin', label: 'ピン留め解除', icon: 'pin-off', next: false });

// --- jump-to-latest: inverted lists measure from offset 0 (newest at the visual bottom) ---
assert.equal(distanceFromLatest({ inverted: true, contentOffsetY: 0, contentHeight: 2400, layoutHeight: 800 }), 0);
assert.equal(distanceFromLatest({ inverted: true, contentOffsetY: 420, contentHeight: 2400, layoutHeight: 800 }), 420);
assert.equal(distanceFromLatest({ inverted: true, contentOffsetY: -16, contentHeight: 2400, layoutHeight: 800 }), 0);
assert.equal(distanceFromLatest({ inverted: true, contentOffsetY: NaN, contentHeight: 2400, layoutHeight: 800 }), 0);
// and non-inverted lists measure from the bottom edge
assert.equal(distanceFromLatest({ inverted: false, contentOffsetY: 0, contentHeight: 2400, layoutHeight: 800 }), 1600);
assert.equal(distanceFromLatest({ inverted: false, contentOffsetY: 900, contentHeight: 2400, layoutHeight: 800 }), 700);
assert.equal(distanceFromLatest({ inverted: false, contentOffsetY: 1600, contentHeight: 2400, layoutHeight: 800 }), 0);
assert.equal(distanceFromLatest({ inverted: false, contentOffsetY: 1800, contentHeight: 2400, layoutHeight: 800 }), 0);

// thresholds have a hysteresis band: hidden -> shown only past SHOW; shown -> hidden only at/below HIDE
assert.ok(JUMP_HIDE_DISTANCE < JUMP_SHOW_DISTANCE);
assert.equal(nextJumpToLatestVisible(false, JUMP_SHOW_DISTANCE), false);
assert.equal(nextJumpToLatestVisible(false, JUMP_SHOW_DISTANCE + 1), true);
assert.equal(nextJumpToLatestVisible(true, JUMP_SHOW_DISTANCE + 1), true);
assert.equal(nextJumpToLatestVisible(true, JUMP_HIDE_DISTANCE + 1), true);
assert.equal(nextJumpToLatestVisible(true, JUMP_HIDE_DISTANCE), false);
assert.equal(nextJumpToLatestVisible(false, JUMP_HIDE_DISTANCE), false);
// inside the band the current state sticks (no flicker)
assert.equal(nextJumpToLatestVisible(false, (JUMP_HIDE_DISTANCE + JUMP_SHOW_DISTANCE) / 2), false);
assert.equal(nextJumpToLatestVisible(true, (JUMP_HIDE_DISTANCE + JUMP_SHOW_DISTANCE) / 2), true);
assert.equal(nextJumpToLatestVisible(true, NaN), true);

// --- demo mode pin/unpin round-trip through the real api.setPinned request shape and demo sorting ---
const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
await client.startDemo(new DemoBackend());
{
  const before = (await chat.listSessions(client, {}, 'default')).rows;
  const target = before.find((r) => r.id === 'demo-books');
  assert(target);
  assert.equal(target.pinned, false);
  assert.notEqual(before[0].id, target.id);

  const pinned = await chat.setPinned(client, target.id, true, target, 'default');
  assert.equal(pinned.operation, 'sidebar');
  const afterPin = (await chat.listSessions(client, {}, 'default')).rows;
  assert.equal(afterPin[0].id, target.id, 'demo list puts the pinned side chat at the top');
  assert.equal(afterPin.find((r) => r.id === target.id)?.pinned, true);
  assert.equal(afterPin.find((r) => r.id === target.id)?.title, '月面図書館のおすすめ');
  assert.deepEqual(orderPinnedSideChats(afterPin).map((r) => r.id), afterPin.map((r) => r.id));

  const pinRow = afterPin.find((r) => r.id === target.id)!;
  const unpinned = await chat.setPinned(client, target.id, false, pinRow, 'default');
  assert.equal(unpinned.operation, 'sidebar');
  const afterUnpin = (await chat.listSessions(client, {}, 'default')).rows;
  assert.equal(afterUnpin.find((r) => r.id === target.id)?.pinned, false);
  assert.equal(afterUnpin.find((r) => r.id === target.id)?.title, '月面図書館のおすすめ');
  assert(!afterUnpin.some((r) => r.pinned));
}
client.stopDemo();

console.log('sidebar pin ordering/actions, demo pin round-trip and jump-to-latest policy: ok');
