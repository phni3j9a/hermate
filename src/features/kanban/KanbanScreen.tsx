// The Kanban board (Issue #233): grouped four-column view following
// design/mock/js/board.js — board name pill (opens board management), search dot,
// + (NewTask route) and … menu (bottom sheet titled by board name), large tabular
// tabs synced with horizontal column paging, removable filter chips, selection
// strip + bottom cancel/action bar (bulk menu as a bottom sheet titled by count),
// paper cards with stage/reason/description/beads/meta/peeking faces, and
// long-press drag with a following ghost and four-column drop band. All writes
// stay gated by the read-only test guard.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, BottomSheet, ConfirmDialog, EmptyState, HeaderBack, HeaderCircleButton, PrimaryButton,
  ScreenHeader, Spinner, Tap, hapticSelection, useDockFoot, useDockPad, useHeaderPad, type IconName,
} from '../../components';
import type { KanbanBulkTaskPatch } from '../../hermes/kanban/kanban-api';
import type { KanbanBulkResult, KanbanTask } from '../../hermes/kanban/types';
import { useTabReplacement } from '../../navigation/tab-replacement';
import type { MainTabScreenProps, RootScreenProps } from '../../navigation/types';
import { fontStyle, readableInk, TABULAR_NUMS, useTheme } from '../../theme';
import { Notice } from '../connectors/parts';
import { FeatureUnavailable } from '../FeatureUnavailable';
import { useToast } from '../bots/Toast';
import { BulkActionSheet, type KanbanBulkSheetMode } from './BulkActionSheet';
import { BulkResultSheet } from './BulkResultSheet';
import { FilterSheet } from './FilterSheet';
import { StageMoveSheet } from './StageMoveSheet';
import {
  UNASSIGNED_FILTER, conflictText, defaultCreateStage, describeKanbanFailure, filterKanbanTasks,
  hasActiveFilters, stageMovePatch,
} from './kanban-logic';
import {
  activeWorkersSummary, dispatchResultMessage, heartbeatInfo,
} from './kanban-phase3-logic';
import {
  boardColor, bulkNeedsCompletionNote, bulkOpIsCurrent, bulkStatusPatch, bulkSuccessMessage,
  bulkUncertainFailureText, columnSelection, commonPriority, isUncertainBulkFailure,
  pruneSelection, recheckBulkDeleteTargets, sameSelection, selectionAfterBulk,
  setColumnSelection, summarizeBulkResult, toggleSelectedId,
  type KanbanBulkAction, type KanbanBulkSummary,
} from './kanban-phase4-logic';
import {
  BOARD_COLUMNS, boardColumnForStage, boardColumnTasks, boardDropPlan, boardMoveResultMessage, buildBoardColumns, type BoardDropPlan,
} from './kanban-board-logic';
import { KanbanBoard, type BoardChip } from './KanbanBoard';
import { KanbanLoading, PaperRow, useAgentName } from './parts';
import { useKanban } from './use-kanban';

type Props = RootScreenProps<'Kanban'> | MainTabScreenProps<'BoardTab'>;

