// Overlays over the whole app (above the tab bar): the bottom sheet (shade + sheet + grab + sheethead) and the
// confirm dialog (the `_confirm` macro). Both close on the shade, the back button or their own controls; the sheet
// also follows a drag on its grab and header. All motion runs on the UI thread.
import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Extrapolation, interpolate, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { useLockCovered } from '../features/lock/lock-store';
import { fontStyle, useTheme } from '../theme';
import { AppIcon, type IconName } from './AppIcon';
import { DangerButton, SecondaryButton } from './Buttons';
import { SPRING_POPOVER, SPRING_SHEET, hapticWarning, useSpringPresence } from './motion';
import { Tap } from './Tap';

type AnimatedViewStyle = React.ComponentProps<typeof Animated.View>['style'];

function Shade({ onPress, label = '閉じる' }: { onPress: () => void; label?: string }) {
  const { theme } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]} />
  );
}

/** A Modal is a separate native root on Android, so it carries its own gesture root. */
function Overlay({ shade, onClose, onBack, children }: { shade: AnimatedViewStyle; onClose: () => void; onBack?: () => void; children: React.ReactNode }) {
  const hidden = useLockCovered();
  return (
    <Modal transparent visible={!hidden} animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onBack ?? onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <Animated.View style={[StyleSheet.absoluteFill, shade]}>
          <Shade onPress={onClose} />
        </Animated.View>
        {children}
      </GestureHandlerRootView>
    </Modal>
  );
}

export interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  /** Within-sheet drill-down: the arrow and Android back go up one level; ×, shade and drag still dismiss. */
  onBack?: () => void;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}

/** iOS-style rubber band: the further past the edge, the less it gives (never more than `limit`). */
function rubber(d: number, limit = 48): number {
  'worklet';
  return limit * (1 - 1 / ((d * 0.55) / limit + 1));
}

