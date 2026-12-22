// An empty state centred in the room that is left (empty / emptymark / emptytitle / emptybody): a sign with the place's
// icon, and somebody looking over it. Each place has its own somebody (by its title).
import React from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { fontStyle, useTheme } from '../theme';
import { AppIcon, type IconName } from './AppIcon';
import { faceOf } from './face-colors';
import type { Mood } from './face-life';
import { LivingFace } from './LivingFace';
import { useOnScreen } from './motion';
import { peekTop } from './PeekPage';

const FACE = 104;

/** A face behind a sign of `width` × 56; `children` is what the sign shows. */
export function PeekSign({ name, mood = 'idle', width = 124, children }: { name: string; mood?: Mood; width?: number; children: React.ReactNode }) {
  const { theme } = useTheme();
  const live = useOnScreen();
  const face = faceOf(name);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width, marginBottom: 12 }}>
      <View style={{ height: peekTop(face, FACE), alignItems: 'center', overflow: 'hidden' }}>
        <LivingFace name={face} size={FACE} mood={mood} live={live} />
      </View>
      <View style={{ height: 56, borderRadius: 22, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>{children}</View>
    </View>
  );
}

export interface EmptyStateProps {
  /** The sign's icon (fg2, 26 / 2). */
  icon?: IconName;
  /** Something else above the words instead of the mark. */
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
      {mark ?? (icon ? (
        <PeekSign name={title} mood={icon === 'cloud-off' ? 'asleep' : 'idle'}>
          <AppIcon name={icon} size={26} strokeWidth={2} color={theme.fg2} />
        </PeekSign>
      ) : null)}
      <Text accessibilityRole="header" style={{ ...fontStyle('600'), fontSize: 18, lineHeight: 26, color: theme.fg, textAlign: 'center' }}>
        {title}
      </Text>
      {body ? <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>{body}</Text> : null}
      {children}
    </View>
  );
}
