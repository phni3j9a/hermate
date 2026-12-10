// The input bar of a conversation one level in ([[dockb]] + [[bar]]): no tab bar. It grows to about six lines,
// rides on the keyboard, carries what goes with the next message (D-ChatRich) and the mic (D-ChatDictate), and
// turns its send button into a stop button while a reply is running.
import React from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../../theme';
import { FlashNote, InputBar, type InputBarProps } from './InputBar';

export interface ComposerProps extends Omit<InputBarProps, 'placeholder'> {
  offline: boolean;
  keyboard: number;
  /** A line above the bar (the dismissible error). */
  notice?: React.ReactNode;
  /** A short-lived note over the bar (useFlash). */
  flash?: string | null;
  onHeight: (h: number) => void;
}

export function Composer({ offline, keyboard, notice, flash, onHeight, ...bar }: ComposerProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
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
      <FlashNote note={flash ?? null} />
      {notice}
      <InputBar {...bar} placeholder={offline ? 'つながるまで送信できません' : 'メッセージを入力'} />
    </View>
  );
}
