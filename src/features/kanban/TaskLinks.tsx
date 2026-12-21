// Parent / child dependencies on the task detail: tappable rows that push the
// linked task's detail, add sheets listing same-board candidates through
// `filterLinkCandidates` (self, existing, running child and cycle-forming cards
// excluded), unlink confirmation and Japanese link-error messages that refetch
// the task. Writes are hidden while the connection is read-only.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, BottomSheet, Card, ConfirmDialog, PillButton, PressableRow, Separator, Spinner, Tap,
} from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanTask, KanbanTaskDetail, KanbanWorkflow } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { Note, Notice, SearchField } from '../connectors/parts';
import {
  describeKanbanFailure, filterLinkCandidates, kanbanLinkSections, linkEdgesFromDetails, shortTaskId,
  type KanbanLinkedTaskRow, type KanbanTaskLinkEdge,
} from './kanban-logic';
import { SectionTitle, StageChip } from './parts';

type LinkDirection = 'parent' | 'child';

export interface TaskLinksProps {
  task: KanbanTask;
  detail: KanbanTaskDetail;
  workflow: KanbanWorkflow;
  readOnly: boolean;
  api: KanbanApi;
  onOpenTask: (taskId: string) => void;
  onChanged: () => Promise<void>;
  onWriteError: (error: unknown) => unknown;
  onToast: (message: string) => void;
}

