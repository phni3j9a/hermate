// Reassign sheet shared by the task detail's execution actions and the board
// diagnostics sheet: pick a profile (or 未割当), optionally give a reason, and
// reclaim a running worker first by default (Desktop's `reassignTask` default).
// The API method nudges the dispatcher; callers only refresh state.
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  PrimaryButton, SecondaryButton,
} from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type {
  KanbanAssignee, KanbanProfile, KanbanReassignResult, KanbanWorkflow,
} from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { Field, Notice, Note } from '../connectors/parts';
import { KeyboardSheet } from '../vault/parts';
import { describeKanbanFailure } from './kanban-logic';
import { assigneeProfileNames } from './kanban-phase3-logic';
import { AssigneeFace, ChoiceRow, SectionTitle, ToggleRow, useAgentName } from './parts';

export interface KanbanTaskReassignTarget {
  id: string;
  title?: string | null;
  assignee?: string | null;
  status?: string | null;
}

export interface TaskReassignSheetProps {
  visible: boolean;
  target: KanbanTaskReassignTarget | null;
  profiles: KanbanProfile[];
  assignees: KanbanAssignee[];
  readOnly: boolean;
  api: KanbanApi;
  workflow: KanbanWorkflow;
  onClose: () => void;
  /** Called after a successful reassign; refresh the owning screen here. */
  onDone: (result: KanbanReassignResult) => Promise<void> | void;
  /** Optional screen-level error hook (conflict notice / refetch). */
  onWriteError?: (error: unknown) => unknown;
}

export function TaskReassignSheet({
  visible, target, profiles, assignees, readOnly, api, workflow, onClose, onDone, onWriteError,
}: TaskReassignSheetProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const nameOf = useAgentName();
  const [selected, setSelected] = useState('');
  const [reason, setReason] = useState('');
  const [reclaimFirst, setReclaimFirst] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  const targetId = target?.id ?? '';
  const archived = target?.status === workflow.archived || target?.status === 'archived';
  useEffect(() => {
    if (!visible) return;
    setSelected((target?.assignee ?? '').trim());
    setReason('');
    setReclaimFirst(true);
    setBusy(false);
    setError(null);
    busyRef.current = false;
  }, [visible, targetId]);

  useEffect(() => {
    if ((readOnly || archived) && visible) onClose();
  }, [readOnly, archived, visible, onClose]);

  const agentNames = assigneeProfileNames(profiles, assignees);
  const current = (target?.assignee ?? '').trim();
  const running = target?.status === 'running';
  const scrollMax = Math.max(170, Math.min(height * 0.56, height - 190));

  const submit = async () => {
    if (!visible || !target || busyRef.current || readOnly || archived) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await api.reassignTask(target.id, selected.trim(), {
        reclaimFirst,
        reason: reason.trim() || undefined,
      });
      busyRef.current = false;
      setBusy(false);
      onClose();
      await onDone(result);
    } catch (e) {
      busyRef.current = false;
      setBusy(false);
      onWriteError?.(e);
      setError(describeKanbanFailure(e, workflow));
    }
  };

  return (
    <KeyboardSheet visible={visible && !readOnly && !archived && !!target} onClose={() => { if (!busy) onClose(); }} title="担当を変更">
      <ScrollView style={{ maxHeight: scrollMax }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 12, paddingTop: 4, paddingBottom: 8 }}>
          {target?.title ? (
            <View style={{ borderRadius: 18, backgroundColor: theme.fill, paddingHorizontal: 14, paddingVertical: 12, gap: 2 }}>
              <Text numberOfLines={2} style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{target.title}</Text>
              <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>
                {`現在の担当: ${current ? nameOf(current) : '未割当'}`}
              </Text>
            </View>
          ) : null}
          {error ? <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} /> : null}

          <View style={{ gap: 4 }}>
            <SectionTitle>担当プロファイル</SectionTitle>
            <View accessibilityRole="radiogroup" accessibilityLabel="再割当先の担当">
              <ChoiceRow first title="未割当" subtitle="担当を外します（既定の担当が設定されている場合は自動で割り当てられることがあります）"
                selected={selected === ''}
                leading={(
                  <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ ...fontStyle('600'), fontSize: 13, color: theme.fg2 }}>–</Text>
                  </View>
                )}
                onPress={() => { setSelected(''); if (error) setError(null); }} />
              {agentNames.map((name) => {
                const display = nameOf(name);
                return (
                  <ChoiceRow key={name} title={display} subtitle={display !== name ? name : undefined}
                    leading={<AssigneeFace name={name} size={28} />} selected={selected === name}
                    accessibilityLabel={`担当: ${display}`}
                    onPress={() => { setSelected(name); if (error) setError(null); }} />
                );
              })}
            </View>
          </View>

          <Field flat label="理由（任意）" value={reason} onChangeText={(value) => { setReason(value); if (error) setError(null); }}
            placeholder="例: モデルが応答しないため別の担当へ" />

          {running ? (
            <ToggleRow first title="先に実行権を回収"
              subtitle={reclaimFirst ? '実行中のワーカーを停止してから再割当します。' : 'オフのままでは実行中のタスクは再割当できません。'}
              value={reclaimFirst} onValueChange={setReclaimFirst} disabled={busy} />
          ) : null}

          <Note icon="info">
            {running
              ? (reclaimFirst
                ? '実行中のワーカーを停止してから再割当します。ディスパッチャに反映されます。'
                : '実行中のタスクは先に実行権を回収しない限り再割当できません。')
              : '再割当するとディスパッチャに反映されます。'}
          </Note>
        </View>
      </ScrollView>
      <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
        <SecondaryButton label="キャンセル" disabled={busy} onPress={onClose} />
        <PrimaryButton label={busy ? '再割当中…' : '再割当'} busy={busy} disabled={busy}
          onPress={() => void submit()} style={{ flex: 1, height: 48, borderRadius: 24 }} />
      </View>
    </KeyboardSheet>
  );
}
