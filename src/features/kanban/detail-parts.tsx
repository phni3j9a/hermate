// Small pieces of the task detail screen: a copy icon target, an assignee row
// (BotFace + name like the cards / pickers) and a labelled metadata block.
import React from 'react';
import { Text, View } from 'react-native';
import { AppIcon, PressableRow, Tap } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { PersonLabel, useAgentName } from './parts';

/** A 44 dp copy icon button used beside the task id and title. */
export function CopyTap({ label, onPress }: { label: string; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} onPress={onPress}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <AppIcon name="copy" size={17} strokeWidth={2.1} color={theme.fg2} />
    </Tap>
  );
}

/** Assignee row matching CardRow's 52 dp layout, with the BotFace + display name as its value. */
export function PersonRow({ label, name, onPress }: {
  label: string; name?: string | null; onPress?: () => void;
}) {
  const { theme } = useTheme();
  const nameOf = useAgentName();
  const shown = name?.trim() ?? '';
  const display = shown ? nameOf(shown) : '未割当';
  const body = (
    <>
      <AppIcon name="user-round" size={20} strokeWidth={2} color={theme.fg2} />
      <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{label}</Text>
      {shown ? (
        <PersonLabel name={shown} size={20} textStyle={{ fontSize: 14, lineHeight: 20, color: theme.fg2 }}
          style={{ flexShrink: 1, maxWidth: '55%' }} />
      ) : (
        <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>未割当</Text>
      )}
      {onPress ? <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} /> : null}
    </>
  );
  const style = { minHeight: 52, paddingLeft: 16, paddingRight: 16, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
  const accessibilityLabel = `${label}、${display}`;
  if (!onPress) return <View accessible accessibilityLabel={accessibilityLabel} style={style}>{body}</View>;
  return <PressableRow accessibilityLabel={accessibilityLabel} onPress={onPress} style={style}>{body}</PressableRow>;
}

/** A label / value block inside a detail card (long values wrap; optional custom children). */
export function MetaRow({ label, value, mono, first, children }: {
  label: string; value?: string; mono?: boolean; first?: boolean; children?: React.ReactNode;
}) {
  const { theme } = useTheme();
  const text = value ?? '';
  return (
    <View accessible={children == null} accessibilityLabel={children == null ? `${label}、${text}` : undefined}
      style={{ minHeight: 52, paddingHorizontal: 16, paddingVertical: 10, justifyContent: 'center', gap: 2,
        borderTopWidth: first ? 0 : 1, borderTopColor: theme.line }}>
      <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
      {children ?? (
        <Text selectable={!!text}
          style={{ ...(mono ? fontStyle('400', true) : fontStyle('400')), fontSize: mono ? 13.5 : 15, lineHeight: mono ? 20 : 21, color: theme.fg }}>
          {text}
        </Text>
      )}
    </View>
  );
}
