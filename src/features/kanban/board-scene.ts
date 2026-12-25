// Task board world scene (#249, design/mock/js/board.js:32-41 / engine.js):
// the first (top) card per assignee in the active column owns that Mate at its
// top-right back (R43); later cards keep only the small meta face. The screen
// shares measured card layout + horizontal/vertical scroll + drag ghost coords
// so this tick only computes targets (never measures all cards every frame).
// Pure TS: Bun tests drive the scene through AgentWorld without React Native.
import {
  toward, type AgentWorld, type Mate, type MateState, type Point, type Region, type WorldScene,
} from '../agent-world';
import { KANBAN_COLUMN_GAP } from './kanban-logic';

/** Mock board.tick: Mate sits over the card's top-right back, behind the paper. */
export const BOARD_MATE_RADIUS = 43;
export const BOARD_MATE_RIGHT_OFFSET = 58;
export const BOARD_MATE_TOP_OFFSET = 7;
/** Once the card reaches the top of the column (hint/heading area), the Mate ducks down behind it. */
export const BOARD_MATE_DUCK_TOP = 26;
export const BOARD_MATE_DUCK_OFFSET = 60;
export const BOARD_MATE_SPRING_K = 240;
export const BOARD_MATE_SPRING_C = 25;
export const BOARD_MATE_LOOK_X = 90;
export const BOARD_MATE_LOOK_Y = 60;

/** Floating drag ghost: the assignee's Mate goes wide behind the lifted card. */
export const BOARD_DRAG_MATE_RADIUS = 42;
export const BOARD_DRAG_RIGHT_OFFSET = 58;
export const BOARD_DRAG_TOP_OFFSET = 6;
export const BOARD_DRAG_SPRING_K = 260;
export const BOARD_DRAG_SPRING_C = 24;
export const BOARD_DRAG_GHOST_SCALE = 1.03;
export const BOARD_DRAG_GHOST_SCALE_DOWN = 0.46;
/** Mock moveDrag: lifted card rises 80 dp while hovering the drop band and shrinks to .46. */
export const BOARD_DRAG_OVER_LIFT = 80;

/** Idle Mates wait behind the bottom band (R31); drop/selection bands push them off-screen. */
export const BOARD_REST_RADIUS = 31;
export const BOARD_REST_BOTTOM = 90;
export const BOARD_REST_SPRING_K = 90;
export const BOARD_REST_SPRING_C = 14;
export const BOARD_REST_DROP = 150;

export interface BoardSceneRect { x: number; y: number; width: number; height: number; }

export interface BoardMoveTarget {
  x: number; y: number; radius: number; k: number; c: number;
}

export interface BoardOwnerTarget extends BoardMoveTarget {
  look: Point | null;
  eyeUp: number;
  eyeK: number;
  wide: 0;
  stuck: boolean;
  awake: boolean;
}

/** Left edge of one horizontal-paged column in window coordinates. */
export function boardColumnLeft(
  index: number,
  columnWidth: number,
  windowWidth: number,
  horizontalOffset: number,
  gap = KANBAN_COLUMN_GAP,
  listLeft = 0,
): number {
  const width = Number.isFinite(windowWidth) ? windowWidth : 0;
  const col = Number.isFinite(columnWidth) ? columnWidth : 0;
  const offset = Number.isFinite(horizontalOffset) ? horizontalOffset : 0;
  const space = Number.isFinite(gap) ? Math.max(0, gap) : 0;
  const origin = Number.isFinite(listLeft) ? listLeft : 0;
  const pad = Math.max(0, (width - col) / 2);
  const stride = col + space;
  return origin + pad + Math.max(0, Math.trunc(Number.isFinite(index) ? index : 0)) * stride - offset;
}

/** Window rectangle of a card from its measured content-space top/height + current scroll. */
export function boardCardRect(
  columnLeft: number,
  columnWidth: number,
  listTop: number,
  scrollY: number,
  card: { contentY: number; height: number },
): BoardSceneRect {
  const scroll = Number.isFinite(scrollY) ? scrollY : 0;
  return {
    x: columnLeft,
    y: listTop + card.contentY - scroll,
    width: columnWidth,
    height: card.height,
  };
}

