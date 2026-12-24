// Bulk action sheet for the selected cards: status move / assignee / priority.
// Status targets mirror Desktop (no review / running / scheduled / archived);
// assignee changes reclaim a running worker first (`reclaim_first: true`), like
// Desktop's bulk menu. HTTP errors stay inline in the sheet; per-id partial
// failures are reported by the screen's result sheet after the board refreshes.
import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, PressableRow, PrimaryButton, SecondaryButton, Spinner, useKeyboardHeight,
} from '../../components';
import type {
  KanbanAssignee, KanbanProfile, KanbanWorkflow,
} from '../../hermes/kanban/types';
import { stageHelp, stageIcon, stageLabel } from '../../hermes/kanban/workflow';
import { fontStyle, useTheme } from '../../theme';
import { KeyboardSheet } from '../vault/parts';
import { Note, Notice } from '../connectors/parts';
import { assigneeProfileNames } from './kanban-phase3-logic';
import { bulkStatusTargets } from './kanban-phase4-logic';
import { AssigneeFace, BriefField, PriorityStepper, useAgentName } from './parts';

export type KanbanBulkSheetMode = 'status' | 'assignee' | 'priority';

export interface BulkActionSheetProps {
  visible: boolean;
  mode: KanbanBulkSheetMode | null;
  count: number;
  workflow: KanbanWorkflow;
  profiles: KanbanProfile[];
  assignees: KanbanAssignee[];
  initialPriority: number;
  /** `done` requires a common completion note unless every task is coming from review. */
  requireCompletionNote?: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onPickStatus: (status: string, options?: { completionNote?: string }) => void;
  onPickAssignee: (assignee: string) => void;
  onPickPriority: (priority: number) => void;
  onClearError: () => void;
}

