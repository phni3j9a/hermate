// bun poc/test-memory-starmap.ts — step 1 of the desktop Star map port: pure
// time-axis / simulation / geometry / palette / text / share-code / interaction
// modules, graph parsing of the new fields, archive/delete API mapping, the
// test-profile write guard for DELETE and the demo backend's archive/delete.
import assert from 'node:assert/strict';
import { deflateSync } from 'fflate';
import { DemoBackend } from '../src/hermes/demo/backend';
import { memoryFixtures } from '../src/hermes/demo/data';
import {
  MemoryDeleteError, deleteLearningNode, formatMemoryDeleteError, memoryDeleteKind,
  normalizeMemoryGraph, type MemoryClient,
} from '../src/hermes/bots/memory-api';
import { HermesClient, isTestHttpWrite, TEST_PROFILE } from '../src/hermes/transport/client';
import { buildMemoryEntries, memoryActionMatches, type MemoryGraph } from '../src/features/memory/memory-logic';
import {
  computePalette, darken, luminance, memoryInkFor, mixRgb, resolveRgb, rgba,
} from '../src/features/memory/starmap/color';
import {
  MODE_DEFAULTS, RING_INNER, RING_OUTER, TILT, ZOOM_MAX, ZOOM_MIN,
} from '../src/features/memory/starmap/constants';
import {
  PHONE_FIT, RING_LABEL_BOX, SCRAMBLE, TOOLTIP_MARGIN_X, clamp, clampTooltipPosition, distToSegmentSq,
  fitPhoneViewport, fitScale, fitViewport, hash, nodeRadius, phoneMapHeight, radiusForRecency, recencyInk,
  scrambleGeometry, shapePoints, tooltipTitleMaxWidth, zoomAt,
} from '../src/features/memory/starmap/geometry';
import { buildAdjacency, memoryCardsById, toStarmapGraph } from '../src/features/memory/starmap/graph';
import {
  cineEase, invCineEase, pickLinkAt, pickNodeAt, pickNodeHitAt, pickRingLabelAt, projectPoint,
  rectsOverlap, revealLabel, targetRevealRadius, visibleRingLabels, zoomViewportAt,
} from '../src/features/memory/starmap/interaction';
import { BitWriter } from '../src/features/memory/starmap/loadout';
import { decodeShareCode, encodeShareCode, ShareCodeError } from '../src/features/memory/starmap/share-code';
import { buildSimulation } from '../src/features/memory/starmap/simulation';
import {
  countLabel, ellipsize, formatDate, formatYearMonth, metaBadges, nodeFooter, wrapText,
} from '../src/features/memory/starmap/text';
import {
  LEAD_IN, buildTimeAxis, computeRecency, dateAtReveal, recForRatio,
} from '../src/features/memory/starmap/time-axis';
import { buildTimelineStars, mulberry32 } from '../src/features/memory/starmap/timeline-stars';
import type { NodeHit, SimNode, StarmapGraph, StarmapNode } from '../src/features/memory/starmap/types';
import { THEMES } from '../src/theme/tokens';

const DAY = 86_400;

const node = (over: Partial<StarmapNode> & { id: string }): StarmapNode => ({
  category: 'general',
  createdBy: null,
  kind: 'skill',
  label: over.id,
  pinned: false,
  state: 'active',
  timestamp: null,
  useCount: 0,
  ...over,
});

const graphOf = (nodes: StarmapNode[], edges: StarmapGraph['edges'] = []): StarmapGraph => ({
  clusters: [],
  edges,
  memory: [],
  nodes,
  stats: {},
});

// ---------------------------------------------------------------- time-axis
assert.equal(LEAD_IN, 0.06);
assert.equal(recForRatio(0), LEAD_IN);
assert.equal(recForRatio(1), 1);
assert.equal(recForRatio(-1), LEAD_IN);
assert.equal(recForRatio(2), 1);
{
  // undated graph: ordinal fallback in stable id order, no time span
  const nodes = [node({ id: 'b' }), node({ id: 'a' }), node({ id: 'c' })];
  const rec = computeRecency(nodes);
  assert.equal(rec.timed, false);
  assert.equal(rec.minTs, null);
  assert.equal(rec.maxTs, null);
  assert.equal(rec.rec.get('a'), LEAD_IN);
  assert.equal(rec.rec.get('b'), recForRatio(0.5));
  assert.equal(rec.rec.get('c'), 1);
  // a single instant is not a usable span
  const instant = computeRecency([node({ id: 'x', timestamp: 100 }), node({ id: 'y', timestamp: 100 })]);
  assert.equal(instant.timed, false);
  assert.equal(instant.minTs, 100);
  assert.equal(instant.maxTs, 100);
  // non-finite timestamps are ignored for the span
  const bad = computeRecency([node({ id: 'a', timestamp: Number.NaN }), node({ id: 'b', timestamp: 50 }), node({ id: 'c', timestamp: 150 })]);
  assert.equal(bad.timed, true);
  assert.equal(bad.minTs, 50);
  assert.equal(bad.maxTs, 150);
}
{
  const nodes = [
    node({ id: 'old', timestamp: 100 }),
    node({ id: 'mid', timestamp: 200, kind: 'memory', memorySource: 'memory' }),
    node({ id: 'new', timestamp: 300 }),
  ];
  const rec = computeRecency(nodes);
  assert.equal(rec.timed, true);
  assert.equal(rec.rec.get('old'), LEAD_IN);
  assert.equal(rec.rec.get('mid'), recForRatio(0.5));
  assert.equal(rec.rec.get('new'), 1);
  const axis = buildTimeAxis(graphOf(nodes), 4);
  assert.equal(axis.buckets.length, 4);
  assert.equal(axis.size, 3);
  assert.equal(axis.timed, true);
  assert.equal(axis.minTs, 100);
  assert.equal(axis.maxTs, 300);
  assert.equal(axis.maxTotal, 1);
  // recency 0.06 → bucket 0 (old skill); 0.53 → bucket 2 (memory); 1 → bucket 3 (new skill)
  assert.deepEqual(axis.buckets.map((b) => [b.skill, b.memory, b.total]), [
    [1, 0, 1], [0, 0, 0], [0, 1, 1], [1, 0, 1],
  ]);
  assert.equal(dateAtReveal(axis, 0), 100);
  assert.equal(dateAtReveal(axis, 0.5), 200);
  assert.equal(dateAtReveal(axis, 1), 300);
  assert.equal(dateAtReveal(axis, -1), 100);
  assert.equal(dateAtReveal(axis, 2), 300);
  // default bucket count is 48
  assert.equal(buildTimeAxis(graphOf(nodes)).buckets.length, 48);
  // undated: no wall-clock reveal date, counts still bucket by ordinal recency
  const undated = buildTimeAxis(graphOf([node({ id: 'a' }), node({ id: 'b' })]), 2);
  assert.equal(undated.timed, false);
  assert.equal(dateAtReveal(undated, 0.5), null);
  assert.equal(undated.maxTotal, 1);
  assert.equal(undated.buckets.reduce((sum, b) => sum + b.total, 0), 2);
}

// ---------------------------------------------------------------- simulation determinism + layout
{
  const now = 1_760_000_000;
  const nodes: StarmapNode[] = [
    node({ id: 'old-skill', timestamp: now - 80 * DAY, useCount: 2 }),
    node({ id: 'stale-skill', timestamp: now - 45 * DAY, state: 'stale', useCount: 1 }),
    node({ id: 'mid-skill', timestamp: now - 20 * DAY, createdBy: 'learn', pinned: true, useCount: 4 }),
    node({ id: 'new-skill', timestamp: now - 2 * DAY, createdBy: 'agent', useCount: 0 }),
    node({ id: 'mem-old', timestamp: now - 60 * DAY, kind: 'memory', memorySource: 'memory', category: 'memory' }),
    node({ id: 'mem-new', timestamp: now - 1 * DAY, kind: 'memory', memorySource: 'profile', category: 'memory' }),
  ];
  const graph = graphOf(nodes, [
    { source: 'old-skill', target: 'mid-skill' },
    { source: 'mem-new', target: 'new-skill' },
    { source: 'ghost', target: 'new-skill' },
  ]);

  const run = () => {
    const built = buildSimulation(graph, () => {});
    built.sim.stop();
    built.sim.tick(40);
    return {
      positions: built.nodes.map((n) => [n.id, n.x, n.y]),
      links: built.links.map((l) => [String((l.source as SimNode).id ?? l.source), String((l.target as SimNode).id ?? l.target)]),
      rings: built.rings,
      nodes: built.nodes.map((n) => ({
        id: n.id, outerRingIndex: n.outerRingIndex, rec: n.rec, tr: n.tr, x: n.x, y: n.y,
      })),
    };
  };
  const a = run();
  const b = run();
  assert.deepEqual(a.positions, b.positions, 'same input → identical positions after 40 ticks');
  assert.deepEqual(a.nodes, b.nodes);
  assert.deepEqual(a.links, [['old-skill', 'mid-skill'], ['mem-new', 'new-skill']]);
  assert(a.rings.length >= 2, 'timed graph produces dated rings');
  assert(a.rings.every((ring) => ring.label && ring.label.length > 0));
  assert(a.rings.every((ring, i) => i === 0 || ring.ratio > a.rings[i - 1]!.ratio));
  assert.equal(a.nodes.length, 6);
  for (const n of a.nodes) {
    assert(Number.isFinite(n.x) && Number.isFinite(n.y), `${n.id} finite position`);
    assert(n.outerRingIndex >= 0 && n.outerRingIndex < a.rings.length);
    assert(n.rec > 0 && n.rec <= 1);
    assert(n.tr >= RING_INNER && n.tr <= RING_OUTER);
    assert(Number.isFinite(n.tr));
  }
  // stale node radius is smaller than active for the same use count; memory fixed 4.4
  assert.equal(nodeRadius(nodes[0]!), 3 + Math.sqrt(2) * 0.55);
  assert.equal(nodeRadius(nodes[1]!), 2.4 + Math.sqrt(1) * 0.55);
  assert.equal(nodeRadius(nodes[2]!), 3 + Math.sqrt(4) * 0.55 + 0.8);
  assert.equal(nodeRadius(nodes[4]!), 4.4);

  // interleaved builds stay independent and deterministic (per-simulation LCG seed)
  const builtA = buildSimulation(graph, () => {});
  const builtB = buildSimulation(graph, () => {});
  builtA.sim.stop();
  builtB.sim.stop();
  builtA.sim.tick(15);
  builtB.sim.tick(15);
  builtA.sim.tick(25);
  builtB.sim.tick(25);
  assert.deepEqual(
    builtA.nodes.map((n) => [n.x, n.y]),
    builtB.nodes.map((n) => [n.x, n.y]),
  );
}
{
  // undated graph falls back to evenLayout: 5 rings, no labels, continuous radii
  const graph = graphOf([node({ id: 'b' }), node({ id: 'a', kind: 'memory', memorySource: 'memory' })]);
  const built = buildSimulation(graph, () => {});
  built.sim.stop();
  assert.equal(built.rings.length, 5);
  assert(built.rings.every((ring) => ring.label === null));
  // undated ordinal order: 'a' is oldest (recForRatio(0) = LEAD_IN), 'b' newest
  assert.equal(built.byId.get('a')!.tr, radiusForRecency(recForRatio(0)));
  assert.equal(built.byId.get('b')!.tr, radiusForRecency(1));
  built.sim.stop();
}

