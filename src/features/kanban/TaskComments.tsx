// Task detail comments: oldest-first Markdown bubbles (agent comments on paper
// with their face, your comments as an ink bubble) plus the composer and the
// "comment & requeue" action (only when `canCommentAndRequeue`). A requeue that
// fails after the comment was posted keeps a retry action. Writes are hidden
// when the connection is read-only; reading stays available.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { PrimaryButton, SecondaryButton } from '../../components';
import { useProfiles } from '../../hermes/client-context';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanComment, KanbanTask, KanbanWorkflow } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { Markdown } from '../chat/thread/Markdown';
import { Notice } from '../connectors/parts';
import {
  canCommentAndRequeue, describeKanbanFailure, formatTaskTime, requeueOutcomeMessage,
  requeueRetryBlockedReason, sortKanbanComments,
} from './kanban-logic';
import { AssigneeFace, SectionHeading, useAgentName } from './parts';

export interface TaskCommentsProps {
  task: KanbanTask;
  comments: KanbanComment[];
  workflow: KanbanWorkflow;
  readOnly: boolean;
  api: KanbanApi;
  onChanged: () => Promise<void>;
  onWriteError: (error: unknown) => unknown;
  onToast: (message: string) => void;
  inputRef: React.RefObject<React.ComponentRef<typeof TextInput> | null>;
  onComposerLayout: (y: number) => void;
}

type RequeueFailure = { message: string; retry?: () => Promise<KanbanTask> };

export function TaskComments({
  task, comments, workflow, readOnly, api, onChanged, onWriteError, onToast, inputRef, onComposerLayout,
}: TaskCommentsProps) {
  const { theme } = useTheme();
  const profiles = useProfiles();
  const nameOf = useAgentName();
  const [body, setBody] = useState('');
  const [sending, setSending] = useState<'comment' | 'requeue' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [requeueFailure, setRequeueFailure] = useState<RequeueFailure | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [focused, setFocused] = useState(false);
  const busyRef = useRef(false);

  const taskId = task.id;
  useEffect(() => {
    setBody('');
    setSending(null);
    setError(null);
    setRequeueFailure(null);
    setRetrying(false);
    setFocused(false);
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

  const agentProfile = (author: string) => {
    const raw = (author ?? '').trim();
    if (!raw) return null;
    return profiles.find((profile) =>
      profile.name === raw || profile.display_name === raw) ?? null;
  };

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
    <View style={{ paddingTop: 2 }}>
      <SectionHeading title={`コメント ${sorted.length}`} />
      {sorted.length ? (
        <View style={{ gap: 12, paddingTop: 6 }}>
          {sorted.map((comment) => {
            const profile = agentProfile(comment.author);
            const display = profile ? nameOf(profile.name) : (comment.author ?? '').trim();
            const time = formatTaskTime(comment.created_at);
            if (!profile) {
              return (
                <View key={comment.id} style={{ alignItems: 'flex-end', gap: 3 }}>
                  <View style={{
                    maxWidth: '86%', paddingHorizontal: 14, paddingVertical: 10,
                    borderRadius: 20, borderBottomRightRadius: 6, backgroundColor: theme.inv,
                  }}>
                    <Markdown text={comment.body} variant="document"
                      base={{ fontSize: 15, lineHeight: 24, color: theme.invfg, linkColor: theme.invfg }} />
                  </View>
                  <Text style={{ ...fontStyle('400'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>
                    {[display || '投稿者不明', time].filter(Boolean).join('・')}
                  </Text>
                </View>
              );
            }
            return (
              <View key={comment.id} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                <View style={{ marginTop: 2 }}>
                  <AssigneeFace name={profile.name} size={32} />
                </View>
                <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-start', gap: 3 }}>
                  <View style={{
                    maxWidth: '94%', paddingHorizontal: 14, paddingVertical: 10,
                    borderRadius: 20, borderTopLeftRadius: 6, backgroundColor: theme.fill,
                  }}>
                    <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg2, marginBottom: 2 }}>
                      {display}
                    </Text>
                    <Markdown text={comment.body} variant="document" base={{ fontSize: 15, lineHeight: 24, color: theme.fg }} />
                  </View>
                  {time ? (
                    <Text style={{ ...fontStyle('400'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>{time}</Text>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      ) : (
        <Text style={{ paddingHorizontal: 2, paddingTop: 4, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          コメントはまだありません。
        </Text>
      )}

      {canWrite ? (
        <View onLayout={(e) => onComposerLayout(e.nativeEvent.layout.y)} style={{ gap: 10, paddingTop: 14 }}>
          {requeueMessage ? (
            <Notice tone="error" text={requeueMessage}
              action={retryAllowed && !retrying ? '再試行' : undefined}
              onAction={() => void retryRequeue()} />
          ) : null}
          {error ? <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} /> : null}
          <View style={{
            minHeight: 76, paddingHorizontal: 16, paddingVertical: 13, borderRadius: 18, backgroundColor: theme.fill,
            ...(focused ? { boxShadow: `0 0 0 2.5px ${theme.fg}` } : null),
          }}>
            <TextInput
              ref={inputRef}
              multiline
              value={body}
              onChangeText={(value) => { setBody(value); if (error) setError(null); }}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              editable={!busy}
              placeholder="コメントを書く（Markdown 可）"
              placeholderTextColor={theme.fg2}
              accessibilityLabel="コメント"
              cursorColor={theme.fg}
              selectionColor={theme.badge}
              style={{
                minHeight: 50, maxHeight: 180, padding: 0, textAlignVertical: 'top',
                ...fontStyle('400'), fontSize: 16, lineHeight: 24, color: theme.fg,
              }}
            />
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {showRequeue ? (
              <SecondaryButton
                label={sending === 'requeue' ? '再開中…' : 'コメントして再開'}
                disabled={!trimmed || busy}
                onPress={() => void submitRequeue()}
                style={{ flex: 1.6, height: 48 }}
              />
            ) : null}
            <PrimaryButton
              label="送信"
              icon="send"
              busy={sending === 'comment'}
              disabled={!trimmed || busy}
              onPress={() => void submitComment()}
              style={{ flex: 1, height: 48, borderRadius: 24 }}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}
