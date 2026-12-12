// A floating panel hung from a control (STYLES popover + veil): under the anchor, or above it when there is no room,
// kept 12 dp inside the screen; it pops from the anchor's side and a tap anywhere else or the back button closes it.
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLockCovered } from '../features/lock/lock-store';
import { useTheme } from '../theme';
import { SPRING_POPOVER, useSpringPresence } from './motion';

type Box = { x: number; y: number; width: number; height: number };

export interface FloatingPopoverProps {
  visible: boolean;
  onClose: () => void;
  /** The control it hangs from, in window coordinates (measureInWindow). Centred on the screen without one. */
  anchor?: Box;
  /** The panel edge that lines up with the same edge of the anchor. */
  align?: 'left' | 'right';
  width?: number;
  children: React.ReactNode;
  accessibilityLabel?: string;
}

const MARGIN = 12;
const GAP = 6;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

/** Where a `w`×`h` panel goes inside the room [top0, bottom0] of a `screenW` wide screen: under the anchor when it
 * fits there, else on the side with more room, clamped 12 dp inside; `originX` is the anchor's middle on the panel. */
function place(anchor: Box | undefined, align: 'left' | 'right', w: number, h: number, screenW: number, screenH: number, top0: number, bottom0: number) {
  if (!anchor) return { left: (screenW - w) / 2, top: Math.max(top0, top0 + (bottom0 - top0 - h) / 2), below: true, originX: w / 2 };
  const left = clamp(align === 'right' ? anchor.x + anchor.width - w : anchor.x, MARGIN, screenW - w - MARGIN);
  const under = anchor.y + anchor.height + GAP;
  const below = under + h <= bottom0 || bottom0 - under >= anchor.y - GAP - top0;
  const top = clamp(below ? under : anchor.y - GAP - h, top0, bottom0 - h);
  return { left, top, below, originX: clamp(anchor.x + anchor.width / 2 - left, 0, w) };
}

export function FloatingPopover({ visible, onClose, anchor, align = 'left', width = 272, children, accessibilityLabel }: FloatingPopoverProps) {
  const { theme } = useTheme();
  const hidden = useLockCovered();
  const win = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // the panel's height, 0 until laid out: it waits there, unseen, so the spring starts from its real place
  const [h, setH] = useState(0);
  const { mounted, progress } = useSpringPresence(visible && h > 0, SPRING_POPOVER);
  useEffect(() => {
    if (!visible && !mounted) setH(0); // measure again next time (the content may differ)
  }, [visible, mounted]);

  const w = Math.min(width, win.width - 2 * MARGIN);
  const top0 = insets.top + MARGIN;
  const bottom0 = win.height - insets.bottom - MARGIN;
  const { left, top, below, originX } = place(anchor, align, w, h, win.width, win.height, top0, bottom0);
  const lift = below ? -6 : 6;
  const pop = useAnimatedStyle(() => ({
    opacity: Math.min(progress.value, 1),
    transform: [{ translateY: lift * (1 - progress.value) }, { scale: 0.94 + 0.06 * progress.value }],
  }));

  if (!visible && !mounted) return null;
  return (
    <Modal transparent visible={!hidden} animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="閉じる" onPress={onClose} style={StyleSheet.absoluteFill} />
        <Animated.View
          accessibilityViewIsModal
          accessibilityLabel={accessibilityLabel}
          onLayout={(e) => setH(e.nativeEvent.layout.height)}
          style={[
            {
              position: 'absolute',
              left,
              top,
              width: w,
              maxHeight: bottom0 - top0,
              borderRadius: 20,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.line,
              backgroundColor: theme.surface,
              boxShadow: theme.elev2,
              transformOrigin: [originX, below ? 0 : h, 0],
            },
            pop,
          ]}
        >
          {children}
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}
