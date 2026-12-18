import React, { useRef, useState } from 'react';
import { Keyboard, RefreshControl, ScrollView, SectionList, Text, TextInput, View } from 'react-native';
import {
  AppIcon, BottomSheet, ConfirmDialog, FieldNote, PrimaryButton, SectionLabel, Spinner, Tap, hapticSuccess,
} from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { ActionError, KanbanLoadState, KeyboardSpace, Options, PropertyRow, TaskFields } from './KanbanParts';
import { statusName, TaskStatus } from './KanbanTaskCard';
import { KanbanTaskEditor } from './KanbanTaskEditor';
import { isRunning, manualStatusOptions, taskTimeLabel } from './logic';
import type { KanbanActionResult, KanbanComment, KanbanEvent, KanbanRun, KanbanTask } from './types';
import { useKanbanTask } from './useKanban';

type Props = { slug: string; id: string; names: string[]; visible: boolean; onClose: () => void };
const centered = { width: '100%', maxWidth: 760, alignSelf: 'center' } as const;
const button = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;

export function KanbanTaskSheet(props: Props) {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [discard, setDiscard] = useState(false);
  const close = () => {
    if (busy) return;
    Keyboard.dismiss();
    if (comment.trim()) setDiscard(true); else props.onClose();
  };
  return <BottomSheet title="タスクの詳細" visible={props.visible} onClose={close}>
    <TaskDetail {...props} comment={comment} setComment={setComment} busy={busy} setBusy={setBusy} />
    <ConfirmDialog visible={discard} title="コメントを破棄しますか？" body="入力したコメントはまだ送信されていません。"
      confirmLabel="破棄" confirmIcon="trash-2" onCancel={() => setDiscard(false)}
      onConfirm={() => { setDiscard(false); setComment(''); props.onClose(); }} />
  </BottomSheet>;
}

function blockReason(task: KanbanTask, events: KanbanEvent[]) {
  if (task.status !== 'blocked') return null;
  const blocked = events.filter(event => event.kind === 'blocked').sort((a, b) => b.id - a.id)[0];
  const reason = blocked?.payload?.reason ?? blocked?.payload?.block_reason;
  return task.blockReason || (typeof reason === 'string' && reason) || task.latestSummary;
}

