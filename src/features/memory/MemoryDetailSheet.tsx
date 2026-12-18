import React, { useEffect, useEffectEvent, useState } from 'react';
import { Keyboard, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BottomSheet, ConfirmDialog, DangerButton, FieldNote, PrimaryButton, SecondaryButton, Spinner, TextButton, useKeyboardHeight,
} from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { BotIcon } from '../bots/bot-icons';
import { Loading } from '../connectors/parts';
import { MEMORY_GENERIC_MESSAGE } from './logic';
import { ItemTags, kindOf, SkillInfo } from './memory-parts';
import type { MemoryDetail, MemoryItem } from './types';
import type { UseMemoryLearningResult } from './useMemoryLearning';

type Props = Pick<UseMemoryLearningResult, 'loadDetail' | 'edit' | 'remove'> & {
  item: MemoryItem; visible: boolean; onClose: () => void;
};

const message = (e: unknown) => e instanceof Error && e.message ? e.message : MEMORY_GENERIC_MESSAGE;
const archiveHint = 'アーカイブしたスキルは、Hermes の curator で復元できます。';

export function MemoryDetailSheet({ item, visible, onClose, loadDetail, edit, remove }: Props) {
  const { theme } = useTheme();
  const { fontScale, height } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  const bottom = useSafeAreaInsets().bottom;
  const [detail, setDetail] = useState<MemoryDetail>();
  const [retry, setRetry] = useState(0);
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'delete' | 'cancel' | 'close'>();
  const editing = draft !== undefined;
  const dirty = editing && draft !== detail?.content;
  const skill = item.kind === 'skill';
  const { file } = kindOf(item);
  const label = skill ? 'スキル' : '記憶';

  // A reconnect changes the hook's callbacks, but must never replace an open draft.
  const fetchDetail = useEffectEvent((id: string) => loadDetail(id));
  useEffect(() => {
    if (!visible) return;
    let current = true;
    setDetail(undefined); setDraft(undefined); setError(undefined); setConfirm(undefined);
    void fetchDetail(item.id).then(value => { if (current) setDetail(value); }, e => { if (current) setError(message(e)); });
    return () => { current = false; };
  }, [visible, item.id, retry]);

  const leave = (action: 'cancel' | 'close') => {
    if (busy) return;
    Keyboard.dismiss();
    if (dirty) setConfirm(action);
    else if (action === 'close') onClose();
    else { setError(undefined); setDraft(undefined); }
  };
  const submit = async (operation: 'save' | 'delete') => {
    if (!detail || busy || !visible) return;
    if (operation === 'save' ? !dirty || !draft?.trim() : item.pinned || confirm !== 'delete') return;
    Keyboard.dismiss(); setConfirm(undefined); setBusy(true); setError(undefined);
    try {
      if (operation === 'delete') await remove(item.id);
      else if (draft !== undefined) await edit(item.id, draft);
      // A memory's id includes its fingerprint; return to the refreshed list even after an edit.
      onClose();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const action = skill ? 'アーカイブ' : '削除';
  const icon = skill ? 'archive' : 'trash-2';
  const button = { height: 'auto', minHeight: 50, paddingVertical: 10, flexGrow: 1, flexShrink: 1, flexBasis: 108 * fontScale } as const;
  const actions = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const;
  const alert = error && <FieldNote alert icon={<BotIcon name="circle-alert" color={theme.red} size={16} />}>{error}</FieldNote>;
  const text = { ...fontStyle('400', skill), fontSize: skill ? 14 : 16, lineHeight: 24, color: theme.fg };

  return <BottomSheet visible={visible} title={editing ? `${label}を編集` : `${label}の詳細`} onClose={() => leave('close')}
    onBack={editing ? () => leave('cancel') : undefined}>
    <View style={{ width: '100%', maxWidth: 760, alignSelf: 'center', flexShrink: 1, paddingTop: 10, gap: 12 }}>
      {!detail ? error ? <ScrollView>
        {alert}
        <TextButton label="再試行" icon="refresh-cw" onPress={() => setRetry(n => n + 1)} />
      </ScrollView> : <Loading /> : editing ? (
        <ScrollView keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 12, paddingHorizontal: 4 }}>
          <TextInput accessibilityLabel={`${file} の本文`} multiline autoFocus value={draft} editable={!busy}
            onChangeText={value => { setDraft(value); setError(undefined); }} autoCorrect={false} autoCapitalize="none" autoComplete="off"
            textAlignVertical="top" cursorColor={theme.fg} selectionColor={theme.badge}
            style={[text, { minHeight: 120, maxHeight: Math.max(120, Math.min(380, height * 0.88 - keyboard - 240)),
              padding: 14, borderRadius: 16, backgroundColor: theme.fill }]} />
          {skill && <FieldNote>SKILL.md の全文を置き換えます。</FieldNote>}
          {alert}
          <View style={actions}>
            <SecondaryButton label="キャンセル" onPress={() => leave('cancel')} disabled={busy} style={button} />
            <PrimaryButton label="保存" busy={busy} disabled={!dirty || !draft.trim()} onPress={() => void submit('save')} style={button} />
          </View>
        </ScrollView>
      ) : <>
        <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 10, paddingHorizontal: 4, paddingBottom: 8 }}>
          <ItemTags item={item} detail />
          {skill && <View style={{ gap: 4 }}>
            <Text selectable accessibilityRole="header" style={{ ...fontStyle('600'), fontSize: 18, lineHeight: 26, color: theme.fg }}>{detail.title}</Text>
            <SkillInfo item={item} />
          </View>}
          <Text selectable style={text}>{detail.content}</Text>
          {item.pinned && <FieldNote icon={<BotIcon name="pin" size={16} color={theme.fg2} />}>アーカイブするには、先にピン留めを解除してください。</FieldNote>}
        </ScrollView>
        {alert}
        {busy ? <FieldNote icon={<Spinner size={16} />}>{`${action}中…`}</FieldNote> : <View style={actions}>
          <SecondaryButton label="編集" icon="square-pen" style={button} onPress={() => { setError(undefined); setDraft(detail.content); }} />
          {!item.pinned && <DangerButton label={action} icon={icon} style={button} onPress={() => setConfirm('delete')} />}
        </View>}
      </>}
    </View>
    {editing && keyboard > bottom && <View style={{ height: keyboard - bottom }} />}
    <ConfirmDialog visible={confirm === 'delete'} title={`${label}を${action}しますか？`}
      body={`「${item.title}」\n\n${skill ? archiveHint : '削除した記憶は元に戻せません。'}`} confirmIcon={icon} confirmLabel={action}
      onCancel={() => setConfirm(undefined)} onConfirm={() => void submit('delete')} />
    <ConfirmDialog visible={confirm === 'cancel' || confirm === 'close'} title="変更を破棄しますか？" body="保存していない変更は失われます。"
      confirmIcon="trash-2" confirmLabel="破棄" onCancel={() => setConfirm(undefined)} onConfirm={() => {
        setConfirm(undefined); setError(undefined); setDraft(undefined);
        if (confirm === 'close') onClose();
      }} />
  </BottomSheet>;
}
