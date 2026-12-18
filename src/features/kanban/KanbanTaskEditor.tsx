import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, ScrollView, Text, TextInput, View } from 'react-native';
import { AppIcon, AppSwitch, BottomSheet, ConfirmDialog, FieldNote, PrimaryButton, TextField, hapticSuccess } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { ActionError, KeyboardSpace, TaskFields } from './KanbanParts';
import { isRunning } from './logic';
import type { KanbanTask } from './types';
import type { UseKanbanResult, UseKanbanTaskResult } from './useKanban';

type Props = { visible: boolean; names: string[]; onClose: () => void } & (
  | { task?: undefined; createTask: UseKanbanResult['createTask']; onCreated: () => void }
  | { task: KanbanTask; updateTask: UseKanbanTaskResult['updateTask'] }
);

export function KanbanTaskEditor(props: Props) {
  const { task, visible, names, onClose } = props;
  const { theme } = useTheme();
  const bodyField = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [assignee, setAssignee] = useState<string | null>(null);
  const [priority, setPriority] = useState(0);
  const [triage, setTriage] = useState(false);
  const [sending, setSending] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  // `task` is the snapshot taken when Edit was tapped, not the result of a later refresh.
  useEffect(() => {
    if (!visible) return;
    setTitle(task?.title ?? ''); setBody(task?.body ?? ''); setAssignee(task?.assignee ?? null);
    setPriority(task?.priority ?? 0); setTriage(false); setError(null); setWarning(null); setDiscard(false);
  }, [visible, task]);
  const dirty = title !== (task?.title ?? '') || body !== (task?.body ?? '') || assignee !== (task?.assignee ?? null)
    || priority !== (task?.priority ?? 0) || triage;
  const close = () => {
    if (sending) return;
    Keyboard.dismiss();
    if (dirty && !warning) setDiscard(true); else onClose();
  };
  const submit = async () => {
    if (sending || !title.trim() || !dirty) return;
    Keyboard.dismiss(); setSending(true); setError(null);
    // Do not overwrite fields that may have changed on the server while editing.
    const result = props.task ? await props.updateTask({
      title: title !== props.task.title ? title.trim() : undefined,
      body: body !== (props.task.body ?? '') ? body : undefined,
      assignee: assignee !== props.task.assignee ? assignee : undefined,
      priority: priority !== props.task.priority ? priority : undefined,
    }) : await props.createTask({ title: title.trim(), body, assignee, priority, triage });
    setSending(false);
    if (!result.ok) { setError(result.error || 'タスクを保存できませんでした'); return; }
    hapticSuccess();
    if (!props.task) props.onCreated();
    if ('warning' in result && typeof result.warning === 'string' && result.warning) setWarning(result.warning);
    else onClose();
  };

  return <BottomSheet title={warning ? 'タスクを追加しました' : task ? 'タスクを編集' : 'タスクを追加'} visible={visible} onClose={close}>
    <ScrollView keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: 4, paddingVertical: 12, gap: 16 }}>
      {warning ? <FieldNote alert icon={<AppIcon name="triangle-alert" size={18} color={theme.yellow} />}>{warning}</FieldNote> : <>
        <TextField label="タイトル（必須）" value={title} onChangeText={setTitle} editable={!sending}
          returnKeyType="next" onSubmitEditing={() => bodyField.current?.focus()} />
        <View style={{ gap: 6 }}>
          <Text style={{ paddingHorizontal: 4, ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>本文</Text>
          <TextInput ref={bodyField} accessibilityLabel="本文" multiline editable={!sending} value={body} onChangeText={setBody}
            cursorColor={theme.fg} selectionColor={theme.badge} textAlignVertical="top"
            style={{ minHeight: 104, maxHeight: 180, padding: 14, borderRadius: 16, ...fontStyle(),
              fontSize: 16, lineHeight: 24, color: theme.fg, backgroundColor: theme.fill }} />
        </View>
        <View>
          <TaskFields names={names} assignee={assignee} priority={priority} running={isRunning(task)} disabled={sending}
            onAssign={setAssignee} onPriority={setPriority} />
          {!task && <View style={{ marginTop: 6, flexDirection: 'row', gap: 12, alignItems: 'center', paddingRight: 4 }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ ...fontStyle('500'), paddingLeft: 4, fontSize: 15, lineHeight: 22, color: theme.fg }}>仕分けに追加</Text>
              <FieldNote>実行前に内容を確認・分割します。</FieldNote>
            </View>
            <AppSwitch label="仕分けに追加" value={triage} onValueChange={setTriage} disabled={sending} />
          </View>}
        </View>
      </>}
    </ScrollView>
    <View style={{ width: '100%', maxWidth: 760, alignSelf: 'center', gap: 10, paddingTop: 8 }}>
      {error && <ActionError message={error} />}
      <PrimaryButton label={warning ? '閉じる' : task ? '保存' : '追加'} onPress={warning ? onClose : submit}
        busy={sending} disabled={!warning && (!title.trim() || !dirty)} style={{ height: 'auto', minHeight: 52, paddingVertical: 10 }} />
    </View>
    <KeyboardSpace />
    <ConfirmDialog visible={discard} title="入力内容を破棄しますか？" body="保存していない内容は失われます。"
      confirmLabel="破棄" confirmIcon="trash-2" onCancel={() => setDiscard(false)} onConfirm={() => { setDiscard(false); onClose(); }} />
  </BottomSheet>;
}