// ---------------------------------------------------------------- geometry / fit
assert.equal(clamp(5, 0, 3), 3);
assert.equal(clamp(-1, 0, 3), 0);
assert.equal(hash(''), 2166136261);
assert.equal(hash('skill-a'), hash('skill-a'));
assert.notEqual(hash('skill-a'), hash('skill-b'));
assert.equal(recencyInk(0), 0.42);
assert(Math.abs(recencyInk(0.52) - 0.74) < 1e-12);
assert(Math.abs(recencyInk(1) - 0.95) < 1e-12);
assert(recencyInk(0.25) > recencyInk(0) && recencyInk(0.75) > recencyInk(0.25));
assert.equal(recencyInk(-5), recencyInk(0));
assert.equal(recencyInk(9), recencyInk(1));
{
  const zero = fitViewport(0, 0);
  assert.deepEqual(zero, { k: 1, x: 0, y: 0 });
  const fit = fitViewport(360, 640);
  assert.equal(fit.x, 180);
  assert.equal(fit.y, 320 + 640 * 0.05);
  assert(fit.k >= ZOOM_MIN && fit.k <= ZOOM_MAX);
  // small outer radius tightens the camera (or caps at 2.2×), never below the 5-ring fit
  assert(fitViewport(360, 640, 80).k >= fitViewport(360, 640, RING_OUTER).k);
  assert.equal(fitViewport(10000, 10000, 100).k, 2.2);
  assert.equal(fitViewport(10, 10, RING_OUTER).k, ZOOM_MIN);
  // fitScale uses the outermost ring radius
  const rings = [
    { label: 'a', r: 100, ratio: 0.2 },
    { label: 'b', r: 200, ratio: 0.8 },
  ];
  assert.equal(fitScale(360, 640, rings), fitViewport(360, 640, 200).k);
  assert.equal(fitScale(360, 640, []), fitViewport(360, 640, RING_OUTER).k);
  assert.equal(radiusForRecency(0), RING_INNER);
  assert.equal(radiusForRecency(1), RING_OUTER);
  assert.equal(radiusForRecency(0.5, 200), RING_INNER + 0.5 * (200 - RING_INNER));
  // distance to segment: on the line, perpendicular, clamped to endpoints
  assert.equal(distToSegmentSq(5, 0, 0, 0, 10, 0), 0);
  assert.equal(distToSegmentSq(5, 3, 0, 0, 10, 0), 9);
  assert.equal(distToSegmentSq(-2, 0, 0, 0, 10, 0), 4);
  assert.equal(distToSegmentSq(12, 3, 0, 0, 10, 0), 13);
  assert.equal(distToSegmentSq(1, 1, 2, 2, 2, 2), 2);
  // shape vertices match the desktop shapePath math
  const sq = shapePoints('square', 10, 20, 5);
  assert.deepEqual(sq, [{ x: 5, y: 15 }, { x: 15, y: 15 }, { x: 15, y: 25 }, { x: 5, y: 25 }]);
  const diamond = shapePoints('diamond', 0, 0, 4);
  assert.equal(diamond.length, 4);
  assert(Math.abs(diamond[0]!.x) < 1e-12 && Math.abs(diamond[0]!.y + 4) < 1e-12);
  assert.equal(shapePoints('triangle', 0, 0, 1).length, 3);
  assert.equal(shapePoints('hexagon', 0, 0, 1).length, 6);
  assert.equal(shapePoints('circle', 0, 0, 1).length, 48);
  assert(shapePoints('hexagon', 0, 0, 1).every((p) => Math.abs(Math.hypot(p.x, p.y) - 1) < 1e-12));
  // zoomAt keeps the cursor point fixed and clamps the zoom range
  const vp = { k: 1, x: 0, y: 0 };
  const zoomed = zoomAt(vp, 50, 80, 2);
  assert.equal(zoomed.k, 2);
  assert.equal((50 - zoomed.x) / zoomed.k, 50);
  assert.equal((80 - zoomed.y) / zoomed.k, 80);
  assert.equal(zoomAt(vp, 50, 80, 100).k, ZOOM_MAX);
  assert.equal(zoomAt(vp, 50, 80, 0.0001).k, ZOOM_MIN);
}
{
  // mobile "fit to phone width": the outer ring spans ~85-92% of the canvas
  // width at rest and stays clear of the timeline top and legend/share bottom.
  assert.deepEqual(fitPhoneViewport(0, 0), { k: 1, x: 0, y: 0 });
  for (const w of [320, 360, 412, 430]) {
    const h = phoneMapHeight(w);
    const fit = fitPhoneViewport(w, h, RING_OUTER);
    const fraction = (2 * RING_OUTER * fit.k) / w;
    assert(fraction >= 0.85 && fraction <= 0.92, `w=${w} ring fraction ${fraction}`);
    const top = fit.y - RING_OUTER * fit.k;
    const bottom = fit.y + RING_OUTER * fit.k;
    assert(top >= PHONE_FIT.top - 0.01, `w=${w} ring top ${top}`);
    assert(bottom <= h - PHONE_FIT.bottom + 0.01, `w=${w} ring bottom ${bottom}`);
    // playback's 0.35-band reveal target (larger than RING_OUTER) never shrinks
    // the final rest fit below the 85% floor.
    const settled = fitPhoneViewport(w, h, RING_OUTER * 1.07);
    assert.equal(settled.k, fit.k);
  }
  assert.equal(phoneMapHeight(0), 0);
}

// ---------------------------------------------------------------- scramble vs ring date label / tooltip placement
{
  // The centre scramble field (glyphs + wash) never overlaps the innermost
  // ring date label at phone/tablet fits, any zoom, or during playback.
  const ring0r = radiusForRecency(recForRatio(0));
  const rings = Array.from({ length: 5 }, (_, i) => ({
    label: `2026年${i + 9}月1日`,
    r: ring0r + i * ((RING_OUTER - ring0r) / 4),
    ratio: recForRatio(i / 4),
  }));
  const viewports = [
    ...[320, 360, 412, 640].map((w) => fitPhoneViewport(w, phoneMapHeight(w), rings.at(-1)!.r)),
    { k: ZOOM_MIN, x: 180, y: 200 },
    { k: 1.68, x: 180, y: 200 }, // playback camera zoomed into the core on a phone
    { k: ZOOM_MAX, x: 180, y: 200 },
  ];
  for (const vp of viewports) {
    const g = scrambleGeometry(rings, vp);
    const labelClear = ring0r * vp.k * TILT - RING_LABEL_BOX.below - SCRAMBLE.labelGap;
    assert(g.rx <= ring0r * vp.k * SCRAMBLE.defaultScale + 1e-9, `never grows past the default at k=${vp.k}`);
    assert(g.washR * TILT <= labelClear + 1e-9, `wash clears label at k=${vp.k}: ${g.washR} > ${labelClear}`);
    assert(g.rx * TILT + SCRAMBLE.glyphOverhang * g.cell <= labelClear + 1e-9, `glyphs clear label at k=${vp.k}`);
    assert(g.cell >= SCRAMBLE.cellMin && g.cell <= SCRAMBLE.cellMax);
  }
  // Without date labels the original 1.25× ring-0 look is unchanged.
  const plain = scrambleGeometry(rings.map((r) => ({ ...r, label: null })), { k: 0.5, x: 180, y: 200 });
  assert(Math.abs(plain.rx - ring0r * 0.5 * SCRAMBLE.defaultScale) < 1e-9);
  assert(Math.abs(plain.washR - plain.rx * SCRAMBLE.washScale) < 1e-9);
  // On a phone fit the field is capped inside ring 0 so the label clears.
  const phoneVp = fitPhoneViewport(360, phoneMapHeight(360), RING_OUTER);
  assert(scrambleGeometry(rings, phoneVp).rx < ring0r * phoneVp.k);
  // Degenerate viewport: no negative/NaN radii.
  assert.equal(scrambleGeometry([], { k: 0, x: 0, y: 0 }).rx, 0);
}
{
  // Tooltip: a clear side gutter on every phone/tablet width and wrapped long
  // Japanese titles stay inside the box/screen.
  const padX = 6;
  const width = (text: string): number => {
    let w = 0;
    for (const ch of text) w += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 11 : 6.5;
    return w;
  };
  for (const w of [320, 360, 412, 640]) {
    const maxTitleW = tooltipTitleMaxWidth(w, padX);
    assert(maxTitleW > 0);
    assert(maxTitleW + padX * 2 <= w - TOOLTIP_MARGIN_X * 2 + 1e-9);
    const longTitle = '月面図書館の開館時間と星空ピクニックの持ち物、読み聞かせ会の案内をまとめたとても長いメモリーの見出し';
    const lines = wrapText(width, longTitle, maxTitleW);
    assert(lines.length >= 2);
    assert(lines.every((line) => width(line) <= maxTitleW));
    const boxW = maxTitleW + padX * 2;
    const boxH = 14 + 3 + lines.length * 16 + 8;
    for (const anchorX of [0, w / 2, w]) {
      const pos = clampTooltipPosition(anchorX, 60, boxW, boxH, w, 500);
      assert(pos.x >= TOOLTIP_MARGIN_X - 1e-9, `left gutter at w=${w}`);
      assert(pos.x + boxW <= w - TOOLTIP_MARGIN_X + 1e-9, `right gutter at w=${w}`);
    }
  }
  assert.equal(tooltipTitleMaxWidth(1200, padX), 380 - padX * 2);
}

// ---------------------------------------------------------------- palette (pure hermate theme tokens)
assert.deepEqual(resolveRgb('#FAFAFA'), { r: 250, g: 250, b: 250 });
assert.deepEqual(resolveRgb('#fff'), { r: 255, g: 255, b: 255 });
assert.deepEqual(resolveRgb('#282C34'), { r: 40, g: 44, b: 52 });
assert.deepEqual(resolveRgb('rgb(1, 2, 3)'), { r: 1, g: 2, b: 3 });
assert.deepEqual(resolveRgb('rgba(10, 20, 30, 0.5)'), { r: 10, g: 20, b: 30 });
assert.deepEqual(resolveRgb('not-a-color'), { r: 148, g: 163, b: 184 });
assert.equal(rgba({ r: 1, g: 2, b: 3 }, 0.5), 'rgba(1,2,3,0.5)');
assert.deepEqual(mixRgb({ r: 0, g: 0, b: 0 }, { r: 100, g: 200, b: 255 }, 0.5), { r: 50, g: 100, b: 128 });
assert.deepEqual(mixRgb({ r: 10, g: 10, b: 10 }, { r: 20, g: 20, b: 20 }, 2), { r: 20, g: 20, b: 20 });
assert.deepEqual(darken({ r: 255, g: 255, b: 255 }, 0.3), { r: 179, g: 179, b: 179 });
assert(Math.abs(luminance(255, 255, 255) - (0.2126 + 0.7152 + 0.114)) < 1e-12);
assert.equal(luminance(0, 0, 0), 0);
{
  const light = THEMES.light;
  const p = computePalette({ primary: light.blue, background: light.bg, foreground: light.fg }, light.dark);
  assert.equal(p.darkTheme, false);
  assert.deepEqual(p.base, { r: 0, g: 0, b: 0 });
  assert.deepEqual(p.primary, resolveRgb(light.blue));
  assert.deepEqual(p.bg, resolveRgb(light.bg));
  assert.equal(p.c, MODE_DEFAULTS.light);
  assert.equal(p.chipBg, 'rgba(255,255,255,0.85)');
  assert.equal(p.inkInv, 'rgba(255,255,255,1)');
  assert.deepEqual(p.bandInk, mixRgb(p.primary, p.base, 0));
  assert.deepEqual(p.skillInk, mixRgb(p.primary, p.base, 0.18));
  assert.deepEqual(p.memoryInk, memoryInkFor(p.primary, p.bg));
  assert.notDeepEqual(p.memoryInk, p.primary);

  const dark = THEMES.dark;
  const d = computePalette({ primary: dark.blue, background: dark.bg, foreground: dark.fg }, dark.dark);
  assert.equal(d.darkTheme, true);
  assert.deepEqual(d.base, { r: 255, g: 255, b: 255 });
  assert.equal(d.c, MODE_DEFAULTS.dark);
  assert.equal(d.chipBg, 'rgba(0,0,0,0.72)');
  assert.equal(d.inkInv, 'rgba(0,0,0,1)');
  assert.deepEqual(d.bandInk, mixRgb(d.primary, d.base, 0.3));
  assert.deepEqual(d.skillInk, mixRgb(d.primary, d.base, 0.12));
  // mode is inferred from foreground luminance when omitted (desktop behavior)
  assert.equal(computePalette({ primary: light.blue, background: light.bg, foreground: light.fg }).darkTheme, false);
  assert.equal(computePalette({ primary: dark.blue, background: dark.bg, foreground: dark.fg }).darkTheme, true);
  // missing primary/background fall back to foreground / mode default background
  const fallback = computePalette({ primary: '', background: '', foreground: dark.fg }, true);
  assert.deepEqual(fallback.primary, resolveRgb(dark.fg));
  assert.deepEqual(fallback.bg, { r: 0, g: 0, b: 0 });
}

