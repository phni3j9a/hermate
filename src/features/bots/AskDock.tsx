// The ink Ask input dock (mock `.ask`): × closes Ask, the field takes a request or a search, and the mini face
// is the recipient/send control. It replaces the tab bar while Ask is open and rides above the keyboard.
import React, { useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { Spinner, Tap } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import type { FeedPoint } from '../agent-world/team-feed';
import { BotIcon } from './bot-icons';

export interface AskDockProps {
  value: string;
  onChangeText: (value: string) => void;
  onClose: () => void;
  onSubmit: (origin?: FeedPoint) => void;
  recipientName?: string;
  face?: React.ReactNode;
  busy?: boolean;
  canSend?: boolean;
}

export function AskDock({
  value, onChangeText, onClose, onSubmit, recipientName, face, busy, canSend,
}: AskDockProps) {
  const { theme } = useTheme();
  const [fieldHeight, setFieldHeight] = useState(44);
  const disabled = !!busy || !canSend;
  const originRef = useRef<FeedPoint | undefined>(undefined);
  const submit = () => onSubmit(originRef.current);

  return (
    <View style={{ marginHorizontal: 12, marginTop: 4 }} onLayout={({ nativeEvent: { layout } }) => {
      originRef.current = { x: layout.x + layout.width / 2, y: layout.y + layout.height / 2 };
    }}>
      <View
        style={{
          minHeight: 68,
          padding: 6,
          borderRadius: 34,
          backgroundColor: theme.inv,
          boxShadow: theme.elev,
          flexDirection: 'row',
          alignItems: 'flex-end',
          gap: 2,
        }}
      >
        <Tap
          accessibilityRole="button"
          accessibilityLabel="依頼を閉じる"
          onPress={onClose}
          style={{ width: 48, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
        >
          <BotIcon name="x" size={24} strokeWidth={2.4} color={theme.invfg} />
        </Tap>

        <View style={{ flex: 1, minWidth: 0, justifyContent: 'center', paddingHorizontal: 4 }}>
          <TextInput
            editable={!busy}
            value={busy ? '' : value}
            onChangeText={onChangeText}
            placeholder={busy ? '送信中…' : '依頼や検索したいことを入力'}
            accessibilityLabel="依頼や検索したいことを入力"
            placeholderTextColor={theme.invfg2}
            cursorColor={theme.invfg}
            selectionColor={theme.badge}
            autoFocus
            multiline
            submitBehavior="submit"
            returnKeyType="send"
            onSubmitEditing={submit}
            onContentSizeChange={(e) => {
              const next = Math.min(104, Math.max(44, Math.ceil(e.nativeEvent.contentSize.height)));
              setFieldHeight((prev) => (prev === next ? prev : next));
            }}
            style={{
              height: fieldHeight,
              maxHeight: 104,
              paddingTop: 11,
              paddingBottom: 11,
              paddingHorizontal: 2,
              ...fontStyle(),
              fontSize: 16,
              lineHeight: 22,
              color: theme.invfg,
            }}
          />
        </View>

        <Tap
          accessibilityRole="button"
          accessibilityLabel={recipientName ? `${recipientName}に送る` : '送る'}
          accessibilityState={{ disabled, busy: !!busy }}
          disabled={disabled}
          onPress={submit}
          style={{
            width: 56,
            height: 56,
            borderRadius: 28,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: theme.invfg,
            opacity: disabled && !busy ? 0.55 : 1,
          }}
        >
          {busy ? (
            <Spinner size={18} color={theme.inv} />
          ) : face ?? <BotIcon name="arrow-up" size={22} strokeWidth={2.4} color={theme.inv} />}
        </Tap>
      </View>
    </View>
  );
}