export function KanbanScreen({ navigation, route }: Props) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(62);
  const dockPad = useDockPad('dockt');
  const barBottom = useDockFoot();
  const nameOf = useAgentName();
  const toast = useToast('tab');
  const pushed = route.name === 'Kanban';
  const params = pushed ? (route as RootScreenProps<'Kanban'>['route']).params : undefined;
  const kanban = useKanban({ profile: params?.profile, assignee: params?.assignee });
  const {
    boardSlug, boardMeta, workflow, board, activeWorkers, assignees, profiles, filters,
    state, error, refreshing, readOnly, connected, conflict, notice, supported,
  } = kanban;
  const kanbanSupported = supported !== false;
  const canWrite = connected && !readOnly;
  // Manual dispatch / diagnostics need the resolved board slug so the request
  // carries the intended `?board=` query instead of falling back to the server's
  // active board before the selection is known.
  const boardReady = !!board && !!boardSlug.trim() && state === 'ready';

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [filterOpen, setFilterOpen] = useState(false);
  const [moveSheet, setMoveSheet] = useState<{ id: string; targets?: string[]; initialTarget?: string } | null>(null);
  const movingRef = useRef(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkSheet, setBulkSheet] = useState<{ mode: KanbanBulkSheetMode } | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<KanbanBulkSummary | null>(null);
  const [bulkDelete, setBulkDelete] = useState<{ boardSlug: string; ids: string[] } | null>(null);
  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);
  const [boardMenuOpen, setBoardMenuOpen] = useState(false);
  const bulkBusyRef = useRef(false);
  const bulkGenRef = useRef(0);
  const bulkBoardRef = useRef(boardSlug);
  bulkBoardRef.current = boardSlug;
  const dispatchingRef = useRef(false);

  // Effective board slug changed (switch or vanished-board fallback): close
  // sheets and reset search / column paging so nothing stale is acted on.
  const slugRef = useRef(boardSlug);
  useEffect(() => {
    if (slugRef.current === boardSlug) return;
    slugRef.current = boardSlug;
    setQuery('');
    setActiveIndex(0);
    setMoveSheet(null);
    setFilterOpen(false);
    setSelectMode(false);
    setSelectedIds(new Set());
    setBulkSheet(null);
    setBulkError(null);
    setBulkResult(null);
    setBulkDelete(null);
    setBulkMenuOpen(false);
    setBoardMenuOpen(false);
    bulkGenRef.current += 1;
  }, [boardSlug]);

  const allTasks = useMemo(() => board?.columns.flatMap((c) => c.tasks) ?? [], [board]);
  const filtersActive = hasActiveFilters(filters) || query.trim().length > 0;
  const visibleTasks = useMemo(
    () => filterKanbanTasks(allTasks, { query, assignee: filters.assignee, tenant: filters.tenant, includeArchived: filters.includeArchived }),
    [allTasks, query, filters.assignee, filters.tenant, filters.includeArchived],
  );
  const boardColumns = useMemo(
    () => buildBoardColumns(visibleTasks, workflow, { filtered: filtersActive }),
    [visibleTasks, workflow, filtersActive],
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
  const activeColumn = boardColumns[Math.min(activeIndex, Math.max(0, boardColumns.length - 1))] ?? null;
  const activeColumnTasks = useMemo(() => boardColumnTasks(activeColumn), [activeColumn]);
  const activeColumnSelection = useMemo(
    () => columnSelection(activeColumnTasks, selectedIds),
    [activeColumnTasks, selectedIds],
  );
  const staleTaskIds = useMemo(() => {
    const now = Date.now();
    const set = new Set<string>();
    for (const worker of activeWorkers) {
      if (heartbeatInfo(worker.last_heartbeat_at, now).stale) set.add(worker.task_id);
    }
    return set;
  }, [activeWorkers]);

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
    setBulkMenuOpen(false);
    bulkGenRef.current += 1;
  }, [canWrite, selectMode]);

  useEffect(() => {
    if (activeIndex > 0 && activeIndex >= boardColumns.length) setActiveIndex(Math.max(0, boardColumns.length - 1));
  }, [activeIndex, boardColumns.length]);

  // Leaving the screen clears the transient selection mode + board dialogs.
  useFocusEffect(useCallback(() => () => {
    bulkGenRef.current += 1;
    setSelectMode(false);
    setSelectedIds(new Set());
    setBulkSheet(null);
    setBulkError(null);
    setBulkDelete(null);
    setBulkResult(null);
    setBulkMenuOpen(false);
    setBoardMenuOpen(false);
  }, []));

  const rootNav = navigation as RootScreenProps<'Kanban'>['navigation'];
  const pageParams = () => ({
    board: boardSlug,
    ...(params?.profile ? { profile: params.profile } : {}),
    ...(params?.assignee ? { assignee: params.assignee } : {}),
  });
  const openNew = () => {
    rootNav.navigate('NewTask', { ...pageParams(), initialStage: defaultCreateStage(workflow) });
  };
  const openBoardPage = (name: 'BoardManagement' | 'Stats' | 'BoardDiagnostics' | 'Orchestration') => {
    setBoardMenuOpen(false);
    const next = pageParams();
    if (name === 'BoardManagement') rootNav.navigate('BoardManagement', next);
    else if (name === 'Stats') rootNav.navigate('Stats', next);
    else if (name === 'BoardDiagnostics') rootNav.navigate('BoardDiagnostics', next);
    else rootNav.navigate('Orchestration', next);
  };
  const openMove = useCallback((task: KanbanTask) => setMoveSheet({ id: task.id }), []);
  const moveCurrent = moveSheet ? allTasks.find((t) => t.id === moveSheet.id) ?? null : null;
  useEffect(() => {
    if (moveSheet && (!canWrite || !moveCurrent)) setMoveSheet(null);
  }, [moveSheet, moveCurrent, canWrite]);

  // Removable active-filter chips (mock labels: 「query」 / assignee / tenant / アーカイブも).
  const chips: BoardChip[] = [];
  if (query.trim()) {
    chips.push({ key: 'query', label: `「${query.trim()}」`, remove: () => setQuery('') });
  }
  if (filters.assignee) {
    chips.push({
      key: 'assignee',
      label: filters.assignee === UNASSIGNED_FILTER ? '未割当' : nameOf(filters.assignee),
      remove: () => kanban.setFilters({ assignee: '' }),
    });
  }
  if (filters.tenant) chips.push({ key: 'tenant', label: filters.tenant, remove: () => kanban.setFilters({ tenant: '' }) });
  if (filters.includeArchived) chips.push({ key: 'archived', label: 'アーカイブも', remove: () => kanban.setFilters({ includeArchived: false }) });

  const inTabBar = route.name === 'BoardTab';
  // The selection bar also exists on an empty board, where KanbanBoard is not mounted.
  const showSelectionBar = canWrite && selectMode && !!board;
  useTabReplacement(showSelectionBar);
  const selectionBarHeight = 68;
  const bottomPad = showSelectionBar
    ? barBottom + selectionBarHeight + 16
    : inTabBar ? dockPad + 24 : insets.bottom + 32;
  const boardName = boardMeta?.name || boardSlug || 'Kanban';
  const boardGlyph = boardMeta?.icon?.trim() || '';
  const boardDot = boardColor(boardMeta?.color, theme);

  const closeBoardMenu = () => setBoardMenuOpen(false);
  const closeBulkMenu = () => setBulkMenuOpen(false);
  const openMenu = () => setBoardMenuOpen(true);

  const leftButton = pushed ? <HeaderBack onPress={() => navigation.goBack()} /> : undefined;

  const openTaskById = (taskId: string) => {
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
    if (movingRef.current) throw new Error('タスクを移動中です。');
    if (!canWrite || !boardReady || kanban.api.board() !== boardSlug) throw new Error('ボードを確認してください。');
    movingRef.current = true;
    try {
      const updated = await kanban.patchTask(task.id, stageMovePatch(move));
      if (kanban.api.board() !== boardSlug) return;
      const actual = updated.status || move.status;
      const pile = boardColumnForStage(actual, workflow);
      setActiveIndex(BOARD_COLUMNS.findIndex((column) => column.id === pile));
      toast.show(boardMoveResultMessage(workflow, move.status, actual));
    } finally {
      movingRef.current = false;
    }
  };

  const handleDropTask = (task: KanbanTask, plan: BoardDropPlan): boolean => {
    // A live refresh may change the workflow or the card between lift and drop.
    const current = visibleTasks.find((t) => t.id === task.id);
    const latest = boardDropPlan(current, plan.column, workflow);
    if (!canWrite || !current || current.status !== task.status || !latest.enabled
      || latest.targets.length !== plan.targets.length || latest.targets.some((target) => !plan.targets.includes(target))) {
      toast.show('タスクの状態が変わりました。移動先を選び直してください。');
      return false;
    }
    if (latest.immediateTarget) {
      void handleMove(current, { status: latest.immediateTarget })
        .catch((e) => toast.show(describeKanbanFailure(e, workflow)));
    } else {
      setMoveSheet({ id: task.id, targets: latest.targets, initialTarget: latest.inputTarget ?? undefined });
    }
    return true;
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
    setBulkMenuOpen(false);
  };
  const toggleSelectMode = () => {
    setBoardMenuOpen(false);
    setBulkMenuOpen(false);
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
    if (bulkResult) setBulkResult(null);
    setSelectedIds((prev) => toggleSelectedId(prev, id));
  };
  const toggleActiveColumnSelection = () => {
    if (!activeColumnTasks.length) return;
    hapticSelection();
    setSelectedIds((prev) => {
      const stateNow = columnSelection(activeColumnTasks, prev);
      return setColumnSelection(prev, activeColumnTasks.map((task) => task.id), !stateNow.allSelected);
    });
  };
  const openBulkMenu = () => {
    if (!selectedVisibleIds.length || bulkBusyRef.current) return;
    setBulkMenuOpen(true);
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
    setBulkMenuOpen(false);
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

  // Any sheet or dialog covers the board: unregister the shared world scene so a
  // Mate can never show through the overlay (mock sheets are opaque).
  const boardWorldHidden = filterOpen || !!moveSheet || !!bulkSheet || !!bulkResult || !!bulkDelete
    || boardMenuOpen || bulkMenuOpen;

  const workersSummary = activeWorkersSummary(activeWorkers);
  const hasNotices = activeWorkers.length > 0 || !!conflict || !!(error && state === 'ready') || !!notice || (readOnly && connected);
  const boardNotices = hasNotices ? (
    <>
      {activeWorkers.length > 0 ? (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View accessible
            accessibilityLabel={workersSummary.staleCount > 0
              ? `${workersSummary.label}。心拍が遅れているワーカーがいます`
              : `${workersSummary.label}件のワーカーが稼働中`}
            style={{
              height: 32, paddingLeft: 10, paddingRight: 12, borderRadius: 16,
              backgroundColor: workersSummary.staleCount > 0 ? theme.warnbg : theme.fill,
              flexDirection: 'row', alignItems: 'center', gap: 6,
            }}>
            {workersSummary.staleCount > 0
              ? <AppIcon name="triangle-alert" size={14} strokeWidth={2.2} color={theme.warnfg} />
              : <Spinner size={12} />}
            <Text style={{ ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 12.5, lineHeight: 18, color: workersSummary.staleCount > 0 ? theme.warnfg : theme.fg }}>
              {workersSummary.label}
            </Text>
          </View>
        </View>
      ) : null}
      {conflict ? <Notice tone="error" text={conflictText(conflict.conflict, workflow)} action="閉じる" onAction={kanban.clearConflict} /> : null}
      {error && state === 'ready' ? <Notice tone="error" text={error.message || 'ボードを再読み込みできませんでした'} action="再試行" onAction={() => void kanban.reload()} /> : null}
      {notice ? <Notice tone="info" text={notice} action="閉じる" onAction={kanban.clearNotice} /> : null}
      {readOnly && connected ? <Notice tone="info" text="テストモード中は Kanban を変更できません。閲覧のみできます。" /> : null}
    </>
  ) : null;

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
  } else if (allTasks.length === 0 && !filtersActive) {
    body = (
      <View style={{ flex: 1 }}>
        {hasNotices ? (
          <View style={{ paddingTop: top, paddingHorizontal: 16, gap: 8 }}>{boardNotices}</View>
        ) : null}
        <EmptyState icon="clipboard-list" title="このボードにタスクはありません"
          body="タスクを作成すると、ここに表示されます。"
          style={{ flex: 1, paddingHorizontal: 24, paddingBottom: 40, paddingTop: hasNotices ? 12 : top + 24 }}>
          {canWrite && !selectMode ? (
            <PrimaryButton label="タスクを作成" icon="plus" onPress={() => openNew()} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
          ) : null}
        </EmptyState>
      </View>
    );
  } else {
    body = (
      <KanbanBoard
        key={boardSlug}
        columns={boardColumns}
        workflow={workflow}
        topPad={top}
        bottomPad={bottomPad}
        bottomOffset={barBottom}
        activeIndex={activeIndex}
        onActiveIndexChange={setActiveIndex}
        canWrite={canWrite}
        selecting={selectMode}
        selectedIds={selectedIds}
        selectedCount={selectedVisibleIds.length}
        columnAllSelected={activeColumnSelection.allSelected}
        onToggleColumnSelect={toggleActiveColumnSelection}
        chips={chips}
        notices={boardNotices}
        refreshing={refreshing}
        onRefresh={() => void kanban.refresh()}
        onOpenTask={openTask}
        onOpenMove={openMove}
        onToggleSelect={toggleTaskSelected}
        onDropTask={handleDropTask}
        onRefuseDrop={(message) => toast.show(message)}
        staleTaskIds={staleTaskIds}
        worldHidden={boardWorldHidden}
      />
    );
  }

  const activeFilterDot = chips.length > 0;

  const boardMenuItems: { key: string; icon: IconName; label: string; onPress: () => void }[] = [];
  if (canWrite && boardReady) {
    boardMenuItems.push({
      key: 'select', icon: 'check-check', label: selectMode ? '複数選択を終了' : '選択して一括操作',
      onPress: toggleSelectMode,
    });
    boardMenuItems.push({
      key: 'dispatch', icon: 'zap', label: '今すぐ割り当て',
      onPress: () => { closeBoardMenu(); void runDispatch(); },
    });
  }
  if (boardReady) {
    boardMenuItems.push({ key: 'stats', icon: 'activity', label: 'ボードの統計', onPress: () => openBoardPage('Stats') });
    boardMenuItems.push({ key: 'diagnostics', icon: 'shield-check', label: 'ボード診断', onPress: () => openBoardPage('BoardDiagnostics') });
    boardMenuItems.push({ key: 'orchestration', icon: 'settings', label: 'オーケストレーション設定', onPress: () => openBoardPage('Orchestration') });
  }
  boardMenuItems.push({ key: 'manage', icon: 'layout-grid-circles', label: 'ボードを管理', onPress: () => openBoardPage('BoardManagement') });
  boardMenuItems.push({ key: 'reload', icon: 'refresh-cw', label: '再読み込み', onPress: () => { closeBoardMenu(); void kanban.reload(); } });

  if (!kanbanSupported) {
    return <FeatureUnavailable feature="kanban" onBack={pushed ? () => navigation.goBack() : undefined} />;
  }

  // Transparent route root: the shared full-window Skia host draws behind the navigation stack (#249).
  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      <View style={{ flex: 1 }}>{body}</View>

      {showSelectionBar ? (
        <View style={{
          position: 'absolute', left: 12, right: 12, bottom: barBottom, height: selectionBarHeight, borderRadius: 34,
          backgroundColor: theme.inv, boxShadow: theme.elev2, padding: 6, flexDirection: 'row',
          gap: 6, alignItems: 'center', zIndex: 5,
        }}>
          <Tap accessibilityRole="button" accessibilityLabel="複数選択をキャンセル" disabled={bulkBusy}
            onPress={exitSelectMode}
            style={{
              height: 56, paddingHorizontal: 20, borderRadius: 28, backgroundColor: theme.dockActive,
              alignItems: 'center', justifyContent: 'center', opacity: bulkBusy ? 0.5 : 1,
            }}>
            <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.invfg }}>キャンセル</Text>
          </Tap>
          <View style={{ flex: 1 }}>
            <Tap
              accessibilityRole="button"
              accessibilityLabel={selectedVisibleIds.length ? `${selectedVisibleIds.length}件を操作する` : 'タスクを選択してください'}
              accessibilityState={{ disabled: !selectedVisibleIds.length || bulkBusy }}
              disabled={!selectedVisibleIds.length || bulkBusy}
              onPress={openBulkMenu}
              style={{
                height: 56, borderRadius: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
                opacity: !selectedVisibleIds.length || bulkBusy ? 0.5 : 1,
              }}
            >
              {bulkBusy ? <Spinner size={16} color={theme.invfg} /> : null}
              <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.invfg }}>
                {selectedVisibleIds.length ? `${selectedVisibleIds.length}件を操作する` : 'タスクを選択してください'}
              </Text>
            </Tap>
          </View>
        </View>
      ) : null}

      <ScreenHeader
        left={leftButton ?? <View />}
        center={
          <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-start', marginHorizontal: 4 }}>
            <Tap accessibilityLabel={`ボード: ${boardName}、タップで管理`}
              onPress={() => openBoardPage('BoardManagement')}
              style={{
                height: 44, maxWidth: '100%', paddingLeft: 8, paddingRight: 8, borderRadius: 22,
                backgroundColor: theme.surface, boxShadow: theme.elevSoft,
                flexDirection: 'row', alignItems: 'center', gap: 6,
              }}>
              {boardGlyph ? (
                <View style={{
                  width: 24, height: 24, borderRadius: 9,
                  backgroundColor: boardDot ?? theme.fill, alignItems: 'center', justifyContent: 'center',
                }}>
                  <Text style={{
                    fontSize: 13, lineHeight: 16, ...fontStyle('700'),
                    color: boardDot ? readableInk(boardDot) : theme.fg,
                  }}>
                    {boardGlyph}
                  </Text>
                </View>
              ) : (
                <View style={{ width: 12, height: 12, borderRadius: 4, backgroundColor: boardDot ?? theme.fg2 }} />
              )}
              <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>
                {boardName}
              </Text>
              <AppIcon name="chevron-down" size={17} strokeWidth={2.4} color={theme.fg2} />
            </Tap>
          </View>
        }
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
            <View>
              <HeaderCircleButton icon="search" label={activeFilterDot ? '検索と絞り込み、適用中' : '検索と絞り込み'}
                accessibilityState={{ expanded: filterOpen }} onPress={() => setFilterOpen(true)} />
              {activeFilterDot ? (
                <View pointerEvents="none" style={{
                  position: 'absolute', top: 4, right: 4, width: 10, height: 10, borderRadius: 5,
                  backgroundColor: theme.fg, boxShadow: `0 0 0 2px ${theme.surface}`,
                }} />
              ) : null}
            </View>
            {canWrite && boardReady && !selectMode ? (
              <HeaderCircleButton icon="plus" variant="inv" label="タスクを作成" onPress={() => openNew()} />
            ) : null}
            <HeaderCircleButton icon="ellipsis" label="メニュー" accessibilityState={{ expanded: boardMenuOpen }} onPress={openMenu} />
          </View>
        }
      />

      <BottomSheet visible={boardMenuOpen} onClose={closeBoardMenu} title={boardName}>
        <ScrollView style={{ marginTop: 8 }} showsVerticalScrollIndicator={false}>
          {boardMenuItems.map((item, index) => (
            <PaperRow key={item.key} first={index === 0} title={item.label} icon={item.icon}
              chevron={false} onPress={item.onPress} />
          ))}
        </ScrollView>
      </BottomSheet>

      <BottomSheet visible={bulkMenuOpen} onClose={closeBulkMenu}
        title={selectedVisibleIds.length ? `${selectedVisibleIds.length}件を操作する` : '一括操作'}>
        <ScrollView style={{ marginTop: 8 }} showsVerticalScrollIndicator={false}>
          <PaperRow first title="ステータスを移動" icon="arrow-left-right" chevron={false}
            onPress={() => { closeBulkMenu(); setBulkError(null); setBulkSheet({ mode: 'status' }); }} />
          <PaperRow title="担当を変更" icon="user-round" chevron={false}
            onPress={() => { closeBulkMenu(); setBulkError(null); setBulkSheet({ mode: 'assignee' }); }} />
          <PaperRow title="優先度を変更" icon="arrow-up" chevron={false}
            onPress={() => { closeBulkMenu(); setBulkError(null); setBulkSheet({ mode: 'priority' }); }} />
          <PaperRow title="アーカイブ" icon="archive" chevron={false}
            onPress={() => { closeBulkMenu(); void runBulk('archive', { archive: true }); }} />
          <PaperRow title="削除" icon="trash-2" danger chevron={false}
            onPress={() => {
              closeBulkMenu();
              if (selectedVisibleIds.length) setBulkDelete({ boardSlug, ids: [...selectedVisibleIds] });
            }} />
        </ScrollView>
      </BottomSheet>

      <FilterSheet visible={filterOpen} onClose={() => setFilterOpen(false)} filters={filters}
        assignees={assignees} profiles={profiles} tenants={board?.tenants ?? []}
        query={query} onChangeQuery={setQuery} matchCount={visibleTasks.length}
        onChange={kanban.setFilters}
        onClear={() => { setQuery(''); kanban.clearFilters(); }} />

      <StageMoveSheet visible={!!moveSheet && canWrite} task={moveCurrent} workflow={workflow}
        targets={moveSheet?.targets} initialTarget={moveSheet?.initialTarget}
        onClose={() => setMoveSheet(null)} onMove={handleMove} />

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
