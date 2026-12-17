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
  align?: 'left' | 'center' | 'right';
  /** Reserve the roomier side from the start so expanding content never flips the panel. */
  expandable?: boolean;
  width?: number;
  children: React.ReactNode;
  accessibilityLabel?: string;
}

const MARGIN = 12;
const GAP = 8;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

/** Where a `w`×`h` panel goes inside the room [top0, bottom0] of a `screenW` wide screen: under the anchor when it
 * fits there, else on the side with more room, clamped 12 dp inside; `originX` is the anchor's middle on the panel. */
function place(anchor: Box | undefined, align: FloatingPopoverProps['align'], w: number, h: number, screenW: number, expandable: boolean, top0: number, bottom0: number) {
  if (!anchor) return { left: (screenW - w) / 2, top: Math.max(top0, top0 + (bottom0 - top0 - h) / 2), below: true, originX: w / 2 };
  const offset = align === 'right' ? 1 : align === 'center' ? 0.5 : 0;
  const left = clamp(anchor.x + (anchor.width - w) * offset, MARGIN, screenW - w - MARGIN);
  const originX = clamp(anchor.x + anchor.width / 2 - left, 0, w);
  const under = Math.max(top0, anchor.y + anchor.height + GAP);
  const over = Math.min(bottom0, anchor.y - GAP);
  const room = Math.max(bottom0 - under, over - top0);
  // On very short screens, overlap the anchor rather than leave less than one usable row.
  const reserve = expandable && room >= 60;
  const below = (!expandable && under + h <= bottom0) || bottom0 - under >= over - top0;
  if (reserve) return { left, originX, below, maxHeight: room, top: below ? under : undefined, bottomEdge: below ? undefined : over };
  return { left, originX, below, top: clamp(below ? under : over - h, top0, bottom0 - h) };
}

export function FloatingPopover({ visible, onClose, anchor, align = 'left', expandable = false, width = 272, children, accessibilityLabel }: FloatingPopoverProps) {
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
  const { left, top, bottomEdge, maxHeight, below, originX } = place(anchor, align, w, h, win.width, expandable, top0, bottom0);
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
              bottom: bottomEdge === undefined ? undefined : win.height - bottomEdge,
              width: w,
              maxHeight: maxHeight ?? bottom0 - top0,
              borderRadius: 20,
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
