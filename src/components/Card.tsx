// Grouped rows on a floating surface (STYLES card, row / navrow, sep / sep0, sect, kv).
import React from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { fontStyle, useTheme } from '../theme';
import { AppIcon, type IconName } from './AppIcon';
import { PressableRow } from './Tap';

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  // paper card (mock .paper): 26 dp corners on a white/dark-paper surface with no shadow or edge in light;
  // dark keeps only the fine hairline (elevSoft) so the paper separates from the night ground. The inner view clips rows.
  return (
    <View style={[{ borderRadius: 26, backgroundColor: theme.surface, boxShadow: theme.dark ? theme.elevSoft : undefined }, style]}>
      <View style={{ borderRadius: 26, overflow: 'hidden' }}>{children}</View>
    </View>
  );
}

export interface ListRowProps {
  label: string;
  value?: string;
  /** A Lucide / custom icon on the left (fg2, 20). */
  icon?: IconName;
  /** Defaults to true when the row has onPress. */
  chevron?: boolean;
  onPress?: () => void;
  /** Something on the right instead of the value (a switch, a status). */
  accessory?: React.ReactNode;
  minHeight?: number;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

export function ListRow({ label, value, icon, chevron, onPress, accessory, minHeight = 52, accessibilityLabel, style }: ListRowProps) {
  const { theme } = useTheme();
  const body = (
    <>
      {icon ? <AppIcon name={icon} size={20} strokeWidth={2} color={theme.fg2} /> : null}
      <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{label}</Text>
      {value ? <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{value}</Text> : null}
      {accessory}
      {(chevron ?? !!onPress) ? <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} /> : null}
    </>
  );
  const rowStyle: StyleProp<ViewStyle> = [
    { minHeight, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
    style,
  ];
  if (!onPress) {
    return (
      <View accessible={!accessory} accessibilityLabel={accessibilityLabel} style={rowStyle}>
        {body}
      </View>
    );
  }
  return (
    <PressableRow accessibilityLabel={accessibilityLabel ?? (value ? `${label}、${value}` : label)} onPress={onPress} style={rowStyle}>
      {body}
    </PressableRow>
  );
}

/** A hairline between rows: `left` 48 under a row with an icon (sep), 16 otherwise (sep0). */
export function Separator({ left = 16 }: { left?: number }) {
  const { theme } = useTheme();
  return <View style={{ height: 1, marginLeft: left, marginRight: 16, backgroundColor: theme.line }} />;
}

/** A section heading above a card (sect). `inset` 4 when it sits over a card in a 16 dp padded page. */
export function SectionLabel({ children, inset = 16, style }: { children: string; inset?: number; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <View style={[{ height: 40, paddingTop: 4, paddingHorizontal: inset, justifyContent: 'center' }, style]}>
      <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>
        {children}
      </Text>
    </View>
  );
}

/** A label / value line inside a card or a sheet (STYLES kv, 44 dp, hairline above all but the first). */
export function KeyValue({ label, children, first }: { label: string; children: React.ReactNode; first?: boolean }) {
  const { theme } = useTheme();
  return (
    <View
      accessible
      style={{
        height: 44,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: theme.line,
      }}
    >
      <Text style={{ flexShrink: 0, ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg2 }}>{label}</Text>
      {children}
    </View>
  );
}
