// bun poc/test-kanban-scene-cache.ts — BoardScene owner-card caching and scroll offset delta (#252).
import assert from 'node:assert/strict';
import {
  BOARD_REST_DROP, BoardScene, boardCardRect, boardColumnLeft, sameBoardCards, type BoardSceneCard,
} from '../src/features/kanban/board-scene';
import { KANBAN_COLUMN_GAP } from '../src/features/kanban/kanban-logic';

const cards: BoardSceneCard[] = [
  { id: 'run', assignee: 'luna', stage: 'running', owner: true },
  { id: 'run-dup', assignee: 'luna', stage: 'ready', owner: false },
  { id: 'block', assignee: 'research', stage: 'blocked', owner: true },
  { id: 'todo', assignee: 'later', stage: 'todo', owner: true },
];
assert.equal(sameBoardCards(cards, [...cards]), true);
assert.equal(sameBoardCards(cards, cards), true);
assert.equal(sameBoardCards(cards, cards.slice(1)), false);
assert.equal(sameBoardCards(cards, cards.map((c, i) => (i === 1 ? { ...c, stage: 'triage' } : c))), false);

const scene = new BoardScene();
scene.setGeometry({
  windowWidth: 390, windowHeight: 780, listLeft: 0, listTop: 200,
  columnIndex: 0, columnWidth: 356, columnGap: KANBAN_COLUMN_GAP, horizontalOffset: 0, scrollY: 0,
});
scene.setCards(cards);
scene.setCardLayout('run', 100, 140);
scene.setCardLayout('run-dup', 260, 140);
scene.setCardLayout('block', 500, 120);
scene.setCardLayout('todo', 680, 100);

const spots = scene.ownerSpots();
assert.deepEqual([...spots.keys()], ['luna', 'research', 'later']);
assert.deepEqual(spots.get('luna'), { rect: { x: 17, y: 300, width: 356, height: 140 }, stage: 'running' });

// Scroll changes shift the cached spot rects by the offset delta only (same Map/rect objects).
const lunaRect = spots.get('luna')!.rect;
scene.setGeometry({ scrollY: 80 });
assert.equal(scene.ownerSpots(), spots, 'scroll keeps the cached owner map');
assert.equal(spots.get('luna')!.rect, lunaRect, 'scroll shifts the cached rect in place');
assert.deepEqual(spots.get('luna'), { rect: { x: 17, y: 220, width: 356, height: 140 }, stage: 'running' });
assert.deepEqual(spots.get('luna'), { rect: boardCardRect(17, 356, 200, 80, { contentY: 100, height: 140 }), stage: 'running' });

scene.setGeometry({ horizontalOffset: 100 });
assert.equal(scene.ownerSpots(), spots);
assert.deepEqual(spots.get('luna')!.rect, { x: 17 - 100, y: 220, width: 356, height: 140 });

scene.setGeometry({ scrollY: 30, horizontalOffset: 40 });
assert.equal(scene.ownerSpots(), spots);
const left40 = boardColumnLeft(0, 356, 390, 40, KANBAN_COLUMN_GAP, 0);
assert.deepEqual(spots.get('luna')!.rect, { x: left40, y: 270, width: 356, height: 140 });
assert.deepEqual(spots.get('luna')!.rect, boardCardRect(left40, 356, 200, 30, { contentY: 100, height: 140 }));

// A no-op geometry patch leaves the cache untouched.
const beforeNoop = scene.ownerSpots();
scene.setGeometry({ scrollY: 30, horizontalOffset: 40 });
assert.equal(scene.ownerSpots(), beforeNoop);

// Same card data in a new array does not invalidate owners or spots.
scene.setCards(cards.map((c) => ({ ...c })));
assert.equal(scene.ownerSpots(), beforeNoop, 'same card data keeps the cache');
scene.setCardLayout('run', 100, 140);
assert.equal(scene.ownerSpots(), beforeNoop, 'same card layout keeps the cache');

// Card data change recomputes owner cards/spots.
scene.setCards(cards.map((c) => (c.id === 'block' ? { ...c, stage: 'done' } : c)));
const afterCardChange = scene.ownerSpots();
assert.notEqual(afterCardChange, beforeNoop);
assert.equal(afterCardChange.get('research')!.stage, 'done');
assert.deepEqual(afterCardChange.get('research')!.rect, boardCardRect(left40, 356, 200, 30, { contentY: 500, height: 120 }));

// Measurement change recomputes and can reveal a previously unmeasured owner.
const layoutScene = new BoardScene();
layoutScene.setGeometry({
  windowWidth: 390, windowHeight: 780, listLeft: 0, listTop: 200,
  columnIndex: 0, columnWidth: 356, columnGap: KANBAN_COLUMN_GAP, horizontalOffset: 0, scrollY: 0,
});
layoutScene.setCards([
  { id: 'a1', assignee: 'a', stage: 'todo', owner: true },
  { id: 'b1', assignee: 'b', stage: 'todo', owner: true },
]);
layoutScene.setCardLayout('a1', 100, 140);
const one = layoutScene.ownerSpots();
assert.deepEqual([...one.keys()], ['a']);
layoutScene.setCardLayout('b1', 300, 120);
const two = layoutScene.ownerSpots();
assert.notEqual(two, one);
assert.deepEqual([...two.keys()], ['a', 'b']);
layoutScene.setCardLayout('a1', 120, 140);
assert.deepEqual(layoutScene.ownerSpots().get('a')!.rect, boardCardRect(17, 356, 200, 0, { contentY: 120, height: 140 }));

// Structural geometry changes rebuild spot rects; scroll afterwards stays cached.
layoutScene.setGeometry({ columnIndex: 1, horizontalOffset: 356 + KANBAN_COLUMN_GAP });
const second = layoutScene.ownerSpots();
assert.notEqual(second, two);
assert.equal(second.get('a')!.rect.x, 17);
layoutScene.setGeometry({ scrollY: 50 });
assert.equal(layoutScene.ownerSpots(), second);
assert.equal(second.get('a')!.rect.y, boardCardRect(17, 356, 200, 50, { contentY: 120, height: 140 }).y);

// retainCardLayouts drops removed measurements only when something actually changed.
const beforeRetain = layoutScene.ownerSpots();
layoutScene.retainCardLayouts(new Set(['a1', 'b1']));
assert.equal(layoutScene.ownerSpots(), beforeRetain);
layoutScene.retainCardLayouts(new Set(['a1']));
assert.deepEqual([...layoutScene.ownerSpots().keys()], ['a']);

// Non-scroll offset values stay safe.
layoutScene.setRestDrop(BOARD_REST_DROP);
assert.equal(layoutScene.ownerSpots().size, 1);

console.log('test-kanban-scene-cache: owner card caching and offset delta scroll passed');
