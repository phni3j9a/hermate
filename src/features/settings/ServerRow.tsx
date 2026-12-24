// The server row of Settings and Offline: a server tile, the host and a status line under it; with `label` it is
// the compact Settings row (接続先 + host under it + status at the right, no decorative tile).
import React from 'react';
import { Text, View } from 'react-native';
import { AppIcon, PressableRow, StatusDot, type StatusTone } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';

export interface ServerRowProps {
  host: string;
  tone: StatusTone;
  status: string;
  /** Settings' row name (接続先): label first, host under it, status at the right. */
  label?: string;
  /** Replaces the dot and the words (the spinner while checking). */
  statusNode?: React.ReactNode;
  onPress?: () => void;
  /** A control at the right end (確認). */
  accessory?: React.ReactNode;
  minHeight?: number;
  iconSize?: number;
}

export function ServerRow({ host, tone, status, label, statusNode, onPress, accessory, minHeight = 72, iconSize = 22 }: ServerRowProps) {
  const { theme } = useTheme();
  if (label) {
    const warn = tone === 'error' || tone === 'attention';
    const body = (
      <>
        <View style={{ width: 24, alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name="server" size={20} strokeWidth={2} color={theme.fg} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{label}</Text>
          <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{host || '—'}</Text>
        </View>
        <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: warn ? theme.warn : theme.fg2 }}>{status}</Text>
        {onPress ? <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} /> : null}
      </>
    );
    const style = { minHeight: 58, paddingVertical: 8, paddingHorizontal: 0, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
    return onPress ? (
      <PressableRow accessibilityLabel={`${label}。${host}、${status}`} onPress={onPress} style={style}>{body}</PressableRow>
    ) : (
      <View accessible accessibilityLabel={`${label}。${host}、${status}`} style={style}>{body}</View>
    );
  }
  const body = (
    <>
      <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
        <AppIcon name="server" size={iconSize} strokeWidth={1.9} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={1} style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{host}</Text>
        <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {statusNode ?? (
            <>
              <StatusDot tone={tone} />
              <Text numberOfLines={1} style={{ flexShrink: 1, ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{status}</Text>
            </>
          )}
        </View>
      </View>
      {accessory}
      {onPress ? <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} /> : null}
    </>
  );
  const style = { minHeight, paddingHorizontal: 16, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
  return onPress ? (
    <PressableRow accessibilityLabel={`接続先。${host}、${status}`} onPress={onPress} style={style}>{body}</PressableRow>
  ) : (
    <View style={style}>{body}</View>
  );
}
