import React from 'react';
import { Text, View } from 'react-native';
import { AppIcon, Tap, type IconName } from '../../components';
import { fontStyle, useTheme } from '../../theme';

export function MoveButton({ direction, label, disabled, onPress }: {
  direction: 'up' | 'down'; label: string; disabled: boolean; onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.25 : 1 }}>
      <AppIcon name={direction === 'up' ? 'arrow-up' : 'arrow-down'} size={20} strokeWidth={2.2} color={theme.fg} />
    </Tap>
  );
}

export function OrderRow({ icon, title, index, count, onMove, trailing }: {
  icon: IconName; title: string; index: number; count: number;
  onMove: (from: number, to: number) => void; trailing?: React.ReactNode;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ minHeight: 56, paddingLeft: 16, paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <View style={{ width: 24, alignItems: 'center' }}>
        <AppIcon name={icon} size={20} strokeWidth={1.9} color={theme.fg2} />
      </View>
      <Text numberOfLines={1} style={{ flex: 1, paddingRight: 4, ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>
        {title}
      </Text>
      <MoveButton direction="up" label={`${title}を上へ`} disabled={index <= 0} onPress={() => onMove(index, index - 1)} />
      <MoveButton direction="down" label={`${title}を下へ`} disabled={index >= count - 1} onPress={() => onMove(index, index + 1)} />
      {trailing}
    </View>
  );
}
