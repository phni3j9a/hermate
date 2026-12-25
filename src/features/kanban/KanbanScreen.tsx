// The Kanban board (Issue #233): grouped four-column view following
// design/mock/js/board.js — board switcher pill / search dot / + / … menu, large
// tabular tabs synced with horizontal column paging, removable filter chips,
// refreshed search+filter sheet, selection strip + bottom cancel/action bar,
// paper cards with stage/reason/description/beads/meta/peeking faces, and
// long-press drag with a following ghost and four-column drop band. All writes
// stay gated by the read-only test guard; existing sheets and flows are kept.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, ConfirmDialog, EmptyState, FloatingPopover, HeaderBack, HeaderCircleButton, PressableRow,
  PrimaryButton, ScreenHeader, Spinner, Tap, hapticSelection, useDockFoot, useDockPad, useHeaderPad,
} from '../../components';
import type { KanbanBulkTaskPatch } from '../../hermes/kanban/kanban-api';
import type { KanbanBoardMeta, KanbanBulkResult, KanbanTask } from '../../hermes/kanban/types';
import { BACK_TO_HUB, useTabReplacement } from '../../navigation/hub-mode';
import type { HubStackScreenProps, MainTabScreenProps, RootScreenProps } from '../../navigation/types';
import { fontStyle, readableInk, TABULAR_NUMS, useTheme } from '../../theme';
import { Notice } from '../connectors/parts';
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
  UNASSIGNED_FILTER, conflictText, defaultCreateStage, describeKanbanFailure, filterKanbanTasks,
  hasActiveFilters, stageMovePatch,
} from './kanban-logic';
import {
  activeWorkersSummary, dispatchResultMessage, heartbeatInfo,
} from './kanban-phase3-logic';
import {
  boardColor, boardTaskCount, bulkNeedsCompletionNote, bulkOpIsCurrent, bulkStatusPatch, bulkSuccessMessage,
  bulkUncertainFailureText, columnSelection, commonPriority, isBoardPinned, isUncertainBulkFailure,
  moveBoardOrder, orderKanbanBoards, pruneSelection, recheckBulkDeleteTargets, sameSelection, selectionAfterBulk,
  setColumnSelection, summarizeBulkResult, toggleBoardPin, toggleSelectedId,
  type KanbanBulkAction, type KanbanBulkSummary,
} from './kanban-phase4-logic';
import {
  BOARD_COLUMNS, boardColumnForStage, boardColumnTasks, boardDropPlan, boardMoveResultMessage, buildBoardColumns, type BoardDropPlan,
} from './kanban-board-logic';
import { KanbanBoard, type BoardChip } from './KanbanBoard';
import { KanbanLoading, useAgentName } from './parts';
import { TaskReassignSheet, type KanbanTaskReassignTarget } from './TaskReassignSheet';
import { useKanban } from './use-kanban';

type Props = RootScreenProps<'Kanban'> | MainTabScreenProps<'BoardTab'> | HubStackScreenProps<'HubBoard'>;
type Box = { x: number; y: number; width: number; height: number };
type MenuAnchor = { open: boolean; anchor?: Box };

