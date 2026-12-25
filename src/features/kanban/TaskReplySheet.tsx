// Reply-only sheet for a blocked task (mock board.js line 126): shows the
// blocking reason, records the reply as a comment and moves the task back to
// ready (`commentAndRequeue`). If the comment posts but the status move fails,
// keep a single retry for the move instead of posting the reply twice.
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { PrimaryButton, SecondaryButton, useKeyboardHeight } from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanTask, KanbanWorkflow } from '../../hermes/kanban/types';
import { canCommentAndRequeue } from '../../hermes/kanban/workflow';
import { fontStyle, useTheme } from '../../theme';
import { Note, Notice } from '../connectors/parts';
import { KeyboardSheet } from '../vault/parts';
import {
  describeKanbanFailure, requeueOutcomeMessage,
} from './kanban-logic';
import { BriefField } from './parts';

export interface TaskReplySheetProps {
  visible: boolean;
  task: KanbanTask | null;
  workflow: KanbanWorkflow;
  readOnly: boolean;
  api: KanbanApi;
  /** Blocking reason copied from the detail's latest summary/events. */
  blockedReason?: string | null;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onWriteError: (error: unknown) => unknown;
  onToast: (message: string) => void;
}

export function TaskReplySheet({
  visible, task, workflow, readOnly, api, blockedReason, onClose, onChanged, onWriteError, onToast,
}: TaskReplySheetProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const keyboard = useKeyboardHeight();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingRetry, setPendingRetry] = useState(false);
  const busyRef = useRef(false);
  const retryRef = useRef<(() => Promise<KanbanTask>) | null>(null);
  const taskId = task?.id ?? '';
  const allowed = !!task && !readOnly && canCommentAndRequeue(task.status, workflow);

  // Starting a fresh reply (or switching tasks) never carries a previous draft
  // or an already-posted retry state into the new sheet.
  useEffect(() => {
    if (!visible) return;
    setDraft('');
    setBusy(false);
    setError(null);
    setPendingRetry(false);
    busyRef.current = false;
    retryRef.current = null;
  }, [visible, taskId]);

  // The live status may move past blocked/requeueable (or writes may be revoked)
  // while the sheet is open: close it instead of leaving an unusable form.
  useEffect(() => {
    if (visible && !allowed) onClose();
  }, [visible, allowed, onClose]);

  const close = () => {
    if (busyRef.current) return;
    setDraft('');
    setError(null);
    setPendingRetry(false);
    retryRef.current = null;
    onClose();
  };

  const submit = async () => {
    if (!visible || !allowed || !task || busyRef.current) return;
    setError(null);
    if (pendingRetry) {
      const retry = retryRef.current;
      if (!retry) return;
      busyRef.current = true;
      setBusy(true);
      try {
        const moved = await retry();
        retryRef.current = null;
        setPendingRetry(false);
        onToast(requeueOutcomeMessage(moved?.status, workflow));
        onClose();
        await onChanged();
      } catch (e) {
        onWriteError(e);
        setError(`再キューできませんでした。${describeKanbanFailure(e, workflow)}`);
        await onChanged();
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
      return;
    }
    const text = draft.trim();
    if (!text) {
      setError('返信を入力してください');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await api.commentAndRequeue(task.id, text, { status: task.status });
      if (result.error) {
        setDraft('');
        if (result.retry) {
          retryRef.current = result.retry;
          setPendingRetry(true);
        }
        setError(`コメントは投稿しましたが、再キューできませんでした。${describeKanbanFailure(result.error, workflow)}`);
        await onChanged();
      } else {
        setDraft('');
        setError(null);
        onToast(requeueOutcomeMessage(result.task?.status, workflow, { commented: true }));
        onClose();
        await onChanged();
      }
    } catch (e) {
      onWriteError(e);
      setError(describeKanbanFailure(e, workflow));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const scrollMax = Math.max(150, Math.min(height * 0.5, height - keyboard - 250));

  return (
    <KeyboardSheet visible={visible && allowed} onClose={close} title="返信する">
      <ScrollView style={{ maxHeight: scrollMax }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 12, paddingTop: 4, paddingBottom: 8 }}>
          {blockedReason ? (
            <Text style={{ ...fontStyle('400'), fontSize: 15, lineHeight: 24, color: theme.fg }}>
              {blockedReason}
            </Text>
          ) : null}
          {error ? <Notice tone="error" text={error} /> : null}
          {pendingRetry ? (
            <Note icon="info">コメントは投稿しました。状態の反映だけ再試行できます。</Note>
          ) : (
            <BriefField
              label="返信"
              value={draft}
              onChangeText={(value) => { setDraft(value); if (error) setError(null); }}
              placeholder="返信を入力"
              minHeight={110}
              editable={!busy}
              accessibilityLabel="返信"
            />
          )}
          <Note icon="info">コメントに記録し、タスクを Ready に戻します。</Note>
        </View>
      </ScrollView>
      <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
        <SecondaryButton label="キャンセル" disabled={busy} onPress={close} />
        <PrimaryButton
          label={busy ? (pendingRetry ? '再試行中…' : '送信中…') : pendingRetry ? '再試行' : '返信して再開'}
          busy={busy}
          disabled={busy}
          onPress={() => void submit()}
          style={{ flex: 1, height: 48, borderRadius: 24 }}
        />
      </View>
    </KeyboardSheet>
  );
}
