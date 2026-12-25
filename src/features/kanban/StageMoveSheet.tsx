// Move a card to another stage in the paper/ink design: lists ONLY the allowed
// destinations (optionally restricted to one grouped column's candidates), then
// collects the input the destination needs — schedule time, blocked reason, or
// the completion note for `done` (optional from `review`). The review → todo
// server redirect (`ready` when parents are satisfied) is spelled out before and
// after the move so the actual destination is never misrepresented.
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, FieldNote, PrimaryButton, SecondaryButton, hapticSelection, useKeyboardHeight,
} from '../../components';
import type { KanbanTask, KanbanWorkflow } from '../../hermes/kanban/types';
import { allowedTargets, stageHelp, stageLabel } from '../../hermes/kanban/workflow';
import { fontStyle, useTheme } from '../../theme';
import { Notice, Note } from '../connectors/parts';
import { KeyboardSheet } from '../vault/parts';
import {
  describeKanbanFailure, formatDateTimeInput, schedulePresets, validateDateTimeInput, type KanbanStageMove,
} from './kanban-logic';
import { boardStageNeedsInput, moveDestinationNote } from './kanban-board-logic';
import { BriefField, ScheduleInput } from './parts';
import { StageGlyphTile, StageOptionRow } from './detail-parts';

export type { KanbanStageMove } from './kanban-logic';

export interface StageMoveSheetProps {
  visible: boolean;
  task: KanbanTask | null;
  workflow: KanbanWorkflow;
  /** Restrict the candidate list (e.g. the targets inside one dropped-on column). */
  targets?: readonly string[];
  /** Open directly on this target's input/confirmation step (single-candidate drop). */
  initialTarget?: string;
  onClose: () => void;
  onMove: (task: KanbanTask, move: KanbanStageMove) => Promise<void> | void;
}