// ---------------------------------------------------------------- text: dates, badges, Japanese wrapping
assert.equal(formatDate(null), '不明');
assert.equal(formatDate(undefined), '不明');
assert.equal(formatDate(0), '不明');
assert.equal(formatDate(Number.NaN), '不明');
{
  const ts = Math.floor(new Date(2026, 5, 5, 12, 0, 0).getTime() / 1000);
  assert.equal(formatDate(ts), '2026年6月5日');
  const utc = Math.floor(Date.UTC(2026, 5, 1) / 1000);
  assert.equal(formatYearMonth(utc), '2026年6月');
  assert.equal(formatYearMonth(utc, true), '2026年');
  assert.equal(formatYearMonth(Number.NaN), '不明');
}
{
  const ts = Math.floor(new Date(2026, 5, 5, 12).getTime() / 1000);
  assert.deepEqual(metaBadges(node({ id: 'm', kind: 'memory', memorySource: 'profile', timestamp: ts })), [
    '2026年6月5日', 'プロフィールメモリー',
  ]);
  assert.deepEqual(metaBadges(node({ id: 'm', kind: 'memory', memorySource: 'memory', timestamp: ts })), [
    '2026年6月5日', 'メモリー',
  ]);
  assert.deepEqual(metaBadges(node({
    id: 's', category: 'devops', createdBy: 'agent', pinned: true, timestamp: ts, useCount: 7,
  })), ['2026年6月5日', 'devops', '学習済み', 'ピン留め']);
  assert.deepEqual(metaBadges(node({ id: 's2', category: '', createdBy: 'learn', timestamp: ts })), [
    '2026年6月5日', '学習済み',
  ]);
  assert.deepEqual(metaBadges(node({ id: 's3', category: 'general', createdBy: 'user', timestamp: ts })), [
    '2026年6月5日', 'general',
  ]);
  assert.equal(countLabel(node({ id: 's', useCount: 3 })), 'x3');
  assert.equal(countLabel(node({ id: 's', useCount: 0 })), null);
  assert.equal(countLabel(node({ id: 'm', kind: 'memory', useCount: 5 })), null);
  assert.equal(nodeFooter(node({ id: 's' })), null);
}
{
  // width = 1 per code point, 2 for CJK
  const width = (text: string): number => {
    let w = 0;
    for (const ch of text) w += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1;
    return w;
  };
  const wrap = (text: string, maxW: number) => wrapText(width, text, maxW);
  assert.deepEqual(wrap('', 10), []);
  assert.deepEqual(wrap('   \n\t ', 10), []);
  // Latin words stay intact; spaces collapse like the desktop wrapper
  assert.deepEqual(wrap('hello world', 12), ['hello world']);
  assert.deepEqual(wrap('hello   world', 12), ['hello world']);
  assert.deepEqual(wrap('hello world', 8), ['hello', 'world']);
  // CJK breaks between characters (each is 2 units wide here)
  assert.deepEqual(wrap('月面図書館の開館時間', 8), ['月面図書', '館の開館', '時間']);
  // no line starts with closing punctuation (、。」）), no line ends with opening punctuation
  for (const text of ['こんにちは、世界。', '「星図」を読む。', '星図（月面）を見る。']) {
    for (const maxW of [4, 6, 8, 10]) {
      const lines = wrap(text, maxW);
      assert(lines.length > 0, text);
      for (const line of lines) {
        assert(!/^[、。，．・：；？！）］｝」』】〕〉》”’]/.test(line), `${text} @${maxW}: starts with closing punctuation: ${line}`);
        assert(!/[（［｛「『【〔〈《“‘]$/.test(line), `${text} @${maxW}: ends with opening punctuation: ${line}`);
      }
      // no characters lost (only whitespace collapses)
      assert.equal(lines.join('').replace(/\s+/g, ''), text.replace(/\s+/g, ''), `${text} @${maxW}`);
    }
  }
  // small kana and prolonged sound mark stay attached (never start a line)
  for (const line of wrap('コーヒーを飲みながらきょうの予定を話す', 8)) {
    assert(!/^[ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ]/.test(line), line);
  }
  // a long Latin word is kept whole when it fits on its own line, split only if wider than maxW
  assert.deepEqual(wrap('a supercalifragilistic word', 10), ['a', 'supercalif', 'ragilistic', 'word']);
  assert.deepEqual(wrap('supercalifragilistic', 6), ['superc', 'alifra', 'gilist', 'ic']);
  // mixed Japanese + Latin keeps the Latin word intact
  assert.deepEqual(wrap('これは test です', 8), ['これは', 'test で', 'す']);
  // zero/negative width still returns every token without infinite looping
  assert.deepEqual(wrap('あい うえ', 0), ['あ', 'い', 'う', 'え']);
  // ellipsize is code-point safe and appends one ellipsis
  assert.equal(ellipsize(width, '短い', 10), '短い');
  assert.equal(ellipsize(width, '月面図書館', 6), '月面…');
  assert.equal(ellipsize(width, 'hello world', 6), 'hello…');
  assert.equal(ellipsize(width, '😀😀😀', 2), '😀…');
  assert.equal(ellipsize(width, 'abc', 0), 'a…');
}

