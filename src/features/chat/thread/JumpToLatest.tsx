// The chat's floating "jump to latest" button (#165), shared by the Agent chat and Groups. Both timelines are
// inverted FlatLists (offset 0 is the newest message at the visual bottom), so the caller supplies the composer's
// stacked bottom offset and the button clears the composer, send queue, and keyboard. No RN imports in the policy.
import React, { useCallback, useRef, useState } from 'react';
import {
  View, type FlatList, type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, Tap } from '../../../components';
import { useTheme } from '../../../theme';
import { distanceFromLatest, nextJumpToLatestVisible } from '../logic/jump-latest';

export interface JumpScrollHandlers {
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onScrollEndDrag?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onMomentumScrollEnd?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
}

export const JUMP_BUTTON_SIZE = 44;
export const JUMP_BUTTON_GAP = 8;

export function useJumpToLatest<T>(
  list: React.RefObject<FlatList<T> | null>,
  handlers: JumpScrollHandlers = {},
  inverted = true,
) {
  const [visible, setVisible] = useState(false);
  const shown = useRef(false);
  const observe = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distance = distanceFromLatest({
      inverted,
      contentOffsetY: contentOffset.y,
      contentHeight: contentSize.height,
      layoutHeight: layoutMeasurement.height,
    });
    const next = nextJumpToLatestVisible(shown.current, distance);
    if (next === shown.current) return;
    shown.current = next;
    setVisible(next);
  }, [inverted]);
  const scrollToLatest = useCallback(() => {
    if (inverted) list.current?.scrollToOffset({ offset: 0, animated: true });
    else list.current?.scrollToEnd({ animated: true });
  }, [inverted, list]);
  const compose = (handler?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void) =>
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      handler?.(event);
      observe(event);
    };
  return {
    visible,
    scrollToLatest,
    scrollProps: {
      onScroll: compose(handlers.onScroll),
      onScrollEndDrag: compose(handlers.onScrollEndDrag),
      onMomentumScrollEnd: compose(handlers.onMomentumScrollEnd),
    },
  };
}

export function JumpToLatest({ visible, bottom, onPress }: { visible: boolean; bottom: number; onPress: () => void }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  if (!visible) return null;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', right: insets.right + 16, bottom, zIndex: 5 }}>
      <Tap accessibilityRole="button" accessibilityLabel="最新へ移動" accessibilityHint="最新のメッセージまでスクロールします"
        haptic="light" onPress={onPress}
        style={{ width: JUMP_BUTTON_SIZE, height: JUMP_BUTTON_SIZE, borderRadius: JUMP_BUTTON_SIZE / 2, backgroundColor: theme.surface,
          boxShadow: theme.elev2, alignItems: 'center', justifyContent: 'center' }}>
        <AppIcon name="arrow-down" size={20} strokeWidth={2.4} color={theme.fg} />
      </Tap>
    </View>
  );
}
