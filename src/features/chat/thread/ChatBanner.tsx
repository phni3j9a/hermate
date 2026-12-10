// D-ChatError: the connection pill under the header (接続が切れました + 再接続 / 再接続しています… / 再接続しました),
// and the dismissible line above the input bar for an action that failed.
import React from 'react';
import { Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Spinner, Tap } from '../../../components';
import { fontStyle, useTheme } from '../../../theme';
import { Icon } from './Icon';

export type BannerKind = 'offline' | 'reconnecting' | 'back' | 'error';

/** Height the pill takes under the header, for the list's top room. */
export const BANNER_ROOM = 64;

const entrance = FadeInDown.withInitialValues({ opacity: 0, transform: [{ translateY: -10 }] }).springify().damping(22);

export function ChatBanner({ kind, message, top, onReconnect, onDetails }: {
  kind: BannerKind;
  message?: string;
  top: number;
  onReconnect: () => void;
  onDetails: () => void;
}) {
  const { theme } = useTheme();
  const text = { fontSize: 14, ...fontStyle('500'), lineHeight: 20, color: theme.fg } as const;
  return (
    <Animated.View entering={entrance} pointerEvents="box-none" style={{ position: 'absolute', zIndex: 3, top, left: 0, right: 0, alignItems: 'center' }}>
      <View accessibilityLiveRegion="polite"
        style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev,
          flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {kind === 'offline' ? (
          <>
            <Tap accessibilityLabel="接続が切れました。くわしく見る" onPress={onDetails}
              style={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="wifi-off" size={16} strokeWidth={2.2} color={theme.yellow} />
              <Text style={text}>接続が切れました</Text>
            </Tap>
            <Tap accessibilityLabel="再接続" onPress={onReconnect} style={{ height: 44, marginRight: -12, justifyContent: 'center' }}>
              <View style={{ height: 32, paddingHorizontal: 12, borderRadius: 16, backgroundColor: theme.fill2, justifyContent: 'center' }}>
                <Text style={{ fontSize: 13, lineHeight: 20, ...fontStyle('600'), color: theme.fg }}>再接続</Text>
              </View>
            </Tap>
          </>
        ) : kind === 'reconnecting' ? (
          <>
            <Spinner size={14} />
            <Text style={text}>再接続しています…</Text>
          </>
        ) : kind === 'back' ? (
          <>
            <Icon name="check" size={16} strokeWidth={2.6} color={theme.green} />
            <Text style={text}>再接続しました</Text>
          </>
        ) : (
          <>
            <Icon name="circle-alert" size={16} strokeWidth={2.2} color={theme.red} />
            <Text numberOfLines={1} style={[text, { flexShrink: 1 }]}>{message || '接続に問題があります'}</Text>
          </>
        )}
      </View>
    </Animated.View>
  );
}

export function InlineNotice({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="assertive"
      style={{ marginTop: 8, marginHorizontal: 12, paddingLeft: 14, borderRadius: 16, backgroundColor: theme.surface, boxShadow: theme.elev,
        flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Icon name="circle-alert" size={16} strokeWidth={2.2} color={theme.red} />
      <Text style={{ flex: 1, paddingVertical: 12, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{message}</Text>
      <Tap accessibilityLabel="閉じる" onPress={onDismiss} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="x" size={16} strokeWidth={2.4} color={theme.fg2} />
      </Tap>
    </View>
  );
}
