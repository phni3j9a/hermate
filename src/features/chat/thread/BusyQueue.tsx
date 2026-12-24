// Busy queue and steer flow (#147 / #229 design): a paper list of reservations above the ink dock (edit / promote
// to supplement / cancel), the supplement-vs-reserve choice sheet, the edit sheet and the cancel confirmation.
import React from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import {
  AppIcon, BottomSheet, ConfirmDialog, FieldNote, PressableRow, PrimaryButton, SecondaryButton, Spinner, Tap,
} from '../../../components';
import { fontStyle, useTheme } from '../../../theme';
import type { BusyQueueState } from '../hooks/useBusyQueue';
import { InlineNotice } from './ChatBanner';

function Panel({ queue }: { queue: BusyQueueState }) {
  const { theme } = useTheme();
  const title = `予約 ${queue.rows.length}件`;
  return (
    <View accessibilityLabel={title} style={{ marginHorizontal: 12, marginTop: 6, marginBottom: 2, padding: 6,
      borderRadius: 24, backgroundColor: theme.surface, boxShadow: theme.elev2, maxHeight: 244 }}>
      <View style={{ minHeight: 38, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <AppIcon name="clock" size={16} strokeWidth={2} color={theme.fg2} />
        <Text accessibilityRole="header" style={{ flex: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{title}</Text>
        {queue.working && !queue.dialog ? <Spinner size={16} /> : null}
      </View>
      <ScrollView style={{ maxHeight: 188 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {queue.rows.map((row, index) => (
          <View key={row.admissionId} style={{ paddingHorizontal: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: theme.line }}>
            <Text numberOfLines={2} style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg }}>{row.text || '添付ファイル'}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44 }}>
              <Text style={{ flex: 1, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>予約中</Text>
              {row.canEdit ? (
                <Tap accessibilityRole="button" accessibilityLabel={`${index + 1}件目の予約を編集`} accessibilityState={{ disabled: queue.disabled }}
                  disabled={queue.disabled} onPress={() => queue.edit(row)}
                  style={{ minHeight: 44, minWidth: 44, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', opacity: queue.disabled ? 0.5 : 1 }}>
                  <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>編集</Text>
                </Tap>
              ) : null}
              {row.canPromote ? (
                <Tap accessibilityRole="button" accessibilityLabel={`${index + 1}件目の予約を補足へ`} accessibilityState={{ disabled: queue.disabled }}
                  disabled={queue.disabled} onPress={() => queue.promote(row)}
                  style={{ minHeight: 44, minWidth: 44, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', opacity: queue.disabled ? 0.5 : 1 }}>
                  <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>補足へ</Text>
                </Tap>
              ) : null}
              {row.canCancel ? (
                <Tap accessibilityRole="button" accessibilityLabel={`${index + 1}件目の予約を取り消す`} accessibilityState={{ disabled: queue.disabled }}
                  disabled={queue.disabled} onPress={() => queue.cancel(row)}
                  style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', opacity: queue.disabled ? 0.5 : 1 }}>
                  <AppIcon name="x" size={18} strokeWidth={2.6} color={theme.fg} />
                </Tap>
              ) : null}
            </View>
          </View>
        ))}
      </ScrollView>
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
  const fallback = dialog?.kind === 'choice' && dialog.undelivered;
  const blocked = disabled || !canSend;
  const reason = hasAttachments ? '添付がある場合は補足できません' : !queue.canSteer ? '対象の実行を確認できません' : null;
  return <>
    {!dialog && error && <InlineNotice message={error} onDismiss={dismiss} />}
    {!!queue.rows.length && <Panel queue={queue} />}
    <BottomSheet visible={dialog?.kind === 'choice'} title="作業中です。送信方法を選択" onClose={dismiss}>
      {error && <FieldNote alert>{error}</FieldNote>}
      {working && <Spinner size={18} />}
      {([
        { label: '現在の作業に補足する', detail: reason || '進行中の依頼に追加の指示を伝えます', icon: 'message-circle',
          disabled: blocked || !!reason || !text, hidden: fallback,
          run: async () => { if (await queue.steer(text)) onSteered(); } },
        { label: fallback ? '予約として送る' : '次の依頼として予約する', detail: '前の依頼が完了すると、新しい依頼として実行します', icon: 'clock',
          disabled: blocked, hidden: false, run: () => { dismiss(); onReserve(); } },
      ] as const).map((item) => !item.hidden && (
        <PressableRow key={item.label} accessibilityLabel={item.label} accessibilityHint={item.detail} accessibilityState={{ disabled: item.disabled }}
          disabled={item.disabled} onPress={item.run} style={{ padding: 12, flexDirection: 'row', gap: 12, alignItems: 'center', opacity: item.disabled ? 0.55 : 1 }}>
          <AppIcon name={item.icon} size={19} strokeWidth={2} color={item.disabled ? theme.fg2 : theme.fg} />
          <View style={{ flex: 1 }}>
            <Text style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: item.disabled ? theme.fg2 : theme.fg }}>{item.label}</Text>
            <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>{item.detail}</Text>
          </View>
        </PressableRow>
      ))}
    </BottomSheet>
    <BottomSheet visible={dialog?.kind === 'edit'} title="予約を編集" onClose={dismiss} avoidKeyboard>
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={{ paddingTop: 12, gap: 12 }}>
        <TextInput accessibilityLabel="予約の内容" multiline editable={!working} value={dialog?.kind === 'edit' ? dialog.text : ''}
          onChangeText={queue.change} cursorColor={theme.fg} selectionColor={theme.badge}
          style={{ minHeight: 88, maxHeight: 154, textAlignVertical: 'top', padding: 12, borderRadius: 18, backgroundColor: theme.fill,
            ...fontStyle(), fontSize: 16, lineHeight: 22, color: theme.fg }} />
        <FieldNote alert={!!error}>{error || '保存すると、予約の最後に移動します。'}</FieldNote>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <SecondaryButton label="キャンセル" onPress={dismiss} style={{ flex: 1 }} />
          <PrimaryButton label="保存" busy={working} disabled={disabled || !queue.canSave} onPress={queue.save} style={{ flex: 1 }} />
        </View>
      </ScrollView>
    </BottomSheet>
    <ConfirmDialog visible={dialog?.kind === 'cancel'} title="予約を取り消しますか？"
      body="取り消しが届く前に始まっていた場合は、その実行を中断します。"
      confirmLabel="予約を取り消す" confirmIcon="x" onConfirm={queue.confirm} onCancel={dismiss} />
  </>;
}