// ---------------------------------------------------------------- share-code (all desktop cases + byte compatibility)
function sampleGraph(): StarmapGraph {
  return {
    clusters: [],
    edges: [
      { source: 'skill-a', target: 'skill-b' },
      { source: 'skill-b', target: 'memory:profile:0' },
    ],
    memory: [
      { body: 'Prefers concise answers.', source: 'profile', timestamp: 1_700_000_000, title: 'Tone' },
      { body: 'Uses a worktree.', source: 'memory', timestamp: null, title: 'Env' },
    ],
    nodes: [
      {
        category: 'devops',
        createdBy: 'agent',
        id: 'skill-a',
        kind: 'skill',
        label: 'skill-a',
        pinned: true,
        state: 'active',
        timestamp: 1_699_900_000,
        useCount: 7,
      },
      {
        category: 'devops',
        createdBy: 'learn',
        id: 'skill-b',
        kind: 'skill',
        label: 'skill-b',
        pinned: false,
        state: 'draft',
        timestamp: 1_699_950_000,
        useCount: 0,
      },
      {
        category: 'memory',
        createdBy: null,
        id: 'memory:profile:0',
        kind: 'memory',
        label: 'A fact',
        memorySource: 'profile',
        pinned: false,
        state: 'active',
        timestamp: 1_700_000_000,
        useCount: 0,
      },
    ],
    stats: {},
  };
}
const topology = (g: StarmapGraph): [number, number][] => {
  const idx = new Map(g.nodes.map((n, i) => [n.id, i]));
  return g.edges.map((e) => [idx.get(e.source)!, idx.get(e.target)!]);
};
{
  const g = sampleGraph();
  const decoded = decodeShareCode(encodeShareCode(g));
  const span = 1_700_000_000 - 1_699_900_000;
  const tol = Math.ceil(span / 4095) + 1;
  assert.equal(decoded.nodes.length, g.nodes.length);
  decoded.nodes.forEach((d, i) => {
    const o = g.nodes[i]!;
    assert.equal(d.kind, o.kind);
    assert.equal(d.label, o.label);
    assert.equal(d.useCount, o.useCount);
    assert.equal(d.state, o.state);
    assert.equal(d.pinned, o.pinned);
    assert.equal(d.category, o.category);
    assert.equal(d.memorySource, o.memorySource);
    assert.equal(d.createdBy, o.createdBy);
    if (o.timestamp == null) {
      assert.equal(d.timestamp, null);
    } else {
      assert(Math.abs((d.timestamp ?? 0) - o.timestamp) <= tol);
    }
  });
  assert.deepEqual(topology(decoded), topology(g));
  // memory prose is dropped (loadout is viz-only)
  assert.equal(decoded.memory.length, 0);
  // clusters are rebuilt from node categories
  assert.equal(decoded.clusters.find((c) => c.category === 'devops')?.count, 2);
  assert.deepEqual(decoded.stats, { imported: true });
}
{
  // byte-compatible with the desktop HML codec (same version/checksum/deflate/framing)
  const code = encodeShareCode(sampleGraph());
  assert.equal(code, 'HMLA5VSO7hycigP49H5oTxcfMXZmTk5uok8Kall-QXFUG4Sj6NCWmJyCU9uam5-USUbA4vMAkaGRoYDOgxmDgwOf-qZvAA');
  assert(code.startsWith('HML'));
  assert.equal(decodeShareCode(code).nodes.length, 3);
}
{
  // stays compact on a large graph (no string bloat)
  const nodes: StarmapNode[] = Array.from({ length: 500 }, (_, i) => node({
    category: `cat-${i % 8}`,
    createdBy: 'agent',
    id: `s${i}`,
    label: `A fairly verbose skill label number ${i}`,
    timestamp: 1_700_000_000 + i * 3600,
    useCount: i % 50,
  }));
  const graph = graphOf(nodes);
  const code = encodeShareCode(graph);
  assert(code.length < JSON.stringify(graph).length / 5);
}
{
  // empty graph
  const decoded = decodeShareCode(encodeShareCode(graphOf([])));
  assert.equal(decoded.nodes.length, 0);
  assert.equal(decoded.edges.length, 0);
  // edges whose endpoints are missing are dropped
  const g = sampleGraph();
  g.edges.push({ source: 'skill-a', target: 'does-not-exist' });
  assert.equal(decodeShareCode(encodeShareCode(g)).edges.length, 2);
  // garbage / empty rejected with ShareCodeError (Japanese message)
  for (const bad of ['not a real code !!!', '']) {
    assert.throws(() => decodeShareCode(bad), (e: unknown) => {
      assert(e instanceof ShareCodeError);
      assert.match(e.message, /マップコード/);
      return true;
    });
  }
  // corrupted (bit-flipped) code
  const code = encodeShareCode(sampleGraph());
  const i = Math.floor(code.length / 2);
  const corrupted = code.slice(0, i) + (code[i] === 'A' ? 'B' : 'A') + code.slice(i + 1);
  assert.throws(() => decodeShareCode(corrupted), ShareCodeError);
  // whitespace tolerance, including internal wraps
  const wrapped = `  ${code.slice(0, 20)}\n${code.slice(20)}\t`;
  assert.doesNotThrow(() => decodeShareCode(wrapped));
  assert.equal(decodeShareCode(wrapped).nodes.length, sampleGraph().nodes.length);
  // prefix-less code still decodes (desktop codec behavior)
  assert.equal(decodeShareCode(code.slice(3)).nodes.length, 3);
  // wrong version message
  const rawB64 = code.slice(3).replace(/-/g, '+').replace(/_/g, '/');
  const framed = Uint8Array.from(
    atob(rawB64 + '='.repeat((4 - (rawB64.length % 4)) % 4)),
    (c) => c.charCodeAt(0),
  );
  const wrong = new Uint8Array(framed);
  wrong[0] = 99;
  const wrongCode = 'HML' + btoa(String.fromCharCode(...wrong)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.throws(() => decodeShareCode(wrongCode), (e: unknown) => {
    assert(e instanceof ShareCodeError);
    assert.match(e.message, /バージョンは 99/);
    return true;
  });
}

{
  // all-identical timestamps (span === 0): the writer still writes 12 position
  // bits for present timestamps, so the reader must consume them (deviation
  // from upstream's truncation bug) and complete-roundtrip nodes + edge.
  const ts = 1_700_000_000;
  const g = graphOf([
    node({ id: 'a', label: 'alpha', timestamp: ts }),
    node({ id: 'memory:memory:0', kind: 'memory', memorySource: 'memory', label: 'a fact', timestamp: ts }),
  ], [{ source: 'a', target: 'memory:memory:0' }]);
  const decoded = decodeShareCode(encodeShareCode(g));
  assert.equal(decoded.nodes.length, 2);
  assert.equal(decoded.nodes[0]!.timestamp, ts);
  assert.equal(decoded.nodes[1]!.timestamp, ts);
  assert.equal(decoded.nodes[1]!.kind, 'memory');
  assert.equal(decoded.nodes[1]!.memorySource, 'memory');
  assert.equal(decoded.edges.length, 1);
}
{
  // untrusted share-code input is bounded before allocating/looping
  const rejects = (run: () => unknown, pattern?: RegExp) => assert.throws(run, (e: unknown) => {
    assert(e instanceof ShareCodeError, String(e));
    assert.match(e.message, /マップコード/);
    if (pattern) assert.match(e.message, pattern);
    return true;
  });
  rejects(() => decodeShareCode('HML' + 'A'.repeat(100_000)), /長すぎ/);

  const checksum16 = (buf: Uint8Array): number => {
    let h = 0x811c9dc5;
    for (const b of buf) {
      h ^= b;
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0) & 0xffff;
  };
  const frameBytes = (rawBody: Uint8Array, prefix = 'HML'): string => {
    const payload = deflateSync(rawBody, { level: 9 });
    const head = new BitWriter();
    head.uint(3, 8);
    head.uint(checksum16(payload), 16);
    const hb = head.bytes();
    const framed = new Uint8Array(hb.length + payload.length);
    framed.set(hb, 0);
    framed.set(payload, hb.length);
    let bin = '';
    for (const b of framed) bin += String.fromCharCode(b);
    return prefix + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };

  // inflated size cap (a small compressed bomb expands past the body cap)
  rejects(() => decodeShareCode(frameBytes(new Uint8Array(600_000).fill(65))), /展開後|大きすぎ/);

  // string length exceeding the remaining payload is rejected before allocating
  {
    const body = new BitWriter();
    body.varint(0); body.varint(0); body.varint(1); body.varint(500);
    rejects(() => decodeShareCode(frameBytes(body.bytes())), /文字列/);
  }
  // per-string byte cap
  {
    const body = new BitWriter();
    body.varint(0); body.varint(0); body.varint(1); body.varint(5000);
    rejects(() => decodeShareCode(frameBytes(body.bytes())), /文字列が長すぎ/);
  }
  // overlong varint
  {
    const body = new BitWriter();
    for (let i = 0; i < 8; i += 1) { body.bit(1); body.uint(0, 7); }
    body.bit(0); body.uint(0, 7);
    rejects(() => decodeShareCode(frameBytes(body.bytes())), /数値/);
  }
  // dict / node / edge count caps (all with a valid frame + checksum)
  {
    const dict = new BitWriter();
    dict.varint(0); dict.varint(0); dict.varint(9000);
    rejects(() => decodeShareCode(frameBytes(dict.bytes())), /文字列数/);
    const nodes = new BitWriter();
    nodes.varint(0); nodes.varint(0); nodes.varint(0); nodes.varint(5000);
    rejects(() => decodeShareCode(frameBytes(nodes.bytes())), /ノード数/);
    const edges = new BitWriter();
    edges.varint(0); edges.varint(0); edges.varint(0); edges.varint(0); edges.varint(20000);
    rejects(() => decodeShareCode(frameBytes(edges.bytes())), /リンク数/);
  }
  // malicious prefix-less frames are bounded the same way
  rejects(() => decodeShareCode(frameBytes(new Uint8Array(600_000).fill(65), '')), /展開後|大きすぎ/);
}

// ---------------------------------------------------------------- interaction helpers / timeline stars
{
  assert.equal(cineEase(0), 0);
  assert.equal(cineEase(1), 1);
  assert.equal(cineEase(-1), 0);
  assert.equal(cineEase(2), 1);
  let prev = -1;
  for (let i = 0; i <= 20; i++) {
    const v = cineEase(i / 20);
    assert(v >= prev);
    prev = v;
  }
  for (const t of [0, 0.2, 0.37, 0.8, 1]) {
    assert(Math.abs(invCineEase(cineEase(t)) - t) < 1e-3, `inverse at ${t}`);
  }
  const rings = [
    { label: 'r0', r: 58, ratio: 0.06 },
    { label: 'r1', r: 128, ratio: 0.3 },
    { label: 'r2', r: 198, ratio: 0.55 },
    { label: 'r3', r: 268, ratio: 0.8 },
    { label: 'r4', r: 338, ratio: 1 },
  ];
  assert.equal(targetRevealRadius([], 0.5), RING_OUTER);
  assert.equal(targetRevealRadius(rings, 0), 58 + (128 - 58) * 0.35);
  assert.equal(targetRevealRadius(rings, 0.5), 198 + 70 * 0.35);
  assert.equal(targetRevealRadius(rings, 1), 338 + 70 * 0.35);
  const timedAxis = buildTimeAxis(graphOf([
    node({ id: 'a', timestamp: 100 }),
    node({ id: 'b', timestamp: 200 }),
  ]), 4);
  assert.equal(revealLabel(timedAxis, 0.5), formatDate(150));
  const undatedAxis = buildTimeAxis(graphOf([node({ id: 'a' }), node({ id: 'b' })]), 4);
  assert.equal(revealLabel(undatedAxis, 0.5), '1 / 2');
  assert.equal(revealLabel(undatedAxis, 1), '2 / 2');
  // projection / hit-test math
  assert.deepEqual(projectPoint(3, 4, { k: 2, x: 10, y: 20 }), { x: 16, y: 28 });
  const vp = { k: 1, x: 0, y: 0 };
  assert.deepEqual(zoomViewportAt(vp, 50, 80, 2), { k: 2, x: -50, y: -80 });
  assert.equal(zoomViewportAt(vp, 50, 80, 100).k, ZOOM_MAX);
  assert.equal(zoomViewportAt(vp, 50, 80, 0.0001).k, ZOOM_MIN);
  const mkSim = (id: string, x: number, y: number, over: Partial<SimNode> = {}): SimNode => ({
    ...node({ id }), outerRingIndex: 0, rec: 0.5, tr: 100, x, y, ...over,
  });
  const simNodes = [mkSim('near', 100, 100), mkSim('far', 300, 300), mkSim('mem', 100, 101, { kind: 'memory', memorySource: 'memory' })];
  assert.equal(pickNodeAt(simNodes, vp, 100, 100, 1)?.id, 'near');
  assert.equal(pickNodeAt(simNodes, vp, 100, 104, 1)?.id, 'mem'); // memory radius 4.4 + 6 beats skill radius 3 + 6
  assert.equal(pickNodeAt(simNodes, vp, 0, 0, 1), null);
  assert.equal(pickNodeAt([mkSim('zoomed', 50, 50)], { k: 2, x: 10, y: 20 }, 110, 120, 1)?.id, 'zoomed');
  const hits: NodeHit[] = [
    { id: 'a', kind: 'skill', label: 'A', x: 100, y: 100, radius: 5 },
    { id: 'b', kind: 'memory', label: 'B', x: 140, y: 100, radius: 6 },
  ];
  assert.equal(pickNodeHitAt(hits, 100, 100, 14)?.id, 'a');
  assert.equal(pickNodeHitAt(hits, 110, 100, 14)?.id, 'a');
  assert.equal(pickNodeHitAt(hits, 121, 100, 14)?.id, 'b');
  assert.equal(pickNodeHitAt(hits, 0, 0, 14), null);
  assert.equal(pickNodeHitAt([], 100, 100, 14), null);
  // Front (greater projection depth) wins when hit circles overlap, even when its
  // centre is farther from the tap; hits without depth keep the nearest-centre pick.
  const depthHits: NodeHit[] = [
    { id: 'far', kind: 'memory', label: 'far', x: 100, y: 100, radius: 10, depth: -100 },
    { id: 'back', kind: 'memory', label: 'back', x: 100, y: 100, radius: 10, depth: -50 },
    { id: 'front', kind: 'skill', label: 'front', x: 106, y: 100, radius: 8, depth: 50 },
  ];
  assert.equal(pickNodeHitAt(depthHits, 100, 100, 0)?.id, 'front');
  assert.equal(pickNodeHitAt(depthHits, 110, 100, 0)?.id, 'front');
  assert.equal(pickNodeHitAt(depthHits, 120, 100, 0), null);
  // The front star's 14px padding reaches the back star but its disc doesn't.
  assert.equal(pickNodeHitAt(depthHits, 92, 100)?.id, 'back');
  assert.equal(pickNodeHitAt(depthHits, 86, 100)?.id, 'back', 'nearest wins in padding alone');
  const noFront = depthHits.filter((hit) => hit.id !== 'front');
  assert.equal(pickNodeHitAt(noFront, 100, 100, 0)?.id, 'back'); // deeper than far
  const onFace = (x: number, y: number) => Math.hypot(x - 100, y - 100) < 12;
  assert.equal(pickNodeHitAt(noFront, 100, 100, 14, onFace), null, 'hidden by face');
  assert.equal(pickNodeHitAt(noFront, 113, 100, 14, onFace), null, 'no padding from an occluded centre');
  assert.equal(pickNodeHitAt(depthHits, 100, 100, 14, onFace)?.id, 'front');
  const diamond: NodeHit = { ...depthHits[0]!, radius: 11.31, depth: 80 };
  const behind: NodeHit = { ...depthHits[2]!, x: 107, y: 107 };
  assert.equal(pickNodeHitAt([diamond, behind], 107, 107)?.id, behind.id, 'outside the rotated square');
  assert.equal(pickNodeHitAt([diamond, behind], 105, 105)?.id, diamond.id, 'inside the diamond');
  const noDepth: NodeHit[] = [
    { id: 'centre', kind: 'skill', label: 'centre', x: 100, y: 100, radius: 10 },
    { id: 'offset', kind: 'skill', label: 'offset', x: 104, y: 100, radius: 10 },
  ];
  assert.equal(pickNodeHitAt(noDepth, 100, 100, 0)?.id, 'centre');
  const byId = new Map(simNodes.map((n) => [n.id, n]));
  const links = [{ source: 'near', target: 'far' }, { source: simNodes[0]!, target: 'mem' }];
  assert.equal(pickLinkAt(links, byId, vp, 200, 201), 'near->far');
  assert.equal(pickLinkAt(links, byId, vp, 100, 101), 'near->mem');
  assert.equal(pickLinkAt(links, byId, vp, 10, 10), null);
  assert.equal(pickLinkAt([{ source: 'missing', target: 'far' }], byId, vp, 200, 200), null);
  const rects = [{ i: 0, x: 10, y: 10, w: 20, h: 18 }, { i: 1, x: 100, y: 100, w: 20, h: 18 }];
  assert.equal(pickRingLabelAt(rects, 15, 15), 0);
  assert.equal(pickRingLabelAt(rects, 105, 105), 1);
  assert.equal(pickRingLabelAt(rects, 0, 0), null);
  // ring label thinning (inner → outer, gap 15)
  const thinRings = [
    { label: 'r0', r: 58, ratio: 0.06 },
    { label: 'r1', r: 62, ratio: 0.1 },
    { label: 'r2', r: 100, ratio: 0.3 },
    { label: null, r: 120, ratio: 0.4 },
    { label: 'r4', r: 150, ratio: 0.7 },
  ];
  const revealed = new Set([0, 1, 2, 3, 4]);
  const projectY = (worldY: number) => 200 + worldY; // world -r → 200 - r
  const labels = visibleRingLabels(thinRings, revealed, projectY, 300, 15, 8);
  assert.deepEqual(labels.map((l) => l.i), [0, 2, 4]);
  assert.deepEqual(labels.map((l) => l.y), [142, 100, 50]);
  assert.deepEqual(visibleRingLabels(thinRings, new Set([0, 1]), projectY, 300).map((l) => l.i), [0]);
  assert.deepEqual(visibleRingLabels(thinRings, revealed, (y) => 2 + y, 300).map((l) => l.i), []); // outside margin
  assert.equal(rectsOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }), true);
  assert.equal(rectsOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 }), false);
  // timeline star scatter is deterministic and bounded
  const axis = buildTimeAxis(graphOf([
    node({ id: 'a', timestamp: 100 }),
    node({ id: 'b', timestamp: 100 }),
    node({ id: 'c', timestamp: 200, kind: 'memory', memorySource: 'memory' }),
    node({ id: 'd', timestamp: 300 }),
  ]), 6);
  const stars = buildTimelineStars(axis);
  assert.deepEqual(stars, buildTimelineStars(axis));
  assert(stars.length > 0);
  assert(stars.length <= 6 * 7);
  assert(stars.every((s) => s.leftPct >= 0 && s.leftPct <= 100 && s.topPct >= 12 && s.topPct <= 88));
  assert(stars.every((s) => s.kind === 'skill' || s.kind === 'memory'));
  assert.equal(buildTimelineStars(buildTimeAxis(graphOf([]))).length, 0);
  const r1 = mulberry32(7);
  const r2 = mulberry32(7);
  assert.deepEqual([r1(), r1(), r1()], [r2(), r2(), r2()]);
}

