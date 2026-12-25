// bun poc/test-board-scene.ts — pure TS board scene for Polish 3b (#249):
// mock board.js:32-41 coordinates (shared column/card layout + scroll + drag ghost),
// top-right back owner Mate (R43), top-edge duck, running progress look, drag wide,
// bottom-band rest, duplicate assignee handling, and WorldScene tick over AgentWorld.
import assert from 'node:assert/strict';
import { nextFrame } from '../src/features/agent-world/director';
import { AgentWorld, type Mate } from '../src/features/agent-world';
import {
  BOARD_DRAG_GHOST_SCALE, BOARD_DRAG_GHOST_SCALE_DOWN, BOARD_DRAG_MATE_RADIUS, BOARD_MATE_DUCK_OFFSET,
  BOARD_MATE_DUCK_TOP, BOARD_MATE_RADIUS, BOARD_REST_DROP, BOARD_REST_RADIUS, BoardScene,
  boardCardRect, boardColumnLeft, boardDragGhostRect, boardDragMateTarget, boardListClip, boardOwnerCards,
  boardOwnerMateTarget, boardRestMateTarget, boardSceneActive, type BoardSceneCard,
} from '../src/features/kanban/board-scene';
import { KANBAN_COLUMN_GAP } from '../src/features/kanban/kanban-logic';

