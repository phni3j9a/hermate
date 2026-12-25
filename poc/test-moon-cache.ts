// bun poc/test-moon-cache.ts — pure precomputation / Picture-cache key and disposal rules for MoonRing.
import assert from 'node:assert/strict';
import {
  MOON_CRATERS, StablePictureCache, moonGroundKey, moonOverlayKey, moonPalette, objectId,
  type MoonOverlayKeyInput,
} from '../src/features/routines/moon-cache';
import { mixRgb, type MoonRGB } from '../src/features/routines/moon-scene';

// Crater coordinates/radii are fixed once; drawing only rotates the unit offsets.
assert.equal(MOON_CRATERS.length, 26);
{
  const c = MOON_CRATERS[0];
  const a = 0, r = 96 / 292;
  assert.ok(Math.abs(c.ox - Math.sin(a) * r) < 1e-12);
  assert.ok(Math.abs(c.oy - -Math.cos(a) * r) < 1e-12);
  assert.ok(Math.abs(c.size - 7 / 292) < 1e-12);
  for (const crater of MOON_CRATERS) {
    assert.ok(Number.isFinite(crater.ox) && Number.isFinite(crater.oy) && crater.size > 0);
  }
}

// Palette colours are derived once per ground colour and match the previous inline formulas.
{
  const ground: MoonRGB = [40, 44, 52];
  const p = moonPalette(ground);
  assert.deepEqual(p.moon, mixRgb([200, 203, 210], ground, 0.28));
  assert.deepEqual(p.moonLight, mixRgb([246, 246, 248], ground, 0.1));
  assert.deepEqual(p.crater, mixRgb([224, 226, 231], ground, 0.1));
  assert.deepEqual(p.craterLight, mixRgb([233, 235, 239], ground, 0.1));
  assert.equal(moonGroundKey([40.4, 43.6, 52.5]), '40,44,53');
}

// Reference identity ids are stable and O(1)-distinct for new arrays/maps.
{
  const a = {}, b = {};
  assert.equal(objectId(a), objectId(a));
  assert.notEqual(objectId(a), objectId(b));
}

// Every rendered input invalidates the cached overlay key.
{
  const events = [{}], looks = new Map();
  const base: MoonOverlayKeyInput = {
    width: 390, height: 780, cx: 195, cy: 640, R: 280.8, clearBottom: 760,
    rot: 6, ground: [200, 203, 210], lineWhite: false, selectedIndex: 1,
    nowHour: 6.5, nowMs: 1000, events, looks,
  };
  const key = moonOverlayKey(base);
  assert.equal(key, moonOverlayKey({ ...base, ground: [200.4, 203.2, 210.1] }));
  const changes: Partial<MoonOverlayKeyInput>[] = [
    { width: 391 }, { height: 781 }, { cx: 196 }, { cy: 641 }, { R: 281 },
    { clearBottom: 761 }, { rot: 6.01 }, { ground: [200, 203, 211] }, { lineWhite: true },
    { selectedIndex: 2 }, { nowHour: 7 }, { nowMs: 2000 }, { events: [{}] }, { looks: new Map() },
  ];
  for (const change of changes) {
    assert.notEqual(moonOverlayKey({ ...base, ...change }), key, JSON.stringify(change));
  }
  // Tiny sub-pixel rotation/color deltas share a key so the cache can settle.
  assert.equal(key, moonOverlayKey({ ...base, rot: 6 + 0.00001, ground: [200.2, 202.8, 210.4] }));
}

// StablePictureCache: two matching frames needed to build; key change disposes immediately.
{
  const log: string[] = [];
  const picture = (name: string, hasDispose = true) => hasDispose
    ? { name, dispose: () => log.push(`dispose:${name}`) }
    : { name };
  const cache = new StablePictureCache<{ name: string; dispose?: () => void }>();

  assert.equal(cache.lookup('a'), null);
  assert.equal(cache.isStable('a'), false);
  cache.observe('a');
  assert.equal(cache.isStable('a'), true);
  const first = picture('p1');
  cache.store('a', first);
  assert.equal(cache.lookup('a'), first);
  assert.deepEqual(log, []);

  // A changed key invalidates and disposes the old Picture exactly once.
  assert.equal(cache.lookup('b'), null);
  assert.deepEqual(log, ['dispose:p1']);
  assert.equal(cache.isStable('b'), false);
  cache.observe('b');
  assert.equal(cache.isStable('b'), true);
  cache.store('b', picture('p2', false)); // objects without dispose must be safe (Skia 2.14 JSI)
  assert.equal(cache.lookup('b')?.name, 'p2');

  // Storing over an existing key releases the old Picture; a Picture without dispose() is a no-op.
  cache.store('c', picture('p3'));
  assert.deepEqual(log, ['dispose:p1']);

  // Unmount cleanup is idempotent and disposes the current Picture exactly once.
  cache.dispose();
  cache.dispose();
  assert.deepEqual(log, ['dispose:p1', 'dispose:p3']);
  assert.equal(cache.lookup('c'), null);
  assert.equal(cache.isStable('c'), false);
}

console.log('moon-cache: crater precompute, palette, key invalidation and Picture lifetime checks passed');
