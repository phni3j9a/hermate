// An empty state centred in the room that is left (empty / emptymark / emptytitle / emptybody).
import React from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { fontStyle, useTheme } from '../theme';
import { AppIcon, type IconName } from './AppIcon';

export interface EmptyStateProps {
  /** The 72 dp mark (fill tile, fg2 icon 32 / 1.8). */
  icon?: IconName;
  /** Something else above the words instead of the mark (a Bot face). */
  mark?: React.ReactNode;
  title: string;
  /** Write the line breaks in (`\n`) at phrase boundaries. */
  body?: string;
  /** Actions under the words. */
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function EmptyState({ icon, mark, title, body, children, style }: EmptyStateProps) {
  const { theme } = useTheme();
  return (
    <View style={[{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 40 }, style]}>
      {mark ??
        (icon ? (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{ width: 72, height: 72, marginBottom: 10, borderRadius: 24, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}
          >
            <AppIcon name={icon} size={32} strokeWidth={1.8} color={theme.fg2} />
          </View>
        ) : null)}
      <Text accessibilityRole="header" style={{ ...fontStyle('600'), fontSize: 18, lineHeight: 26, color: theme.fg, textAlign: 'center' }}>
        {title}
      </Text>
      {body ? <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>{body}</Text> : null}
      {children}
    </View>
  );
}