export function TaskLinks({
  task, detail, workflow, readOnly, api, onOpenTask, onChanged, onWriteError, onToast,
}: TaskLinksProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const canWrite = !readOnly;
  const sections = useMemo(() => kanbanLinkSections(detail), [detail]);

  const [sheet, setSheet] = useState<LinkDirection | null>(null);
  const [query, setQuery] = useState('');
  const [boardTasks, setBoardTasks] = useState<KanbanTask[]>([]);
  const [edges, setEdges] = useState<KanbanTaskLinkEdge[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [unlinkAsk, setUnlinkAsk] = useState<{ row: KanbanLinkedTaskRow; direction: LinkDirection } | null>(null);
  const [removing, setRemoving] = useState(false);
  const taskRef = useRef(task);
  const detailRef = useRef(detail);
  taskRef.current = task;
  detailRef.current = detail;

  useEffect(() => {
    setSheet(null);
    setUnlinkAsk(null);
    setLinkError(null);
    setSheetError(null);
    setAddingId(null);
    setRemoving(false);
  }, [task.id]);

  // Read-only can flip while a sheet is open (the server refused a write).
  useEffect(() => {
    if (!canWrite) {
      setSheet(null);
      setUnlinkAsk(null);
    }
  }, [canWrite]);

  // Load same-board tasks plus the edge graph (only tasks with links need a
  // detail fetch) when the picker opens, so cycle-forming candidates are hidden.
  useEffect(() => {
    if (!sheet) return;
    let cancelled = false;
    setQuery('');
    setLoading(true);
    setLoadError(null);
    setSheetError(null);
    setAddingId(null);
    setBoardTasks([]);
    setEdges([]);
    void (async () => {
      try {
        const board = await api.fetchBoard();
        if (cancelled) return;
        const tasks = board.columns.flatMap((column) => column.tasks);
        const selfId = taskRef.current.id;
        const linkedIds = tasks
          .filter((t) => t.id !== selfId && ((t.link_counts?.parents ?? 0) + (t.link_counts?.children ?? 0)) > 0)
          .map((t) => t.id);
        const results = await Promise.allSettled(linkedIds.map((id) => api.fetchTask(id)));
        if (cancelled) return;
        const collected: Pick<KanbanTaskDetail, 'task' | 'links'>[] = [detailRef.current];
        for (const result of results) {
          if (result.status === 'fulfilled') collected.push(result.value);
        }
        setBoardTasks(tasks);
        setEdges(linkEdgesFromDetails(collected));
        setLoading(false);
      } catch (e) {
        if (cancelled) return;
        setLoadError(describeKanbanFailure(e));
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [sheet, reloadTick, api, task.id]);

  const candidates = useMemo(() => {
    if (!sheet) return [];
    return filterLinkCandidates(boardTasks, {
      selfId: task.id,
      direction: sheet,
      edges,
      existingIds: sheet === 'parent'
        ? sections.parents.map((row) => row.id)
        : sections.children.map((row) => row.id),
      selfStatus: task.status,
      query,
    });
  }, [sheet, boardTasks, edges, sections, task.id, task.status, query]);

  const closeSheet = () => {
    if (addingId) return;
    setSheet(null);
    setSheetError(null);
  };

  const addCandidate = async (candidate: KanbanTask) => {
    if (!sheet || addingId || !canWrite) return;
    setAddingId(candidate.id);
    setSheetError(null);
    setLinkError(null);
    try {
      const result = sheet === 'parent'
        ? await api.addLink(candidate.id, task.id)
        : await api.addLink(task.id, candidate.id);
      onToast(result.gated
        ? '依存関係を追加しました（子タスクは Todo に戻りました）'
        : '依存関係を追加しました');
      setAddingId(null);
      setSheet(null);
      await onChanged();
    } catch (e) {
      onWriteError(e);
      setAddingId(null);
      setSheetError(describeKanbanFailure(e, workflow));
      await onChanged();
    }
  };

  const confirmUnlink = async () => {
    if (!unlinkAsk || removing) return;
    const { row, direction } = unlinkAsk;
    setRemoving(true);
    setLinkError(null);
    try {
      const result = direction === 'parent'
        ? await api.removeLink(row.id, task.id)
        : await api.removeLink(task.id, row.id);
      setUnlinkAsk(null);
      onToast(result.ok ? '依存関係を解除しました' : '依存関係はすでに解除されています');
      await onChanged();
    } catch (e) {
      onWriteError(e);
      setUnlinkAsk(null);
      setLinkError(describeKanbanFailure(e, workflow));
      await onChanged();
    } finally {
      setRemoving(false);
    }
  };

  const renderSide = (
    side: LinkDirection,
    label: string,
    rows: KanbanLinkedTaskRow[],
    emptyText: string,
  ) => (
    <View style={{ gap: 6 }}>
      <View style={{ paddingHorizontal: 2, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <SectionTitle style={{ paddingHorizontal: 0, flex: 1 }}>{label}</SectionTitle>
        {canWrite ? (
          <PillButton label="追加" icon="plus" onCard disabled={sheet !== null}
            accessibilityLabel={`${label}を追加`}
            onPress={() => { setLinkError(null); setSheet(side); }} />
        ) : null}
      </View>
      {rows.length ? (
        <Card>
          {rows.map((row, index) => (
            <View key={row.id}>
              {index > 0 ? <Separator left={12} /> : null}
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <PressableRow
                  accessibilityLabel={`${label}のタスク、${row.title || row.id}、開く`}
                  onPress={() => onOpenTask(row.id)}
                  style={{ flex: 1, minHeight: 56, paddingLeft: 12, paddingRight: 4, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  {row.status ? <StageChip stage={row.status} workflow={workflow} /> : null}
                  <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                    <Text numberOfLines={1} style={{ fontSize: 14.5, ...fontStyle('500'), lineHeight: 21, color: theme.fg }}>
                      {row.title || `タスク ${shortTaskId(row.id)}`}
                    </Text>
                    <Text numberOfLines={1} style={{ ...fontStyle('400', true), fontSize: 11.5, lineHeight: 16, color: theme.fg2 }}>
                      {row.id}
                    </Text>
                  </View>
                  <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
                </PressableRow>
                {canWrite ? (
                  <Tap
                    accessibilityLabel={`${row.title || row.id}との依存関係を解除`}
                    accessibilityState={{ disabled: removing }}
                    disabled={removing}
                    onPress={() => setUnlinkAsk({ row, direction: side })}
                    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                    <AppIcon name="x" size={18} strokeWidth={2.2} color={theme.fg2} />
                  </Tap>
                ) : null}
              </View>
            </View>
          ))}
        </Card>
      ) : (
        <Text style={{ paddingHorizontal: 4, ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {emptyText}
        </Text>
      )}
    </View>
  );

  const listMax = Math.max(180, height * 0.46);
  const sheetTitle = sheet === 'parent' ? '親タスクを追加' : '子タスクを追加';

  return (
    <View style={{ gap: 14 }}>
      {linkError ? <Notice tone="error" text={linkError} action="閉じる" onAction={() => setLinkError(null)} /> : null}
      {renderSide('parent', '親タスク', sections.parents, '親タスクはありません。')}
      {renderSide('child', '子タスク', sections.children, '子タスクはありません。')}

      <BottomSheet visible={sheet !== null} onClose={closeSheet} title={sheetTitle} avoidKeyboard>
        <View style={{ gap: 10, paddingTop: 4 }}>
          {sheetError ? <Notice tone="error" text={sheetError} action="閉じる" onAction={() => setSheetError(null)} /> : null}
          <SearchField value={query} onChangeText={setQuery} placeholder="追加するタスクを検索" />
          {loading ? (
            <View accessible accessibilityLabel="候補を読み込んでいます"
              style={{ paddingVertical: 28, alignItems: 'center', justifyContent: 'center' }}>
              <Spinner size={22} />
            </View>
          ) : loadError ? (
            <Notice tone="error" text={loadError} action="再試行" onAction={() => setReloadTick((n) => n + 1)} />
          ) : (
            <ScrollView style={{ maxHeight: listMax }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {candidates.length ? (
                <View style={{ borderRadius: 18, backgroundColor: theme.fill, padding: 4 }}>
                  {candidates.map((candidate) => (
                    <PressableRow key={candidate.id} disabled={addingId !== null}
                      accessibilityLabel={`${sheet === 'parent' ? '親タスク' : '子タスク'}に追加、${candidate.title}`}
                      onPress={() => void addCandidate(candidate)}
                      style={{ minHeight: 56, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      {addingId === candidate.id
                        ? <Spinner size={16} />
                        : <AppIcon name="plus" size={16} strokeWidth={2.2} color={theme.fg2} />}
                      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                        <Text numberOfLines={1} style={{ fontSize: 15, ...fontStyle('500'), lineHeight: 22, color: theme.fg }}>
                          {candidate.title}
                        </Text>
                        <Text numberOfLines={1} style={{ ...fontStyle('400', true), fontSize: 11.5, lineHeight: 16, color: theme.fg2 }}>
                          {candidate.id}
                        </Text>
                      </View>
                      {candidate.status ? <StageChip stage={candidate.status} workflow={workflow} /> : null}
                    </PressableRow>
                  ))}
                </View>
              ) : (
                <Note icon="search" style={{ paddingVertical: 12 }}>
                  {query.trim() ? '一致するタスクはありません。' : '追加できるタスクはありません。'}
                </Note>
              )}
            </ScrollView>
          )}
        </View>
      </BottomSheet>

      <ConfirmDialog
        visible={!!unlinkAsk}
        title="依存関係を解除しますか？"
        body={unlinkAsk
          ? `「${unlinkAsk.row.title || unlinkAsk.row.id}」との${unlinkAsk.direction === 'parent' ? '親タスク' : '子タスク'}の依存関係を解除します。`
          : ''}
        confirmLabel="解除する"
        confirmIcon="x"
        onCancel={() => { if (!removing) setUnlinkAsk(null); }}
        onConfirm={() => void confirmUnlink()}
      />
    </View>
  );
}