export function StageMoveSheet({
  visible, task, workflow, targets, initialTarget, onClose, onMove,
}: StageMoveSheetProps) {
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

  // A fresh open (or another card) starts from the destination list, unless a
  // single-candidate drop asked to go straight to that target's input step.
  useEffect(() => {
    if (!visible) return;
    setChosen(null); setBusy(null); setError(null); setFieldError(null);
    setSchedule(''); setReason(''); setNote('');
    busyRef.current = null;
    if (!task || !initialTarget) return;
    const allowed = allowedTargets(workflow, task.status);
    if (!allowed.includes(initialTarget)) return;
    if (targets && !targets.includes(initialTarget)) return;
    setChosen(initialTarget);
    if (initialTarget === 'scheduled') {
      setSchedule(formatDateTimeInput(schedulePresets(Date.now())[0]!.at));
    }
  }, [visible, task?.id, initialTarget]);

  if (!task) return null;

  const allowed = allowedTargets(workflow, task.status);
  const candidates = targets ? allowed.filter((target) => targets.includes(target)) : allowed;
  const fromReview = task.status === 'review';
  const directChoice = !!initialTarget && candidates.length === 1;

  const run = async (target: string, move: KanbanStageMove) => {
    if (busyRef.current) return;
    // A live refresh can revoke the transition while an input sheet is open.
    if (!candidates.includes(target)) {
      setChosen(null);
      setError('この移動先は選べなくなりました。現在の段階を確認してください。');
      return;
    }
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
    if (!candidates.includes(target)) return;
    hapticSelection();
    setError(null);
    setFieldError(null);
    // Review → Todo is redirected by the server to Ready when parents are
    // satisfied; always show the note and confirm instead of moving silently.
    if (task.status === 'review' && target === 'todo') {
      setChosen(target);
      return;
    }
    if (!boardStageNeedsInput(target)) {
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

  const headings: Record<string, string> = {
    scheduled: '開始日時', blocked: 'ブロックの理由', done: '完了メモ', todo: 'Todo に戻す',
  };
  const labels: Record<string, string> = {
    scheduled: 'スケジュールする', blocked: 'ブロックする', done: '完了にする',
  };
  const noteStyle = { ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg } as const;
  const chosenNote = chosen ? moveDestinationNote(workflow, task.status, chosen) : null;
  const showReviewConfirm = fromReview && chosen === 'todo';

  return (
    <KeyboardSheet visible={visible} onClose={close} title={headings[chosen ?? ''] ?? '移動先を選択'}>
      <ScrollView
        style={{ maxHeight: Math.max(140, Math.min(height * 0.58, height - keyboard - 190)) }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ gap: 12, paddingTop: 6, paddingBottom: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 }}>
            <View style={{ flexShrink: 1, minHeight: 26, paddingHorizontal: 10, borderRadius: 13, backgroundColor: theme.fill, justifyContent: 'center' }}>
              <Text style={{ ...fontStyle('700'), fontSize: 12.5, lineHeight: 18, color: theme.fg }}>
                {`現在: ${stageLabel(task.status, workflow)}`}
              </Text>
            </View>
            <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
              {task.title}
            </Text>
          </View>
          {error ? <Notice tone="error" text={error} /> : null}

          {chosen === null ? (
            candidates.length ? (
              <View accessibilityRole="menu" accessibilityLabel="移動先">
                <View style={{ gap: 2 }}>
                  {candidates.map((to, index) => {
                    const destinationNote = moveDestinationNote(workflow, task.status, to);
                    return (
                      <StageOptionRow
                        key={to}
                        first={index === 0}
                        stage={to}
                        workflow={workflow}
                        disabled={busy !== null}
                        busy={busy === to}
                        note={destinationNote ? `${destinationNote}（先行タスクが未完了なら Todo のままです）` : undefined}
                        onPress={() => pick(to)}
                      />
                    );
                  })}
                </View>
                <View style={{ marginTop: 8 }}>
                  <Note icon="info">
                    {fromReview && candidates.includes('todo')
                      ? 'レビューから Todo に戻すと、未完了の先行タスクがなければ Ready になります。'
                      : '移動先は、このタスクで許可されたステージだけです。'}
                  </Note>
                </View>
              </View>
            ) : (
              <Note icon="info">移動できるステージがありません。</Note>
            )
          ) : (
            <View style={{ gap: 12, paddingHorizontal: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <StageGlyphTile stage={chosen} workflow={workflow} size={40} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontSize: 16, ...fontStyle('700'), lineHeight: 23, color: theme.fg }}>
                    {stageLabel(chosen, workflow)}
                  </Text>
                  {stageHelp(chosen) ? (
                    <Text style={{ ...fontStyle('400'), fontSize: 13.5, lineHeight: 20, color: theme.fg2 }}>
                      {stageHelp(chosen)}
                    </Text>
                  ) : null}
                </View>
              </View>

              {showReviewConfirm ? (
                <View accessible accessibilityLabel={chosenNote ?? ''}
                  style={{ borderRadius: 18, backgroundColor: theme.fill, padding: 12, flexDirection: 'row', gap: 8 }}>
                  <View style={{ height: 20, justifyContent: 'center' }}>
                    <AppIcon name="info" size={17} strokeWidth={2} color={theme.fg2} />
                  </View>
                  <Text style={{ flex: 1, ...noteStyle }}>
                    {`${chosenNote ?? '未完了の先行タスクがなければ Ready に戻ります'}。先行タスクが未完了なら Todo のままです。`}
                  </Text>
                </View>
              ) : null}

              {chosen === 'scheduled' ? (
                <>
                  <ScheduleInput value={schedule} onChangeText={setSchedule} error={!!fieldError} />
                  {fieldError ? <FieldNote alert>{fieldError}</FieldNote> : null}
                </>
              ) : null}

              {chosen === 'blocked' ? (
                <>
                  <BriefField label="確認してほしい内容（任意）" value={reason} onChangeText={setReason}
                    placeholder="何を確認してほしいか" minHeight={76} />
                  <Note icon="info">人に確認してほしいことを書いておくと、カードに表示されます。</Note>
                </>
              ) : null}

              {chosen === 'done' ? (
                <>
                  <BriefField label={fromReview ? '何をしたか・結果（任意）' : '何をしたか・結果'} value={note} onChangeText={setNote}
                    placeholder="何をしたか・結果" minHeight={76} />
                  <Note icon="info">
                    {fromReview ? 'レビューからの完了は、メモが空でも完了できます。' : '完了には結果または完了メモが必要です。'}
                  </Note>
                  {fieldError ? <FieldNote alert>{fieldError}</FieldNote> : null}
                </>
              ) : null}

              <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
                <SecondaryButton
                  label={directChoice ? 'キャンセル' : '戻る'}
                  disabled={busy !== null}
                  onPress={() => {
                    if (directChoice) { close(); return; }
                    setChosen(null); setFieldError(null); setError(null);
                  }}
                />
                <PrimaryButton
                  label={busy === chosen ? '移動中…' : labels[chosen] ?? (showReviewConfirm ? '戻す' : '移動')}
                  busy={busy === chosen}
                  disabled={busy !== null}
                  onPress={confirm}
                  style={{ flex: 1, height: 48 }}
                />
              </View>
            </View>
          )}
        </View>
      </ScrollView>
    </KeyboardSheet>
  );
}
