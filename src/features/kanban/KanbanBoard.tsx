// The grouped four-column board view (design/mock/js/board.js): big count tabs,
// removable filter chips / selection strip, peek-paging horizontal column swipe,
// stage hints + subheadings, paper cards, and the RNGH long-press drag with a
// following ghost + four-column drop band (enabled/disabled, hover, refusal copy).
// Each active-column owner's Mate follows its card via the shared world scene (#249).
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList, RefreshControl, ScrollView, SectionList, StyleSheet, Text, View, useWindowDimensions,
  type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import Animated, {
  Easing, ReduceMotion, useAnimatedStyle, useReducedMotion as useInitialReducedMotion, useSharedValue,
  withSpring, withTiming,
} from 'react-native-reanimated';
import {
  AppIcon, SPRING_SNAPPY, Tap,
} from '../../components';
import { buzz, useReducedMotion } from '../../components/motion';
import { useProfiles } from '../../hermes/client-context';
import type { KanbanTask, KanbanWorkflow } from '../../hermes/kanban/types';
import { useTabReplacement } from '../../navigation/hub-mode';
import { AGENT_PALETTE, agentColor, fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { WorldSceneLayer, useAgentWorld, useAgentWorldFocus } from '../agent-world/react';
import { useBot } from '../bots/use-bot';
import { BoardCard, BoardCardSurface, type CardDragStartInfo } from './BoardCard';
import {
  BOARD_DRAG_GHOST_SCALE, BOARD_DRAG_GHOST_SCALE_DOWN, BOARD_DRAG_OVER_LIFT, BOARD_REST_DROP,
  BoardScene, boardDragGhostRect, boardListClip, boardSceneActive, type BoardSceneCard,
} from './board-scene';
import { KANBAN_COLUMN_GAP, KANBAN_TAB_SNAP_INSET, columnIndexAtOffset, columnOffsetFor, pillScrollX } from './kanban-logic';
import {
  BOARD_COLUMNS, BOARD_DROP_GAP, BOARD_DROP_HEIGHT, BOARD_DROP_MARGIN, BOARD_DROP_PADDING,
  BOARD_PEEK_TOP, boardColumnSelectAllLabel,
  boardColumnWidthFor, boardDropBandGeometry, boardDropPlans, boardDropSummary, dropColumnIndexAt,
  type BoardCardModel, type BoardColumnId, type BoardColumnModel, type BoardDropPlan, type BoardDropPlans,
} from './kanban-board-logic';
import { KANBAN_DRAG_BUZZ, kanbanDropMotion } from './kanban-motion-logic';

export interface BoardChip {
  key: string;
  label: string;
  remove: () => void;
}

export interface KanbanBoardProps {
  columns: readonly BoardColumnModel[];
  workflow: KanbanWorkflow;
  /** Header room below the floating ScreenHeader. */
  topPad: number;
  /** Scroll content foot (clear of the tab bar / selection bar). */
  bottomPad: number;
  /** Bottom offset of the selection bar and drag drop band (replacing the tab bar). */
  bottomOffset: number;
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  canWrite: boolean;
  selecting: boolean;
  selectedIds: ReadonlySet<string>;
  selectedCount: number;
  columnAllSelected: boolean;
  onToggleColumnSelect: () => void;
  chips: readonly BoardChip[];
  notices?: React.ReactNode;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenTask: (task: KanbanTask) => void;
  onOpenMove: (task: KanbanTask) => void;
  onToggleSelect: (id: string) => void;
  /** Return `false` when live revalidation rejects the drop, so the ghost returns instead of dropping. */
  onDropTask: (task: KanbanTask, plan: BoardDropPlan) => boolean;
  onRefuseDrop: (message: string) => void;
  staleTaskIds?: ReadonlySet<string>;
  /** A sheet / popover covers the board: unregister the world scene so Mates never show through. */
  worldHidden?: boolean;
}

interface DragState {
  task: KanbanTask;
  card: BoardCardModel;
  plans: BoardDropPlans;
  originX: number;
  originY: number;
  grabX: number;
  grabY: number;
  width: number;
  height: number;
}

interface CardWorldMeta {
  columnId: BoardColumnId;
  assignee: string;
  stage: string;
  owner: boolean;
  /** BoardCard reserves BOARD_PEEK_TOP above the paper for the live Mate. */
  peekPad: boolean;
}

export function KanbanBoard({
  columns, workflow, topPad, bottomPad, bottomOffset, activeIndex, onActiveIndexChange,
  canWrite, selecting, selectedIds, selectedCount, columnAllSelected, onToggleColumnSelect,
  chips, notices, refreshing, onRefresh, onOpenTask, onOpenMove, onToggleSelect,
  onDropTask, onRefuseDrop, staleTaskIds, worldHidden = false,
}: KanbanBoardProps) {
  const { theme } = useTheme();
  const reduced = useReducedMotion(useInitialReducedMotion());
  const window = useWindowDimensions();
  const rootRef = useRef<React.ComponentRef<typeof View>>(null);
  const rootOriginRef = useRef({ x: 0, y: 0 });
  const rootSizeRef = useRef({ width: window.width, height: window.height });
  const bottomOffsetRef = useRef(bottomOffset);
  bottomOffsetRef.current = bottomOffset;

  const measureRootOrigin = useCallback(() => {
    rootRef.current?.measureInWindow((x, y) => { rootOriginRef.current = { x, y }; });
  }, []);
  const onRootLayout = useCallback((event: LayoutChangeEvent) => {
    const { width: w, height: h } = event.nativeEvent.layout;
    if (w > 0 && h > 0) rootSizeRef.current = { width: w, height: h };
    measureRootOrigin();
  }, [measureRootOrigin]);
  useEffect(() => {
    measureRootOrigin();
  }, [measureRootOrigin]);

  const colWidth = boardColumnWidthFor(window.width);
  const colWidthRef = useRef(colWidth);
  colWidthRef.current = colWidth;

  const [listHeight, setListHeight] = useState(0);
  const colHeight = listHeight > 0 ? listHeight : Math.max(220, window.height - topPad - 160);

  // ---------------------------------------------------------------- callbacks read through refs (stable for memo cards)
  const openTaskRef = useRef(onOpenTask); openTaskRef.current = onOpenTask;
  const openMoveRef = useRef(onOpenMove); openMoveRef.current = onOpenMove;
  const toggleSelectRef = useRef(onToggleSelect); toggleSelectRef.current = onToggleSelect;
  const dropTaskRef = useRef(onDropTask); dropTaskRef.current = onDropTask;
  const refuseRef = useRef(onRefuseDrop); refuseRef.current = onRefuseDrop;
  const workflowRef = useRef(workflow); workflowRef.current = workflow;
  const activeIndexRef = useRef(activeIndex); activeIndexRef.current = activeIndex;
  const columnCountRef = useRef(columns.length); columnCountRef.current = columns.length;
  const onActiveIndexRef = useRef(onActiveIndexChange); onActiveIndexRef.current = onActiveIndexChange;
  const openTask = useCallback((task: KanbanTask) => openTaskRef.current(task), []);
  const openMove = useCallback((task: KanbanTask) => openMoveRef.current(task), []);
  const toggleSelect = useCallback((id: string) => toggleSelectRef.current(id), []);

  // ---------------------------------------------------------------- shared agent world scene (#249)
  // Scene ticks read this mutable layout/scroll/drag snapshot; cards are measured on
  // layout (and discrete re-layouts), never every frame.
  const profiles = useProfiles();
  const focused = useAgentWorldFocus();
  const { invalidate } = useAgentWorld();
  const sceneRef = useRef<BoardScene | null>(null);
  if (!sceneRef.current) sceneRef.current = new BoardScene();
  const scene = sceneRef.current;
  const windowSizeRef = useRef({ width: window.width, height: window.height });
  windowSizeRef.current = { width: window.width, height: window.height };
  const activeColumnId = columns[Math.min(activeIndex, Math.max(0, columns.length - 1))]?.id;
  const activeColumnIdRef = useRef(activeColumnId); activeColumnIdRef.current = activeColumnId;
  const [listRect, setListRect] = useState({ x: 0, y: 0, width: 0, height: 0 });
  const listRectRef = useRef(listRect); listRectRef.current = listRect;
  const listWrapRef = useRef<React.ComponentRef<typeof View>>(null);
  const columnScrollRef = useRef(new Map<BoardColumnId, number>());
  const horizontalOffsetRef = useRef(0);
  const cardNodesRef = useRef(new Map<string, React.ComponentRef<typeof View>>());
  const remeasureRafRef = useRef<number | null>(null);

  const cardMeta = useMemo(() => {
    const map = new Map<string, CardWorldMeta>();
    for (const column of columns) {
      for (const section of column.sections) {
        for (const card of section.cards) {
          map.set(card.task.id, {
            columnId: column.id,
            assignee: (card.task.assignee ?? '').trim(),
            stage: card.stage,
            owner: card.peeks,
            peekPad: card.peeks,
          });
        }
      }
    }
    return map;
  }, [columns]);
  const cardMetaRef = useRef(cardMeta); cardMetaRef.current = cardMeta;
  const activeSceneCards = useMemo<BoardSceneCard[]>(() => {
    const column = columns[Math.min(activeIndex, Math.max(0, columns.length - 1))];
    if (!column) return [];
    return column.sections.flatMap((section) => section.cards.map((card) => ({
      id: card.task.id,
      assignee: (card.task.assignee ?? '').trim(),
      stage: card.stage,
      owner: card.peeks,
    })));
  }, [columns, activeIndex]);
  const extraNames = useMemo(() => {
    const known = new Set(profiles.map((profile) => profile.name));
    const names: string[] = [];
    for (const column of columns) {
      for (const section of column.sections) {
        for (const card of section.cards) {
          const assignee = (card.task.assignee ?? '').trim();
          if (assignee && !known.has(assignee) && !names.includes(assignee)) names.push(assignee);
        }
      }
    }
    return names;
  }, [columns, profiles]);

  const syncSceneGeometry = useCallback(() => {
    const rect = listRectRef.current;
    const columnId = activeColumnIdRef.current;
    scene.setGeometry({
      windowWidth: windowSizeRef.current.width,
      windowHeight: windowSizeRef.current.height,
      listLeft: rect.x,
      listTop: rect.y,
      columnIndex: activeIndexRef.current,
      columnWidth: colWidthRef.current,
      columnGap: KANBAN_COLUMN_GAP,
      horizontalOffset: horizontalOffsetRef.current,
      scrollY: columnId ? (columnScrollRef.current.get(columnId) ?? 0) : 0,
    });
  }, [scene]);

  const measureCard = useCallback((taskId: string) => {
    const node = cardNodesRef.current.get(taskId);
    const meta = cardMetaRef.current.get(taskId);
    const list = listRectRef.current;
    // Only the first card per assignee/column feeds a Mate; duplicates keep their meta face.
    if (!node || !meta || !meta.owner || !meta.assignee || !(list.width > 0 && list.height > 0)) return;
    node.measureInWindow((_x, y, width, height) => {
      if (!(width > 0) || !(height > 0)) return;
      const rect = listRectRef.current;
      const scrollY = columnScrollRef.current.get(meta.columnId) ?? 0;
      // The measured wrapper starts at BoardCard's reserved peek gap; the paper starts below it.
      const paperTop = y + (meta.peekPad ? BOARD_PEEK_TOP : 0);
      scene.setCardLayout(taskId, paperTop - rect.y + scrollY, height);
      invalidate();
    });
  }, [scene, invalidate]);

  const remeasureAllCards = useCallback(() => {
    for (const id of cardNodesRef.current.keys()) measureCard(id);
  }, [measureCard]);
  const scheduleRemeasure = useCallback(() => {
    if (remeasureRafRef.current != null) return;
    remeasureRafRef.current = requestAnimationFrame(() => {
      remeasureRafRef.current = null;
      remeasureAllCards();
    });
  }, [remeasureAllCards]);
  useEffect(() => () => {
    if (remeasureRafRef.current != null) cancelAnimationFrame(remeasureRafRef.current);
  }, []);

  const measureList = useCallback(() => {
    listWrapRef.current?.measureInWindow((x, y, width, height) => {
      if (!(width > 0) || !(height > 0)) return;
      const prev = listRectRef.current;
      if (prev.x === x && prev.y === y && prev.width === width && prev.height === height) return;
      const next = { x, y, width, height };
      listRectRef.current = next;
      setListRect(next);
    });
  }, []);
  const onListLayout = useCallback(() => {
    measureList();
    scheduleRemeasure();
  }, [measureList, scheduleRemeasure]);

  const registerCardNode = useCallback((taskId: string, node: React.ComponentRef<typeof View> | null) => {
    if (node) cardNodesRef.current.set(taskId, node);
    else cardNodesRef.current.delete(taskId);
  }, []);
  const onColumnScroll = useCallback((columnId: BoardColumnId, event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = event.nativeEvent.contentOffset.y;
    const scrolls = columnScrollRef.current;
    if (scrolls.get(columnId) === y) return;
    scrolls.set(columnId, y);
    if (columnId === activeColumnIdRef.current) {
      scene.setGeometry({ scrollY: y });
      invalidate();
    }
  }, [scene, invalidate]);

  useLayoutEffect(() => {
    scene.setCards(activeSceneCards);
    scene.retainCardLayouts(new Set(cardMeta.keys()));
    syncSceneGeometry();
    scheduleRemeasure();
    invalidate();
  }, [activeSceneCards, cardMeta, scene, syncSceneGeometry, scheduleRemeasure, invalidate]);

  useLayoutEffect(() => {
    syncSceneGeometry();
    if (listRect.width > 0 && listRect.height > 0) scheduleRemeasure();
    invalidate();
  }, [listRect, activeIndex, colWidth, window.width, window.height, syncSceneGeometry, scheduleRemeasure, invalidate]);

  useEffect(() => {
    measureList();
  }, [measureList, topPad, selecting, chips.length, window.width, window.height]);

  const clip = useMemo(() => boardListClip(listRect), [listRect]);
  const hasVisibleCards = columns.some((column) => column.count > 0);
  const worldActive = boardSceneActive({
    focused, hidden: worldHidden, hasCards: hasVisibleCards,
    listWidth: listRect.width, listHeight: listRect.height,
  });
  useEffect(() => {
    if (!worldActive) return;
    syncSceneGeometry();
    scheduleRemeasure();
    invalidate();
  }, [worldActive, syncSceneGeometry, scheduleRemeasure, invalidate]);

  // ---------------------------------------------------------------- horizontal column paging + tab sync
  const columnsRef = useRef<FlatList<BoardColumnModel>>(null);
  const programmaticRef = useRef(false);
  const programmaticTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swipeUpdateRef = useRef(false);
  const prevActiveRef = useRef(activeIndex);
  const clearProgrammatic = useCallback(() => {
    programmaticRef.current = false;
    if (programmaticTimerRef.current) {
      clearTimeout(programmaticTimerRef.current);
      programmaticTimerRef.current = null;
    }
  }, []);
  useEffect(() => clearProgrammatic, [clearProgrammatic]);

  const scrollToColumn = useCallback((index: number, animated: boolean) => {
    const offset = columnOffsetFor(index, colWidthRef.current);
    columnsRef.current?.scrollToOffset({ offset, animated });
    if (!animated) {
      horizontalOffsetRef.current = offset;
      syncSceneGeometry();
      invalidate();
    }
  }, [invalidate, syncSceneGeometry]);

  const goToColumn = useCallback((index: number) => {
    if (index < 0 || index >= columnCountRef.current) return;
    if (activeIndexRef.current === index) return;
    if (programmaticTimerRef.current) clearTimeout(programmaticTimerRef.current);
    programmaticRef.current = true;
    programmaticTimerRef.current = setTimeout(() => {
      programmaticRef.current = false;
      programmaticTimerRef.current = null;
    }, 600);
    onActiveIndexRef.current(index);
    scrollToColumn(index, true);
  }, [scrollToColumn]);

  useEffect(() => {
    const previous = prevActiveRef.current;
    prevActiveRef.current = activeIndex;
    if (previous === activeIndex) return;
    if (programmaticRef.current) return;
    if (swipeUpdateRef.current) {
      swipeUpdateRef.current = false;
      return;
    }
    // An external reset (board switch) or clamp: jump without a swipe animation.
    scrollToColumn(Math.max(0, Math.min(columnCountRef.current - 1, activeIndex)), false);
  }, [activeIndex, scrollToColumn]);

  useEffect(() => {
    scrollToColumn(Math.max(0, Math.min(columnCountRef.current - 1, activeIndexRef.current)), false);
  }, [colWidth, scrollToColumn]);

  const updateIndexFromOffset = useCallback((x: number) => {
    const index = columnIndexAtOffset(x, colWidthRef.current, columnCountRef.current);
    if (index !== activeIndexRef.current) {
      swipeUpdateRef.current = true;
      onActiveIndexRef.current(index);
    }
  }, []);
  const onColumnsScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const x = event.nativeEvent.contentOffset.x;
    horizontalOffsetRef.current = x;
    scene.setGeometry({ horizontalOffset: x });
    invalidate();
    if (programmaticRef.current) return;
    updateIndexFromOffset(x);
  }, [invalidate, scene, updateIndexFromOffset]);
  const onColumnsSettled = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const x = event.nativeEvent.contentOffset.x;
    horizontalOffsetRef.current = x;
    scene.setGeometry({ horizontalOffset: x });
    invalidate();
    clearProgrammatic();
    updateIndexFromOffset(x);
  }, [clearProgrammatic, invalidate, scene, updateIndexFromOffset]);

  const tabsRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const tabPositions = useRef(new Map<BoardColumnId, number>()).current;
  const [lastTabWidth, setLastTabWidth] = useState(0);
  const snapTabsToActive = useCallback((animated: boolean) => {
    const x = tabPositions.get(activeColumnId);
    if (x !== undefined) tabsRef.current?.scrollTo({ x: pillScrollX(x), y: 0, animated });
  }, [activeColumnId, tabPositions]);
  useEffect(() => snapTabsToActive(true), [snapTabsToActive]);
  // Leave exactly enough trailing space to align even the last column at the left edge.
  const trailingSpace = Math.max(KANBAN_TAB_SNAP_INSET, window.width - KANBAN_TAB_SNAP_INSET - lastTabWidth);

  // ---------------------------------------------------------------- drag state (ghost + drop band)
  const [drag, setDrag] = useState<DragState | null>(null);
  useTabReplacement(!!drag && !selecting);
  const dragRef = useRef<DragState | null>(null);
  const [hoverIndex, setHoverIndex] = useState(-1);
  const hoverIndexRef = useRef(-1);
  const overBandRef = useRef(false);
  const dragSeqRef = useRef(0);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
  }, []);
  // Mock drop/selection band (150 dp) hides idle Mates below the window while it is up.
  useEffect(() => {
    scene.setRestDrop(drag || selecting ? BOARD_REST_DROP : 0);
    invalidate();
  }, [drag, selecting, scene, invalidate]);

  const ghostX = useSharedValue(0);
  const ghostY = useSharedValue(0);
  const ghostDropY = useSharedValue(0);
  const ghostScale = useSharedValue(BOARD_DRAG_GHOST_SCALE);
  const ghostOpacity = useSharedValue(0);
  const ghostStyle = useAnimatedStyle(() => ({
    opacity: ghostOpacity.value,
    transform: [
      { translateX: ghostX.value },
      { translateY: ghostY.value + ghostDropY.value },
      { scale: ghostScale.value },
    ],
  }));

  const scheduleDragClear = useCallback((delayMs: number) => {
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
    const seq = ++dragSeqRef.current;
    clearTimerRef.current = setTimeout(() => {
      clearTimerRef.current = null;
      if (dragSeqRef.current !== seq) return;
      setDrag(null);
      setHoverIndex(-1);
      hoverIndexRef.current = -1;
    }, delayMs);
  }, []);

  const updateDragPosition = useCallback((fingerX: number, fingerY: number, state: DragState, silent = false) => {
    const { width, height } = rootSizeRef.current;
    const geometry = boardDropBandGeometry(width, height, bottomOffsetRef.current);
    const index = dropColumnIndexAt(fingerX, fingerY, geometry);
    const over = index >= 0;
    if (index !== hoverIndexRef.current) {
      hoverIndexRef.current = index;
      setHoverIndex(index);
      if (index >= 0 && !silent) buzz(KANBAN_DRAG_BUZZ.boundary, reduced);
    }
    const lift = over ? BOARD_DRAG_OVER_LIFT : 0;
    ghostX.value = fingerX - state.grabX;
    ghostY.value = fingerY - state.grabY - lift;
    const scale = over ? BOARD_DRAG_GHOST_SCALE_DOWN : BOARD_DRAG_GHOST_SCALE;
    if (over !== overBandRef.current) {
      overBandRef.current = over;
      ghostScale.value = withSpring(scale, SPRING_SNAPPY);
    }
    // Share the floating ghost's window rect with the board scene (mock drag.g getBoundingClientRect).
    const origin = rootOriginRef.current;
    const ghost = boardDragGhostRect(
      origin.x + fingerX - state.grabX,
      origin.y + fingerY - state.grabY - lift,
      state.width, state.height, scale,
    );
    const assignee = (state.card.task.assignee ?? '').trim();
    scene.setDrag(assignee ? { assignee, rect: ghost } : null);
    invalidate();
  }, [ghostScale, ghostX, ghostY, invalidate, reduced, scene]);

  const startDrag = useCallback((card: BoardCardModel, info: CardDragStartInfo) => {
    if (dragRef.current) return;
    dragSeqRef.current += 1;
    if (clearTimerRef.current) {
      clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
    const origin = rootOriginRef.current;
    const originX = info.x - origin.x;
    const originY = info.y - origin.y;
    const state: DragState = {
      task: card.task,
      card,
      plans: boardDropPlans(card.task, workflowRef.current),
      originX,
      originY,
      grabX: info.grabX,
      grabY: info.grabY,
      width: info.width,
      height: info.height,
    };
    dragRef.current = state;
    hoverIndexRef.current = -1;
    overBandRef.current = false;
    setDrag(state);
    setHoverIndex(-1);
    ghostX.value = originX;
    ghostY.value = originY;
    ghostDropY.value = 0;
    ghostScale.value = BOARD_DRAG_GHOST_SCALE;
    ghostOpacity.value = 1;
    buzz(KANBAN_DRAG_BUZZ.lift, reduced);
    measureRootOrigin();
    updateDragPosition(info.fingerX - origin.x, info.fingerY - origin.y, state, true);
  }, [ghostDropY, ghostOpacity, ghostScale, ghostX, ghostY, measureRootOrigin, reduced, updateDragPosition]);

  const moveDrag = useCallback((fingerX: number, fingerY: number) => {
    const state = dragRef.current;
    if (!state) return;
    const origin = rootOriginRef.current;
    updateDragPosition(fingerX - origin.x, fingerY - origin.y, state);
  }, [updateDragPosition]);

  const returnGhost = useCallback((state: DragState) => {
    ghostX.value = withSpring(state.originX, SPRING_SNAPPY);
    ghostY.value = withSpring(state.originY, SPRING_SNAPPY);
    ghostDropY.value = withSpring(0, SPRING_SNAPPY);
    ghostScale.value = withSpring(1, SPRING_SNAPPY);
    ghostOpacity.value = withTiming(0, { duration: 180, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.System });
  }, [ghostDropY, ghostOpacity, ghostScale, ghostX, ghostY]);

  const endDrag = useCallback((task: KanbanTask, fingerX: number, fingerY: number, canceled: boolean) => {
    const state = dragRef.current;
    if (!state || state.task.id !== task.id) return;
    const { width, height } = rootSizeRef.current;
    const origin = rootOriginRef.current;
    const localX = fingerX - origin.x;
    const localY = fingerY - origin.y;
    const geometry = boardDropBandGeometry(width, height, bottomOffsetRef.current);
    const index = canceled ? -1 : dropColumnIndexAt(localX, localY, geometry);
    const plan = index >= 0 ? state.plans[BOARD_COLUMNS[index]!.id] : null;
    dragRef.current = null;
    hoverIndexRef.current = -1;
    overBandRef.current = false;
    setHoverIndex(-1);
    scene.setDrag(null);
    invalidate();

    if (!canceled && plan) {
      if (plan.enabled) {
        if (!dropTaskRef.current(state.task, plan)) {
          returnGhost(state);
          scheduleDragClear(reduced ? 0 : 220);
          return;
        }
        buzz(KANBAN_DRAG_BUZZ.drop, reduced);
        const motion = kanbanDropMotion(reduced);
        if (motion.durationMs <= 0) {
          ghostOpacity.value = motion.opacity;
          ghostScale.value = motion.scale;
          ghostDropY.value = motion.translateY;
        } else {
          const timing = {
            duration: motion.durationMs,
            easing: Easing.bezier(0.42, 0, 1, 1),
            reduceMotion: ReduceMotion.System,
          };
          ghostOpacity.value = withTiming(motion.opacity, timing);
          ghostScale.value = withTiming(motion.scale, timing);
          ghostDropY.value = withTiming(motion.translateY, timing);
        }
        scheduleDragClear(reduced ? 0 : motion.durationMs + 20);
        return;
      }
      refuseRef.current(plan.reason ?? 'この列には移動できません');
    }
    returnGhost(state);
    scheduleDragClear(reduced ? 0 : 220);
  }, [ghostDropY, ghostOpacity, ghostScale, invalidate, reduced, returnGhost, scheduleDragClear, scene]);

  // Removing a card during live sync also removes its gesture handler.
  useEffect(() => {
    const current = dragRef.current;
    if (!current) return;
    const { id, status } = current.task;
    const present = columns.some((column) => column.sections.some((section) =>
      section.stage === status && section.cards.some((card) => card.task.id === id)));
    if (!canWrite || selecting || !present) endDrag(current.task, 0, 0, true);
  }, [columns, canWrite, selecting, endDrag]);

  // ---------------------------------------------------------------- derived render values
  const hoveredColumn = hoverIndex >= 0 ? BOARD_COLUMNS[hoverIndex] : null;
  const hoverPlan = drag && hoveredColumn ? drag.plans[hoveredColumn.id] : null;
  const dropBot = useBot(drag?.task.assignee ?? '');
  const hotColor = agentColor(dropBot.meta.color ?? AGENT_PALETTE[0].light, theme.dark);
  const hotInk = theme.dark ? theme.bg : theme.fg;

  const renderColumn = useCallback(({ item: column }: { item: BoardColumnModel }) => (
    <View style={{ width: colWidth, height: colHeight }}>
      <SectionList
        sections={column.sections.map((section) => ({ ...section, key: section.stage, data: section.cards }))}
        keyExtractor={(card) => card.task.id}
        stickySectionHeadersEnabled={false}
        showsVerticalScrollIndicator={false}
        nestedScrollEnabled
        style={{ flex: 1 }}
        scrollEventThrottle={16}
        onScroll={(event) => onColumnScroll(column.id, event)}
        contentContainerStyle={{ paddingBottom: bottomPad }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh}
            colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
        }
        ListHeaderComponent={
          <Text style={{
            paddingHorizontal: 6, paddingVertical: 2,
            ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2,
          }}>
            {column.hint}
          </Text>
        }
        renderSectionHeader={({ section }) => column.showStageHeadings ? (
          <View style={{ paddingHorizontal: 6, paddingTop: 12, paddingBottom: 8 }}>
            <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>
              {section.label}
            </Text>
            {section.help ? (
              <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>
                {section.help}
              </Text>
            ) : null}
          </View>
        ) : null}
        renderItem={({ item: card }) => (
          <View
            ref={(node) => { registerCardNode(card.task.id, node); }}
            collapsable={false}
            onLayout={() => measureCard(card.task.id)}
            style={{ paddingBottom: 14 }}
          >
            <BoardCard
              card={card}
              canWrite={canWrite}
              selecting={selecting}
              selected={selectedIds.has(card.task.id)}
              staleWorker={staleTaskIds?.has(card.task.id) ?? false}
              onOpen={openTask}
              onOpenMove={openMove}
              onToggleSelect={toggleSelect}
              onDragStart={startDrag}
              onDragMove={moveDrag}
              onDragEnd={endDrag}
            />
          </View>
        )}
      />
    </View>
  ), [
    colWidth, colHeight, bottomPad, refreshing, onRefresh, theme, canWrite, selecting,
    selectedIds, staleTaskIds, openTask, openMove, toggleSelect, startDrag, moveDrag, endDrag,
    onColumnScroll, registerCardNode, measureCard,
  ]);

  return (
    <View ref={rootRef} collapsable={false} onLayout={onRootLayout} style={{ flex: 1 }}>
      <WorldSceneLayer
        active={worldActive}
        scene={scene}
        profiles={profiles}
        extraNames={extraNames}
        clip={clip}
      />
      <View style={{ paddingTop: topPad }}>
        {notices ? (
          <View style={{ paddingHorizontal: 16, gap: 8, paddingBottom: 6 }}>{notices}</View>
        ) : null}
        {selecting ? (
          <View style={{
            minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 6,
            paddingHorizontal: 20, paddingTop: 2, paddingBottom: 2,
          }}>
            <Text accessibilityLiveRegion="polite"
              style={{ flex: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
              {`${selectedCount}件を選択中`}
            </Text>
            <Tap accessibilityRole="button" accessibilityLabel={boardColumnSelectAllLabel(columnAllSelected)}
              onPress={onToggleColumnSelect} style={{ height: 44, justifyContent: 'center' }}>
              <View style={{ height: 32, paddingHorizontal: 14, borderRadius: 16, backgroundColor: theme.fill, justifyContent: 'center' }}>
                <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg }}>
                  {boardColumnSelectAllLabel(columnAllSelected)}
                </Text>
              </View>
            </Tap>
          </View>
        ) : chips.length ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ maxHeight: 48, flexGrow: 0 }}
            contentContainerStyle={{ paddingHorizontal: 20, gap: 6, alignItems: 'center', paddingVertical: 2 }}
          >
            {chips.map((chip) => (
              <Tap key={chip.key} accessibilityRole="button" accessibilityLabel={`${chip.label}の絞り込みを外す`}
                onPress={chip.remove} style={{ height: 44, justifyContent: 'center' }}>
                <View style={{ height: 32, paddingLeft: 12, paddingRight: 8, borderRadius: 16, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg }}>
                    {chip.label}
                  </Text>
                  <AppIcon name="x" size={14} strokeWidth={2.6} color={theme.fg2} />
                </View>
              </Tap>
            ))}
          </ScrollView>
        ) : null}

        <View style={{ height: 48 }}>
          <ScrollView
            ref={tabsRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            accessibilityRole="tablist"
            accessibilityLabel="タスクの列"
            style={{ flexGrow: 0 }}
            onContentSizeChange={() => snapTabsToActive(false)}
            contentContainerStyle={{ paddingLeft: KANBAN_TAB_SNAP_INSET, paddingRight: trailingSpace, gap: 20, alignItems: 'flex-start' }}
          >
            {columns.map((column, index) => {
              const on = index === Math.min(activeIndex, Math.max(0, columns.length - 1));
              return (
                <Tap
                  key={column.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${column.name}、${column.count}件`}
                  onPress={() => on ? snapTabsToActive(true) : goToColumn(index)}
                  onLayout={({ nativeEvent: { layout } }) => {
                    tabPositions.set(column.id, layout.x);
                    if (index === columns.length - 1) setLastTabWidth(layout.width);
                    if (on) snapTabsToActive(false);
                  }}
                  style={{ height: 48, justifyContent: 'center' }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 4 }}>
                    <Text style={{ ...fontStyle('700'), fontSize: 27, lineHeight: 35, letterSpacing: -0.5, color: on ? theme.fg : theme.fg2 }}>
                      {column.name}
                    </Text>
                    <Text style={{ ...fontStyle('800'), ...TABULAR_NUMS, fontSize: 15, lineHeight: 24, color: on ? theme.fg : theme.fg2 }}>
                      {column.count}
                    </Text>
                  </View>
                </Tap>
              );
            })}
          </ScrollView>
          {/* Edge fades hide cut-off kanji while the row scrolls; the selected heading rests past the left fade. */}
          <View pointerEvents="none" style={{
            position: 'absolute', left: 0, top: 0, bottom: 0, width: 18,
            backgroundImage: `linear-gradient(to right, ${theme.bg}, ${theme.bg0})`,
          }} />
          <View pointerEvents="none" style={{
            position: 'absolute', right: 0, top: 0, bottom: 0, width: 18,
            backgroundImage: `linear-gradient(to left, ${theme.bg}, ${theme.bg0})`,
          }} />
        </View>
      </View>

      <View ref={listWrapRef} collapsable={false} onLayout={onListLayout} style={{ flex: 1 }}>
        <FlatList
          ref={columnsRef}
          data={columns}
          keyExtractor={(column) => column.id}
          horizontal
          showsHorizontalScrollIndicator={false}
          snapToInterval={colWidth + KANBAN_COLUMN_GAP}
          snapToAlignment="start"
          decelerationRate="fast"
          disableIntervalMomentum
          contentContainerStyle={{ paddingHorizontal: Math.max(0, (window.width - colWidth) / 2), gap: KANBAN_COLUMN_GAP }}
          onScroll={onColumnsScroll}
          scrollEventThrottle={32}
          onScrollBeginDrag={clearProgrammatic}
          onMomentumScrollEnd={onColumnsSettled}
          onLayout={(event) => {
            const next = event.nativeEvent.layout.height;
            setListHeight((prev) => (Math.abs(prev - next) < 0.5 ? prev : next));
          }}
          style={{ flex: 1 }}
          getItemLayout={(_, index) => ({
            length: colWidth + KANBAN_COLUMN_GAP,
            offset: columnOffsetFor(index, colWidth),
            index,
          })}
          initialNumToRender={4}
          maxToRenderPerBatch={4}
          windowSize={5}
          renderItem={renderColumn}
        />
      </View>

      {drag && !selecting ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <View style={{
            position: 'absolute', left: drag.originX, top: drag.originY - (drag.card.peeks ? BOARD_PEEK_TOP : 0),
            width: drag.width, height: drag.height + (drag.card.peeks ? BOARD_PEEK_TOP : 0),
            borderRadius: 26, backgroundColor: theme.bg, opacity: 0.72, zIndex: 29,
          }} />
          <Animated.View
            style={[
              {
                position: 'absolute', left: 0, top: 0, width: drag.width, zIndex: 30,
              },
              ghostStyle,
            ]}
          >
            <BoardCardSurface card={drag.card} canWrite={canWrite} ghost />
          </Animated.View>

          <View style={{
            position: 'absolute', left: BOARD_DROP_MARGIN, right: BOARD_DROP_MARGIN, bottom: bottomOffset, height: BOARD_DROP_HEIGHT,
            borderRadius: 34, backgroundColor: theme.inv, padding: BOARD_DROP_PADDING, flexDirection: 'row', gap: BOARD_DROP_GAP,
            boxShadow: theme.elev2, zIndex: 32,
          }}>
            {BOARD_COLUMNS.map((column, index) => {
              const plan = drag.plans[column.id];
              const hot = hoverIndex === index;
              const activeHot = hot && plan.enabled;
              return (
                <View key={column.id} style={{
                  flex: 1, borderRadius: 28, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: activeHot ? hotColor : 'transparent',
                  opacity: plan.enabled ? 1 : 0.34,
                }}>
                  <Text numberOfLines={1} adjustsFontSizeToFit
                    style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: activeHot ? hotInk : theme.invfg }}>
                    {column.name}
                  </Text>
                </View>
              );
            })}
          </View>

          {hoveredColumn && hoverPlan ? (
            <View style={{
              position: 'absolute', left: 16, right: 16, bottom: bottomOffset + BOARD_DROP_HEIGHT + 8,
              alignItems: 'center', zIndex: 31,
            }}>
              <View style={{
                maxWidth: '100%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8,
                backgroundColor: hoverPlan.enabled ? theme.inv : theme.warnbg,
              }}>
                <Text numberOfLines={2} style={{
                  ...fontStyle('700'), fontSize: 13, lineHeight: 18, textAlign: 'center',
                  color: hoverPlan.enabled ? theme.invfg : theme.warnfg,
                }}>
                  {boardDropSummary(hoverPlan, workflow)}
                </Text>
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