/** The scene registers only while focused, uncovered, non-empty and measured. */
export function boardSceneActive(input: {
  focused: boolean;
  hidden: boolean;
  hasCards: boolean;
  listWidth: number;
  listHeight: number;
}): boolean {
  return input.focused && !input.hidden && input.hasCards && input.listWidth > 0 && input.listHeight > 0;
}

/** Clip for the global Skia host: only the column list viewport (never tabs/header). */
export function boardListClip(rect: Pick<BoardSceneRect, 'x' | 'y' | 'width' | 'height'> | null | undefined): Region | undefined {
  if (!rect || !(rect.width > 0) || !(rect.height > 0)) return undefined;
  return { x0: rect.x, y0: rect.y, x1: rect.x + rect.width, y1: rect.y + rect.height };
}

/** Scaled ghost bounding box around the card centre (React Native transform-origin is centre). */
export function boardDragGhostRect(
  x: number, y: number, width: number, height: number, scale: number,
): BoardSceneRect {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const w = Math.max(0, width), h = Math.max(0, height);
  const sw = w * s, sh = h * s;
  return { x: x + (w - sw) / 2, y: y + (h - sh) / 2, width: sw, height: sh };
}

/** Mock board.tick card branch. `mateState` is only used for the done/sleep wake rule. */
export function boardOwnerMateTarget(
  rect: BoardSceneRect,
  stage: string,
  listTop: number,
  mateState: MateState = 'idle',
): BoardOwnerTarget {
  const ducking = rect.y < listTop + BOARD_MATE_DUCK_TOP;
  const look = stage === 'running'
    ? { x: rect.x + BOARD_MATE_LOOK_X, y: rect.y + BOARD_MATE_LOOK_Y }
    : null;
  return {
    x: rect.x + rect.width - BOARD_MATE_RIGHT_OFFSET,
    y: ducking ? rect.y + BOARD_MATE_DUCK_OFFSET : rect.y + BOARD_MATE_TOP_OFFSET,
    radius: BOARD_MATE_RADIUS,
    k: BOARD_MATE_SPRING_K,
    c: BOARD_MATE_SPRING_C,
    look,
    eyeUp: 1.05,
    eyeK: 0.95,
    wide: 0,
    stuck: stage === 'blocked',
    awake: stage !== 'done' || mateState !== 'sleep',
  };
}

/** Mock board.tick drag branch: follows the floating card's right edge / top. */
export function boardDragMateTarget(ghost: BoardSceneRect): BoardMoveTarget {
  return {
    x: ghost.x + ghost.width - BOARD_DRAG_RIGHT_OFFSET,
    y: ghost.y + BOARD_DRAG_TOP_OFFSET,
    radius: BOARD_DRAG_MATE_RADIUS,
    k: BOARD_DRAG_SPRING_K,
    c: BOARD_DRAG_SPRING_C,
  };
}

/** Mock board.tick rest branch: an evenly spaced row behind the bottom band. */
export function boardRestMateTarget(
  index: number,
  count: number,
  worldWidth: number,
  worldHeight: number,
  drop = 0,
): BoardMoveTarget {
  const n = Math.max(1, Math.trunc(Number.isFinite(count) ? count : 0));
  const i = Math.max(0, Math.min(n - 1, Math.trunc(Number.isFinite(index) ? index : 0)));
  const stride = Math.min(76, (worldWidth - 90) / n);
  const offset = Number.isFinite(drop) ? drop : 0;
  return {
    x: worldWidth / 2 + (i - (n - 1) / 2) * stride,
    y: worldHeight - BOARD_REST_BOTTOM + (i % 2) * 6 + offset,
    radius: BOARD_REST_RADIUS,
    k: BOARD_REST_SPRING_K,
    c: BOARD_REST_SPRING_C,
  };
}

export interface BoardSceneCard {
  id: string;
  /** Profile name (`ProfileRow.name` / Mate id). */
  assignee: string;
  /** Raw task status (running / blocked / done …). */
  stage: string;
  /** First card of its assignee in the column (mock card.owner / `peeks`). */
  owner: boolean;
}

export interface BoardSceneCardLayout {
  contentY: number;
  height: number;
}

