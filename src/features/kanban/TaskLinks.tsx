// Parent / child dependencies on the task detail (先行タスク / 後続タスク):
// tappable rows that push the linked task's detail, add sheets listing same-board
// candidates through `filterLinkCandidates` (self, existing, running child and
// cycle-forming cards excluded), unlink confirmation and Japanese link-error
// messages that refetch the task. Writes are hidden while read-only.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, BottomSheet, ConfirmDialog, PressableRow, Spinner, Tap,
} from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanTask, KanbanTaskDetail, KanbanWorkflow } from '../../hermes/kanban/types';
import { stageLabel } from '../../hermes/kanban/workflow';
import { fontStyle, useTheme } from '../../theme';
import { Notice } from '../connectors/parts';
import {
  describeKanbanFailure, filterLinkCandidates, kanbanLinkSections, linkEdgesFromDetails, shortTaskId,
  type KanbanLinkedTaskRow, type KanbanTaskLinkEdge,
} from './kanban-logic';
import { PaperRow, SectionHeading, StageChip } from './parts';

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
  const [searchFocused, setSearchFocused] = useState(false);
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
    setSearchFocused(false);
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
        ? '依存関係を追加しました（後続タスクは Todo に戻りました）'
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
    <View>
      <SectionHeading
        title={label}
        action={canWrite ? '追加' : undefined}
        actionIcon="plus"
        onAction={canWrite ? () => { setLinkError(null); setSheet(side); } : undefined}
      />
      {rows.length ? (
        <View style={{ paddingTop: 2 }}>
          {rows.map((row, index) => {
            const name = row.title || `タスク ${shortTaskId(row.id)}`;
            const stage = row.status ? stageLabel(row.status, workflow) : shortTaskId(row.id);
            return (
              <View key={row.id} style={{
                flexDirection: 'row', alignItems: 'center',
                borderTopWidth: index > 0 ? 1 : 0, borderTopColor: theme.line,
              }}>
                <PressableRow
                  accessibilityLabel={`${label}のタスク、${name}、${stage}、開く`}
                  onPress={() => onOpenTask(row.id)}
                  style={{ flex: 1, minHeight: 58, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 0 }}>
                  <View style={{ width: 24, alignItems: 'center', justifyContent: 'center' }}>
                    <AppIcon name={side === 'parent' ? 'arrow-up' : 'arrow-down'} size={18} strokeWidth={2.1} color={theme.fg2} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                    <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{name}</Text>
                    <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 13.5, lineHeight: 20, color: theme.fg2 }}>{stage}</Text>
                  </View>
                  <View style={{ opacity: 0.5 }}>
                    <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
                  </View>
                </PressableRow>
                {canWrite ? (
                  <Tap
                    accessibilityLabel={`${name}との依存関係を解除`}
                    accessibilityState={{ disabled: removing }}
                    disabled={removing}
                    onPress={() => setUnlinkAsk({ row, direction: side })}
                    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                    <AppIcon name="x" size={18} strokeWidth={2.2} color={theme.fg2} />
                  </Tap>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : (
        <Text style={{ paddingHorizontal: 2, paddingTop: 4, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          {emptyText}
        </Text>
      )}
    </View>
  );

  const listMax = Math.max(180, height * 0.46);
  const sheetTitle = sheet === 'parent' ? '先行タスクを追加' : '後続タスクを追加';

  return (
    <View>
      {linkError ? (
        <View style={{ marginTop: 12 }}>
          <Notice tone="error" text={linkError} action="閉じる" onAction={() => setLinkError(null)} />
        </View>
      ) : null}
      {renderSide('parent', '先行タスク', sections.parents, '先行タスクはありません。')}
      {renderSide('child', '後続タスク', sections.children, '後続タスクはありません。')}

      <BottomSheet visible={sheet !== null} onClose={closeSheet} title={sheetTitle} avoidKeyboard>
        <View style={{ gap: 10, paddingTop: 4 }}>
          {sheetError ? <Notice tone="error" text={sheetError} action="閉じる" onAction={() => setSheetError(null)} /> : null}
          <View style={{
            minHeight: 50, paddingLeft: 15, paddingRight: query ? 4 : 15, borderRadius: 25, backgroundColor: theme.fill,
            flexDirection: 'row', alignItems: 'center', gap: 9,
            ...(searchFocused ? { boxShadow: `0 0 0 2.5px ${theme.fg}` } : null),
          }}>
            <AppIcon name="search" size={19} strokeWidth={2.2} color={theme.fg2} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              placeholder="追加するタスクを検索"
              accessibilityLabel="追加するタスクを検索"
              placeholderTextColor={theme.fg2}
              cursorColor={theme.fg}
              selectionColor={theme.badge}
              autoCapitalize="none"
              autoCorrect={false}
              style={{ flex: 1, height: 48, padding: 0, ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}
            />
            {query ? (
              <Tap accessibilityLabel="検索を消す" onPress={() => setQuery('')}
                style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <AppIcon name="x" size={17} strokeWidth={2.3} color={theme.fg2} />
              </Tap>
            ) : null}
          </View>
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
                <View>
                  {candidates.map((candidate, index) => (
                    <PaperRow
                      key={candidate.id}
                      first={index === 0}
                      disabled={addingId !== null}
                      leading={addingId === candidate.id
                        ? <Spinner size={16} />
                        : <View style={{ width: 24, alignItems: 'center', justifyContent: 'center' }}><AppIcon name="plus" size={17} strokeWidth={2.2} color={theme.fg2} /></View>}
                      title={candidate.title}
                      subtitle={candidate.id}
                      right={candidate.status ? <StageChip stage={candidate.status} workflow={workflow} /> : undefined}
                      accessibilityLabel={`${sheet === 'parent' ? '先行タスク' : '後続タスク'}に追加、${candidate.title}`}
                      onPress={() => void addCandidate(candidate)}
                    />
                  ))}
                </View>
              ) : (
                <Text style={{ paddingHorizontal: 2, paddingVertical: 12, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
                  {query.trim() ? '一致するタスクはありません。' : '追加できるタスクはありません。'}
                </Text>
              )}
            </ScrollView>
          )}
        </View>
      </BottomSheet>

      <ConfirmDialog
        visible={!!unlinkAsk}
        title="依存関係を解除しますか？"
        body={unlinkAsk
          ? `「${unlinkAsk.row.title || unlinkAsk.row.id}」との${unlinkAsk.direction === 'parent' ? '先行タスク' : '後続タスク'}の依存関係を解除します。`
          : ''}
        confirmLabel="解除する"
        confirmIcon="x"
        onCancel={() => { if (!removing) setUnlinkAsk(null); }}
        onConfirm={() => void confirmUnlink()}
      />
    </View>
  );
}