// ---------------------------------------------------------------- graph parsing of star-map fields
const rawFull = {
  nodes: [
    {
      id: 'skill-a', label: 'Skill A', kind: 'skill', timestamp: 1_700_000_000, category: 'research',
      useCount: 4, state: 'stale', createdBy: 'learn', pinned: true,
    },
    {
      id: 'memory:profile:1:bbb', label: 'U0', kind: 'memory', memorySource: 'profile',
      timestamp: 1_699_000_000, category: 'memory', useCount: 0, state: 'active', createdBy: 'memory', pinned: false,
    },
    { id: 'bad-ts', kind: 'skill', timestamp: '123', state: '', createdBy: 5, pinned: 'yes', useCount: -2 },
    { id: 'nan-ts', kind: 'skill', timestamp: Number.NaN, state: 7, createdBy: null, pinned: false },
    { id: 'mystery', label: '?', kind: 'weird', timestamp: 100 },
  ],
  edges: [
    { source: 'skill-a', target: 'memory:profile:1:bbb' },
    { source: 'skill-a', target: 'mystery' },
    { source: 'skill-a', target: 'ghost' },
  ],
  memory: [
    { source: 'memory', title: 'M0', body: 'body 0', fingerprint: 'aaa', timestamp: 1_699_500_000 },
    { source: 'profile', title: 'U0', body: 'body 1', fingerprint: 'bbb' },
    { source: 'bogus', title: 'x', body: 'x' },
  ],
  clusters: [
    { category: 'research', count: 2 },
    { category: 'memory', count: 1 },
    { category: 'bad', count: -1 },
    { category: '', count: 1 },
    null,
  ],
  stats: { nodes: 2, memory_nodes: 1, top_categories: [['research', 2]] },
};
{
  const graph = normalizeMemoryGraph(rawFull);
  assert.deepEqual(graph.nodes[0], {
    id: 'skill-a', label: 'Skill A', kind: 'skill', memorySource: null, category: 'research', useCount: 4,
    timestamp: 1_700_000_000, state: 'stale', createdBy: 'learn', pinned: true,
  });
  assert.deepEqual(graph.nodes[1], {
    id: 'memory:profile:1:bbb', label: 'U0', kind: 'memory', memorySource: 'profile', category: 'memory', useCount: 0,
    timestamp: 1_699_000_000, state: 'active', createdBy: 'memory', pinned: false,
  });
  assert.deepEqual(graph.nodes[2], {
    id: 'bad-ts', label: '', kind: 'skill', memorySource: null, category: null, useCount: 0,
    timestamp: null, state: 'active', createdBy: null, pinned: false,
  });
  assert.equal(graph.nodes[3]!.timestamp, null);
  assert.equal(graph.nodes[3]!.state, 'active');
  assert.equal(graph.nodes[4]!.kind, 'other');
  assert.deepEqual(graph.cards.map((c) => [c.index, c.source, c.timestamp, c.fingerprint]), [
    [0, 'memory', 1_699_500_000, 'aaa'],
    [1, 'profile', null, 'bbb'],
  ]);
  assert.deepEqual(graph.clusters, [{ category: 'research', count: 2 }, { category: 'memory', count: 1 }]);
  assert.deepEqual(graph.stats, { nodes: 2, memory_nodes: 1, top_categories: [['research', 2]] });

  const star = toStarmapGraph(graph);
  assert.deepEqual(star.nodes.map((n) => n.id), ['skill-a', 'memory:profile:1:bbb', 'bad-ts', 'nan-ts']);
  assert.deepEqual(star.nodes[0], {
    id: 'skill-a', label: 'Skill A', kind: 'skill', timestamp: 1_700_000_000, category: 'research',
    useCount: 4, state: 'stale', createdBy: 'learn', pinned: true,
  });
  assert.equal(star.nodes[1]!.memorySource, 'profile');
  assert.equal(star.nodes[2]!.category, '');
  assert.deepEqual(star.edges, [{ source: 'skill-a', target: 'memory:profile:1:bbb' }]);
  assert.deepEqual(star.memory, [
    { source: 'memory', timestamp: 1_699_500_000, title: 'M0', body: 'body 0', fingerprint: 'aaa' },
    { source: 'profile', timestamp: null, title: 'U0', body: 'body 1', fingerprint: 'bbb' },
  ]);
  assert.deepEqual(star.clusters, graph.clusters);
  assert.deepEqual(star.stats, graph.stats);
  assert.deepEqual([...memoryCardsById(star).keys()], [
    'memory:memory:0', 'memory:memory:0:aaa', 'memory:profile:1', 'memory:profile:1:bbb',
  ]);
  assert.deepEqual([...(buildAdjacency(star).get('skill-a') ?? [])], ['memory:profile:1:bbb']);
  // missing clusters/stats are tolerated (hand-built graphs)
  const minimal: MemoryGraph = {
    nodes: [], edges: [], cards: [], hasMemoryCards: false,
    clusters: undefined as unknown as MemoryGraph['clusters'],
    stats: undefined as unknown as MemoryGraph['stats'],
  };
  assert.deepEqual(toStarmapGraph(minimal).clusters, []);
  assert.deepEqual(toStarmapGraph(minimal).stats, {});
}

// ---------------------------------------------------------------- delete API mapping
type Call = { path: string; init?: RequestInit };
function fake(handler: (path: string, init?: RequestInit) => unknown, opts: { devAttach?: boolean } = {}) {
  const calls: Call[] = [];
  const client: MemoryClient = {
    getSnapshot: () => ({ devAttach: !!opts.devAttach }),
    requestJson: async <T>(path: string, init?: RequestInit): Promise<T> => {
      calls.push({ path, init });
      return await handler(path, init) as T;
    },
  };
  return { client, calls };
}
const httpError = (status: number, detail?: string) =>
  Object.assign(Error(`Gateway HTTP ${status}`), { status, ...(detail !== undefined ? { detail } : {}) });