/** All Mates in the active column follow their owner card; duplicates are ignored. */
export function boardOwnerCards(
  cards: readonly BoardSceneCard[],
  layouts: ReadonlyMap<string, BoardSceneCardLayout>,
): Array<BoardSceneCard & BoardSceneCardLayout> {
  const seen = new Set<string>();
  const owners: Array<BoardSceneCard & BoardSceneCardLayout> = [];
  for (const card of cards) {
    const assignee = card.assignee.trim();
    if (!assignee || !card.owner || seen.has(assignee)) continue;
    seen.add(assignee);
    const layout = layouts.get(card.id);
    if (!layout || !Number.isFinite(layout.contentY) || !(layout.height > 0)) continue;
    owners.push({ ...card, assignee, ...layout });
  }
  return owners;
}

/** True when the active column's card data is unchanged (skip ownerCards/setCards work). */
export function sameBoardCards(a: readonly BoardSceneCard[], b: readonly BoardSceneCard[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!, y = b[i]!;
    if (x.id !== y.id || x.assignee !== y.assignee || x.stage !== y.stage || x.owner !== y.owner) return false;
  }
  return true;
}

export interface BoardSceneGeometry {
  windowWidth: number;
  windowHeight: number;
  listLeft: number;
  listTop: number;
  columnIndex: number;
  columnWidth: number;
  columnGap: number;
  horizontalOffset: number;
  scrollY: number;
}

const DEFAULT_GEOMETRY: BoardSceneGeometry = {
  windowWidth: 390,
  windowHeight: 780,
  listLeft: 0,
  listTop: 0,
  columnIndex: 0,
  columnWidth: 356,
  columnGap: KANBAN_COLUMN_GAP,
  horizontalOffset: 0,
  scrollY: 0,
};

export interface BoardSceneDrag {
  assignee: string;
  rect: BoardSceneRect;
}

/**
 * WorldScene for the task board. The board screen mutates the shared cards /
 * measured layouts / scroll + drag coords; tick applies the mock board.tick
 * rules to every Mate (owner → card, dragged assignee → ghost, everyone else
 * → bottom band; away/members → below the window).
 */
export class BoardScene implements WorldScene {
  geometry: BoardSceneGeometry = { ...DEFAULT_GEOMETRY };
  cards: readonly BoardSceneCard[] = [];
  layouts = new Map<string, BoardSceneCardLayout>();
  drag: BoardSceneDrag | null = null;
  restDrop = 0;
  clip?: Region;
  /** Owner cards are derived from card data + measured layouts only when either changes. */
  private owners: Array<BoardSceneCard & BoardSceneCardLayout> = [];
  private ownersDirty = true;
  /** Cached window spots; scrolling only shifts rects by the offset delta. */
  private spots = new Map<string, { rect: BoardSceneRect; stage: string }>();
  private spotsValid = false;

  activity() {
    if (this.drag) return 'active' as const;
  }

  /** Scrolling and cell layout both wake the host. Wait for the springs before hiding the last frame. */
  resting(world: AgentWorld): boolean {
    const clip = this.clip;
    if (!clip) return false;
    return world.mates.every(m => Math.abs(m.vx) + Math.abs(m.vy) <= 1
      && Math.abs(m.R.x - m.R.t) <= 0.1 && m.outside(clip));
  }

  setGeometry(patch: Partial<BoardSceneGeometry>): void {
    const prev = this.geometry;
    const next = { ...prev, ...patch };
    const structuralChanged = next.windowWidth !== prev.windowWidth || next.windowHeight !== prev.windowHeight
      || next.listLeft !== prev.listLeft || next.listTop !== prev.listTop
      || next.columnIndex !== prev.columnIndex || next.columnWidth !== prev.columnWidth
      || next.columnGap !== prev.columnGap;
    const offsetChanged = next.scrollY !== prev.scrollY || next.horizontalOffset !== prev.horizontalOffset;
    if (!structuralChanged && !offsetChanged) return;
    this.geometry = next;
    if (structuralChanged || !this.spotsValid || this.ownersDirty) {
      if (structuralChanged) this.spotsValid = false;
      return;
    }
    // Scroll only: translate the cached window rects by the offset delta (no column/card math).
    if (!Number.isFinite(next.scrollY) || !Number.isFinite(next.horizontalOffset)) {
      this.spotsValid = false;
      return;
    }
    const prevScroll = Number.isFinite(prev.scrollY) ? prev.scrollY : 0;
    const prevHorizontal = Number.isFinite(prev.horizontalOffset) ? prev.horizontalOffset : 0;
    const dx = prevHorizontal - next.horizontalOffset;
    const dy = prevScroll - next.scrollY;
    if (dx !== 0 || dy !== 0) {
      for (const spot of this.spots.values()) { spot.rect.x += dx; spot.rect.y += dy; }
    }
  }

