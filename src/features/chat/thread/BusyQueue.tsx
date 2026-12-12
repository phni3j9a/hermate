import React, { useState } from 'react';
import { Keyboard, ScrollView, Text, TextInput, View } from 'react-native';
import { AppIcon, BottomSheet, ConfirmDialog, FieldNote, PressableRow, PrimaryButton, Spinner, TextButton } from '../../../components';
import { fontStyle, useTheme } from '../../../theme';
import type { BusyQueueState } from '../hooks/useBusyQueue';
import type { QueueRow } from '../logic/queue';
import { InlineNotice } from './ChatBanner';

const status = (row: QueueRow) => row.steering ? '補足に転送中' : row.status === 'queued' ? '予約中' : row.status === 'started' ? '開始済み' : '不明';

function Panel({ queue }: { queue: BusyQueueState }) {
  const { theme } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const title = `予約 ${queue.rows.length}件`;
  return (
    <View style={{ marginHorizontal: 14, paddingHorizontal: 14, borderRadius: 18, backgroundColor: theme.surface, boxShadow: theme.elev }}>
      <PressableRow accessibilityLabel={title} accessibilityState={{ expanded }} onPress={() => {
        if (!expanded) Keyboard.dismiss();
        setExpanded(!expanded);
      }} style={{ minHeight: 44, flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <AppIcon name="clock" size={16} color={theme.fg2} />
        <Text style={{ flex: 1, ...fontStyle('600'), color: theme.fg, fontSize: 14 }}>{title}</Text>
        {queue.working && !queue.dialog ? <Spinner size={16} /> : null}
        <AppIcon name={expanded ? 'chevron-down' : 'chevron-right'} size={16} color={theme.fg2} />
      </PressableRow>
      {expanded && <ScrollView style={{ maxHeight: 208 }} keyboardShouldPersistTaps="handled">
        {queue.rows.map((row, index) => (
          <View key={row.admissionId} style={{ paddingTop: 10, borderTopWidth: 1, borderColor: theme.line }}>
            <Text numberOfLines={2} style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg }}>{row.text || '添付ファイル'}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', minHeight: 44 }}>
              <Text style={{ flexGrow: 1, ...fontStyle(), fontSize: 13, color: theme.fg2 }}>{status(row)}</Text>
              {([
                ['編集', row.canEdit, queue.edit], ['補足へ', row.canPromote, queue.promote], ['取消', row.canCancel, queue.cancel],
              ] as const).map(([label, enabled, run]) => enabled && (
                <TextButton key={label} label={label} accessibilityLabel={`${index + 1}件目の予約を${label}`} disabled={queue.disabled}
                  style={{ paddingHorizontal: 10, opacity: queue.disabled ? 0.5 : 1 }} onPress={() => run(row)} />
              ))}
            </View>
          </View>
        ))}
      </ScrollView>}
    </View>
  );
}

type Props = {
  queue: BusyQueueState;
  text: string;
  hasAttachments: boolean;
  canSend: boolean;
  onReserve: () => void;
  onSteered: () => void;
};

/** The composer keeps the draft until a choice succeeds. Only a reservation uses the screen's normal send path. */
export function BusyQueue({ queue, text, hasAttachments, canSend, onReserve, onSteered }: Props) {
  const { theme } = useTheme();
  const { dialog, error, working, disabled, dismiss } = queue;
  const interrupt = dialog?.kind === 'cancel' && dialog.row.cancelInterrupts;
  const fallback = dialog?.kind === 'choice' && dialog.undelivered;
  const blocked = disabled || !canSend;
  const reason = hasAttachments ? '添付がある場合は補足できません' : !queue.canSteer ? '対象の実行を確認できません' : null;
  return <>
    {!dialog && error && <InlineNotice message={error} onDismiss={dismiss} />}
    {!!queue.rows.length && <Panel queue={queue} />}
    <BottomSheet visible={dialog?.kind === 'choice'} title="送信方法" onClose={dismiss}>
      {error && <FieldNote alert>{error}</FieldNote>}
      {working && <Spinner size={18} />}
      {([
        { label: '今の実行へ補足する', detail: reason || '進行中の依頼に追加の指示を伝えます', icon: 'message-circle',
          disabled: blocked || !!reason || !text, hidden: fallback,
          run: async () => { if (await queue.steer(text)) onSteered(); } },
        { label: fallback ? '予約として送る' : '順番待ちに予約する', detail: '先の依頼が終わると、新しい依頼として実行します', icon: 'clock',
          disabled: blocked, hidden: false, run: () => { dismiss(); onReserve(); } },
      ] as const).map((item) => !item.hidden && (
        <PressableRow key={item.label} accessibilityLabel={item.label} accessibilityHint={item.detail} accessibilityState={{ disabled: item.disabled }}
          disabled={item.disabled} onPress={item.run} style={{ padding: 12, flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <AppIcon name={item.icon} size={19} color={item.disabled ? theme.fg2 : theme.fg} />
          <View style={{ flex: 1 }}>
            <Text style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: item.disabled ? theme.fg2 : theme.fg }}>{item.label}</Text>
            <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>{item.detail}</Text>
          </View>
        </PressableRow>
      ))}
    </BottomSheet>
    <BottomSheet visible={dialog?.kind === 'edit'} title="予約を編集" onClose={dismiss}>
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={{ paddingTop: 12, gap: 12 }}>
        <TextInput accessibilityLabel="予約内容" multiline editable={!working} value={dialog?.kind === 'edit' ? dialog.text : ''}
          onChangeText={queue.change} cursorColor={theme.fg} selectionColor={theme.badge}
          style={{ minHeight: 88, maxHeight: 154, textAlignVertical: 'top', padding: 12, borderRadius: 16, backgroundColor: theme.fill,
            ...fontStyle(), fontSize: 16, lineHeight: 22, color: theme.fg }} />
        <FieldNote alert={!!error}>{error || '保存すると予約の最後に移動します'}</FieldNote>
        <PrimaryButton label="保存" busy={working} disabled={disabled || !queue.canSave} onPress={queue.save} />
      </ScrollView>
    </BottomSheet>
    <ConfirmDialog visible={dialog?.kind === 'cancel'} title={interrupt ? '実行を中断しますか？' : '予約を取り消しますか？'}
      body={interrupt ? 'この予約はすでに開始されています。\n取り消すと現在の実行を中断します。' : '取消が届く前にこの予約が開始された場合は、その実行を中断します。'}
      confirmLabel={interrupt ? '実行を中断' : '予約を取消'} confirmIcon="x" onConfirm={queue.confirm} onCancel={dismiss} />
  </>;
}