export function KanbanScreen({ navigation, route }: Props) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(62);
  const dockPad = useDockPad('dockt');
  const barBottom = useDockFoot();
  const nameOf = useAgentName();
  const toast = useToast();
  const pushed = route.name === 'Kanban';
  const inHub = route.name === 'HubBoard';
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
  const [moveSheet, setMoveSheet] = useState<{ id: string; targets?: string[]; initialTarget?: string } | null>(null);
  const movingRef = useRef(false);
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
  const [bulkMenu, setBulkMenu] = useState<MenuAnchor>({ open: false });
  const bulkBusyRef = useRef(false);
  const bulkGenRef = useRef(0);
  const bulkBoardRef = useRef(boardSlug);
  bulkBoardRef.current = boardSlug;
  const dispatchingRef = useRef(false);
  const [boardMenu, setBoardMenu] = useState<MenuAnchor>({ open: false });
  const [menu, setMenu] = useState<MenuAnchor>({ open: false });
  const boardRef = useRef<React.ComponentRef<typeof View>>(null);
  const menuRef = useRef<React.ComponentRef<typeof View>>(null);
  const bulkButtonRef = useRef<React.ComponentRef<typeof View>>(null);

  // Effective board slug changed (switch or vanished-board fallback): close
  // sheets and reset search / column paging so nothing stale is acted on.
  const slugRef = useRef(boardSlug);
  useEffect(() => {
    if (slugRef.current === boardSlug) return;
    slugRef.current = boardSlug;
    setQuery('');
    setActiveIndex(0);
    setNewOpen(false);
    setMoveSheet(null);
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
    setBulkMenu({ open: false });
    bulkGenRef.current += 1;
    setBoardMenu((m) => ({ ...m, open: false }));
    setMenu((m) => ({ ...m, open: false }));
  }, [boardSlug]);

  const allTasks = useMemo(() => board?.columns.flatMap((c) => c.tasks) ?? [], [board]);
  const orderedBoards = useMemo(() => orderKanbanBoards(boards, boardPrefs), [boards, boardPrefs]);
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
    setBulkMenu({ open: false });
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
    setBulkMenu({ open: false });
    setBoardManageOpen(false);
    setBoardFormTarget(null);
    setArchiveTarget(null);
    setHardDeleteTarget(null);
    setOrchestrationOpen(false);
    setStatsOpen(false);
  }, []));

  const openNew = (stage?: string) => {
    setNewStage(stage ?? defaultCreateStage(workflow));
    setNewOpen(true);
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

  const closeBoardMenu = () => setBoardMenu((m) => ({ ...m, open: false }));
  const closeMenu = () => setMenu((m) => ({ ...m, open: false }));
  const closeBulkMenu = () => setBulkMenu((m) => ({ ...m, open: false }));
  const openBoardMenu = () => boardRef.current?.measureInWindow((x, y, w, h) => setBoardMenu({ open: true, anchor: { x, y, width: w, height: h } }));
  const openMenu = () => menuRef.current?.measureInWindow((x, y, w, h) => setMenu({ open: true, anchor: { x, y, width: w, height: h } }));

  const leftButton = inHub
    ? <HeaderBack label="管理に戻る" onPress={() => navigation.dispatch(BACK_TO_HUB)} />
    : pushed ? <HeaderBack onPress={() => navigation.goBack()} /> : undefined;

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
    setBulkMenu({ open: false });
  };
  const toggleSelectMode = () => {
    closeMenu();
    closeBulkMenu();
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
    bulkButtonRef.current?.measureInWindow((x, y, w, h) => setBulkMenu({ open: true, anchor: { x, y, width: w, height: h } }));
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
    setBulkMenu({ open: false });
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

  // Any sheet, dialog or anchored popover covers the board: unregister the shared world
  // scene so a Mate can never show through the overlay (mock sheets are opaque).
  const boardWorldHidden = filterOpen || newOpen || !!moveSheet || diagnosticsOpen || orchestrationOpen
    || statsOpen || !!reassignTarget || boardManageOpen || !!boardFormTarget || !!archiveTarget
    || !!hardDeleteTarget || !!bulkSheet || !!bulkResult || !!bulkDelete
    || boardMenu.open || menu.open || bulkMenu.open;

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
          <View ref={bulkButtonRef} collapsable={false} style={{ flex: 1 }}>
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
            <View ref={boardRef} collapsable={false} style={{ maxWidth: '100%' }}>
              <Tap accessibilityLabel={`ボード: ${boardName}、タップで切り替え`} accessibilityState={{ expanded: boardMenu.open }}
                onPress={openBoardMenu}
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
            <View ref={menuRef} collapsable={false}>
              <HeaderCircleButton icon="ellipsis" label="メニュー" accessibilityState={{ expanded: menu.open }} onPress={openMenu} />
            </View>
          </View>
        }
      />

      <FloatingPopover visible={boardMenu.open} onClose={closeBoardMenu} anchor={boardMenu.anchor} align="center" width={276} accessibilityLabel="ボードを切り替え">
        <View>
          <ScrollView style={{ maxHeight: 288 }} contentContainerStyle={{ padding: 6 }}>
            {orderedBoards.map((b) => {
              const on = b.slug === boardSlug;
              const pinned = isBoardPinned(boardPrefs, b.slug);
              const count = boardTaskCount(b);
              const dot = boardColor(b.color, theme);
              return (
                <PressableRow key={b.slug} haptic="selection" accessibilityRole="radio" accessibilityState={{ checked: on }}
                  accessibilityLabel={`${b.name}、${count} 件${pinned ? '、固定中' : ''}${on ? '、表示中' : ''}`}
                  onPress={() => { closeBoardMenu(); if (!on) kanban.setBoard(b.slug); }}
                  style={{ minHeight: 48, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      {b.icon ? (
                        <View style={{
                          width: 22, height: 22, borderRadius: 8, backgroundColor: dot ?? theme.fill,
                          alignItems: 'center', justifyContent: 'center',
                        }}>
                          <Text style={{ fontSize: 12, lineHeight: 15, ...fontStyle('700'), color: dot ? readableInk(dot) : theme.fg }}>
                            {b.icon}
                          </Text>
                        </View>
                      ) : dot ? (
                        <View style={{ width: 10, height: 10, borderRadius: 4, backgroundColor: dot }} />
                      ) : null}
                      <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, ...fontStyle(on ? '700' : '500'), lineHeight: 22, color: theme.fg }}>{b.name}</Text>
                      {pinned ? <AppIcon name="pin" size={13} strokeWidth={2.2} color={theme.fg} /> : null}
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
              <AppIcon name="layout-grid-circles" size={18} strokeWidth={2} color={theme.fg2} />
              <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>ボードを管理</Text>
              <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
            </PressableRow>
          </View>
        </View>
      </FloatingPopover>

      <FloatingPopover visible={menu.open} onClose={closeMenu} anchor={menu.anchor} align="right" width={272} accessibilityLabel="メニュー">
        <View style={{ padding: 6 }}>
          {canWrite && boardReady ? (
            <MenuRow icon="check-check" label={selectMode ? '複数選択を終了' : '選択して一括操作'} onPress={toggleSelectMode} />
          ) : null}
          {canWrite && boardReady ? (
            <MenuRow icon="zap" label="今すぐ割り当て" onPress={() => { closeMenu(); void runDispatch(); }} />
          ) : null}
          {boardReady ? (
            <MenuRow icon="activity" label="ボードの統計" onPress={() => { closeMenu(); setStatsOpen(true); }} />
          ) : null}
          {boardReady ? (
            <MenuRow icon="shield-check" label="ボード診断" onPress={() => { closeMenu(); setDiagnosticsOpen(true); }} />
          ) : null}
          {boardReady ? (
            <MenuRow icon="settings" label="割り当てルール"
              onPress={() => { closeMenu(); setOrchestrationOpen(true); }} />
          ) : null}
          <MenuRow icon="layout-grid-circles" label="ボードを管理" onPress={() => { closeMenu(); setBoardManageOpen(true); }} />
          <View style={{ height: 1, marginHorizontal: 12, marginVertical: 4, backgroundColor: theme.line }} />
          <MenuRow icon="refresh-cw" label="再読み込み" onPress={() => { closeMenu(); void kanban.reload(); }} />
        </View>
      </FloatingPopover>

      <FloatingPopover visible={bulkMenu.open} onClose={closeBulkMenu} anchor={bulkMenu.anchor} align="right" width={264} accessibilityLabel="一括操作">
        <View style={{ padding: 6 }}>
          <MenuRow icon="arrow-left-right" label="ステータスを移動"
            onPress={() => { closeBulkMenu(); setBulkError(null); setBulkSheet({ mode: 'status' }); }} />
          <MenuRow icon="user-round" label="担当を変更"
            onPress={() => { closeBulkMenu(); setBulkError(null); setBulkSheet({ mode: 'assignee' }); }} />
          <MenuRow icon="arrow-up" label="優先度を変更"
            onPress={() => { closeBulkMenu(); setBulkError(null); setBulkSheet({ mode: 'priority' }); }} />
          <MenuRow icon="archive" label="アーカイブ"
            onPress={() => { closeBulkMenu(); void runBulk('archive', { archive: true }); }} />
          <MenuRow icon="trash-2" label="削除" danger
            onPress={() => {
              closeBulkMenu();
              if (selectedVisibleIds.length) setBulkDelete({ boardSlug, ids: [...selectedVisibleIds] });
            }} />
        </View>
      </FloatingPopover>

      <FilterSheet visible={filterOpen} onClose={() => setFilterOpen(false)} filters={filters}
        assignees={assignees} profiles={profiles} tenants={board?.tenants ?? []}
        query={query} onChangeQuery={setQuery} matchCount={visibleTasks.length}
        onChange={kanban.setFilters}
        onClear={() => { setQuery(''); kanban.clearFilters(); }} />

      <NewTaskSheet visible={newOpen} onClose={() => setNewOpen(false)} initialStage={newStage}
        workflow={workflow} boardMeta={boardMeta} boardTasks={allTasks} profiles={profiles} assignees={assignees}
        orchestration={kanban.orchestration}
        modelOptions={modelOptions} modelOptionsLoading={modelOptionsLoading} modelOptionsError={modelOptionsError}
        onLoadModelOptions={() => { void kanban.loadModelOptions(); }}
        onCreate={kanban.createTask} onRetry={kanban.retryCreate}
        readOnly={readOnly}
        onEstimate={(title, body) => kanban.api.estimateNewTask(title, body)} />

      <StageMoveSheet visible={!!moveSheet && canWrite} task={moveCurrent} workflow={workflow}
        targets={moveSheet?.targets} initialTarget={moveSheet?.initialTarget}
        onClose={() => setMoveSheet(null)} onMove={handleMove} />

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
        onEdit={(boardMetaTarget) => { setBoardManageOpen(false); setBoardFormTarget({ mode: 'edit', board: boardMetaTarget }); }}
        onArchive={(boardMetaTarget) => { setBoardManageOpen(false); setArchiveTarget(boardMetaTarget); }}
        onHardDelete={(boardMetaTarget) => { setBoardManageOpen(false); setHardDeleteTarget(boardMetaTarget); }} />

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

function MenuRow({ icon, label, onPress, danger = false }: {
  icon: React.ComponentProps<typeof AppIcon>['name']; label: string; onPress: () => void; danger?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <PressableRow onPress={onPress} accessibilityLabel={label}
      style={{ minHeight: 48, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <AppIcon name={icon} size={20} strokeWidth={2} color={danger ? theme.red : theme.fg2} />
      <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: danger ? theme.red : theme.fg }}>{label}</Text>
    </PressableRow>
  );
}