assert.equal(memoryActionMatches('delete', 'memory', 'memory:memory:0:abc'), true);
assert.equal(memoryActionMatches('delete', 'memory', 'memory:profile:1'), true);
assert.equal(memoryActionMatches('delete', 'memory', 'memory:bad'), false);
assert.equal(memoryActionMatches('delete', 'skill', 'memory:memory:0:abc'), false);
assert.equal(memoryActionMatches('delete', 'memory', 'skill-a'), false);
assert.equal(memoryActionMatches('archive', 'skill', 'skill-a'), true);
assert.equal(memoryActionMatches('archive', 'skill', 'memory:memory:0:abc'), false);
assert.equal(memoryActionMatches('archive', 'skill', 'memory:bad'), false);
assert.equal(memoryActionMatches('archive', 'memory', 'skill-a'), false);
assert.equal(memoryDeleteKind('memory:memory:0:abc'), 'memory');
assert.equal(memoryDeleteKind('memory:bad'), 'memory');
assert.equal(memoryDeleteKind('skill-a'), 'skill');
assert.equal(formatMemoryDeleteError(''), '');
assert.equal(formatMemoryDeleteError('   '), '');
{
  // success: memory and skill both send DELETE /api/learning/node?profile= with {id, profile}
  const { client, calls } = fake((path, init) => {
    const body = JSON.parse(String(init?.body));
    return body.id.startsWith('memory:')
      ? { ok: true, message: 'deleted memory from MEMORY.md' }
      : { ok: true, message: "archived 'skill-x' — restore with: hermes curator restore skill-x" };
  });
  const mem = await deleteLearningNode(client, 'default', 'memory:memory:0:abc');
  assert.deepEqual(mem, { ok: true, kind: 'memory', message: 'deleted memory from MEMORY.md' });
  assert.equal(calls[0]!.path, '/api/learning/node?profile=default');
  assert.equal(calls[0]!.init?.method, 'DELETE');
  assert.equal(new Headers(calls[0]!.init?.headers).get('content-type'), 'application/json');
  assert.deepEqual(JSON.parse(String(calls[0]!.init?.body)), { id: 'memory:memory:0:abc', profile: 'default' });
  const skill = await deleteLearningNode(client, '研究/係 1', 'skill-x');
  assert.equal(skill.ok, true);
  assert.equal(skill.kind, 'skill');
  assert.equal(skill.message, "archived 'skill-x' — restore with: hermes curator restore skill-x");
  assert.equal(calls[1]!.path, `/api/learning/node?profile=${encodeURIComponent('研究/係 1')}`);
  assert.deepEqual(JSON.parse(String(calls[1]!.init?.body)), { id: 'skill-x', profile: '研究/係 1' });
  // no message → null
  const quiet = await deleteLearningNode(fake(() => ({ ok: true })).client, 'default', 'skill-y');
  assert.deepEqual(quiet, { ok: true, kind: 'skill', message: null });
}
{
  // server detail errors: Japanese summary + the original detail; wording differs skill vs memory
  const pinned = "'demo-notes' is pinned — unpin it first (hermes curator unpin demo-notes)";
  const { client } = fake(() => { throw httpError(400, pinned); });
  await assert.rejects(deleteLearningNode(client, 'default', 'demo-notes'), (e: unknown) => {
    assert(e instanceof MemoryDeleteError);
    assert.equal(e.message, `ピン留めされたスキルはアーカイブできません。先にピン留めを解除してください。\n${pinned}`);
    return true;
  });
  const stale = 'memory node id is stale — refresh the graph';
  await assert.rejects(deleteLearningNode(fake(() => { throw httpError(400, stale); }).client, 'default', 'memory:memory:0:abc'),
    (e: unknown) => {
      assert(e instanceof MemoryDeleteError);
      assert.equal(e.message, `項目が古くなっています。一覧を更新してからもう一度お試しください。\n${stale}`);
      return true;
    });
  const notFound = "skill 'missing' not found";
  await assert.rejects(deleteLearningNode(fake(() => { throw httpError(400, notFound); }).client, 'default', 'missing'),
    (e: unknown) => {
      assert(e instanceof MemoryDeleteError);
      assert.match(e.message, /^スキルが見つかりません。/);
      assert(e.message.endsWith(`\n${notFound}`));
      return true;
    });
  for (const [detail, summary] of [
    ['memory node id is stale — refresh the graph', '項目が古くなっています。一覧を更新してからもう一度お試しください。'],
    ["bad memory node id: 'memory:x'", '項目を特定できませんでした。一覧を更新してからもう一度お試しください。'],
    ['MEMORY.md not found', 'メモリーファイルが見つかりません。'],
    ["skill 'demo-notes' not found", 'スキルが見つかりません。一覧を更新してからもう一度お試しください。'],
    ["'x' is a protected built-in; it backs load-bearing UX", '保護された組み込みスキルはアーカイブできません。'],
    ["'x' is hub-installed; never archive", 'ハブからインストールしたスキルはアーカイブできません。'],
    ["'x' is a bundled built-in; enable curator.prune_builtins to allow pruning it", '組み込みスキルはアーカイブできません。'],
    ["skill 'x' lives in skills.external_dirs; external skills are read-only to the curator", '外部ディレクトリのスキルは変更できません。'],
    ['Permission denied', 'この操作を行う権限がありません。'],
  ] as const) {
    assert.equal(formatMemoryDeleteError(detail, 'skill'), `${summary}\n${detail}`, detail);
  }
  // unknown detail: fallback wording depends on kind
  assert.equal(formatMemoryDeleteError('boom', 'memory'), '削除できませんでした。\nboom');
  assert.equal(formatMemoryDeleteError('boom', 'skill'), 'アーカイブできませんでした。\nboom');
  // HTTP 200 with {ok:false, message} maps the same way
  const { client: okFalse } = fake(() => ({ ok: false, message: stale }));
  await assert.rejects(deleteLearningNode(okFalse, 'default', 'memory:memory:0:abc'), (e: unknown) => {
    assert(e instanceof MemoryDeleteError);
    assert.match(e.message, /^項目が古くなっています。/);
    return true;
  });
  // HTTP 500 with a detail (unknown text) still becomes Japanese + original
  await assert.rejects(deleteLearningNode(fake(() => { throw httpError(500, 'Internal Server Error'); }).client, 'default', 'skill-a'),
    (e: unknown) => {
      assert(e instanceof MemoryDeleteError);
      assert.equal(e.message, 'アーカイブできませんでした。\nInternal Server Error');
      return true;
    });
}
{
  // network errors map to Japanese (kind-specific wording)
  await assert.rejects(deleteLearningNode(fake(() => { throw Error('Network request failed'); }).client, 'default', 'memory:memory:0:abc'),
    (e: unknown) => {
      assert(e instanceof MemoryDeleteError);
      assert.equal(e.message, 'メモリーを削除できませんでした。接続を確認してもう一度お試しください。');
      return true;
    });
  await assert.rejects(deleteLearningNode(fake(() => { throw new TypeError('Failed to fetch'); }).client, 'default', 'skill-a'),
    (e: unknown) => {
      assert(e instanceof MemoryDeleteError);
      assert.equal(e.message, 'スキルをアーカイブできませんでした。接続を確認してもう一度お試しください。');
      return true;
    });
  // unsupported gateway (bare 404 / dev-attach) → Japanese unsupported wording, no request on devAttach
  await assert.rejects(deleteLearningNode(fake(() => { throw httpError(404); }).client, 'default', 'memory:memory:0:abc'),
    (e: unknown) => {
      assert(e instanceof MemoryDeleteError);
      assert.equal(e.message, 'この Gateway はメモリーの削除に対応していません。Gateway を更新してからもう一度お試しください。');
      return true;
    });
  await assert.rejects(deleteLearningNode(fake(() => { throw httpError(405); }).client, 'default', 'skill-a'),
    (e: unknown) => {
      assert(e instanceof MemoryDeleteError);
      assert.equal(e.message, 'この Gateway はスキルのアーカイブに対応していません。Gateway を更新してからもう一度お試しください。');
      return true;
    });
  const dev = fake(() => { throw Error('should not request'); }, { devAttach: true });
  await assert.rejects(deleteLearningNode(dev.client, 'default', 'skill-a'), MemoryDeleteError);
  assert.equal(dev.calls.length, 0);
  // invalid responses / missing id stay ordinary errors
  for (const raw of [null, [], {}, { ok: 'true' }, { ok: 1 }, 'ok']) {
    await assert.rejects(deleteLearningNode(fake(() => raw).client, 'default', 'skill-a'),
      (e: unknown) => e instanceof Error && !(e instanceof MemoryDeleteError), JSON.stringify(raw));
  }
  await assert.rejects(deleteLearningNode(fake(() => ({ ok: true })).client, 'default', '   '), /Memory node id is required/);
}

