// The Kanban board: header with board switcher (pinned-first, management
// sheet) / filter / menu, local search, removable active-filter chips, stage
// pills with counts, peek-paging columns (each column has a stage header + `+`
// and a vertical card list) and the bottom-right `+` FAB. Cards open the task
// screen; long-press (or the card's menu) opens the stage move sheet. The menu
// also toggles multi-select mode (checkbox cards + bottom bulk bar replacing the
// FAB). Reads are always allowed; writes hide when the connection is read-only
// (test guard).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  FlatList, RefreshControl, ScrollView, Text, View, useWindowDimensions,
  type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, Card, ConfirmDialog, EmptyState, FloatingPopover, HeaderBack, HeaderCircleButton, PressableRow,
  PrimaryButton, ScreenHeader, Spinner, Tap, hapticSelection, useDockPad, useHeaderPad,
} from '../../components';
import type { KanbanBulkTaskPatch } from '../../hermes/kanban/kanban-api';
import type { KanbanBoardMeta, KanbanBulkResult, KanbanTask, KanbanWorkflow } from '../../hermes/kanban/types';
import { stageHelp, stageIcon, stageLabel } from '../../hermes/kanban/workflow';
import { BACK_TO_HUB } from '../../navigation/hub-mode';
import type { HubStackScreenProps, MainTabScreenProps, RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Notice, SearchField } from '../connectors/parts';
import { useToast } from '../bots/Toast';
import { BoardDiagnosticsSheet } from './BoardDiagnosticsSheet';
import { BoardFormSheet } from './BoardFormSheet';
import { BoardManagementSheet } from './BoardManagementSheet';
import { BulkActionSheet, type KanbanBulkSheetMode } from './BulkActionSheet';
import { BulkResultSheet } from './BulkResultSheet';
import { FilterSheet } from './FilterSheet';
import { NewTaskSheet } from './NewTaskSheet';
import { OrchestrationSheet } from './OrchestrationSheet';
import { StageMoveSheet } from './StageMoveSheet';
import { StatsSheet } from './StatsSheet';
import {
  KANBAN_COLUMN_GAP, KANBAN_SIDE_PAD, UNASSIGNED_FILTER, columnIndexAtOffset, columnOffsetFor,
  columnWidthFor, conflictText, defaultCreateStage, describeKanbanFailure, filterKanbanTasks, formatScheduleShort,
  hasActiveFilters, isValidCreateStage, pillScrollX, shortTaskId, stageMovePatch, taskBlockedReason, taskScheduledUntilMs,
} from './kanban-logic';
import { activeWorkersSummary, dispatchResultMessage } from './kanban-phase3-logic';
import {
  boardColor, boardTaskCount, bulkNeedsCompletionNote, bulkOpIsCurrent, bulkStatusPatch, bulkSuccessMessage,
  bulkUncertainFailureText, columnSelection, commonPriority, isBoardPinned, isUncertainBulkFailure,
  moveBoardOrder, orderKanbanBoards, pruneSelection, recheckBulkDeleteTargets, sameSelection, selectionAfterBulk,
  setColumnSelection, summarizeBulkResult, toggleBoardPin, toggleSelectedId,
  type KanbanBulkAction, type KanbanBulkSummary,
} from './kanban-phase4-logic';
import { KanbanLoading, PersonLabel, useAgentName } from './parts';
import { TaskReassignSheet, type KanbanTaskReassignTarget } from './TaskReassignSheet';
import { useKanban } from './use-kanban';

type Props = RootScreenProps<'Kanban'> | MainTabScreenProps<'KanbanTab'> | HubStackScreenProps<'HubKanban'>;
type Box = { x: number; y: number; width: number; height: number };

