// Move a card to another stage: lists ONLY the workflow's allowed targets (never
// running), then collects the input the target needs — a future schedule time,
// a blocked reason, or the completion note Hermes requires for `done` (unless
// coming from `review`). Reused by the board's long-press / card menu and by the
// task detail screen (step 3).
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, FieldNote, PressableRow, PrimaryButton, SecondaryButton, Spinner, hapticSelection, useKeyboardHeight,
} from '../../components';
import type { KanbanTask, KanbanWorkflow } from '../../hermes/kanban/types';
import { allowedTargets, stageHelp, stageIcon, stageLabel } from '../../hermes/kanban/workflow';
import { fontStyle, useTheme } from '../../theme';
import { Field, Notice, Note } from '../connectors/parts';
import { KeyboardSheet } from '../vault/parts';
import {
  describeKanbanFailure, formatDateTimeInput, schedulePresets, validateDateTimeInput, type KanbanStageMove,
} from './kanban-logic';
import { BriefField, ScheduleInput, StageChip } from './parts';

export type { KanbanStageMove } from './kanban-logic';

export interface StageMoveSheetProps {
  visible: boolean;
  task: KanbanTask | null;
  workflow: KanbanWorkflow;
  onClose: () => void;
  onMove: (task: KanbanTask, move: KanbanStageMove) => Promise<void> | void;
}

const needsInput = (stage: string) => stage === 'scheduled' || stage === 'blocked' || stage === 'done';

export function StageMoveSheet({ visible, task, workflow, onClose, onMove }: StageMoveSheetProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const keyboard = useKeyboardHeight();
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [schedule, setSchedule] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const busyRef = useRef<string | null>(null);

  // A fresh open (or another card) starts from the destination list.
  useEffect(() => {
    if (!visible) return;
    setChosen(null); setBusy(null); setError(null); setFieldError(null);
    setSchedule(''); setReason(''); setNote('');
    busyRef.current = null;
  }, [visible, task?.id]);

  if (!task) return null;
  const targets = allowedTargets(workflow, task.status);
  const fromReview = task.status === 'review';

  const run = async (target: string, move: KanbanStageMove) => {
    if (busyRef.current) return;
    busyRef.current = target;
    setBusy(target);
    setError(null);
    try {
      await onMove(task, move);
      busyRef.current = null;
      setBusy(null);
      onClose();
    } catch (e) {
      setError(describeKanbanFailure(e, workflow));
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };

  const pick = (target: string) => {
    hapticSelection();
    setError(null);
    setFieldError(null);
    if (!needsInput(target)) {
      void run(target, { status: target });
      return;
    }
    setChosen(target);
    if (target === 'scheduled') setSchedule(formatDateTimeInput(schedulePresets(Date.now())[0]!.at));
  };

  const confirm = () => {
    if (!chosen || busy) return;
    setFieldError(null);
    const move: KanbanStageMove = { status: chosen };
    if (chosen === 'scheduled') {
      const v = validateDateTimeInput(schedule);
      if (!v.ok) { setFieldError(v.error); return; }
      move.until = v.at;
    } else if (chosen === 'blocked') {
      const text = reason.trim();
      if (text) move.blockReason = text;
    } else if (chosen === 'done') {
      const text = note.trim();
      if (!text && !fromReview) { setFieldError('完了メモを入力してください'); return; }
      if (text) move.completionNote = text;
    }
    void run(chosen, move);
  };

  const close = () => {
    if (busyRef.current !== null || busy !== null) return;
    onClose();
  };

  const labels: Record<string, string> = {
    scheduled: 'スケジュールする', blocked: 'ブロックする', done: '完了にする',
  };
  const sub = { ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 } as const;

  return (
    <KeyboardSheet visible={visible} onClose={close} title="タスクを移動">
      <ScrollView style={{ maxHeight: Math.max(140, Math.min(height * 0.58, height - keyboard - 190)) }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 10, paddingTop: 4, paddingBottom: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 }}>
            <StageChip stage={task.status} workflow={workflow} />
            <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{task.title}</Text>
          </View>
          {error ? <Notice tone="error" text={error} /> : null}

          {chosen === null ? (
            targets.length ? (
              <View accessibilityRole="menu" accessibilityLabel="移動先">
                {targets.map((to) => {
                  const help = stageHelp(to);
                  const glyph = stageIcon(to, workflow);
                  return (
                    <PressableRow key={to} disabled={busy !== null} accessibilityLabel={help ? `${stageLabel(to, workflow)}、${help}` : stageLabel(to, workflow)}
                      onPress={() => pick(to)}
                      style={{ minHeight: 56, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                        <Text style={{ fontSize: 15, lineHeight: 20, color: theme.fg2 }}>{glyph}</Text>
                      </View>
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text style={{ fontSize: 15, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{stageLabel(to, workflow)}</Text>
                        {help ? <Text numberOfLines={2} style={sub}>{help}</Text> : null}
                      </View>
                      {busy === to ? <Spinner size={16} /> : <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />}
                    </PressableRow>
                  );
                })}
              </View>
            ) : (
              <Note icon="info">移動できるステージがありません。</Note>
            )
          ) : (
            <View style={{ gap: 10, paddingHorizontal: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ fontSize: 15, lineHeight: 20, color: theme.fg2 }}>{stageIcon(chosen, workflow)}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 15, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{stageLabel(chosen, workflow)}</Text>
                  {stageHelp(chosen) ? <Text style={sub}>{stageHelp(chosen)}</Text> : null}
                </View>
              </View>

              {chosen === 'scheduled' ? (
                <>
                  <ScheduleInput value={schedule} onChangeText={setSchedule} error={!!fieldError} />
                  {fieldError ? <FieldNote alert>{fieldError}</FieldNote> : null}
                </>
              ) : null}

              {chosen === 'blocked' ? (
                <>
                  <Field flat label="ブロックする理由（任意）" value={reason} onChangeText={setReason}
                    placeholder="何を確認してほしいか" multiline={false} />
                  <Note icon="info">人に確認してほしいことを書いておくと、カードに表示されます。</Note>
                </>
              ) : null}

              {chosen === 'done' ? (
                <>
                  <BriefField label={fromReview ? '完了メモ（任意）' : '完了メモ'} value={note} onChangeText={setNote}
                    placeholder="何をしたか・結果" minHeight={76} />
                  <Note icon="info">
                    {fromReview ? 'レビューからの完了は、メモが空でも完了できます。' : '完了には結果または完了メモが必要です。'}
                  </Note>
                  {fieldError ? <FieldNote alert>{fieldError}</FieldNote> : null}
                </>
              ) : null}

              <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
                <SecondaryButton label="戻る" disabled={busy !== null} onPress={() => { setChosen(null); setFieldError(null); setError(null); }} />
                <PrimaryButton label={busy === chosen ? '移動中…' : labels[chosen] ?? '移動'} busy={busy === chosen}
                  disabled={busy !== null} onPress={confirm} style={{ flex: 1, height: 48 }} />
              </View>
            </View>
          )}
        </View>
      </ScrollView>
    </KeyboardSheet>
  );
}