// ---------------------------------------------------------------- write guard: DELETE /api/learning/node
const nodeRoute = '/api/learning/node';
const delBody = (id: string, extra: Record<string, unknown> = {}) => JSON.stringify({ id, ...extra });
for (const [path, body] of [
  [`${nodeRoute}?profile=${TEST_PROFILE}`, delBody('skill-x')],
  [`${nodeRoute}?profile=${TEST_PROFILE}`, delBody('memory:memory:0:abc')],
  [`${nodeRoute}?profile=${TEST_PROFILE}`, delBody('skill-x', { profile: TEST_PROFILE })],
  [nodeRoute, delBody('skill-x', { profile: TEST_PROFILE })],
  [`${nodeRoute}?profile=${TEST_PROFILE}`, delBody('  skill-x  ')],
] as const) {
  assert.equal(isTestHttpWrite(path, 'DELETE', body), true, `DELETE ${path} ${body}`);
  assert.equal(isTestHttpWrite(path, 'delete', body), true, `delete ${path} ${body}`);
  // PUT with the old shape is still allowed (regression)
  assert.equal(isTestHttpWrite(path, 'PUT', JSON.stringify({ id: 'skill-x', content: 'x', profile: TEST_PROFILE })), true, `PUT ${path}`);
}
{
  const rejected: [string, string, unknown?][] = [
    // target profile / query shape
    [`${nodeRoute}?profile=default`, 'DELETE', delBody('skill-x')],
    [`${nodeRoute}?profile=${TEST_PROFILE}2`, 'DELETE', delBody('skill-x')],
    [nodeRoute, 'DELETE', delBody('skill-x')],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', delBody('skill-x', { profile: 'default' })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', delBody('skill-x', { profile: '' })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', delBody('skill-x', { profile: null })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', delBody('skill-x', { profile: 1 })],
    // Hermes prefers body.profile over the query, so a conflicting query is refused too
    [`${nodeRoute}?profile=default`, 'DELETE', delBody('skill-x', { profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}&x=1`, 'DELETE', delBody('skill-x', { profile: TEST_PROFILE })],
    [`${nodeRoute}?x=1`, 'DELETE', delBody('skill-x', { profile: TEST_PROFILE })],
    [`${nodeRoute}?`, 'DELETE', delBody('skill-x', { profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}#x`, 'DELETE', delBody('skill-x', { profile: TEST_PROFILE })],
    [`${nodeRoute}#x`, 'DELETE', delBody('skill-x', { profile: TEST_PROFILE })],
    // raw path shape, no normalization
    [`${nodeRoute}/`, 'DELETE', delBody('skill-x', { profile: TEST_PROFILE })],
    [`${nodeRoute}s`, 'DELETE', delBody('skill-x', { profile: TEST_PROFILE })],
    [`${nodeRoute}/extra`, 'DELETE', delBody('skill-x', { profile: TEST_PROFILE })],
    [`/${nodeRoute}`, 'DELETE', delBody('skill-x', { profile: TEST_PROFILE })],
    [`//api/learning/node?profile=${TEST_PROFILE}`, 'DELETE', delBody('skill-x', { profile: TEST_PROFILE })],
    [`/api/learning/../learning/node?profile=${TEST_PROFILE}`, 'DELETE', delBody('skill-x', { profile: TEST_PROFILE })],
    [`/api/learning/%6eode?profile=${TEST_PROFILE}`, 'DELETE', delBody('skill-x', { profile: TEST_PROFILE })],
    // methods
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'GET', delBody('skill-x', { profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'POST', delBody('skill-x', { profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PATCH', delBody('skill-x', { profile: TEST_PROFILE })],
    // PUT must not accept a delete-only body
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', delBody('skill-x', { profile: TEST_PROFILE })],
    // body shape: {id} non-empty string + optional TEST_PROFILE profile only
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', JSON.stringify({ profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', delBody('')],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', delBody('   ')],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', JSON.stringify({ id: 1, profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', delBody('skill-x', { content: 'x', profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', delBody('skill-x', { extra: true, profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', JSON.stringify({ name: 'x', profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', JSON.stringify([])],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', JSON.stringify('x')],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', JSON.stringify(null)],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', 'not json'],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', ''],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', undefined],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', { id: 'skill-x', profile: TEST_PROFILE }],
  ];
  for (const [path, method, body] of rejected) {
    assert.equal(isTestHttpWrite(path, method, body), false, `${method} ${path} ${String(body)}`);
  }
}
{
  // guarded HermesClient: DELETE only targets TEST_PROFILE, non-test refused before any HTTP call
  const httpCalls: { path: string; init?: RequestInit }[] = [];
  const session = {
    request: async (path: string, init?: RequestInit) => {
      httpCalls.push({ path, init });
      return new Response(JSON.stringify({ ok: true, message: "archived 'skill-x' — restore with: hermes curator restore skill-x" }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    },
  };
  const guarded = new HermesClient({
    storage: { load: async () => null, save: async () => {}, clear: async () => {} }, testProfileOnly: true,
  });
  Object.assign(guarded as unknown as Record<string, unknown>, {
    rpc: {}, session, snap: { ...guarded.getSnapshot(), state: 'connected', writable: true },
  });
  const res = await deleteLearningNode(guarded, TEST_PROFILE, 'skill-x');
  assert.equal(res.ok, true);
  assert.equal(httpCalls.length, 1);
  assert.equal(httpCalls[0]!.path, `/api/learning/node?profile=${TEST_PROFILE}`);
  assert.equal(httpCalls[0]!.init?.method, 'DELETE');
  assert.deepEqual(JSON.parse(String(httpCalls[0]!.init?.body)), { id: 'skill-x', profile: TEST_PROFILE });
  await assert.rejects(deleteLearningNode(guarded, 'default', 'skill-x'), /Test authority required/);
  assert.equal(httpCalls.length, 1, 'a non-test profile delete is refused before the request');
}

// ---------------------------------------------------------------- demo backend: metadata, archive/delete
{
  const backend = new DemoBackend();
  const rawDefault = await (await backend.http('/api/learning/graph?profile=default')).json();
  const graph = normalizeMemoryGraph(rawDefault);
  const star = toStarmapGraph(graph);
  assert.equal(star.nodes.length, fixtureCount('default'));
  assert.equal(star.memory.length, memoryFixtures.default.memory.length + memoryFixtures.default.profile.length);
  // skills keep varied timestamps spread over weeks/months (relative to now)
  const stamps = star.nodes.map((n) => n.timestamp).filter((t): t is number => typeof t === 'number');
  assert(stamps.length === star.nodes.length, 'every demo node is dated');
  assert(Math.max(...stamps) - Math.min(...stamps) > 60 * DAY, 'demo timestamps span months');
  const skillStamps = star.nodes.filter((n) => n.kind === 'skill').map((n) => n.timestamp!);
  assert(new Set(skillStamps).size >= skillStamps.length - 1, 'varied skill timestamps');
  // server rule (agent/learning_graph.py _memory_cards): each memory entry is its FILE mtime + chunk index,
  // so entries of one file share a moment and MEMORY.md / USER.md have their own mtimes.
  const memoryStamps = star.nodes
    .filter((n) => n.kind === 'memory' && n.memorySource === 'memory')
    .map((n) => n.timestamp!).sort((a, b) => a - b);
  const profileStamps = star.nodes
    .filter((n) => n.kind === 'memory' && n.memorySource === 'profile')
    .map((n) => n.timestamp!).sort((a, b) => a - b);
  assert.equal(memoryStamps.length, memoryFixtures.default.memory.length);
  assert.equal(profileStamps.length, memoryFixtures.default.profile.length);
  memoryStamps.forEach((t, i) => assert.equal(t, memoryStamps[0]! + i, `MEMORY.md chunk ${i} = mtime + i`));
  profileStamps.forEach((t, i) => assert.equal(t, profileStamps[0]! + i, `USER.md chunk ${i} = mtime + i`));
  assert.notEqual(memoryStamps[0], profileStamps[0], 'each file has its own mtime');
  // metadata variety: pinned, stale/archived, use counts, createdBy
  assert(star.nodes.some((n) => n.pinned));
  assert(star.nodes.some((n) => n.state === 'stale'));
  assert(star.nodes.some((n) => n.state === 'archived'));
  assert(star.nodes.some((n) => n.useCount === 0));
  assert(star.nodes.some((n) => n.useCount > 0));
  assert(star.nodes.some((n) => n.createdBy === 'learn'));
  assert(star.nodes.some((n) => n.createdBy === 'agent'));
  assert(star.nodes.filter((n) => n.kind === 'memory').every((n) => n.timestamp !== null));
  assert(star.memory.every((m) => typeof m.timestamp === 'number'));
  assert(star.clusters.some((c) => c.category === 'library'));
  assert.equal(star.stats.learned_skills, memoryFixtures.default.skills.length);
  // buildTimeAxis/simulation accept the real demo graph
  const axis = buildTimeAxis(star, 24);
  assert.equal(axis.timed, true);
  assert.equal(axis.size, star.nodes.length);
  assert(axis.maxTotal >= 1);
  const sim = buildSimulation(star, () => {});
  sim.sim.stop();
  assert(sim.rings.length >= 2);
  assert(sim.nodes.length === star.nodes.length);

  // small Agent (default) and 15-entry Agent (research-bot) kept
  const rawResearch = await (await backend.http('/api/learning/graph?profile=research-bot')).json();
  const research = normalizeMemoryGraph(rawResearch);
  assert.equal(research.cards.filter((c) => c.source === 'memory').length, 8);
  assert.equal(research.cards.filter((c) => c.source === 'profile').length, 7);
  assert.equal(buildMemoryEntries(research).length, 15);

  // pinned skill refusal matches the server detail (HTTP 400)
  const beforeDelete = await (await backend.http('/api/learning/graph?profile=default')).json() as {
    nodes: { id: string }[]; edges: { source: string; target: string }[]; clusters: { category: string; count: number }[]; stats: Record<string, unknown>;
  };
  assert.throws(() => backend.http('/api/learning/node?profile=default', {
    method: 'DELETE', body: JSON.stringify({ id: 'demo-notes', profile: 'default' }),
  }), (e: unknown) => {
    const err = e as { status?: number; detail?: string };
    assert.equal(err.status, 400);
    assert.equal(err.detail, "'demo-notes' is pinned — unpin it first (hermes curator unpin demo-notes)");
    return true;
  });

  // demo skill list + SKILL.md content agree with the graph before any archive
  const describedDefaultBefore = backend.rpc('profiles.describe', { name: 'default' }) as {
    skills?: { name: string; enabled?: boolean }[];
  };
  const skillNamesBefore = (describedDefaultBefore.skills ?? []).map((skill) => skill.name);
  assert(skillNamesBefore.includes('demo-notes'));
  assert(skillNamesBefore.includes('library-guide'));
  assert(skillNamesBefore.includes('closed-stack-map'));
  const closedDocBefore = await (await backend.http('/api/skills/content?name=closed-stack-map&profile=default')).json() as {
    name: string; content: string;
  };
  assert.equal(closedDocBefore.name, 'closed-stack-map');
  assert.match(closedDocBefore.content, /^---\nname: closed-stack-map\ndescription: /);

  // archive skill: vanishes from the graph together with all its edges (like the server)
  const linkedBefore = beforeDelete.edges.filter((e) => e.source === 'library-guide' || e.target === 'library-guide');
  assert(linkedBefore.length >= 2, 'library-guide has skill and memory edges before archive');
  const archived = await (await backend.http('/api/learning/node?profile=default', {
    method: 'DELETE', body: JSON.stringify({ id: 'library-guide', profile: 'default' }),
  })).json() as { ok: boolean; message: string };
  assert.deepEqual(archived, { ok: true, message: "archived 'library-guide' — restore with: hermes curator restore library-guide" });
  const afterSkill = await (await backend.http('/api/learning/graph?profile=default')).json() as typeof beforeDelete;
  assert(!afterSkill.nodes.some((n) => n.id === 'library-guide'));
  assert(!afterSkill.edges.some((e) => e.source === 'library-guide' || e.target === 'library-guide'));
  assert.equal(afterSkill.nodes.filter((n) => n.kind === 'skill').length, beforeDelete.nodes.filter((n) => n.kind === 'skill').length - 1);
  assert.equal((afterSkill.stats.learned_skills as number), (beforeDelete.stats.learned_skills as number) - 1);
  assert.equal(afterSkill.clusters.find((c) => c.category === 'library')!.count,
    beforeDelete.clusters.find((c) => c.category === 'library')!.count - 1);
  // archived skill also leaves the Agent's skill list and its SKILL.md read
  const describedDefaultAfter = backend.rpc('profiles.describe', { name: 'default' }) as {
    skills?: { name: string; enabled?: boolean }[];
  };
  assert(!(describedDefaultAfter.skills ?? []).some((skill) => skill.name === 'library-guide'));
  assert((describedDefaultAfter.skills ?? []).some((skill) => skill.name === 'closed-stack-map'));
  assert.throws(() => backend.http('/api/skills/content?name=library-guide&profile=default'),
    (e: unknown) => (e as { status?: number }).status === 404
      && (e as { detail?: string }).detail === "Skill 'library-guide' not found.");
  // deleting the archived skill again is a missing-skill error
  assert.throws(() => backend.http('/api/learning/node?profile=default', {
    method: 'DELETE', body: JSON.stringify({ id: 'library-guide', profile: 'default' }),
  }), (e: unknown) => (e as { status?: number }).status === 400
    && (e as { detail?: string }).detail === "skill 'library-guide' not found");
  // archived-state demo node is still in the graph until deleted
  assert(afterSkill.nodes.some((n) => n.id === 'closed-stack-map' && n.state === 'archived'));
  await backend.http('/api/learning/node?profile=default', {
    method: 'DELETE', body: JSON.stringify({ id: 'closed-stack-map', profile: 'default' }),
  });
  const afterArchived = await (await backend.http('/api/learning/graph?profile=default')).json() as typeof beforeDelete;
  assert(!afterArchived.nodes.some((n) => n.id === 'closed-stack-map'));
  assert.throws(() => backend.http('/api/skills/content?name=closed-stack-map&profile=default'),
    (e: unknown) => (e as { status?: number }).status === 404
      && (e as { detail?: string }).detail === "Skill 'closed-stack-map' not found.");
  const describedDefaultArchived = backend.rpc('profiles.describe', { name: 'default' }) as {
    skills?: { name: string }[];
  };
  assert(!(describedDefaultArchived.skills ?? []).some((skill) => skill.name === 'closed-stack-map'));

  // archiving a non-pinned skill on another Agent updates list doc API and graph together
  {
    const researchDocBefore = await (await backend.http('/api/skills/content?name=demo-notes&profile=research-bot')).json() as {
      content: string;
    };
    assert(researchDocBefore.content.length > 0);
    const researchArchived = await (await backend.http('/api/learning/node?profile=research-bot', {
      method: 'DELETE', body: JSON.stringify({ id: 'demo-notes', profile: 'research-bot' }),
    })).json() as { ok: boolean; message: string };
    assert.equal(researchArchived.ok, true);
    const researchDescribed = backend.rpc('profiles.describe', { name: 'research-bot' }) as {
      skills?: { name: string }[];
    };
    assert(!(researchDescribed.skills ?? []).some((skill) => skill.name === 'demo-notes'));
    assert((researchDescribed.skills ?? []).some((skill) => skill.name === 'observation-log'));
    assert.throws(() => backend.http('/api/skills/content?name=demo-notes&profile=research-bot'),
      (e: unknown) => (e as { status?: number }).status === 404
        && (e as { detail?: string }).detail === "Skill 'demo-notes' not found.");
    const otherDoc = await (await backend.http('/api/skills/content?name=observation-log&profile=research-bot')).json() as {
      content: string;
    };
    assert.match(otherDoc.content, /^---\nname: observation-log\ndescription: /);
  }

  // delete memory: removes the entry, later indices/fingerprints shift, edges follow
  const fresh = new DemoBackend();
  const before = normalizeMemoryGraph(await (await fresh.http('/api/learning/graph?profile=default')).json());
  const entriesBefore = buildMemoryEntries(before);
  assert.equal(entriesBefore.length, 5);
  const target = entriesBefore[1]!;
  assert.equal(target.source, 'memory');
  const oldSecondId = target.nodeId!;
  const oldThird = entriesBefore[2]!;
  assert.equal(oldThird.source, 'memory');
  const oldThirdId = oldThird.nodeId!;
  const beforeRaw = await (await fresh.http('/api/learning/graph?profile=default')).json() as {
    edges: { source: string; target: string }[];
  };
  const deleted = await (await fresh.http('/api/learning/node?profile=default', {
    method: 'DELETE', body: JSON.stringify({ id: oldSecondId, profile: 'default' }),
  })).json() as { ok: boolean; message: string };
  assert.deepEqual(deleted, { ok: true, message: 'deleted memory from MEMORY.md' });
  const after = normalizeMemoryGraph(await (await fresh.http('/api/learning/graph?profile=default')).json());
  // deleting rewrites MEMORY.md: its file mtime bumps to now (entries keep mtime + index);
  // USER.md was not rewritten, so its timestamps stay put.
  const beforeMemoryStamps = before.cards.filter((c) => c.source === 'memory').map((c) => c.timestamp!).sort((a, b) => a - b);
  const beforeProfileStamps = before.cards.filter((c) => c.source === 'profile').map((c) => c.timestamp!).sort((a, b) => a - b);
  const afterMemoryStamps = after.cards.filter((c) => c.source === 'memory').map((c) => c.timestamp!).sort((a, b) => a - b);
  const afterProfileStamps = after.cards.filter((c) => c.source === 'profile').map((c) => c.timestamp!).sort((a, b) => a - b);
  assert(afterMemoryStamps[0]! > beforeMemoryStamps[0]! + 3600, 'MEMORY.md mtime bumped to now');
  afterMemoryStamps.forEach((t, i) => assert.equal(t, afterMemoryStamps[0]! + i));
  assert.deepEqual(afterProfileStamps, beforeProfileStamps, 'USER.md mtime unchanged');
  const entriesAfter = buildMemoryEntries(after);
  assert.equal(entriesAfter.length, 4);
  const memoryAfter = entriesAfter.filter((e) => e.source === 'memory');
  assert.equal(memoryAfter.length, 2);
  assert.equal(memoryAfter[0]!.nodeId, entriesBefore[0]!.nodeId);
  assert.notEqual(memoryAfter[1]!.nodeId, oldSecondId);
  assert.notEqual(memoryAfter[1]!.nodeId, oldThirdId, 'the following card now has index 1 and a new id');
  assert.equal(memoryAfter[1]!.displayTitle, oldThird.displayTitle);
  assert.equal(memoryAfter[1]!.globalIndex, 1);
  assert.match(memoryAfter[1]!.nodeId!, /^memory:memory:1:[0-9a-f]{12}$/);
  // profile cards shift from global 3/4 to global 2/3 with new ids
  const profileAfter = entriesAfter.filter((e) => e.source === 'profile');
  assert.deepEqual(profileAfter.map((e) => e.globalIndex), [2, 3]);
  assert.match(profileAfter[0]!.nodeId!, /^memory:profile:2:[0-9a-f]{12}$/);
  // old id no longer resolves; new id does
  assert.throws(() => fresh.http(`/api/learning/node?id=${encodeURIComponent(oldSecondId)}&profile=default`),
    (e: unknown) => (e as { status?: number }).status === 404);
  const newDetail = await (await fresh.http(`/api/learning/node?id=${encodeURIComponent(memoryAfter[1]!.nodeId!)}&profile=default`)).json() as { content: string };
  assert.equal(newDetail.content, memoryFixtures.default.memory[2]);
  // memory→skill edges were recomputed against the shifted ids
  const afterRaw = await (await fresh.http('/api/learning/graph?profile=default')).json() as typeof beforeRaw;
  assert(!afterRaw.edges.some((e) => e.source === oldThirdId || e.source === oldSecondId));
  assert(afterRaw.edges.every((e) => after.nodes.some((n) => n.id === e.source) && after.nodes.some((n) => n.id === e.target)));

  // delete a USER.md entry via body.profile (query profile is overridden, like Hermes)
  const defaultBefore = await (await fresh.http('/api/learning/graph?profile=default')).json() as { memory: unknown[] };
  const researchRaw = await (await fresh.http('/api/learning/graph?profile=research-bot')).json() as {
    nodes: { id: string; kind: string; memorySource?: string }[];
  };
  const profileNode = researchRaw.nodes.find((n) => n.kind === 'memory' && n.memorySource === 'profile')!;
  const userDeleted = await (await fresh.http('/api/learning/node?profile=default', {
    method: 'DELETE', body: JSON.stringify({ id: profileNode.id, profile: 'research-bot' }),
  })).json() as { ok: boolean; message: string };
  assert.deepEqual(userDeleted, { ok: true, message: 'deleted memory from USER.md' });
  const defaultAfter = await (await fresh.http('/api/learning/graph?profile=default')).json() as { memory: unknown[] };
  assert.deepEqual(defaultAfter.memory, defaultBefore.memory, 'query profile did not win over body.profile');
  const researchAfter = normalizeMemoryGraph(await (await fresh.http('/api/learning/graph?profile=research-bot')).json());
  assert.equal(researchAfter.cards.filter((c) => c.source === 'profile').length, 6);
  assert.equal(researchAfter.cards.filter((c) => c.source === 'memory').length, 8);

  // editing a memory rewrites its file too: MEMORY.md's mtime bumps to now, USER.md's stays
  {
    const edited = new DemoBackend();
    const beforeEdit = normalizeMemoryGraph(await (await edited.http('/api/learning/graph?profile=default')).json());
    const editEntry = buildMemoryEntries(beforeEdit).find((e) => e.source === 'memory')!;
    const beforeMemory = beforeEdit.cards.filter((c) => c.source === 'memory').map((c) => c.timestamp!).sort((a, b) => a - b);
    const beforeProfile = beforeEdit.cards.filter((c) => c.source === 'profile').map((c) => c.timestamp!).sort((a, b) => a - b);
    await edited.http('/api/learning/node?profile=default', {
      method: 'PUT', body: JSON.stringify({ id: editEntry.nodeId!, content: `${editEntry.body} 追記`, profile: 'default' }),
    });
    const afterEdit = normalizeMemoryGraph(await (await edited.http('/api/learning/graph?profile=default')).json());
    const afterMemory = afterEdit.cards.filter((c) => c.source === 'memory').map((c) => c.timestamp!).sort((a, b) => a - b);
    const afterProfile = afterEdit.cards.filter((c) => c.source === 'profile').map((c) => c.timestamp!).sort((a, b) => a - b);
    assert(afterMemory[0]! > beforeMemory[0]! + 3600, 'editing MEMORY.md bumps its mtime to now');
    afterMemory.forEach((t, i) => assert.equal(t, afterMemory[0]! + i));
    assert.deepEqual(afterProfile, beforeProfile, 'editing MEMORY.md leaves USER.md mtime unchanged');
  }

  // deleting by a fingerprinted id resolves the entry by source + fingerprint even after
  // an earlier delete shifted its index (mirrors server `_locate_memory`)
  {
    const shifted = new DemoBackend();
    const beforeShift = normalizeMemoryGraph(await (await shifted.http('/api/learning/graph?profile=default')).json());
    const mem = buildMemoryEntries(beforeShift).filter((entry) => entry.source === 'memory');
    assert(mem.length >= 3);
    const firstId = mem[0]!.nodeId!;
    const oldSecondId = mem[1]!.nodeId!;
    const lastTitle = mem[2]!.displayTitle;
    assert.match(oldSecondId, /^memory:memory:1:[0-9a-f]{12}$/);
    const firstOk = await (await shifted.http('/api/learning/node?profile=default', {
      method: 'DELETE', body: JSON.stringify({ id: firstId, profile: 'default' }),
    })).json() as { ok: boolean };
    assert.equal(firstOk.ok, true);
    // oldSecondId now names index 0 of MEMORY.md, but its fingerprint resolves the entry
    const secondOk = await (await shifted.http('/api/learning/node?profile=default', {
      method: 'DELETE', body: JSON.stringify({ id: oldSecondId, profile: 'default' }),
    })).json() as { ok: boolean; message: string };
    assert.deepEqual(secondOk, { ok: true, message: 'deleted memory from MEMORY.md' });
    const afterShift = normalizeMemoryGraph(await (await shifted.http('/api/learning/graph?profile=default')).json());
    const remaining = buildMemoryEntries(afterShift).filter((entry) => entry.source === 'memory');
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0]!.displayTitle, lastTitle);
  }
  // legacy un-fingerprinted ids still resolve by index
  {
    const legacy = new DemoBackend();
    const beforeLegacy = normalizeMemoryGraph(await (await legacy.http('/api/learning/graph?profile=default')).json());
    const mem = buildMemoryEntries(beforeLegacy).filter((entry) => entry.source === 'memory');
    const secondLegacy = await (await legacy.http('/api/learning/node?profile=default', {
      method: 'DELETE', body: JSON.stringify({ id: 'memory:memory:1', profile: 'default' }),
    })).json() as { ok: boolean };
    assert.equal(secondLegacy.ok, true);
    const afterLegacy = normalizeMemoryGraph(await (await legacy.http('/api/learning/graph?profile=default')).json());
    const remaining = buildMemoryEntries(afterLegacy).filter((entry) => entry.source === 'memory');
    assert.deepEqual(remaining.map((entry) => entry.displayTitle), [mem[0]!.displayTitle, mem[2]!.displayTitle]);
  }

  // stale / bad / missing ids, invalid body, unknown profile
  assert.throws(() => fresh.http('/api/learning/node?profile=default', {
    method: 'DELETE', body: JSON.stringify({ id: 'memory:memory:0:000000000000', profile: 'default' }),
  }), (e: unknown) => (e as { status?: number }).status === 400
    && (e as { detail?: string }).detail === 'memory node id is stale — refresh the graph');
  assert.throws(() => fresh.http('/api/learning/node?profile=default', {
    method: 'DELETE', body: JSON.stringify({ id: 'memory:bad', profile: 'default' }),
  }), (e: unknown) => (e as { status?: number }).status === 400
    && (e as { detail?: string }).detail === "bad memory node id: 'memory:bad'");
  assert.throws(() => fresh.http('/api/learning/node?profile=default', {
    method: 'DELETE', body: JSON.stringify({ id: 'missing-skill', profile: 'default' }),
  }), (e: unknown) => (e as { status?: number }).status === 400
    && (e as { detail?: string }).detail === "skill 'missing-skill' not found");
  assert.throws(() => fresh.http('/api/learning/node?profile=default', { method: 'DELETE', body: 'not json' }),
    (e: unknown) => (e as { status?: number }).status === 400 && (e as { detail?: string }).detail === 'Invalid JSON body');
  assert.throws(() => fresh.http('/api/learning/node?profile=default', { method: 'DELETE', body: JSON.stringify({ profile: 'default' }) }),
    (e: unknown) => (e as { status?: number }).status === 400 && (e as { detail?: string }).detail === 'id is required');
  assert.throws(() => fresh.http('/api/learning/node?profile=ghost', {
    method: 'DELETE', body: JSON.stringify({ id: 'skill-x', profile: 'ghost' }),
  }), (e: unknown) => (e as { status?: number }).status === 404
    && /Profile 'ghost' does not exist\./.test((e as { detail?: string }).detail ?? ''));
}

function fixtureCount(profile: string): number {
  const fixture = memoryFixtures[profile]!;
  return fixture.memory.length + fixture.profile.length + fixture.skills.length;
}

console.log('memory starmap: time-axis, simulation, geometry, palette, text wrap, share-code, graph parse, delete API/guard and demo archive/delete OK');