// Mounted inside BottomSheet: closing the sheet also unregisters its detail refresh listener.
function TaskDetail({ slug, id, names, onClose, comment, setComment, busy, setBusy }: Props & {
  comment: string; setComment: (value: string) => void; busy: boolean; setBusy: (value: boolean) => void;
}) {
  const { theme } = useTheme();
  const detail = useKanbanTask(slug, id);
  const { task, comments, events, runs, refreshing, refresh } = detail;
  const [editing, setEditing] = useState<KanbanTask | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<SectionList<KanbanRun | KanbanComment>>(null);
  const change = async (action: () => Promise<KanbanActionResult<unknown>>) => {
    if (busy) return false;
    Keyboard.dismiss(); setError(null); setBusy(true);
    const result = await action();
    setBusy(false);
    if (!result.ok) { setError(result.error || '変更できませんでした'); return false; }
    hapticSuccess();
    return true;
  };
  const send = async () => {
    if (!comment.trim() || !await change(() => detail.addComment(comment.trim()))) return;
    setComment('');
    requestAnimationFrame(() => list.current?.getScrollResponder()?.scrollToEnd({ animated: false }));
  };
  if (!task || detail.unavailable) return <ScrollView contentContainerStyle={centered}><KanbanLoadState {...detail} /></ScrollView>;
  const options = manualStatusOptions(task.status);
  const reason = blockReason(task, events);
  const off = busy || refreshing;
  const meta = { ...fontStyle(), ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const text = { ...fontStyle(), fontSize: 15, lineHeight: 24, color: theme.fg };
  const heading = { height: 'auto', minHeight: 40 } as const;
  const sendDisabled = off || !comment.trim();
  return <>
    <SectionList<KanbanRun | KanbanComment> ref={list} stickySectionHeadersEnabled={false} keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag" contentContainerStyle={[centered, { paddingBottom: 8 }]} showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing && !busy} enabled={!busy} onRefresh={() => void refresh()}
        colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />}
      ListHeaderComponent={<>
        {detail.error && <ActionError message={`${detail.error}。前回の内容を表示しています。`} />}
        <View style={{ flexDirection: 'row', gap: 4, alignItems: 'center', paddingLeft: 4 }}>
          <Text selectable style={[meta, { flex: 1 }]}>{task.id}</Text>
          <Tap accessibilityLabel="タスクを編集" accessibilityState={{ disabled: off }} disabled={off} style={button}
            onPress={() => { Keyboard.dismiss(); setEditing(task); }}><AppIcon name="square-pen" size={20} /></Tap>
          <Tap accessibilityLabel="タスクを削除" accessibilityState={{ disabled: off }} disabled={off} style={button}
            onPress={() => { Keyboard.dismiss(); setDeleting(true); }}><AppIcon name="trash-2" size={20} color={theme.red} /></Tap>
        </View>
        <Text selectable accessibilityRole="header" style={{ paddingHorizontal: 4, ...fontStyle('600'), fontSize: 20, lineHeight: 30, color: theme.fg }}>
          {task.title || task.id}
        </Text>
        <PropertyRow label="ステータス" value={statusName(task.status)} expanded={changing} disabled={off || !options.length}
          onPress={() => { Keyboard.dismiss(); setError(null); setChanging(true); }}><TaskStatus status={task.status} /></PropertyRow>
        {!!reason && <View style={{ backgroundColor: theme.warnbg, borderRadius: 16, padding: 12 }}>
          <Text selectable style={[text, { color: theme.warnfg }]}>ブロックの理由: {reason}</Text>
        </View>}
        <TaskFields names={names} assignee={task.assignee} priority={task.priority} running={isRunning(task)} disabled={off}
          onAssign={name => void change(() => detail.assign(name))} onPriority={priority => void change(() => detail.updateTask({ priority }))} />
        {([['本文', task.body], ['最新の要約', task.latestSummary !== reason && task.latestSummary], ['結果', task.result]] as const)
          .map(([label, value]) => value ? <View key={label}>
            <SectionLabel inset={4} style={heading}>{label}</SectionLabel>
            <Text selectable style={[text, { paddingHorizontal: 4 }]}>{value}</Text>
          </View> : null)}
      </>}
      sections={[{ title: '実行履歴', data: runs }, { title: 'コメント', data: comments }]}
      keyExtractor={row => String(row.id)}
      renderSectionHeader={({ section }) => <SectionLabel inset={4} style={heading}>{`${section.title} · ${section.data.length}`}</SectionLabel>}
      renderItem={({ item }) => <View style={{ marginBottom: 8, padding: 12, borderRadius: 16, gap: 4, backgroundColor: theme.fill }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10 }}>
          <Text style={{ flexGrow: 1, flexShrink: 1, ...fontStyle('600'), color: theme.fg, fontSize: 14, lineHeight: 22 }}>
            {'author' in item ? item.author || '不明' : item.profile || `#${item.id}`}
          </Text>
          {'status' in item && <TaskStatus status={item.status || item.outcome || 'unknown'} />}
          <Text style={meta}>{taskTimeLabel('createdAt' in item ? item.createdAt : item.startedAt)}</Text>
        </View>
        {'body' in item ? <Text selectable style={text}>{item.body}</Text> : <>
          {!!item.summary && <Text selectable style={text}>{item.summary}</Text>}
          {!!item.error && <ActionError message={item.error} />}
        </>}
      </View>} />
    <View style={[centered, { gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: theme.line }]}>
      {!changing && error && <ActionError message={error} />}
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
        <TextInput value={comment} onChangeText={setComment} placeholder="コメントを追加" accessibilityLabel="コメントを追加"
          editable={!busy} multiline placeholderTextColor={theme.fg2} cursorColor={theme.fg} selectionColor={theme.badge}
          style={[text, { flex: 1, minHeight: 46, maxHeight: 118, paddingVertical: 11, paddingHorizontal: 16, borderRadius: 23, backgroundColor: theme.fill }]} />
        <Tap accessibilityLabel="コメントを送信" accessibilityState={{ disabled: sendDisabled, busy }} disabled={sendDisabled} onPress={send}
          style={[button, { backgroundColor: sendDisabled ? theme.fill : theme.inv, borderRadius: 22 }]}>
          {busy ? <Spinner /> : <AppIcon name="arrow-up" size={22} color={sendDisabled ? theme.fg2 : theme.invfg} />}
        </Tap>
      </View>
    </View>
    {!editing && !changing && <KeyboardSpace />}
    <KanbanTaskEditor visible={!!editing} names={names} task={editing ?? task} updateTask={detail.updateTask} onClose={() => setEditing(null)} />
    <BottomSheet visible={changing} title="ステータスを変更" onClose={() => { if (!busy) { setChanging(false); setError(null); } }}>
      <StatusForm options={options} busy={busy} error={error} onSave={async (status, blockReason) => {
        if (await change(() => detail.setStatus(status, { blockReason }))) setChanging(false);
      }} />
    </BottomSheet>
    <ConfirmDialog visible={deleting} title="タスクを削除しますか？" body="コメントや実行履歴も削除されます。この操作は取り消せません。"
      confirmLabel="削除" confirmIcon="trash-2" onCancel={() => setDeleting(false)} onConfirm={async () => {
        setDeleting(false);
        if (await change(detail.deleteTask)) { setComment(''); onClose(); }
      }} />
  </>;
}

function StatusForm({ options, busy, error, onSave }: {
  options: string[]; busy: boolean; error: string | null; onSave: (status: string, blockReason?: string) => void;
}) {
  const { theme } = useTheme();
  const [status, setStatus] = useState('');
  const [reason, setReason] = useState('');
  const blocked = status === 'blocked';
  return <>
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={centered}>
      {blocked ? <View style={{ gap: 6, paddingBottom: 8 }}>
        <PropertyRow label="変更先" value={statusName(status)} disabled={busy} expanded={false}
          onPress={() => { Keyboard.dismiss(); setStatus(''); }} />
        <FieldNote>ブロックの理由（必須）</FieldNote>
        <TextInput accessibilityLabel="ブロックの理由（必須）" multiline value={reason} onChangeText={setReason} editable={!busy}
          cursorColor={theme.fg} selectionColor={theme.badge} textAlignVertical="top"
          style={{ minHeight: 84, maxHeight: 140, padding: 12, borderRadius: 16, ...fontStyle(),
            fontSize: 16, lineHeight: 24, color: theme.fg, backgroundColor: theme.fill }} />
      </View> : <Options label="変更先" options={options.map(value => ({ value, label: statusName(value) }))}
        selected={status} disabled={busy} onSelect={setStatus} />}
    </ScrollView>
    <View style={[centered, { gap: 10, paddingTop: 10 }]}>
      {error && <ActionError message={error} />}
      <PrimaryButton label="変更" busy={busy} disabled={!options.includes(status) || (blocked && !reason.trim())}
        style={{ height: 'auto', minHeight: 52, paddingVertical: 10 }} onPress={() => onSave(status, blocked ? reason.trim() : undefined)} />
    </View>
    <KeyboardSpace />
  </>;
}
