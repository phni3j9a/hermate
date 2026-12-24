// Move a card to another stage in the paper/ink design: lists ONLY the allowed
// destinations (optionally restricted to one grouped column's candidates), then
// collects the input the destination needs — schedule time, blocked reason, or
// the completion note for `done` (optional from `review`). The review → todo
// server redirect (`ready` when parents are satisfied) is spelled out before and
// after the move so the actual destination is never misrepresented.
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
import { boardStageNeedsInput, moveDestinationNote } from './kanban-board-logic';
import { BriefField, ScheduleInput } from './parts';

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

function StageIconTile({ stage, workflow, size }: { stage: string; workflow: KanbanWorkflow; size: number }) {
  const { theme } = useTheme();
  return (
    <View style={{
      width: size, height: size, borderRadius: size / 2, backgroundColor: theme.fill,
      alignItems: 'center', justifyContent: 'center',
    }}>
      <Text style={{ fontSize: size * 0.4, lineHeight: size * 0.55, color: theme.fg2 }}>
        {stageIcon(stage, workflow)}
      </Text>
    </View>
  );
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

  const labels: Record<string, string> = {
    scheduled: 'スケジュールする', blocked: 'ブロックする', done: '完了にする',
  };
  const sub = { ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 } as const;
  const noteStyle = { ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg } as const;
  const chosenNote = chosen ? moveDestinationNote(workflow, task.status, chosen) : null;
  const showReviewConfirm = fromReview && chosen === 'todo';

  return (
    <KeyboardSheet visible={visible} onClose={close} title="タスクを移動">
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
                  {candidates.map((to) => {
                    const help = stageHelp(to);
                    const destinationNote = moveDestinationNote(workflow, task.status, to);
                    const labelBits = [
                      stageLabel(to, workflow),
                      help,
                      destinationNote ? `${destinationNote}（先行タスクが未完了なら Todo のままです）` : '',
                    ].filter(Boolean).join('、');
                    return (
                      <PressableRow
                        key={to}
                        disabled={busy !== null}
                        accessibilityRole="button"
                        accessibilityLabel={labelBits}
                        onPress={() => pick(to)}
                        style={{
                          minHeight: 62, paddingHorizontal: 8, paddingVertical: 8, borderRadius: 16,
                          flexDirection: 'row', alignItems: 'center', gap: 10, opacity: busy !== null ? 0.55 : 1,
                        }}
                      >
                        <StageIconTile stage={to} workflow={workflow} size={38} />
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                          <Text style={{ fontSize: 15, ...fontStyle('700'), lineHeight: 22, color: theme.fg }}>
                            {stageLabel(to, workflow)}
                          </Text>
                          {help ? <Text numberOfLines={2} style={sub}>{help}</Text> : null}
                          {destinationNote ? (
                            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 5, marginTop: 2 }}>
                              <View style={{ height: 18, justifyContent: 'center' }}>
                                <AppIcon name="info" size={14} strokeWidth={2} color={theme.fg2} />
                              </View>
                              <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 12.5, lineHeight: 18, color: theme.fg }}>
                                {`${destinationNote}（先行タスクが未完了なら Todo のままです）`}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        {busy === to ? <Spinner size={16} /> : <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />}
                      </PressableRow>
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
                <StageIconTile stage={chosen} workflow={workflow} size={40} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontSize: 15, ...fontStyle('700'), lineHeight: 22, color: theme.fg }}>
                    {stageLabel(chosen, workflow)}
                  </Text>
                  {stageHelp(chosen) ? <Text style={sub}>{stageHelp(chosen)}</Text> : null}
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
                  <Field flat label="確認してほしい内容（任意）" value={reason} onChangeText={setReason}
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