export function KanbanScreen({ navigation, route }: Props) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(62);
  const dockPad = useDockPad('dockt');
  const { width, height } = useWindowDimensions();
  const nameOf = useAgentName();
  const toast = useToast();
  const pushed = route.name === 'Kanban';
  const inHub = route.name === 'HubKanban';
  const params = pushed ? (route as RootScreenProps<'Kanban'>['route']).params : undefined;
  const kanban = useKanban({ profile: params?.profile, assignee: params?.assignee });
  const {
    boards, boardSlug, boardMeta, workflow, board, activeWorkers, assignees, profiles, filters, boardPrefs,
    state, error, refreshing, readOnly, connected, conflict, notice, modelOptions, modelOptionsLoading,
    modelOptionsError,
  } = kanban;
  const canWrite = !readOnly;
  // Manual dispatch / diagnostics need the resolved board slug so the request
  // carries the intended `?board=` query instead of falling back to the server's
  // active board before the selection is known.
  const boardReady = !!board && !!boardSlug.trim() && state === 'ready';

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [filterOpen, setFilterOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [newStage, setNewStage] = useState('triage');
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveTask, setMoveTask] = useState<KanbanTask | null>(null);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [orchestrationOpen, setOrchestrationOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [reassignTarget, setReassignTarget] = useState<KanbanTaskReassignTarget | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [boardManageOpen, setBoardManageOpen] = useState(false);
  const [boardFormTarget, setBoardFormTarget] = useState<{ mode: 'create' | 'edit'; board: KanbanBoardMeta | null } | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<KanbanBoardMeta | null>(null);
  const [hardDeleteTarget, setHardDeleteTarget] = useState<KanbanBoardMeta | null>(null);
  const [bulkSheet, setBulkSheet] = useState<{ mode: KanbanBulkSheetMode } | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<KanbanBulkSummary | null>(null);
  const [bulkDelete, setBulkDelete] = useState<{ boardSlug: string; ids: string[] } | null>(null);
  const bulkBusyRef = useRef(false);
  const bulkGenRef = useRef(0);
  const bulkBoardRef = useRef(boardSlug);
  bulkBoardRef.current = boardSlug;
  const dispatchingRef = useRef(false);
  const [boardMenu, setBoardMenu] = useState<{ open: boolean; anchor?: Box }>({ open: false });
  const [menu, setMenu] = useState<{ open: boolean; anchor?: Box }>({ open: false });
  const boardRef = useRef<React.ComponentRef<typeof View>>(null);
  const menuRef = useRef<React.ComponentRef<typeof View>>(null);
  const columnsRef = useRef<React.ComponentRef<typeof FlatList<string>>>(null);
  const programmaticRef = useRef(false);
  const programmaticTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearProgrammatic = useCallback(() => {
    programmaticRef.current = false;
    if (programmaticTimerRef.current) {
      clearTimeout(programmaticTimerRef.current);
      programmaticTimerRef.current = null;
    }
  }, []);
  useEffect(() => clearProgrammatic, [clearProgrammatic]);
  const pillScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const pillLayouts = useRef(new Map<string, { x: number; width: number }>()).current;
  const pillViewport = useRef(0);
  const [listHeight, setListHeight] = useState(0);

  // Effective board slug changed (switch or vanished-board fallback): close
  // sheets and reset search / column paging so nothing stale is acted on.
  const slugRef = useRef(boardSlug);
  useEffect(() => {
    if (slugRef.current === boardSlug) return;
    slugRef.current = boardSlug;
    setQuery('');
    setActiveIndex(0);
    setNewOpen(false);
    setMoveOpen(false);
    setMoveTask(null);
    setFilterOpen(false);
    setDiagnosticsOpen(false);
    setOrchestrationOpen(false);
    setStatsOpen(false);
    setReassignTarget(null);
    setSelectMode(false);
    setSelectedIds(new Set());
    setBoardManageOpen(false);
    setBoardFormTarget(null);
    setArchiveTarget(null);
    setHardDeleteTarget(null);
    setBulkSheet(null);
    setBulkError(null);
    setBulkResult(null);
    setBulkDelete(null);
    bulkGenRef.current += 1;
    setBoardMenu((m) => ({ ...m, open: false }));
    setMenu((m) => ({ ...m, open: false }));
    clearProgrammatic();
    columnsRef.current?.scrollToOffset({ offset: 0, animated: false });
    pillScrollRef.current?.scrollTo({ x: 0, y: 0, animated: false });
  }, [boardSlug]);

  const allTasks = useMemo(() => board?.columns.flatMap((c) => c.tasks) ?? [], [board]);
  const orderedBoards = useMemo(() => orderKanbanBoards(boards, boardPrefs), [boards, boardPrefs]);
  const columnKeys = useMemo(() => {
    const keys = workflow.columns.map((c) => c.key);
    if (filters.includeArchived) {
      const archived = workflow.archived || 'archived';
      if (!keys.includes(archived)) keys.push(archived);
    }
    return keys;
  }, [workflow, filters.includeArchived]);
  const visibleTasks = useMemo(
    () => filterKanbanTasks(allTasks, { query, assignee: filters.assignee, tenant: filters.tenant, includeArchived: filters.includeArchived }),
    [allTasks, query, filters.assignee, filters.tenant, filters.includeArchived],
  );
  const visibleIds = useMemo(() => new Set(visibleTasks.map((task) => task.id)), [visibleTasks]);
  const selectedVisibleTasks = useMemo(
    () => visibleTasks.filter((task) => selectedIds.has(task.id)),
    [visibleTasks, selectedIds],
  );
  const selectedVisibleIds = useMemo(() => selectedVisibleTasks.map((task) => task.id), [selectedVisibleTasks]);
  const titleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const task of allTasks) map.set(task.id, task.title);
    return map;
  }, [allTasks]);
  const bulkPriority = useMemo(() => commonPriority(selectedVisibleTasks), [selectedVisibleTasks]);

  // Drop ids that left the visible task set (search, filters, reload, board
  // switch) so bulk actions can never hit hidden tasks.
  useEffect(() => {
    setSelectedIds((prev) => {
      if (!prev.size) return prev;
      const next = pruneSelection(prev, visibleIds);
      return sameSelection(prev, next) ? prev : next;
    });
  }, [visibleIds]);

  useEffect(() => {
    if (canWrite || !selectMode) return;
    setSelectMode(false);
    setSelectedIds(new Set());
    setBulkSheet(null);
    setBulkError(null);
    setBulkDelete(null);
    bulkGenRef.current += 1;
  }, [canWrite, selectMode]);

  // Leaving the screen clears the transient selection mode + board dialogs.
  useFocusEffect(useCallback(() => () => {
    bulkGenRef.current += 1;
    setSelectMode(false);
    setSelectedIds(new Set());
    setBulkSheet(null);
    setBulkError(null);
    setBulkDelete(null);
    setBulkResult(null);
    setBoardManageOpen(false);
    setBoardFormTarget(null);
    setArchiveTarget(null);
    setHardDeleteTarget(null);
    setOrchestrationOpen(false);
    setStatsOpen(false);
  }, []));
  const tasksByStage = useMemo(() => {
    const map = new Map<string, KanbanTask[]>();
    for (const key of columnKeys) map.set(key, []);
    for (const task of visibleTasks) map.get(task.status)?.push(task);
    return map;
  }, [visibleTasks, columnKeys]);
  const colWidth = columnWidthFor(width);
  const activeKey = columnKeys[Math.min(activeIndex, Math.max(0, columnKeys.length - 1))] ?? '';

  // Keep the active stage pill scrolled into view when the column changes (swipe or tap).
  useEffect(() => {
    const layout = pillLayouts.get(activeKey);
    if (!layout || pillViewport.current <= 0) return;
    pillScrollRef.current?.scrollTo({ x: pillScrollX(layout.x, layout.width, pillViewport.current), animated: true });
  }, [activeKey, pillLayouts]);

  useEffect(() => {
    if (columnKeys.length && activeIndex >= columnKeys.length) setActiveIndex(columnKeys.length - 1);
  }, [columnKeys.length, activeIndex]);

  const goToColumn = useCallback((index: number) => {
    if (index < 0 || index >= columnKeys.length) return;
    if (programmaticTimerRef.current) clearTimeout(programmaticTimerRef.current);
    programmaticRef.current = true;
    programmaticTimerRef.current = setTimeout(() => {
      programmaticRef.current = false;
      programmaticTimerRef.current = null;
    }, 600);
    setActiveIndex(index);
    columnsRef.current?.scrollToOffset({ offset: columnOffsetFor(index, colWidth), animated: true });
  }, [columnKeys.length, colWidth]);

  const onColumnsScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (programmaticRef.current) return;
    const index = columnIndexAtOffset(e.nativeEvent.contentOffset.x, colWidth, columnKeys.length);
    if (index !== activeIndex) setActiveIndex(index);
  };
  const onColumnsSettled = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    clearProgrammatic();
    const index = columnIndexAtOffset(e.nativeEvent.contentOffset.x, colWidth, columnKeys.length);
    setActiveIndex(index);
  };

  const openNew = (stage?: string) => {
    setNewStage(stage ?? defaultCreateStage(workflow, columnKeys[activeIndex] ?? ''));
    setNewOpen(true);
  };
  const openMove = (task: KanbanTask) => {
    setMoveTask(task);
    setMoveOpen(true);
  };
  const moveCurrent = moveTask ? allTasks.find((t) => t.id === moveTask.id) ?? moveTask : null;

  const activeFilters = hasActiveFilters(filters);
  const chips: { key: string; label: string; remove: () => void }[] = [];
  if (filters.assignee) {
    chips.push({
      key: 'assignee',
      label: filters.assignee === UNASSIGNED_FILTER ? '担当: 未割当' : `担当: ${nameOf(filters.assignee)}`,
      remove: () => kanban.setFilters({ assignee: '' }),
    });
  }
  if (filters.tenant) chips.push({ key: 'tenant', label: `テナント: ${filters.tenant}`, remove: () => kanban.setFilters({ tenant: '' }) });
  if (filters.includeArchived) chips.push({ key: 'archived', label: 'アーカイブを含む', remove: () => kanban.setFilters({ includeArchived: false }) });

  const inTabBar = !pushed;
  const fabBottom = inTabBar ? dockPad + 8 : insets.bottom + 16;
  const columnBottom = selectMode ? fabBottom + 128 : fabBottom + 56 + 20;
  const filteredEmpty = allTasks.length === 0 && (hasActiveFilters(filters) || query.trim().length > 0);
  const emptyHint = query.trim() || filters.assignee || filters.tenant ? '一致するタスクはありません' : 'カードはありません';
  const boardName = boardMeta?.name || boardSlug || 'Kanban';
  const boardGlyph = boardMeta?.icon?.trim() || '';
  const boardDot = boardColor(boardMeta?.color);
  const fallbackHeight = Math.max(240, height - top - 200);
  const colHeight = listHeight > 0 ? listHeight : fallbackHeight;

  const closeBoardMenu = () => setBoardMenu((m) => ({ ...m, open: false }));
  const closeMenu = () => setMenu((m) => ({ ...m, open: false }));

  const openBoardMenu = () => boardRef.current?.measureInWindow((x, y, w, h) => setBoardMenu({ open: true, anchor: { x, y, width: w, height: h } }));
  const openMenu = () => menuRef.current?.measureInWindow((x, y, w, h) => setMenu({ open: true, anchor: { x, y, width: w, height: h } }));

  const leftButton = inHub
    ? <HeaderBack label="Hub に戻る" onPress={() => navigation.dispatch(BACK_TO_HUB)} />
    : pushed ? <HeaderBack onPress={() => navigation.goBack()} /> : null;

  const openTaskById = (taskId: string) => {
    const rootNav = navigation as RootScreenProps<'Kanban'>['navigation'];
    rootNav.navigate('KanbanTask', {
      taskId,
      ...(boardSlug ? { board: boardSlug } : {}),
      ...(params?.profile ? { profile: params.profile } : {}),
      ...(params?.assignee ? { assignee: params.assignee } : {}),
    });
  };
  const openTask = (task: KanbanTask) => openTaskById(task.id);

  const runDispatch = async () => {
    if (!canWrite || dispatchingRef.current) return;
    const slug = boardSlug.trim();
    if (!boardReady || !slug || kanban.api.board().trim() !== slug) {
      toast.show('ボードの読み込みが完了してから実行してください');
      return;
    }
    dispatchingRef.current = true;
    try {
      const result = await kanban.api.dispatch();
      toast.show(dispatchResultMessage(result));
      await kanban.reload();
    } catch (e) {
      toast.show(describeKanbanFailure(e, workflow));
    } finally {
      dispatchingRef.current = false;
    }
  };

  const handleMove = async (task: KanbanTask, move: Parameters<typeof stageMovePatch>[0]) => {
    await kanban.patchTask(task.id, stageMovePatch(move));
  };

  // ---------------------------------------------------------------- board management

  const togglePin = (slug: string) => {
    kanban.setBoardPrefs(toggleBoardPin(boards.map((b) => b.slug), boardPrefs, slug));
  };
  const moveBoard = (slug: string, direction: -1 | 1) => {
    kanban.setBoardPrefs(moveBoardOrder(boards.map((b) => b.slug), boardPrefs, slug, direction));
  };
  const handleArchiveBoard = async (target: KanbanBoardMeta) => {
    if (!canWrite) return;
    try {
      await kanban.deleteBoard(target.slug);
      toast.show(`ボード「${target.name || target.slug}」をアーカイブしました`);
    } catch (e) {
      toast.show(describeKanbanFailure(e, workflow));
    }
  };
  const handleHardDeleteBoard = async (target: KanbanBoardMeta) => {
    if (!canWrite) return;
    try {
      await kanban.deleteBoard(target.slug, { hardDelete: true });
      toast.show(`ボード「${target.name || target.slug}」を完全に削除しました`);
    } catch (e) {
      toast.show(describeKanbanFailure(e, workflow));
    }
  };

  // ---------------------------------------------------------------- multi-select & bulk

  const exitSelectMode = () => {
    if (bulkBusyRef.current) return;
    bulkGenRef.current += 1;
    setSelectMode(false);
    setSelectedIds(new Set());
    setBulkSheet(null);
    setBulkError(null);
    setBulkResult(null);
    setBulkDelete(null);
  };
  const toggleSelectMode = () => {
    closeMenu();
    if (bulkBusyRef.current) return;
    if (selectMode) {
      exitSelectMode();
      return;
    }
    bulkGenRef.current += 1;
    setSelectedIds(new Set());
    setBulkError(null);
    setBulkResult(null);
    setBulkDelete(null);
    setSelectMode(true);
  };
  const toggleTaskSelected = (id: string) => {
    hapticSelection();
    setSelectedIds((prev) => toggleSelectedId(prev, id));
  };
  const toggleColumnSelection = (tasks: KanbanTask[]) => {
    hapticSelection();
    setSelectedIds((prev) => {
      const state = columnSelection(tasks, prev);
      return setColumnSelection(prev, tasks.map((t) => t.id), !state.allSelected);
    });
  };
  const finishBulk = (action: KanbanBulkAction, ids: string[], result: KanbanBulkResult) => {
    const summary = summarizeBulkResult(result, (id) => titleById.get(id));
    if (result.failedCount > 0) {
      // Failed cards stay selected for retry (like Desktop).
      setSelectedIds(selectionAfterBulk(new Set(ids), result));
      setBulkResult(summary);
      return;
    }
    if (result.okCount > 0) toast.show(bulkSuccessMessage(action, result.okCount));
    setSelectedIds(new Set());
    setSelectMode(false);
    setBulkSheet(null);
    setBulkError(null);
    setBulkDelete(null);
  };
  const runBulk = async (action: KanbanBulkAction, patch: KanbanBulkTaskPatch, fromSheet = false) => {
    if (!canWrite || bulkBusyRef.current) return;
    const ids = [...selectedVisibleIds];
    if (!ids.length) return;
    bulkBusyRef.current = true;
    setBulkBusy(true);
    setBulkError(null);
    setBulkResult(null);
    const op = { boardSlug, generation: bulkGenRef.current };
    try {
      const result = await kanban.bulkTasks(ids, patch);
      if (!bulkOpIsCurrent(op, bulkBoardRef.current, bulkGenRef.current)) return;
      if (fromSheet) setBulkSheet(null);
      finishBulk(action, ids, result);
    } catch (e) {
      if (!bulkOpIsCurrent(op, bulkBoardRef.current, bulkGenRef.current)) return;
      const described = describeKanbanFailure(e, workflow);
      const message = isUncertainBulkFailure(e) ? bulkUncertainFailureText(described) : described;
      if (fromSheet) setBulkError(message);
      else toast.show(message);
    } finally {
      bulkBusyRef.current = false;
      setBulkBusy(false);
    }
  };
  const confirmBulkDelete = async () => {
    const pending = bulkDelete;
    if (!pending || bulkBusyRef.current || !canWrite) return;
    const sameBoard = pending.boardSlug === boardSlug;
    const currentIds = sameBoard
      ? visibleTasks.filter((task) => selectedIds.has(task.id)).map((task) => task.id)
      : [];
    const recheck = recheckBulkDeleteTargets(pending.ids, currentIds, sameBoard);
    if (recheck.action === 'cancel') {
      setBulkDelete(null);
      toast.show('対象のタスクがなくなったため削除を中止しました');
      return;
    }
    if (recheck.action === 'update') {
      setBulkDelete({ boardSlug: pending.boardSlug, ids: recheck.ids });
      toast.show('選択したタスクが変わったため確認内容を更新しました');
      return;
    }
    setBulkDelete(null);
    const ids = recheck.ids;
    bulkBusyRef.current = true;
    setBulkBusy(true);
    setBulkError(null);
    setBulkResult(null);
    const op = { boardSlug: pending.boardSlug, generation: bulkGenRef.current };
    try {
      const result = await kanban.bulkDeleteTasks(ids);
      if (!bulkOpIsCurrent(op, bulkBoardRef.current, bulkGenRef.current)) return;
      finishBulk('delete', ids, result);
    } catch (e) {
      if (!bulkOpIsCurrent(op, bulkBoardRef.current, bulkGenRef.current)) return;
      const described = describeKanbanFailure(e, workflow);
      toast.show(isUncertainBulkFailure(e) ? bulkUncertainFailureText(described) : described);
    } finally {
      bulkBusyRef.current = false;
      setBulkBusy(false);
    }
  };

  let body: React.ReactNode;
  if (!board) {
    if (!connected && state === 'loading') {
      body = (
        <EmptyState icon="cloud-off" title="サーバーにつながっていません" body="つながると、ボードを表示します。" style={{ paddingHorizontal: 24, paddingBottom: 40 }} />
      );
    } else if (state === 'unsupported') {
      const message = error?.message ?? 'このサーバーは Kanban に対応していません';
      const noSession = message.includes('この接続');
      body = (
        <EmptyState icon="cloud-off" title={message}
          body={noSession ? 'HTTP セッションのある接続で Kanban を利用できます。' : 'サーバーで Kanban プラグインが有効になっている必要があります。'}
          style={{ paddingHorizontal: 24, paddingBottom: 40 }} />
      );
    } else if (state === 'auth') {
      body = (
        <EmptyState icon="circle-alert" title="サインインが必要です" body={error?.message} style={{ paddingHorizontal: 24, paddingBottom: 40 }}>
          <PrimaryButton label="再読み込み" icon="refresh-cw" onPress={() => void kanban.reload()} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
        </EmptyState>
      );
    } else if (state === 'error') {
      body = (
        <EmptyState icon="circle-alert" title="ボードを読み込めませんでした" body={error?.message} style={{ paddingHorizontal: 24, paddingBottom: 40 }}>
          <PrimaryButton label="もう一度試す" icon="refresh-cw" onPress={() => void kanban.reload()} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
        </EmptyState>
      );
    } else {
      body = <KanbanLoading />;
    }
  } else {
    const workersSummary = activeWorkersSummary(activeWorkers);
    body = (
      <>
        <View style={{ paddingTop: top, paddingHorizontal: 16, gap: 8 }}>
          <SearchField value={query} onChangeText={setQuery} placeholder="カードを検索" />
          {activeWorkers.length > 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 2 }}>
              <View accessible
                accessibilityLabel={workersSummary.staleCount > 0
                  ? `${workersSummary.label}。心拍が遅れているワーカーがいます`
                  : `${workersSummary.label}件のワーカーが稼働中`}
                style={{ height: 32, paddingLeft: 10, paddingRight: 12, borderRadius: 16, backgroundColor: workersSummary.staleCount > 0 ? theme.warnbg : theme.fill2, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {workersSummary.staleCount > 0
                  ? <AppIcon name="triangle-alert" size={14} strokeWidth={2.2} color={theme.warnfg} />
                  : <Spinner size={12} />}
                <Text style={{ ...TABULAR_NUMS, ...fontStyle('600'), fontSize: 12.5, lineHeight: 18, color: workersSummary.staleCount > 0 ? theme.warnfg : theme.fg }}>
                  {workersSummary.label}
                </Text>
              </View>
            </View>
          ) : null}
          {chips.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
              {chips.map((chip) => (
                <Tap key={chip.key} accessibilityLabel={`${chip.label}のフィルタを解除`} onPress={chip.remove}
                  style={{ height: 44, justifyContent: 'center' }}>
                  <View style={{ height: 32, paddingLeft: 12, paddingRight: 8, borderRadius: 16, backgroundColor: theme.fill2, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <Text numberOfLines={1} style={{ fontSize: 12.5, ...fontStyle('500'), lineHeight: 18, color: theme.fg }}>{chip.label}</Text>
                    <AppIcon name="x" size={13} strokeWidth={2.4} color={theme.fg2} />
                  </View>
                </Tap>
              ))}
            </ScrollView>
          ) : null}
          {conflict ? <Notice tone="error" text={conflictText(conflict.conflict, workflow)} action="閉じる" onAction={kanban.clearConflict} /> : null}
          {error && state === 'ready' ? <Notice tone="error" text={error.message || 'ボードを再読み込みできませんでした'} action="再試行" onAction={() => void kanban.reload()} /> : null}
          {notice ? <Notice tone="info" text={notice} action="閉じる" onAction={kanban.clearNotice} /> : null}
          {readOnly && connected ? <Notice tone="info" text="テストモード中は Kanban を変更できません。閲覧のみできます。" /> : null}
        </View>

        <View style={{ paddingTop: 6, paddingBottom: 4 }}>
          <ScrollView ref={pillScrollRef} horizontal showsHorizontalScrollIndicator={false}
            accessibilityRole="tablist" accessibilityLabel="ステージ"
            onLayout={(e) => {
              pillViewport.current = e.nativeEvent.layout.width;
              const layout = pillLayouts.get(activeKey);
              if (layout) pillScrollRef.current?.scrollTo({ x: pillScrollX(layout.x, layout.width, pillViewport.current), animated: false });
            }}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
            {columnKeys.map((key, index) => {
              const on = index === Math.min(activeIndex, columnKeys.length - 1);
              const count = tasksByStage.get(key)?.length ?? 0;
              return (
                <Tap key={key} accessibilityRole="tab" accessibilityState={{ selected: on }}
                  accessibilityLabel={`${stageLabel(key, workflow)}、${count} 件`}
                  onPress={() => goToColumn(index)}
                  onLayout={(e) => pillLayouts.set(key, { x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width })}
                  style={{ height: 44, justifyContent: 'center' }}>
                  <View style={{ height: 34, paddingHorizontal: 12, borderRadius: 17, backgroundColor: on ? theme.inv : theme.surface, flexDirection: 'row', alignItems: 'center', gap: 5, boxShadow: on ? undefined : theme.elevSoft }}>
                    <Text style={{ fontSize: 12, lineHeight: 18, color: on ? theme.invfg2 : theme.fg2 }}>{stageIcon(key, workflow)}</Text>
                    <Text numberOfLines={1} style={{ fontSize: 13, ...fontStyle('600'), lineHeight: 18, color: on ? theme.invfg : theme.fg }}>{stageLabel(key, workflow)}</Text>
                    <Text style={{ ...TABULAR_NUMS, ...fontStyle('500'), fontSize: 12, lineHeight: 18, color: on ? theme.invfg2 : theme.fg2 }}>{count}</Text>
                  </View>
                </Tap>
              );
            })}
          </ScrollView>
        </View>

        {allTasks.length === 0 && !filteredEmpty ? (
          <EmptyState icon="clipboard-list" title="このボードにタスクはありません"
            body={canWrite && !selectMode ? '右下の + から新しいタスクを作成できます。' : undefined}
            style={{ paddingHorizontal: 24, paddingBottom: 40, paddingTop: 20 }}>
            {canWrite && !selectMode ? <PrimaryButton label="新しいタスク" icon="plus" onPress={() => openNew()} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} /> : null}
          </EmptyState>
        ) : (
          <FlatList
            ref={columnsRef}
            data={columnKeys}
            keyExtractor={(key) => key}
            horizontal
            showsHorizontalScrollIndicator={false}
            snapToInterval={colWidth + KANBAN_COLUMN_GAP}
            snapToAlignment="start"
            decelerationRate="fast"
            disableIntervalMomentum
            contentContainerStyle={{ paddingHorizontal: KANBAN_SIDE_PAD, gap: KANBAN_COLUMN_GAP }}
            onScroll={onColumnsScroll}
            scrollEventThrottle={32}
            onScrollBeginDrag={clearProgrammatic}
            onMomentumScrollEnd={onColumnsSettled}
            onLayout={(e) => setListHeight(e.nativeEvent.layout.height)}
            style={{ flex: 1 }}
            getItemLayout={(_, index) => ({
              length: colWidth + KANBAN_COLUMN_GAP,
              offset: columnOffsetFor(index, colWidth),
              index,
            })}
            initialNumToRender={Math.max(columnKeys.length, 9)}
            maxToRenderPerBatch={Math.max(columnKeys.length, 9)}
            windowSize={11}
            renderItem={({ item: key }) => {
              const tasks = tasksByStage.get(key) ?? [];
              return (
                <View style={{ width: colWidth, height: colHeight }}>
                  <View style={{ paddingHorizontal: 4, paddingTop: 2, paddingBottom: 6, gap: 2 }}>
                    <View style={{ minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={{ width: 18, textAlign: 'center', fontSize: 15, lineHeight: 20, color: theme.fg2 }}>{stageIcon(key, workflow)}</Text>
                      <Text accessibilityRole="header" numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{stageLabel(key, workflow)}</Text>
                      <Text style={{ ...TABULAR_NUMS, ...fontStyle('500'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>{tasks.length}</Text>
                      <View style={{ flex: 1 }} />
                      {selectMode ? (
                        tasks.length > 0 ? (() => {
                          const colSelected = columnSelection(tasks, selectedIds);
                          return (
                            <Tap accessibilityLabel={colSelected.allSelected
                              ? `${stageLabel(key, workflow)}の選択をすべて解除`
                              : `${stageLabel(key, workflow)}のカードをすべて選択`}
                              accessibilityState={{ selected: colSelected.allSelected }}
                              onPress={() => toggleColumnSelection(tasks)}
                              style={{ height: 36, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                              <AppIcon name={colSelected.allSelected ? 'x' : 'check-check'} size={14} strokeWidth={2.2} color={theme.fg2} />
                              <Text style={{ fontSize: 12.5, ...fontStyle('600'), lineHeight: 18, color: theme.fg }}>{colSelected.allSelected ? '解除' : '選択'}</Text>
                            </Tap>
                          );
                        })() : null
                      ) : canWrite && isValidCreateStage(workflow, key) ? (
                        <Tap accessibilityLabel={`${stageLabel(key, workflow)}に新しいタスク`} onPress={() => openNew(key)}
                          style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
                          <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: theme.surface, boxShadow: theme.elevSoft, alignItems: 'center', justifyContent: 'center' }}>
                            <AppIcon name="plus" size={16} strokeWidth={2.3} color={theme.fg} />
                          </View>
                        </Tap>
                      ) : null}
                    </View>
                    {stageHelp(key) ? (
                      <Text numberOfLines={2} style={{ paddingRight: 4, ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>{stageHelp(key)}</Text>
                    ) : null}
                  </View>
                  <ScrollView showsVerticalScrollIndicator={false} nestedScrollEnabled style={{ flex: 1 }}
                    contentContainerStyle={{ paddingHorizontal: 4, paddingBottom: columnBottom, gap: 10 }}
                    refreshControl={
                      <RefreshControl refreshing={refreshing} onRefresh={() => void kanban.refresh()} progressViewOffset={top}
                        colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
                    }>
                    {tasks.length ? tasks.map((task) => (
                      <TaskCard key={task.id} task={task} workflow={workflow} canWrite={canWrite}
                        selecting={selectMode} selected={selectedIds.has(task.id)}
                        onToggleSelect={() => toggleTaskSelected(task.id)}
                        onOpen={() => openTask(task)} onMenu={() => openMove(task)} />
                    )) : (
                      <Text style={{ paddingTop: 8, paddingHorizontal: 4, ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{emptyHint}</Text>
                    )}
                  </ScrollView>
                </View>
              );
            }}
          />
        )}

        {canWrite && !selectMode ? (
          <Tap accessibilityLabel="新しいタスク" onPress={() => openNew()}
            style={{
              position: 'absolute', right: insets.right + 16, bottom: fabBottom, width: 56, height: 56, borderRadius: 28,
              backgroundColor: theme.inv, boxShadow: theme.elev2, alignItems: 'center', justifyContent: 'center',
            }}>
            <AppIcon name="plus" size={26} strokeWidth={2.4} color={theme.invfg} />
          </Tap>
        ) : null}

        {canWrite && selectMode ? (
          <View style={{ position: 'absolute', left: 12, right: 12, bottom: fabBottom, borderRadius: 24,
            backgroundColor: theme.surface, boxShadow: theme.elev2, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text accessibilityLiveRegion="polite" style={{ flex: 1, ...fontStyle('600'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>
                {`${selectedVisibleIds.length} 件選択中`}
              </Text>
              {bulkBusy ? <Spinner size={13} /> : null}
              <Tap accessibilityLabel="複数選択を終了" disabled={bulkBusy} onPress={exitSelectMode}
                style={{ height: 40, paddingHorizontal: 10, borderRadius: 20, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 4, opacity: bulkBusy ? 0.4 : 1 }}>
                <AppIcon name="x" size={14} strokeWidth={2.4} color={theme.fg2} />
                <Text style={{ fontSize: 13, ...fontStyle('600'), lineHeight: 18, color: theme.fg }}>終了</Text>
              </Tap>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4, alignItems: 'center' }}>
              <BulkBarAction icon="arrow-left-right" label="ステータス移動" disabled={!selectedVisibleIds.length || bulkBusy}
                onPress={() => { setBulkError(null); setBulkSheet({ mode: 'status' }); }} />
              <BulkBarAction icon="user-round" label="担当変更" disabled={!selectedVisibleIds.length || bulkBusy}
                onPress={() => { setBulkError(null); setBulkSheet({ mode: 'assignee' }); }} />
              <BulkBarAction icon="arrow-up" label="優先度変更" disabled={!selectedVisibleIds.length || bulkBusy}
                onPress={() => { setBulkError(null); setBulkSheet({ mode: 'priority' }); }} />
              <BulkBarAction icon="archive" label="アーカイブ" disabled={!selectedVisibleIds.length || bulkBusy}
                onPress={() => void runBulk('archive', { archive: true })} />
              <BulkBarAction icon="trash-2" label="削除" danger disabled={!selectedVisibleIds.length || bulkBusy}
                onPress={() => { if (selectedVisibleIds.length) setBulkDelete({ boardSlug, ids: [...selectedVisibleIds] }); }} />
            </ScrollView>
          </View>
        ) : null}
      </>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={{ flex: 1 }}>{body}</View>

      <ScreenHeader
        left={<View style={{ width: 96, alignItems: 'flex-start' }}>{leftButton}</View>}
        center={
          <View style={{ flex: 1, alignItems: 'center' }}>
            <View ref={boardRef} collapsable={false}>
              <Tap accessibilityLabel={`ボード: ${boardName}、タップで切り替え`} accessibilityState={{ expanded: boardMenu.open }}
                onPress={openBoardMenu}
                style={{ height: 44, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: 220 }}>
                {boardGlyph ? (
                  <Text style={{ fontSize: 15, lineHeight: 22 }}>{boardGlyph}</Text>
                ) : boardDot ? (
                  <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: boardDot }} />
                ) : null}
                <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 17, ...fontStyle('600'), lineHeight: 24, color: theme.fg }}>{boardName}</Text>
                <AppIcon name="chevron-down" size={16} strokeWidth={2.4} color={theme.fg2} />
              </Tap>
            </View>
          </View>
        }
        right={
          <View style={{ width: 96, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
            <View>
              <HeaderCircleButton icon="list-filter" label={activeFilters ? 'フィルタ、適用中' : 'フィルタ'}
                accessibilityState={{ expanded: filterOpen }} onPress={() => setFilterOpen(true)} />
              {activeFilters ? (
                <View pointerEvents="none" style={{ position: 'absolute', top: 5, right: 5, width: 10, height: 10, borderRadius: 5, backgroundColor: theme.blue, boxShadow: `0 0 0 2px ${theme.surface}` }} />
              ) : null}
            </View>
            <View ref={menuRef} collapsable={false}>
              <HeaderCircleButton icon="ellipsis" label="メニュー" accessibilityState={{ expanded: menu.open }} onPress={openMenu} />
            </View>
          </View>
        }
      />

      <FloatingPopover visible={boardMenu.open} onClose={closeBoardMenu} anchor={boardMenu.anchor} align="center" width={260} accessibilityLabel="ボードを切り替え">
        <View>
          <ScrollView style={{ maxHeight: 288 }} contentContainerStyle={{ padding: 6 }}>
            {orderedBoards.map((b) => {
              const on = b.slug === boardSlug;
              const pinned = isBoardPinned(boardPrefs, b.slug);
              const count = boardTaskCount(b);
              const dot = boardColor(b.color);
              return (
                <PressableRow key={b.slug} haptic="selection" accessibilityRole="radio" accessibilityState={{ checked: on }}
                  accessibilityLabel={`${b.name}、${count} 件${pinned ? '、固定中' : ''}${on ? '、表示中' : ''}`}
                  onPress={() => { closeBoardMenu(); if (!on) kanban.setBoard(b.slug); }}
                  style={{ minHeight: 48, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      {b.icon ? (
                        <Text style={{ fontSize: 15, lineHeight: 22 }}>{b.icon}</Text>
                      ) : dot ? (
                        <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: dot }} />
                      ) : null}
                      <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, ...fontStyle(on ? '600' : '500'), lineHeight: 22, color: theme.fg }}>{b.name}</Text>
                      {pinned ? <AppIcon name="pin" size={13} strokeWidth={2.2} color={theme.blue} /> : null}
                    </View>
                    {b.description ? <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>{b.description}</Text> : null}
                  </View>
                  <Text style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>{count} 件</Text>
                  {on ? <AppIcon name="check" size={17} strokeWidth={2.4} color={theme.fg} /> : null}
                </PressableRow>
              );
            })}
          </ScrollView>
          <View style={{ height: 1, marginHorizontal: 12, backgroundColor: theme.line }} />
          <View style={{ padding: 6 }}>
            <PressableRow haptic="selection" accessibilityLabel="ボードを管理"
              onPress={() => { closeBoardMenu(); setBoardManageOpen(true); }}
              style={{ minHeight: 48, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <AppIcon name="settings" size={18} strokeWidth={2} color={theme.fg2} />
              <Text style={{ flex: 1, ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>ボードを管理</Text>
              <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
            </PressableRow>
          </View>
        </View>
      </FloatingPopover>

      <FloatingPopover visible={menu.open} onClose={closeMenu} anchor={menu.anchor} align="right" width={248} accessibilityLabel="メニュー">
        <View style={{ padding: 6 }}>
          <MenuRow icon="refresh-cw" label="再読み込み" onPress={() => { closeMenu(); void kanban.reload(); }} />
          {canWrite && boardReady ? (
            <MenuRow icon="zap" label="ディスパッチを実行" onPress={() => { closeMenu(); void runDispatch(); }} />
          ) : null}
          {boardReady ? (
            <MenuRow icon="shield-check" label="ボード診断" onPress={() => { closeMenu(); setDiagnosticsOpen(true); }} />
          ) : null}
          {canWrite && boardReady ? (
            <MenuRow icon="check-check" label={selectMode ? '複数選択を終了' : '複数選択'} onPress={toggleSelectMode} />
          ) : null}
          {boardReady ? (
            <MenuRow icon="settings" label="オーケストレーション設定"
              onPress={() => { closeMenu(); setOrchestrationOpen(true); }} />
          ) : null}
          {boardReady ? (
            <MenuRow icon="activity" label="統計" onPress={() => { closeMenu(); setStatsOpen(true); }} />
          ) : null}
          <MenuRow icon="archive" label={filters.includeArchived ? 'アーカイブを隠す' : 'アーカイブを表示'}
            onPress={() => { closeMenu(); kanban.setFilters({ includeArchived: !filters.includeArchived }); }} />
        </View>
      </FloatingPopover>

      <FilterSheet visible={filterOpen} onClose={() => setFilterOpen(false)} filters={filters}
        assignees={assignees} profiles={profiles} tenants={board?.tenants ?? []}
        onChange={kanban.setFilters} onClear={kanban.clearFilters} />

      <NewTaskSheet visible={newOpen} onClose={() => setNewOpen(false)} initialStage={newStage}
        workflow={workflow} boardMeta={boardMeta} boardTasks={allTasks} profiles={profiles} assignees={assignees}
        orchestration={kanban.orchestration}
        modelOptions={modelOptions} modelOptionsLoading={modelOptionsLoading} modelOptionsError={modelOptionsError}
        onLoadModelOptions={() => { void kanban.loadModelOptions(); }}
        onCreate={kanban.createTask} onRetry={kanban.retryCreate}
        readOnly={readOnly}
        onEstimate={(title, body) => kanban.api.estimateNewTask(title, body)} />

      <StageMoveSheet visible={moveOpen} task={moveCurrent} workflow={workflow}
        onClose={() => setMoveOpen(false)} onMove={handleMove} />

      <BoardDiagnosticsSheet
        visible={diagnosticsOpen}
        api={kanban.api}
        workflow={workflow}
        readOnly={readOnly}
        onClose={() => setDiagnosticsOpen(false)}
        onOpenTask={(taskId) => { setDiagnosticsOpen(false); openTaskById(taskId); }}
        onRequestReassign={(target) => { setDiagnosticsOpen(false); setReassignTarget(target); }}
        onToast={toast.show}
        onChanged={() => kanban.reload()} />

      <OrchestrationSheet
        visible={orchestrationOpen}
        api={kanban.api}
        readOnly={readOnly}
        onClose={() => setOrchestrationOpen(false)}
        onChanged={() => { void kanban.reload(); }} />

      <StatsSheet
        visible={statsOpen}
        api={kanban.api}
        workflow={workflow}
        onClose={() => setStatsOpen(false)} />

      <TaskReassignSheet
        visible={!!reassignTarget}
        target={reassignTarget}
        profiles={profiles}
        assignees={assignees}
        readOnly={readOnly}
        api={kanban.api}
        workflow={workflow}
        onClose={() => setReassignTarget(null)}
        onDone={async (result) => {
          toast.show(result.assignee ? `「${nameOf(result.assignee)}」に再割当しました` : '担当を外して再割当しました');
          await kanban.reload();
        }} />

      <BoardManagementSheet
        visible={boardManageOpen}
        onClose={() => setBoardManageOpen(false)}
        boards={orderedBoards}
        currentSlug={boardSlug}
        prefs={boardPrefs}
        canWrite={canWrite}
        onSelect={(slug) => { setBoardManageOpen(false); if (slug !== boardSlug) kanban.setBoard(slug); }}
        onTogglePin={togglePin}
        onMove={moveBoard}
        onNew={() => { setBoardManageOpen(false); setBoardFormTarget({ mode: 'create', board: null }); }}
        onEdit={(board) => { setBoardManageOpen(false); setBoardFormTarget({ mode: 'edit', board }); }}
        onArchive={(board) => { setBoardManageOpen(false); setArchiveTarget(board); }}
        onHardDelete={(board) => { setBoardManageOpen(false); setHardDeleteTarget(board); }} />

      <BoardFormSheet
        visible={!!boardFormTarget}
        mode={boardFormTarget?.mode ?? 'create'}
        board={boardFormTarget?.board ?? null}
        api={kanban.api}
        readOnly={readOnly}
        existingBoards={boards}
        onClose={() => setBoardFormTarget(null)}
        onCreate={async (input) => {
          const result = await kanban.createBoard(input);
          toast.show(`ボード「${result.board.name || result.board.slug}」を作成しました`);
        }}
        onUpdate={async (slug, patch) => {
          const meta = await kanban.updateBoard(slug, patch);
          toast.show(`ボード「${meta.name || meta.slug}」を更新しました`);
        }} />

      <BulkActionSheet
        visible={!!bulkSheet}
        mode={bulkSheet?.mode ?? null}
        count={selectedVisibleIds.length}
        workflow={workflow}
        profiles={profiles}
        assignees={assignees}
        initialPriority={bulkPriority}
        requireCompletionNote={bulkNeedsCompletionNote(selectedVisibleTasks)}
        busy={bulkBusy}
        error={bulkError}
        onClearError={() => setBulkError(null)}
        onClose={() => { if (!bulkBusyRef.current) { setBulkSheet(null); setBulkError(null); } }}
        onPickStatus={(status, options) => void runBulk('status', bulkStatusPatch(status, options?.completionNote), true)}
        onPickAssignee={(assignee) => void runBulk('assignee', { assignee, reclaimFirst: true }, true)}
        onPickPriority={(priority) => void runBulk('priority', { priority }, true)} />

      <BulkResultSheet
        visible={!!bulkResult}
        summary={bulkResult}
        onClose={() => setBulkResult(null)} />

      <ConfirmDialog
        visible={!!archiveTarget}
        title={archiveTarget ? `「${archiveTarget.name || archiveTarget.slug}」をアーカイブしますか？` : 'ボードをアーカイブ'}
        body="ボードは消去されずアーカイブされます。タスクと添付ファイルはディスクに残り、復元できます。"
        confirmLabel="アーカイブ"
        confirmIcon="archive"
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => {
          const target = archiveTarget;
          setArchiveTarget(null);
          if (target) void handleArchiveBoard(target);
        }} />

      <ConfirmDialog
        visible={!!hardDeleteTarget}
        title={hardDeleteTarget ? `「${hardDeleteTarget.name || hardDeleteTarget.slug}」を完全に削除しますか？` : 'ボードを完全に削除'}
        body="この操作は取り消せません。ボードのタスク・添付ファイル・履歴はサーバーから完全に削除されます。"
        confirmLabel="完全に削除"
        confirmIcon="trash-2"
        onCancel={() => setHardDeleteTarget(null)}
        onConfirm={() => {
          const target = hardDeleteTarget;
          setHardDeleteTarget(null);
          if (target) void handleHardDeleteBoard(target);
        }} />

      <ConfirmDialog
        visible={!!bulkDelete}
        title={bulkDelete ? `選択した ${bulkDelete.ids.length} 件のタスクを削除しますか？` : '選択したタスクを削除'}
        body="この操作は取り消せません。選択したタスクとコメント・履歴はサーバーから削除されます。添付ファイルは削除されず、サーバー上に残ります。"
        confirmLabel="削除"
        confirmIcon="trash-2"
        onCancel={() => setBulkDelete(null)}
        onConfirm={() => void confirmBulkDelete()} />

      {toast.node}
    </View>
  );
}

function MenuRow({ icon, label, onPress }: { icon: React.ComponentProps<typeof AppIcon>['name']; label: string; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <PressableRow onPress={onPress} accessibilityLabel={label}
      style={{ minHeight: 48, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <AppIcon name={icon} size={20} color={theme.fg2} />
      <Text style={{ flex: 1, ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{label}</Text>
    </PressableRow>
  );
}

function BulkBarAction({ icon, label, onPress, disabled, danger }: {
  icon: React.ComponentProps<typeof AppIcon>['name']; label: string; onPress: () => void; disabled?: boolean; danger?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }}
      disabled={disabled} onPress={onPress}
      style={{ height: 44, justifyContent: 'center', opacity: disabled ? 0.4 : 1 }}>
      <View style={{ height: 34, paddingHorizontal: 10, borderRadius: 17, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <AppIcon name={icon} size={14} strokeWidth={2.2} color={danger ? theme.red : theme.fg2} />
        <Text style={{ fontSize: 13, ...fontStyle('600'), lineHeight: 18, color: danger ? theme.red : theme.fg }}>{label}</Text>
      </View>
    </Tap>
  );
}

function TaskCard({ task, workflow, canWrite, selecting = false, selected = false, onToggleSelect, onOpen, onMenu }: {
  task: KanbanTask; workflow: KanbanWorkflow; canWrite: boolean;
  selecting?: boolean; selected?: boolean; onToggleSelect?: () => void;
  onOpen: () => void; onMenu: () => void;
}) {
  const { theme } = useTheme();
  const nameOf = useAgentName();
  const body = (task.body ?? '').trim();
  const blockedReason = task.status === 'blocked' ? taskBlockedReason(task) : null;
  const scheduled = task.status === 'scheduled' ? taskScheduledUntilMs(task) : null;
  const comments = task.comment_count ?? 0;
  const attachments = task.attachment_count ?? 0;
  const links = task.link_counts ? task.link_counts.parents + task.link_counts.children : 0;
  const counts: { key: string; icon: React.ComponentProps<typeof AppIcon>['name']; value: number; label: string }[] = [];
  if (comments > 0) counts.push({ key: 'comments', icon: 'message-circle', value: comments, label: `コメント ${comments}` });
  if (attachments > 0) counts.push({ key: 'attachments', icon: 'paperclip', value: attachments, label: `添付 ${attachments}` });
  if (links > 0) counts.push({ key: 'links', icon: 'link', value: links, label: `依存 ${links}` });

  let accent: React.ReactNode = null;
  if (task.status === 'running') {
    accent = (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Spinner size={12} />
        <Text style={{ fontSize: 12.5, ...fontStyle('600'), lineHeight: 18, color: theme.blue }}>実行中</Text>
      </View>
    );
  } else if (task.status === 'blocked') {
    accent = (
      <View style={{ gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <AppIcon name="circle-alert" size={13} strokeWidth={2.2} color={theme.red} />
          <Text style={{ fontSize: 12.5, ...fontStyle('600'), lineHeight: 18, color: theme.red }}>ブロック中</Text>
        </View>
        {blockedReason ? <Text numberOfLines={1} style={{ fontSize: 12, ...fontStyle('400'), lineHeight: 17, color: theme.fg2 }}>{blockedReason}</Text> : null}
      </View>
    );
  } else if (task.status === 'review') {
    accent = (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <AppIcon name="eye" size={13} strokeWidth={2.1} color={theme.magenta} />
        <Text style={{ fontSize: 12.5, ...fontStyle('600'), lineHeight: 18, color: theme.magenta }}>レビュー待ち</Text>
      </View>
    );
  } else if (task.status === 'scheduled') {
    accent = (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <AppIcon name="clock" size={13} strokeWidth={2.1} color={theme.fg2} />
        <Text style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
          {scheduled !== null ? `予定 ${formatScheduleShort(scheduled)}` : '予定'}
        </Text>
      </View>
    );
  }

  const label = [
    task.title, stageLabel(task.status, workflow),
    task.assignee ? `担当 ${nameOf(task.assignee)}` : '未割当',
    task.priority !== 0 ? `優先度 ${task.priority}` : '',
  ].filter(Boolean).join('、');

  return (
    <Card style={selecting && selected ? { backgroundColor: theme.fill2 } : undefined}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        <Tap
          accessibilityRole={selecting ? 'checkbox' : 'button'}
          accessibilityState={selecting ? { checked: selected } : undefined}
          accessibilityLabel={label}
          accessibilityHint={selecting ? 'タップで選択を切り替えます' : canWrite ? '長押しで移動先を選べます' : undefined}
          onPress={selecting ? onToggleSelect : onOpen}
          onLongPress={!selecting && canWrite ? () => { hapticSelection(); onMenu(); } : undefined}
          delayLongPress={350}
          style={{ flex: 1, padding: 12, paddingRight: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
            {selecting ? (
              <View style={{ width: 22, height: 22, borderRadius: 11, marginTop: 0, borderWidth: selected ? 0 : 1.5,
                borderColor: theme.fg2, backgroundColor: selected ? theme.inv : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                {selected ? <AppIcon name="check" size={13} strokeWidth={2.8} color={theme.invfg} /> : null}
              </View>
            ) : null}
            <View style={{ flex: 1, minWidth: 0, gap: 7 }}>
              <Text numberOfLines={2} style={{ fontSize: 15, ...fontStyle('600'), lineHeight: 21, color: theme.fg }}>{task.title}</Text>
              {body ? <Text numberOfLines={2} style={{ fontSize: 12.5, ...fontStyle('400'), lineHeight: 18, color: theme.fg2 }}>{body}</Text> : null}
              {accent}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                {task.assignee ? <PersonLabel name={task.assignee} size={18} style={{ flexShrink: 1, maxWidth: '100%' }} /> : (
                  <Text style={{ fontSize: 12.5, ...fontStyle('400'), lineHeight: 18, color: theme.fg2 }}>未割当</Text>
                )}
                <View style={{ flex: 1, minWidth: 4 }} />
                {task.priority !== 0 ? (
                  <View style={{ height: 22, paddingHorizontal: 7, borderRadius: 11, backgroundColor: theme.warnbg, flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    {task.priority > 0 ? <AppIcon name="arrow-up" size={12} strokeWidth={2.4} color={theme.warnfg} /> : null}
                    <Text style={{ ...TABULAR_NUMS, ...fontStyle('600'), fontSize: 12, lineHeight: 16, color: theme.warnfg }}>{task.priority}</Text>
                  </View>
                ) : null}
                {counts.map((c) => (
                  <View key={c.key} accessible accessibilityLabel={c.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    <AppIcon name={c.icon} size={13} strokeWidth={2} color={theme.fg2} />
                    <Text style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 11.5, lineHeight: 16, color: theme.fg2 }}>{c.value}</Text>
                  </View>
                ))}
                <Text style={{ ...fontStyle('400', true), fontSize: 11.5, lineHeight: 16, color: theme.fg2 }}>{shortTaskId(task.id)}</Text>
              </View>
            </View>
          </View>
        </Tap>
        {canWrite && !selecting ? (
          <Tap accessibilityLabel={`${task.title}のメニュー`} onPress={() => { hapticSelection(); onMenu(); }}
            style={{ width: 44, height: 44, marginTop: 0, marginRight: -4, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name="ellipsis" size={18} strokeWidth={2.2} color={theme.fg2} />
          </Tap>
        ) : null}
      </View>
    </Card>
  );
}