const near = (a: number, b: number, eps = 1e-9, msg = '') =>
  assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≈ ${b}`);

// ---------------------------------------------------------------- shared geometry

{
  // Window 390, column 356 → 17 px side padding (matches the centered FlatList padding).
  assert.equal(boardColumnLeft(0, 356, 390, 0), 17);
  assert.equal(boardColumnLeft(1, 356, 390, 0), 17 + 356 + KANBAN_COLUMN_GAP);
  assert.equal(boardColumnLeft(2, 356, 390, 368), 17 + 368, 'snapped column follows horizontal offset');
  // Mid-swipe: the column shifts left with the FlatList content offset and never goes backwards.
  assert.equal(boardColumnLeft(1, 356, 390, 100), 17 + 368 - 100);
  assert.equal(boardColumnLeft(-2, 356, 390, 0), 17);
  assert.equal(boardColumnLeft(NaN, 356, 390, 0), 17);
  assert.equal(boardColumnLeft(0, 356, 390, NaN), 17);
  // Wide tablet columns are capped and still centered.
  assert.equal(boardColumnLeft(0, 640, 1024, 0), 192);
  assert.equal(boardColumnLeft(0, 356, 390, 0, 12, 10), 27, 'list left origin is included');

  assert.deepEqual(boardCardRect(17, 356, 200, 0, { contentY: 100, height: 140 }), {
    x: 17, y: 300, width: 356, height: 140,
  });
  // Vertical scroll shifts the card up while its content-space top stays fixed.
  assert.deepEqual(boardCardRect(17, 356, 200, 80, { contentY: 100, height: 140 }), {
    x: 17, y: 220, width: 356, height: 140,
  });
  assert.deepEqual(boardCardRect(17, 356, 200, NaN, { contentY: 100, height: 140 }), {
    x: 17, y: 300, width: 356, height: 140,
  });

  assert.deepEqual(boardListClip({ x: 0, y: 200, width: 390, height: 580 }), {
    x0: 0, y0: 200, x1: 390, y1: 780,
  });
  assert.equal(boardListClip(null), undefined);
  assert.equal(boardListClip({ x: 0, y: 0, width: 0, height: 700 }), undefined);
  assert.equal(boardListClip({ x: 0, y: 0, width: 390, height: 0 }), undefined);
}

// ---------------------------------------------------------------- scene registration gate

{
  const base = { focused: true, hidden: false, hasCards: true, listWidth: 390, listHeight: 580 };
  assert.equal(boardSceneActive(base), true);
  assert.equal(boardSceneActive({ ...base, focused: false }), false, 'unfocused route never shows Mates');
  assert.equal(boardSceneActive({ ...base, hidden: true }), false, 'sheet/popover hides the scene');
  assert.equal(boardSceneActive({ ...base, hasCards: false }), false, 'empty board shows no Mates');
  assert.equal(boardSceneActive({ ...base, listWidth: 0 }), false, 'before measure');
  assert.equal(boardSceneActive({ ...base, listHeight: 0 }), false, 'before measure');
}

// ---------------------------------------------------------------- owner card target

{
  const rect = { x: 17, y: 300, width: 356, height: 140 };
  const idle = boardOwnerMateTarget(rect, 'ready', 200);
  assert.deepEqual(idle, {
    x: 17 + 356 - 58, y: 300 + 7, radius: 43, k: 240, c: 25,
    look: null, eyeUp: 1.05, eyeK: 0.95, wide: 0, stuck: false, awake: true,
  });
  assert.equal(BOARD_MATE_RADIUS, 43);

  // Running: eyes look at the progress beads near the card's lower-left top area.
  const running = boardOwnerMateTarget(rect, 'running', 200);
  assert.deepEqual(running.look, { x: 17 + 90, y: 300 + 60 });
  assert.equal(running.stuck, false);
  // Blocked: worried eyes.
  assert.equal(boardOwnerMateTarget(rect, 'blocked', 200).stuck, true);
  // Done: stays awake unless the Mate itself is asleep.
  assert.equal(boardOwnerMateTarget(rect, 'done', 200, 'sleep').awake, false);
  assert.equal(boardOwnerMateTarget(rect, 'done', 200, 'idle').awake, true);
  assert.equal(boardOwnerMateTarget(rect, 'archived', 200, 'sleep').awake, true);

  // Top edge: at exactly listTop + 26 the Mate still peeks above the card (+7);
  // just above it, it ducks behind the paper (+60).
  assert.equal(boardOwnerMateTarget({ ...rect, y: 200 + BOARD_MATE_DUCK_TOP }, 'todo', 200).y, 226 + 7);
  assert.equal(boardOwnerMateTarget({ ...rect, y: 200 + BOARD_MATE_DUCK_TOP - 0.1 }, 'todo', 200).y,
    226 - 0.1 + BOARD_MATE_DUCK_OFFSET);
  assert.equal(BOARD_MATE_DUCK_OFFSET, 60);
  // Look point follows the actual (ducked) card top.
  assert.deepEqual(
    boardOwnerMateTarget({ ...rect, y: 190 }, 'running', 200).look,
    { x: 17 + 90, y: 190 + 60 },
  );
}

// ---------------------------------------------------------------- drag ghost target

{
  assert.equal(BOARD_DRAG_GHOST_SCALE, 1.03);
  assert.equal(BOARD_DRAG_GHOST_SCALE_DOWN, 0.46);
  // RN scales around the view centre.
  assert.deepEqual(boardDragGhostRect(50, 100, 200, 100, 0.5), {
    x: 100, y: 125, width: 100, height: 50,
  });
  assert.deepEqual(boardDragGhostRect(50, 100, 200, 100, 1), {
    x: 50, y: 100, width: 200, height: 100,
  });
  assert.deepEqual(boardDragGhostRect(50, 100, 200, 100, NaN), {
    x: 50, y: 100, width: 200, height: 100,
  });
  const ghost = boardDragGhostRect(50, 100, 200, 100, BOARD_DRAG_GHOST_SCALE_DOWN);
  assert.deepEqual(boardDragMateTarget(ghost), {
    x: ghost.x + ghost.width - 58, y: ghost.y + 6,
    radius: BOARD_DRAG_MATE_RADIUS, k: 260, c: 24,
  });
  assert.equal(BOARD_DRAG_MATE_RADIUS, 42);
}

// ---------------------------------------------------------------- bottom-band rest target

{
  assert.equal(BOARD_REST_RADIUS, 31);
  assert.equal(BOARD_REST_DROP, 150);
  const p0 = boardRestMateTarget(0, 3, 390, 780, 0);
  const p1 = boardRestMateTarget(1, 3, 390, 780, 0);
  const p2 = boardRestMateTarget(2, 3, 390, 780, 0);
  // mock: stride = min(76, (W - 90) / n)
  near(p0.x, 195 - 76); near(p1.x, 195); near(p2.x, 195 + 76);
  assert.deepEqual([p0.y, p1.y, p2.y], [690, 696, 690]);
  assert.deepEqual([p0.radius, p0.k, p0.c], [31, 90, 14]);
  // Many agents compress into the available width.
  const wide = boardRestMateTarget(0, 8, 390, 780, 0);
  near(wide.x, 195 - (3.5) * (300 / 8));
  // Drop / action bar pushes the waiting band off-screen (mock drop = 150).
  assert.equal(boardRestMateTarget(0, 3, 390, 780, BOARD_REST_DROP).y, 690 + 150);
  // Out-of-range indices are clamped, never NaN.
  assert.deepEqual(boardRestMateTarget(-1, 1, 390, 780), boardRestMateTarget(0, 1, 390, 780));
  assert.deepEqual(boardRestMateTarget(9, 1, 390, 780), boardRestMateTarget(0, 1, 390, 780));
  assert.deepEqual(boardRestMateTarget(0, 0, 390, 780, NaN), boardRestMateTarget(0, 1, 390, 780));
}

// ---------------------------------------------------------------- one owner per assignee

{
  const cards: BoardSceneCard[] = [
    { id: 'a1', assignee: 'luna', stage: 'running', owner: true },
    { id: 'a2', assignee: 'luna', stage: 'ready', owner: false },
    { id: 'b1', assignee: 'research', stage: 'blocked', owner: true },
    { id: 'b2', assignee: ' research ', stage: 'done', owner: false },
    { id: 'u1', assignee: '', stage: 'todo', owner: true },
    { id: 'u2', assignee: '   ', stage: 'todo', owner: false },
    { id: 'dup', assignee: 'luna', stage: 'todo', owner: true }, // malformed duplicate owner flag
  ];
  const layouts = new Map([
    ['a1', { contentY: 100, height: 140 }],
    ['a2', { contentY: 260, height: 140 }],
    ['b1', { contentY: 500, height: 120 }],
    ['b2', { contentY: 640, height: 120 }],
    ['u1', { contentY: 0, height: 100 }],
    ['dup', { contentY: 800, height: 100 }],
  ]);
  assert.deepEqual(boardOwnerCards(cards, layouts).map((c) => c.id), ['a1', 'b1']);
  // An unmeasured owner never lets a duplicate card take over the Mate.
  assert.deepEqual(boardOwnerCards(cards, new Map([['a2', { contentY: 260, height: 140 }]])).map((c) => c.id), []);
  // Non-positive heights / non-finite layouts are ignored.
  assert.deepEqual(boardOwnerCards(cards, new Map([['a1', { contentY: 100, height: 0 }], ['b1', { contentY: NaN, height: 100 }]])), []);
  // Whitespace is trimmed before deduping.
  assert.deepEqual(
    boardOwnerCards([
      { id: 'x', assignee: ' luna ', stage: 'todo', owner: true },
      { id: 'y', assignee: 'luna', stage: 'todo', owner: true },
    ], new Map([['x', { contentY: 0, height: 10 }], ['y', { contentY: 20, height: 10 }]])).map((c) => [c.id, c.assignee]),
    [['x', 'luna']],
  );
}

// ---------------------------------------------------------------- BoardScene tick over AgentWorld

function makeWorld(reduced = true) {
  const world = new AgentWorld({ width: 390, height: 780, reducedMotion: reduced });
  world.press.set(1);
  const added = (id: string, over: Partial<Mate> = {}) => {
    const m = world.addMate({ id, name: id, state: 'idle', face: 'sora', outline: Array(48).fill(1) });
    m.x = 50; m.y = 50; m.R.set(20);
    Object.assign(m, over);
    return m;
  };
  return { world, added };
}

function makeScene() {
  const scene = new BoardScene();
  scene.setGeometry({
    windowWidth: 390, windowHeight: 780, listLeft: 0, listTop: 200,
    columnIndex: 0, columnWidth: 356, columnGap: KANBAN_COLUMN_GAP, horizontalOffset: 0, scrollY: 0,
  });
  scene.setCards([
    { id: 'run', assignee: 'luna', stage: 'running', owner: true },
    { id: 'run-dup', assignee: 'luna', stage: 'ready', owner: false },
    { id: 'block', assignee: 'research', stage: 'blocked', owner: true },
    { id: 'done', assignee: 'unused', stage: 'done', owner: true },
    { id: 'todo', assignee: 'later', stage: 'todo', owner: true },
  ]);
  scene.setCardLayout('run', 100, 140);      // y = 300
  scene.setCardLayout('run-dup', 260, 140);  // duplicate: ignored
  scene.setCardLayout('block', 500, 120);    // y = 700
  scene.setCardLayout('done', 560, 110);     // y = 760, assignee has no Mate here
  scene.setCardLayout('todo', 680, 100);     // y = 880, assignee 'later' is away
  return scene;
}

{
  const { world, added } = makeWorld();
  const luna = added('luna', { state: 'idle' });
  const research = added('research', { state: 'idle' });
  const unused = added('unused', { state: 'sleep' });
  const later = added('later', { away: true, x: 44, y: 66 });
  const scene = makeScene();

  // Owner spots only include measured owner cards on the active column.
  assert.deepEqual([...scene.ownerSpots().keys()], ['luna', 'research', 'unused', 'later']);
  assert.deepEqual(scene.ownerSpots().get('luna'), {
    rect: { x: 17, y: 300, width: 356, height: 140 }, stage: 'running',
  });

  scene.tick(1 / 60, world);

  // Running owner: top-right back, R43, looking at progress, press off.
  assert.deepEqual([luna.x, luna.y], [315, 307]);
  near(luna.R.t, 43); near(luna.R.x, 43);
  assert.deepEqual(luna.look, { x: 17 + 90, y: 300 + 60 });
  assert.equal(luna.stuck, false);
  assert.equal(luna.wide.t, 0);
  assert.equal(luna.eyeUp.t, 1.05);
  assert.equal(luna.eyeK.t, 0.95);
  assert.equal(luna.awake, true);
  assert.equal(world.press.x, 0, 'board disables Team contact press');

  // Blocked owner worries and looks nowhere in particular.
  assert.deepEqual([research.x, research.y], [315, 707]);
  assert.equal(research.stuck, true);
  assert.equal(research.look, null);
  near(research.R.x, 43);

  // Done card keeps a sleeping Mate asleep; the idle-only owner is awake.
  assert.deepEqual([unused.x, unused.y], [315, 767]);
  assert.equal(unused.awake, false, 'done + sleep stays asleep');
  assert.equal(unused.stuck, false);

  // Away Mate ducks below the window at its own x (mock away branch).
  assert.equal(later.x, 44);
  assert.equal(later.y, 780 + 120);
  near(later.R.t, 30);

  // No Mate for the unassigned `todo` card's assignee 'later' beyond away; add one idle
  // Mate with no card: it waits in the bottom band in world.mates order.
  const idle = added('idle');
  scene.tick(1 / 60, world);
  // rest = ['idle'] (luna/research/unused own cards; later is away) → centred at W/2.
  assert.deepEqual([idle.x, idle.y], [195, 690]);
  near(idle.R.x, 31);
  assert.equal(idle.eyeUp.t, 1.15);
  assert.equal(idle.eyeK.t, 1);
  assert.equal(idle.look, null);
  assert.equal(idle.wide.t, 0);
  assert.equal(idle.stuck, false);

  // Two resting Mates spread symmetrically, alternating 6 dp vertically.
  const idle2 = added('idle2');
  scene.tick(1 / 60, world);
  const restMates = [idle, idle2];
  assert.deepEqual(restMates.map((m) => m.x), [195 - 38, 195 + 38]);
  assert.deepEqual(restMates.map((m) => m.y), [690, 696]);
  // Drop band / selection action bar pushes them off-screen.
  scene.setRestDrop(BOARD_REST_DROP);
  scene.tick(1 / 60, world);
  assert.deepEqual(restMates.map((m) => m.y), [690 + 150, 696 + 150]);
  scene.setRestDrop(0);
  scene.tick(1 / 60, world);
  world.removeMate(idle2);
  world.removeMate(idle);
  scene.setDrag(null);

  // Top edge duck: scrolling 80 dp puts the luna card at y = 220 (< 226) → target y = 280.
  scene.setGeometry({ scrollY: 80 });
  scene.tick(1 / 60, world);
  assert.deepEqual([luna.x, luna.y], [315, 280], 'ducked behind card at top edge');
  assert.deepEqual(luna.look, { x: 17 + 90, y: 220 + 60 });
  // Research card at y = 620 stays un-ducked.
  assert.deepEqual([research.x, research.y], [315, 627]);

  // Horizontal swipe shares the FlatList offset; next column snaps back to x = 17.
  scene.setGeometry({ scrollY: 0, horizontalOffset: 100 });
  scene.tick(1 / 60, world);
  assert.deepEqual([luna.x, luna.y], [17 - 100 + 356 - 58, 307]);
  scene.setGeometry({ columnIndex: 1, horizontalOffset: 356 + KANBAN_COLUMN_GAP });
  scene.tick(1 / 60, world);
  assert.deepEqual([luna.x, luna.y], [315, 307]);

  // Drag: the dragged card's assignee goes wide (R42) on the ghost rect; others keep following.
  scene.setDrag({
    assignee: 'luna',
    rect: boardDragGhostRect(40, 500, 300, 140, BOARD_DRAG_GHOST_SCALE_DOWN),
  });
  scene.tick(1 / 60, world);
  const ghost = boardDragGhostRect(40, 500, 300, 140, BOARD_DRAG_GHOST_SCALE_DOWN);
  assert.deepEqual([luna.x, luna.y], [ghost.x + ghost.width - 58, ghost.y + 6]);
  near(luna.R.x, 42);
  assert.equal(luna.wide.t, 1);
  assert.equal(luna.look, null);
  assert.deepEqual([research.x, research.y], [315, 707], 'other owners keep their card');

  // Releasing returns the assignee to its owner card, wide off.
  scene.setDrag(null);
  scene.tick(1 / 60, world);
  assert.deepEqual([luna.x, luna.y], [315, 307]);
  near(luna.R.x, 43);
  assert.equal(luna.wide.t, 0);

  // Malformed drag rect is still safe; clearing drag restores.
  scene.setDrag({ assignee: '', rect: { x: 0, y: 0, width: 0, height: 0 } });
  scene.tick(1 / 60, world);
  assert.deepEqual([luna.x, luna.y], [315, 307]);
  scene.setDrag(null);

  // Missing owner layout → that assignee falls back to the bottom band.
  scene.layouts.delete('run');
  scene.setCards(scene.cards.filter((c) => c.id !== 'run-dup'));
  scene.tick(1 / 60, world);
  assert.deepEqual(scene.ownerSpots().has('luna'), false);
  const restNow = world.mates.filter((m) => !m.away && m.id !== 'research' && m.id !== 'unused');
  assert.ok(restNow.some((m) => m.id === 'luna'));
  assert.ok(luna.y > 600, 'unmeasured owner waits at the bottom band');
}

// Full AgentWorld.frame (scene.tick + Mate.update) keeps reduced positions stable.
{
  const { world, added } = makeWorld();
  const luna = added('luna');
  added('research');
  const scene = makeScene();
  // Drop the extra cards so only luna/research own spots.
  scene.setCards([
    { id: 'run', assignee: 'luna', stage: 'running', owner: true },
    { id: 'block', assignee: 'research', stage: 'blocked', owner: true },
  ]);
  world.setScene(scene);
  world.frame(1 / 60);
  assert.deepEqual([luna.x, luna.y], [315, 307]);
  near(luna.R.x, 43);
  assert.ok(Number.isFinite(luna.eyeAt(world)[0]));
}

// Reduced vs normal motion: toward() still receives the same targets under normal motion.
{
  const { world, added } = makeWorld(false);
  const luna = added('luna');
  const scene = makeScene();
  scene.setCards([{ id: 'run', assignee: 'luna', stage: 'running', owner: true }]);
  scene.tick(1 / 60, world);
  assert.equal(world.press.t, 0, 'normal motion turns the press spring off');
  assert.ok(luna.x !== 315 && luna.x > 50, 'normal motion springs toward the card');
  assert.ok(luna.vx > 0);
  assert.equal(luna.wide.t, 0);
  assert.equal(luna.stuck, false);
}

// A single owner can scroll entirely out of the clip while duplicates remain visible.
{
  const { world, added } = makeWorld(false);
  const luna = added('luna');
  const scene = makeScene();
  scene.clip = { x0: 0, y0: 200, x1: 390, y1: 780 };
  world.setScene(scene);
  for (let i = 0; i < 120; i++) world.frame(1 / 60);
  assert.equal(nextFrame(world), 'idle');
  scene.setGeometry({ scrollY: 560 });
  for (let i = 0; i < 120; i++) world.frame(1 / 60);
  assert.equal(nextFrame(world), 'clear');
  scene.setGeometry({ scrollY: 0 });
  world.frame(1 / 60); // scroll invalidate
  assert.equal(nextFrame(world), 'active', 'moving in from outside the clip must resume');
  for (let i = 0; i < 120; i++) world.frame(1 / 60);
  near(luna.y, 307, 0.1);
  assert.equal(nextFrame(world), 'idle');
}

// retainCardLayouts keeps off-screen cards' last measured layout and drops removed ones.
{
  const scene = makeScene();
  scene.retainCardLayouts(new Set(['run', 'block']));
  assert.deepEqual([...scene.layouts.keys()].sort(), ['block', 'run']);
}

console.log('OK: board scene geometry, owner/drag/rest targets and Mate tick');