export function BulkActionSheet({
  visible, mode, count, workflow, profiles, assignees, initialPriority, requireCompletionNote = true, busy, error,
  onClose, onPickStatus, onPickAssignee, onPickPriority, onClearError,
}: BulkActionSheetProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const keyboard = useKeyboardHeight();
  const nameOf = useAgentName();
  // Keep the last content while the sheet slides out after `mode` clears.
  const [shownMode, setShownMode] = useState<KanbanBulkSheetMode>('status');
  const [priority, setPriority] = useState(initialPriority);
  const [doneOpen, setDoneOpen] = useState(false);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  useEffect(() => {
    if (visible && mode) {
      setShownMode(mode);
      if (mode === 'priority') setPriority(initialPriority);
      setDoneOpen(false);
      setNote('');
      setNoteError(null);
    }
    // Only a fresh open / mode change resets the stepper and done-note step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, mode]);

  const activeMode = mode ?? shownMode;
  const statuses = useMemo(() => bulkStatusTargets(workflow), [workflow]);
  const agentNames = useMemo(() => assigneeProfileNames(profiles, assignees), [profiles, assignees]);
  const title = activeMode === 'status' ? 'ステータスを移動' : activeMode === 'assignee' ? '担当を変更' : '優先度を変更';
  const sub = { ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 } as const;
  const scrollMax = Math.max(150, Math.min(height * 0.56, height - keyboard - 240));

  const close = () => {
    if (busy) return;
    onClose();
  };

  const rowStyle = {
    minHeight: 56, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 16,
    flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10,
  };
  const iconCircle = {
    width: 34, height: 34, borderRadius: 17, backgroundColor: theme.fill,
    alignItems: 'center' as const, justifyContent: 'center' as const,
  };

  return (
    <KeyboardSheet visible={visible && !!mode} onClose={close} title={title}>
      <View style={{ gap: 10, paddingTop: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 }}>
          <Text style={sub}>{`${count} 件を選択中`}</Text>
          {busy ? (
            <>
              <Spinner size={13} />
              <Text style={sub}>実行中…</Text>
            </>
          ) : null}
        </View>
        {error ? (
          <Notice tone="error" text={error} action="閉じる" onAction={onClearError} />
        ) : null}

        <ScrollView style={{ maxHeight: scrollMax }} showsVerticalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
          {activeMode === 'status' ? (
            doneOpen ? (
              <View style={{ gap: 8, paddingHorizontal: 2, paddingBottom: 4 }}>
                <BriefField
                  label={requireCompletionNote ? '完了メモ' : '完了メモ（任意）'}
                  value={note}
                  onChangeText={(value) => { setNote(value); if (noteError) setNoteError(null); }}
                  placeholder="何をしたか・結果"
                  minHeight={76}
                  editable={!busy}
                  accessibilityLabel="一括で完了にするタスクの完了メモ"
                />
                <Note icon="info">
                  {requireCompletionNote
                    ? '完了には結果または完了メモが必要です。選択したすべてのタスクに同じ完了メモを記録します。'
                    : 'レビューからの完了は、メモが空でも完了できます。'}
                </Note>
                {noteError ? (
                  <Text accessibilityRole="alert" style={{ paddingHorizontal: 4, ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.red }}>
                    {noteError}
                  </Text>
                ) : null}
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
                  <SecondaryButton label="戻る" disabled={busy}
                    onPress={() => { if (!busy) { setDoneOpen(false); setNoteError(null); } }} />
                  <PrimaryButton
                    label={busy ? '移動中…' : '完了にする'}
                    busy={busy}
                    disabled={busy}
                    onPress={() => {
                      if (busy) return;
                      const text = note.trim();
                      if (requireCompletionNote && !text) {
                        setNoteError('完了メモを入力してください');
                        return;
                      }
                      onPickStatus('done', { completionNote: text });
                    }}
                    style={{ flex: 1, height: 48 }}
                  />
                </View>
              </View>
            ) : statuses.length ? (
              <View accessibilityRole="menu" accessibilityLabel="一括移動先のステータス">
                {statuses.map((status) => {
                  const help = stageHelp(status);
                  return (
                    <PressableRow key={status} disabled={busy}
                      accessibilityLabel={help ? `${stageLabel(status, workflow)}、${help}` : stageLabel(status, workflow)}
                      onPress={() => {
                        if (busy) return;
                        if (status === 'done') {
                          setDoneOpen(true);
                          setNoteError(null);
                          return;
                        }
                        onPickStatus(status);
                      }}
                      style={{ ...rowStyle, opacity: busy ? 0.5 : 1 }}>
                      <View style={iconCircle}>
                        <Text style={{ fontSize: 15, lineHeight: 20, color: theme.fg2 }}>{stageIcon(status, workflow)}</Text>
                      </View>
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text style={{ fontSize: 15, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{stageLabel(status, workflow)}</Text>
                        {help ? <Text numberOfLines={2} style={sub}>{help}</Text> : null}
                      </View>
                      <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
                    </PressableRow>
                  );
                })}
              </View>
            ) : (
              <Note icon="info">一括で移動できるステータスがありません。</Note>
            )
          ) : null}

          {activeMode === 'assignee' ? (
            <>
              <View accessibilityRole="menu" accessibilityLabel="一括変更先の担当">
                <PressableRow disabled={busy} accessibilityLabel="担当: 未割当"
                  onPress={() => { if (!busy) onPickAssignee(''); }}
                  style={{ ...rowStyle, opacity: busy ? 0.5 : 1 }}>
                  <View style={iconCircle}>
                    <Text style={{ ...fontStyle('600'), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>–</Text>
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ fontSize: 15, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>未割当</Text>
                    <Text numberOfLines={2} style={sub}>担当を外します（既定の担当がある場合は自動で割り当てられることがあります）</Text>
                  </View>
                  <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
                </PressableRow>
                {agentNames.map((name) => {
                  const display = nameOf(name);
                  return (
                    <PressableRow key={name} disabled={busy} accessibilityLabel={`担当: ${display}`}
                      onPress={() => { if (!busy) onPickAssignee(name); }}
                      style={{ ...rowStyle, opacity: busy ? 0.5 : 1 }}>
                      <AssigneeFace name={name} size={28} />
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text numberOfLines={1} style={{ fontSize: 15, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{display}</Text>
                        {display !== name ? <Text numberOfLines={1} style={sub}>{name}</Text> : null}
                      </View>
                      <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
                    </PressableRow>
                  );
                })}
              </View>
              <Note icon="info">実行中のタスクは実行権を回収してから担当を変更します。</Note>
            </>
          ) : null}

          {activeMode === 'priority' ? (
            <>
              <View pointerEvents={busy ? 'none' : 'auto'} style={{ paddingHorizontal: 4, paddingVertical: 4, opacity: busy ? 0.5 : 1 }}>
                <PriorityStepper value={priority} onChange={setPriority} />
              </View>
              <Note icon="info">{`選択中の ${count} 件すべての優先度を ${priority} に変更します。数値が大きいほど優先されます（既定 0）。`}</Note>
              <View style={{ marginTop: 4, flexDirection: 'row', gap: 8 }}>
                <SecondaryButton label="キャンセル" disabled={busy} onPress={close} />
                <PrimaryButton label={busy ? '変更中…' : '変更する'} busy={busy} disabled={busy}
                  onPress={() => { if (!busy) onPickPriority(priority); }} style={{ flex: 1, height: 48 }} />
              </View>
            </>
          ) : null}
        </ScrollView>
      </View>
    </KeyboardSheet>
  );
}
