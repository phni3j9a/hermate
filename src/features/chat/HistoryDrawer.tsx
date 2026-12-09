// D-History, Phase 1A shell: the drawer slides in from the left over a scrim. Search and a new chat lead to the
// Wave 2 screens; the history list itself arrives with 1B. The foot opens Settings.
import React from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, HeaderCircleButton, PressableRow, StatusDot, Tap, usePresence } from '../../components';
import { useAuthState } from '../../hermes/client-context';
import { useTheme } from '../../theme';
import { connectionStatus, displayHost, displayUser } from '../connection';

export interface HistoryDrawerProps {
  visible: boolean;
  onClose: () => void;
  onSearch: () => void;
  onNewChat: () => void;
  onSettings: () => void;
}

export function HistoryDrawer({ visible, onClose, onSearch, onNewChat, onSettings }: HistoryDrawerProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const width = Math.min(328, useWindowDimensions().width - 64);
  const { mounted, progress } = usePresence(visible, 220);
  const snap = useAuthState();
  if (!mounted) return null;

  const host = displayHost(snap);
  const status = connectionStatus(snap);
  const user = displayUser(snap);
  // close first, then go: the drawer slides out over the screen that is being pushed
  const go = (to: () => void) => () => {
    onClose();
    to();
  };

  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: progress }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="履歴を閉じて会話に戻る" onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]} />
      </Animated.View>

      <Animated.View
        accessibilityViewIsModal
        accessibilityLabel="チャット履歴"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          width,
          paddingTop: insets.top + 6,
          borderTopRightRadius: 28,
          borderBottomRightRadius: 28,
          backgroundColor: theme.bg,
          boxShadow: theme.elev2,
          transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-width - 24, 0] }) }],
        }}
      >
        <View style={{ paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Tap
            accessibilityLabel="チャットを検索"
            onPress={go(onSearch)}
            style={{ flex: 1, minWidth: 0, height: 44, paddingHorizontal: 14, borderRadius: 22, backgroundColor: theme.fill,
              flexDirection: 'row', alignItems: 'center', gap: 8 }}
          >
            <AppIcon name="search" size={18} strokeWidth={2.2} color={theme.fg2} />
            <Text style={{ fontSize: 15, color: theme.fg2 }}>チャットを検索</Text>
          </Tap>
          <HeaderCircleButton icon="square-pen" iconSize={20} label="新しいチャット" onPress={go(onNewChat)} />
        </View>

        <View style={{ flex: 1, paddingTop: 6, paddingHorizontal: 8, paddingBottom: 8 }}>
          <View style={{ height: 36, paddingTop: 8, paddingHorizontal: 12, justifyContent: 'center' }}>
            <Text accessibilityRole="header" style={{ fontSize: 13, fontWeight: '600', color: theme.fg2 }}>最近</Text>
          </View>
          <Text style={{ paddingHorizontal: 12, paddingTop: 6, fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
            {'チャットの履歴は、次の更新で\nここに並びます。'}
          </Text>
        </View>

        <View style={{ paddingTop: 8, paddingHorizontal: 8, paddingBottom: 16 + insets.bottom, borderTopWidth: 1, borderTopColor: theme.line }}>
          <PressableRow
            accessibilityLabel={`設定を開く。${user}、${host} ${status.label}`}
            onPress={go(onSettings)}
            style={{ height: 56, paddingLeft: 10, paddingRight: 12, borderRadius: 18, flexDirection: 'row', alignItems: 'center', gap: 10 }}
          >
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
              {user ? (
                <Text style={{ fontSize: 15, fontWeight: '600', color: theme.fg }}>{user.slice(0, 1).toUpperCase()}</Text>
              ) : (
                <AppIcon name="user-round" size={19} />
              )}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: '600', lineHeight: 20, color: theme.fg }}>{user}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <StatusDot tone={status.tone} />
                <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 12, lineHeight: 16, color: theme.fg2 }}>{host}</Text>
              </View>
            </View>
            <AppIcon name="settings" size={20} color={theme.fg2} />
          </PressableRow>
        </View>
      </Animated.View>
    </Modal>
  );
}