export function BottomSheet({ visible, onClose, title, onBack, headerAction, children }: BottomSheetProps) {
  const { theme } = useTheme();
  const bottom = useSafeAreaInsets().bottom;
  const screen = useWindowDimensions().height;
  const [mounted, setMounted] = useState(visible);
  // ty: how far the sheet sits below its resting place (starts off screen until its height is known); h: its height
  const ty = useSharedValue(screen);
  const h = useSharedValue(0);
  const from = useSharedValue(0);
  // the release speed of a drag that asked to close, carried into the slide out
  const fling = useSharedValue(0);
  // set from the moment a close starts, so a drag still under the finger cannot pull the sheet back
  const closing = useSharedValue(false);
  const opened = useRef(false);
  const live = useRef(visible);
  live.current = visible;

  // (declared before the worklets that capture it: a worklet's closure is read where it is defined)
  const unmount = () => {
    if (live.current) return; // opened again meanwhile
    opened.current = false;
    ty.value = screen; // the next sheet rises from off screen, whatever its height
    setMounted(false);
  };
  // the parent's `visible` alone runs the close; a drag only asks for it
  const slideOut = () => {
    'worklet';
    closing.value = true;
    // never upwards: a sheet closed before its first layout stays off screen
    ty.value = withSpring(Math.max(h.value, ty.value, 1), { ...SPRING_SHEET, velocity: fling.value, overshootClamping: true }, (done) => {
      if (done) scheduleOnRN(unmount);
    });
    fling.value = 0;
  };
  const settle = () => {
    'worklet';
    closing.value = false;
    fling.value = 0;
    ty.value = withSpring(0, SPRING_SHEET);
  };
  const dragClose = () => {
    onClose();
    // a parent that keeps the sheet open gets it back
    requestAnimationFrame(() => live.current && scheduleOnUI(settle));
  };

  useEffect(() => {
    if (visible) {
      setMounted(true);
      if (opened.current) scheduleOnUI(settle); // opened again while it was leaving
    } else if (mounted) {
      scheduleOnUI(slideOut);
    }
  }, [visible]); // only `visible` drives it

  // the first layout gives the height to rise from
  const onLayout = (e: LayoutChangeEvent) => {
    h.value = e.nativeEvent.layout.height;
    if (opened.current) return;
    opened.current = true; // also when it is already closing, so opening again settles it
    if (!live.current) return;
    scheduleOnUI((y: number) => {
      'worklet';
      closing.value = false;
      ty.value = y;
      ty.value = withSpring(0, SPRING_SHEET);
    }, e.nativeEvent.layout.height);
  };

  // drag on the grab + header only, so lists inside the sheet keep their own scrolling
  const pan = usePanGesture({
    activeOffsetY: [-6, 6],
    onActivate: () => {
      'worklet';
      from.value = ty.value;
    },
    onUpdate: (e) => {
      'worklet';
      if (closing.value) return;
      const y = from.value + e.translationY;
      ty.value = y < 0 ? -rubber(-y) : y;
    },
    onDeactivate: (e) => {
      'worklet';
      if (closing.value) return;
      // a flick down, or a drag past 90 dp that is not being flung back up
      if (!e.canceled && (e.velocityY > 800 || (ty.value > 90 && e.velocityY > -400))) {
        closing.value = true;
        fling.value = e.velocityY;
        scheduleOnRN(dragClose);
      } else {
        ty.value = withSpring(0, { ...SPRING_SHEET, velocity: e.velocityY });
      }
    },
  });

  const shade = useAnimatedStyle(() => ({
    opacity: interpolate(ty.value, [0, Math.max(h.value, 1)], [1, 0], Extrapolation.CLAMP),
  }));
  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: ty.value }] }));

  if (!mounted) return null;
  return (
    <Overlay shade={shade} onClose={onClose} onBack={onBack}>
      <Animated.View
        accessibilityViewIsModal
        onLayout={onLayout}
        style={[
          {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            maxHeight: '88%',
            paddingTop: 10,
            paddingHorizontal: 16,
            paddingBottom: 20 + bottom,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            backgroundColor: theme.surface,
            boxShadow: theme.elev2,
          },
          sheet,
        ]}
      >
        {/* surface under the sheet's foot, so a rubber-banded drag up never shows a gap */}
        <View pointerEvents="none" style={{ position: 'absolute', top: '100%', left: 0, right: 0, height: 64, backgroundColor: theme.surface }} />
        <GestureDetector gesture={pan}>
          <View>
            <View style={{ alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: theme.fill2 }} />
            <View style={{ marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {onBack && <Tap accessibilityLabel="戻る" onPress={onBack}
                style={{ width: 44, height: 44, marginLeft: -6, alignItems: 'center', justifyContent: 'center' }}>
                <AppIcon name="arrow-left" size={20} />
              </Tap>}
              <Text accessibilityRole="header"
                style={{ flex: 1, paddingLeft: onBack ? 0 : 4, ...fontStyle('600'), fontSize: 18, lineHeight: 26, color: theme.fg }}>
                {title}
              </Text>
              {headerAction}
              <Tap accessibilityLabel="閉じる" onPress={onClose}
                style={{ width: 44, height: 44, marginRight: -6, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
                  <AppIcon name="x" size={17} strokeWidth={2.4} />
                </View>
              </Tap>
            </View>
          </View>
        </GestureDetector>
        {children}
      </Animated.View>
    </Overlay>
  );
}

export interface ConfirmDialogProps {
  visible: boolean;
  title: string;
  /** Write the line breaks in (`\n`) at phrase boundaries; React Native cannot find them. */
  body: string;
  confirmLabel: string;
  confirmIcon: IconName;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ visible, title, body, confirmLabel, confirmIcon, onConfirm, onCancel }: ConfirmDialogProps) {
  const { theme } = useTheme();
  const { fontScale } = useWindowDimensions();
  // Allow room for five Japanese glyphs plus the icon; wrap whole buttons rather than splitting their labels.
  const button = { flexBasis: 108 * fontScale, flexShrink: 1 };
  const { mounted, progress } = useSpringPresence(visible, SPRING_POPOVER);
  const shade = useAnimatedStyle(() => ({ opacity: Math.min(progress.value, 1) }));
  const pop = useAnimatedStyle(() => ({
    opacity: Math.min(progress.value, 1),
    transform: [{ scale: 0.94 + 0.06 * progress.value }],
  }));
  if (!mounted) return null;
  return (
    <Overlay shade={shade} onClose={onCancel}>
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { justifyContent: 'center', paddingHorizontal: 28 }]}>
        <Animated.View
          accessibilityRole="alert"
          accessibilityViewIsModal
          style={[
            {
              maxHeight: '90%',
              paddingTop: 22,
              paddingHorizontal: 20,
              paddingBottom: 16,
              borderRadius: 28,
              backgroundColor: theme.surface,
              boxShadow: theme.elev2,
              gap: 8,
            },
            pop,
          ]}
        >
          <Text accessibilityRole="header" style={{ ...fontStyle('600'), fontSize: 18, lineHeight: 26, color: theme.fg }}>{title}</Text>
          {/* Long server-provided goals or commands must not push the confirmation controls off screen. */}
          <ScrollView style={{ flexShrink: 1 }}>
            <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{body}</Text>
          </ScrollView>
          <View style={{ marginTop: 10, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <SecondaryButton label="キャンセル" style={button} onPress={onCancel} />
            <DangerButton label={confirmLabel} icon={confirmIcon} style={button}
              onPress={() => {
                hapticWarning();
                onConfirm();
              }} />
          </View>
        </Animated.View>
      </View>
    </Overlay>
  );
}