  setCards(cards: readonly BoardSceneCard[]): void {
    const same = sameBoardCards(this.cards, cards);
    this.cards = cards;
    if (same) return;
    this.ownersDirty = true;
    this.spotsValid = false;
  }

  setCardLayout(taskId: string, contentY: number, height: number): void {
    if (!Number.isFinite(contentY) || !Number.isFinite(height) || !(height > 0)) return;
    const prev = this.layouts.get(taskId);
    if (prev && prev.contentY === contentY && prev.height === height) return;
    this.layouts.set(taskId, { contentY, height });
    this.ownersDirty = true;
    this.spotsValid = false;
  }

  /** Drop measured layouts for cards no longer on the board (keeps off-screen mounted ones). */
  retainCardLayouts(taskIds: ReadonlySet<string>): void {
    let removed = false;
    for (const id of [...this.layouts.keys()]) if (!taskIds.has(id)) { this.layouts.delete(id); removed = true; }
    if (!removed) return;
    this.ownersDirty = true;
    this.spotsValid = false;
  }

  setDrag(drag: BoardSceneDrag | null): void {
    this.drag = drag;
  }

  setRestDrop(drop: number): void {
    this.restDrop = Number.isFinite(drop) ? Math.max(0, drop) : 0;
  }

  /** Window-space owner spots for the active column (cached across frames and scroll offsets). */
  ownerSpots(): Map<string, { rect: BoardSceneRect; stage: string }> {
    if (this.ownersDirty) {
      this.owners = boardOwnerCards(this.cards, this.layouts);
      this.ownersDirty = false;
      this.spotsValid = false;
    }
    if (!this.spotsValid) {
      const g = this.geometry;
      const left = boardColumnLeft(g.columnIndex, g.columnWidth, g.windowWidth, g.horizontalOffset, g.columnGap, g.listLeft);
      const spots = new Map<string, { rect: BoardSceneRect; stage: string }>();
      for (const card of this.owners) {
        spots.set(card.assignee, {
          rect: boardCardRect(left, g.columnWidth, g.listTop, g.scrollY, card),
          stage: card.stage,
        });
      }
      this.spots = spots;
      this.spotsValid = true;
    }
    return this.spots;
  }

  tick(dt: number, world: AgentWorld): void {
    // Mock show('board') turns off the Team jostle press; contacts would otherwise squeeze bodies.
    if (world.reducedMotion) world.press.set(0);
    else world.press.t = 0;

    const owners = this.ownerSpots();
    const drag = this.drag;
    const rest: Mate[] = [];
    for (const mate of world.mates) {
      if (mate.away || mate.members) {
        toward(mate, mate.x, world.H + 120, 30, dt);
        continue;
      }
      if (drag && drag.assignee && mate.id === drag.assignee) {
        const target = boardDragMateTarget(drag.rect);
        toward(mate, target.x, target.y, target.radius, dt, target.k, target.c);
        mate.wide.t = 1;
        mate.look = null;
        continue;
      }
      const spot = owners.get(mate.id);
      if (!spot) {
        rest.push(mate);
        continue;
      }
      const target = boardOwnerMateTarget(spot.rect, spot.stage, this.geometry.listTop, mate.state);
      mate.wide.t = 0;
      toward(mate, target.x, target.y, target.radius, dt, target.k, target.c);
      mate.eyeUp.t = target.eyeUp;
      mate.eyeK.t = target.eyeK;
      mate.look = target.look;
      mate.stuck = target.stuck;
      mate.awake = target.awake;
    }

    for (let i = 0; i < rest.length; i++) {
      const mate = rest[i]!;
      const target = boardRestMateTarget(i, rest.length, world.W, world.H, this.restDrop);
      mate.eyeUp.t = 1.15;
      mate.eyeK.t = 1;
      mate.look = null;
      mate.wide.t = 0;
      mate.stuck = false;
      toward(mate, target.x, target.y, target.radius, dt, target.k, target.c);
    }
  }
}
