// The conversation input bar floats above the tabs. It grows to about six lines,
// rides on the keyboard, carries what goes with the next message (D-ChatRich) and the mic (D-ChatDictate), and
// turns its send button into a stop button while a reply is running.
import React from 'react';
import { View } from 'react-native';
import { useTheme } from '../../../theme';
import { FlashNote, InputBar, type InputBarProps } from './InputBar';

export interface ComposerProps extends Omit<InputBarProps, 'placeholder'> {
  offline: boolean;
  bottom: number;
  /** A line above the bar (the dismissible error). */
  notice?: React.ReactNode;
  /** A short-lived note over the bar (useFlash). */
  flash?: string | null;
  onHeight: (h: number) => void;
}

export function Composer({ offline, bottom, notice, flash, onHeight, ...bar }: ComposerProps) {
  const { theme } = useTheme();
  return (
    <>
      {bottom > 0 ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: bottom + 2, backgroundColor: theme.bg }} />
      ) : null}
      <View
        pointerEvents="box-none"
        onLayout={(e) => onHeight(e.nativeEvent.layout.height)}
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom,
          backgroundImage: `linear-gradient(${theme.bg0} 0px, ${theme.bg} 34px)`,
        }}
      >
        <FlashNote note={flash ?? null} />
        {notice}
        <InputBar {...bar} placeholder={offline ? 'つながるまで送信できません' : 'メッセージを入力'} />
      </View>
    </>
  );
}
