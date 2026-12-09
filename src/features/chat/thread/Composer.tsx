// The input bar of a conversation one level in ([[dockb]] + [[bar]]): no tab bar, no voice. It grows to about
// six lines, rides on the keyboard, and turns its send button into a stop button while a reply is running.
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Tap } from '../../../components';
import { useTheme } from '../../../theme';
import { Fill } from './Fill';
import { Icon } from './Icon';

const ATTACH_NOTE = 'ファイルの添付は今後の更新で使えるようになります';
const HIT = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;

export interface ComposerProps {
  value: string;
  onChangeText: (v: string) => void;
  onSend: () => void;
  onStop: () => void;
  canSend: boolean;
  /** A reply is running: the stop button replaces send. */
  running: boolean;
  /** The server can be asked to stop now (it knows the run's generation and the line is up). */
  canStop: boolean;
  offline: boolean;
  keyboard: number;
  /** A line above the bar (the dismissible error). */
  notice?: React.ReactNode;
  onHeight: (h: number) => void;
}

export function Composer({ value, onChangeText, onSend, onStop, canSend, running, canStop, offline, keyboard, notice, onHeight }: ComposerProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [hint, setHint] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const attach = () => {
    setHint(true);
    AccessibilityInfo.announceForAccessibility(ATTACH_NOTE);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHint(false), 3000);
  };
  return (
    <View
      pointerEvents="box-none"
      onLayout={(e) => onHeight(e.nativeEvent.layout.height)}
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: keyboard,
        paddingBottom: keyboard ? 10 : Math.max(10, insets.bottom),
        backgroundImage: `linear-gradient(${theme.bg0} 22px, ${theme.bg} 58px)`,
      }}
    >
      {hint ? (
        <View pointerEvents="none"
          style={{ position: 'absolute', left: 12, right: 12, bottom: '100%', marginBottom: -4, alignItems: 'flex-start' }}>
          <View style={{ maxWidth: 300, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 16, backgroundColor: theme.surface,
            boxShadow: theme.elev2, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="paperclip" size={16} strokeWidth={2.2} color={theme.fg2} />
            <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 20, color: theme.fg }}>{ATTACH_NOTE}</Text>
          </View>
        </View>
      ) : null}
      {notice}
      <View
        style={{
          minHeight: 52,
          marginTop: 8,
          marginHorizontal: 12,
          marginBottom: 6,
          padding: 4,
          borderRadius: 26,
          backgroundColor: theme.surface,
          boxShadow: theme.elev,
          flexDirection: 'row',
          alignItems: 'flex-end',
        }}
      >
        <Tap accessibilityLabel="ファイルや写真を追加" accessibilityHint={ATTACH_NOTE} onPress={attach} style={HIT}>
          <Icon name="plus" size={23} strokeWidth={2} color={theme.fg2} />
        </Tap>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          multiline
          placeholder={offline ? 'つながるまで送信できません' : 'メッセージを入力'}
          placeholderTextColor={theme.fg2}
          accessibilityLabel="メッセージを入力"
          cursorColor={theme.fg}
          selectionColor={theme.badge}
          style={{ flex: 1, minHeight: 44, maxHeight: 154, paddingVertical: 11, paddingHorizontal: 2, fontSize: 16, color: theme.fg, textAlignVertical: 'top' }}
        />
        {running ? (
          <Tap accessibilityLabel="生成を停止" accessibilityState={{ disabled: !canStop }} disabled={!canStop} onPress={onStop} style={HIT}>
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.inv, opacity: canStop ? 1 : 0.5, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: theme.invfg }} />
            </View>
          </Tap>
        ) : (
          <Tap accessibilityLabel="送信" accessibilityState={{ disabled: !canSend }} disabled={!canSend} onPress={onSend} style={HIT}>
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
              {canSend ? <Fill radius={18} color={theme.inv} /> : null}
              <Icon name="arrow-up" size={20} strokeWidth={2.4} color={canSend ? theme.invfg : theme.fg2} />
            </View>
          </Tap>
        )}
      </View>
    </View>
  );
}
