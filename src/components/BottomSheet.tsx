// Overlays over the whole app (above the tab bar): the bottom sheet (shade + sheet + grab + sheethead) and the
// confirm dialog (the `_confirm` macro). Both close on the shade, the back button or their own controls.
import React from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme';
import { AppIcon, type IconName } from './AppIcon';
import { DangerButton, SecondaryButton } from './Buttons';
import { usePresence } from './motion';
import { Tap } from './Tap';

function Shade({ onPress, label = '閉じる' }: { onPress: () => void; label?: string }) {
  const { theme } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]} />
  );
}

function Overlay({ progress, onClose, children }: { progress: Animated.Value; onClose: () => void; children: React.ReactNode }) {
  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: progress }]}>
        <Shade onPress={onClose} />
      </Animated.View>
      {children}
    </Modal>
  );
}

export interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}

export function BottomSheet({ visible, onClose, title, children }: BottomSheetProps) {
  const { theme } = useTheme();
  const bottom = useSafeAreaInsets().bottom;
  const { mounted, progress } = usePresence(visible, 200);
  if (!mounted) return null;
  return (
    <Overlay progress={progress} onClose={onClose}>
      <Animated.View
        accessibilityViewIsModal
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          paddingTop: 10,
          paddingHorizontal: 16,
          paddingBottom: 20 + bottom,
          borderTopLeftRadius: 28,
          borderTopRightRadius: 28,
          backgroundColor: theme.surface,
          boxShadow: theme.elev2,
          opacity: progress,
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
        }}
      >
        <View style={{ alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: theme.fill2 }} />
        <View style={{ marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text accessibilityRole="header" style={{ flex: 1, paddingLeft: 4, fontSize: 18, fontWeight: '600', lineHeight: 26, color: theme.fg }}>
            {title}
          </Text>
          <Tap accessibilityLabel="閉じる" onPress={onClose}
            style={{ width: 44, height: 44, marginRight: -6, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name="x" size={17} strokeWidth={2.4} />
            </View>
          </Tap>
        </View>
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
  const { mounted, progress } = usePresence(visible, 160);
  if (!mounted) return null;
  return (
    <Overlay progress={progress} onClose={onCancel}>
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { justifyContent: 'center', paddingHorizontal: 28 }]}>
        <Animated.View
          accessibilityRole="alert"
          accessibilityViewIsModal
          style={{
            paddingTop: 22,
            paddingHorizontal: 20,
            paddingBottom: 16,
            borderRadius: 28,
            backgroundColor: theme.surface,
            boxShadow: theme.elev2,
            gap: 8,
            opacity: progress,
            transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }],
          }}
        >
          <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', lineHeight: 26, color: theme.fg }}>{title}</Text>
          <Text style={{ fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{body}</Text>
          <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
            <SecondaryButton label="キャンセル" onPress={onCancel} />
            <DangerButton label={confirmLabel} icon={confirmIcon} onPress={onConfirm} />
          </View>
        </Animated.View>
      </View>
    </Overlay>
  );
}
