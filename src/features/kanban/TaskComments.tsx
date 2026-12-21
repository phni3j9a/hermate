// Task detail comments: oldest-first Markdown list, composer and the
// "comment & requeue" action (secondary, only when `canCommentAndRequeue`).
// A requeue that fails after the comment was posted keeps a retry action.
// Writes are hidden when the connection is read-only; reading stays available.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Card, PrimaryButton, SecondaryButton, Separator } from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanComment, KanbanTask, KanbanWorkflow } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { Markdown } from '../chat/thread/Markdown';
import { Notice } from '../connectors/parts';
import {
  canCommentAndRequeue, describeKanbanFailure, formatTaskTime, requeueOutcomeMessage,
  requeueRetryBlockedReason, sortKanbanComments,
} from './kanban-logic';
import { PersonLabel, SectionTitle } from './parts';

export interface TaskCommentsProps {
  task: KanbanTask;
  comments: KanbanComment[];
  workflow: KanbanWorkflow;
  readOnly: boolean;
  api: KanbanApi;
  onChanged: () => Promise<void>;
  onWriteError: (error: unknown) => unknown;
  onToast: (message: string) => void;
}

type RequeueFailure = { message: string; retry?: () => Promise<KanbanTask> };

export function TaskComments({
  task, comments, workflow, readOnly, api, onChanged, onWriteError, onToast,
}: TaskCommentsProps) {
  const { theme } = useTheme();
  const [body, setBody] = useState('');
  const [sending, setSending] = useState<'comment' | 'requeue' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [requeueFailure, setRequeueFailure] = useState<RequeueFailure | null>(null);
  const [retrying, setRetrying] = useState(false);
  const busyRef = useRef(false);

  const taskId = task.id;
  useEffect(() => {
    setBody('');
    setSending(null);
    setError(null);
    setRequeueFailure(null);
    setRetrying(false);
    busyRef.current = false;
  }, [taskId]);

  const sorted = useMemo(() => sortKanbanComments(comments), [comments]);
  const trimmed = body.trim();
  const canWrite = !readOnly;
  const showRequeue = canWrite && canCommentAndRequeue(task.status, workflow);
  const busy = sending !== null || retrying;
  const retryBlocked = requeueFailure?.retry ? requeueRetryBlockedReason(task.status, workflow) : null;
  const retryAllowed = !!requeueFailure?.retry && retryBlocked === null;
  const requeueMessage = retryBlocked ?? requeueFailure?.message ?? null;
  useEffect(() => {
    if (!requeueFailure?.retry || !retryBlocked) return;
    // The task status moved past requeueability: drop the stored retry for good
    // and explain why the already-posted comment could not be requeued.
    setRequeueFailure({ message: retryBlocked });
  }, [requeueFailure, retryBlocked]);

  const submitComment = async () => {
    if (!trimmed || busyRef.current || !canWrite) return;
    busyRef.current = true;
    setSending('comment');
    setError(null);
    setRequeueFailure(null);
    try {
      await api.addComment(taskId, trimmed);
      setBody('');
      onToast('コメントを投稿しました');
      await onChanged();
    } catch (e) {
      onWriteError(e);
      setError(describeKanbanFailure(e, workflow));
    } finally {
      busyRef.current = false;
      setSending(null);
    }
  };

  const submitRequeue = async () => {
    if (!trimmed || busyRef.current || !canWrite || !showRequeue) return;
    busyRef.current = true;
    setSending('requeue');
    setError(null);
    setRequeueFailure(null);
    try {
      const result = await api.commentAndRequeue(taskId, trimmed, { status: task.status });
      setBody('');
      if (result.error) {
        setRequeueFailure({
          message: `コメントは投稿しましたが、再キューできませんでした。${describeKanbanFailure(result.error, workflow)}`,
          retry: result.retry,
        });
        await onChanged();
      } else {
        onToast(requeueOutcomeMessage(result.task?.status, workflow, { commented: true }));
        await onChanged();
      }
    } catch (e) {
      // The comment itself was refused, so keep the draft for another try.
      onWriteError(e);
      setError(describeKanbanFailure(e, workflow));
    } finally {
      busyRef.current = false;
      setSending(null);
    }
  };

  const retryRequeue = async () => {
    if (!requeueFailure?.retry || busyRef.current) return;
    const blocked = requeueRetryBlockedReason(task.status, workflow);
    if (blocked) {
      // The task moved on (e.g. claimed by a worker) since the failed move:
      // drop the retry instead of PATCHing `ready` over a live run.
      setRequeueFailure({ message: blocked });
      return;
    }
    const retry = requeueFailure.retry;
    busyRef.current = true;
    setRetrying(true);
    setError(null);
    try {
      const moved = await retry();
      setRequeueFailure(null);
      onToast(requeueOutcomeMessage(moved?.status, workflow));
      await onChanged();
    } catch (e) {
      onWriteError(e);
      setRequeueFailure({
        message: `再キューできませんでした。${describeKanbanFailure(e, workflow)}`,
        retry,
      });
      await onChanged();
    } finally {
      busyRef.current = false;
      setRetrying(false);
    }
  };

  return (
    <View style={{ gap: 8 }}>
      <View style={{ paddingHorizontal: 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <SectionTitle style={{ paddingHorizontal: 0 }}>コメント</SectionTitle>
        <Text accessibilityLabel={`コメント ${sorted.length} 件`}
          style={{ fontSize: 13, lineHeight: 20, color: theme.fg2, fontVariant: ['tabular-nums'] }}>
          {sorted.length} 件
        </Text>
      </View>

      {sorted.length ? (
        <Card>
          {sorted.map((comment, index) => (
            <View key={comment.id}>
              {index > 0 ? <Separator left={12} /> : null}
              <View style={{ paddingHorizontal: 12, paddingVertical: 10, gap: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <PersonLabel name={comment.author} unassigned="不明" size={18}
                    textStyle={{ fontSize: 13.5, lineHeight: 19, color: theme.fg, ...fontStyle('600') }}
                    style={{ flexShrink: 1 }} />
                  <View style={{ flex: 1 }} />
                  <Text style={{ fontSize: 12, lineHeight: 17, color: theme.fg2, fontVariant: ['tabular-nums'] }}>
                    {formatTaskTime(comment.created_at)}
                  </Text>
                </View>
                <Markdown text={comment.body} variant="document" base={{ fontSize: 14, lineHeight: 22 }} />
              </View>
            </View>
          ))}
        </Card>
      ) : (
        <Text style={{ paddingHorizontal: 4, ...fontStyle('400'), fontSize: 13.5, lineHeight: 21, color: theme.fg2 }}>
          コメントはまだありません。
        </Text>
      )}

      {canWrite ? (
        <Card>
          <View style={{ padding: 12, gap: 10 }}>
            {requeueMessage ? (
              <Notice tone="error" text={requeueMessage}
                action={retryAllowed && !retrying ? '再試行' : undefined}
                onAction={() => void retryRequeue()} />
            ) : null}
            {error ? <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} /> : null}
            <View style={{ minHeight: 72, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 16, backgroundColor: theme.fill2 }}>
              <TextInput
                multiline
                value={body}
                onChangeText={(value) => { setBody(value); if (error) setError(null); }}
                editable={!busy}
                placeholder="コメントを書く（Markdown 可）"
                placeholderTextColor={theme.fg2}
                accessibilityLabel="コメント"
                cursorColor={theme.fg}
                selectionColor={theme.badge}
                style={{
                  minHeight: 52, maxHeight: 180, padding: 0, textAlignVertical: 'top',
                  ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg,
                }}
              />
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {showRequeue ? (
                <SecondaryButton
                  label={sending === 'requeue' ? '再キュー中…' : 'コメントして再キュー'}
                  disabled={!trimmed || busy}
                  onPress={() => void submitRequeue()}
                  style={{ flex: 1, height: 48 }}
                />
              ) : null}
              <PrimaryButton
                label="送信"
                busy={sending === 'comment'}
                disabled={!trimmed || busy}
                onPress={() => void submitComment()}
                style={{ flex: 1, height: 48 }}
              />
            </View>
          </View>
        </Card>
      ) : null}
    </View>
  );
}
