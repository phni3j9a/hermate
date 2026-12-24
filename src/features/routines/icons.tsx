// Routine and Inbox marks not provided by AppIcon.
import React from 'react';
import type { LucideIcon } from 'lucide-react-native';
import CalendarClock from 'lucide-react-native/icons/calendar-clock';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import History from 'lucide-react-native/icons/history';
import Inbox from 'lucide-react-native/icons/inbox';
import MessageCircleQuestion from 'lucide-react-native/icons/message-circle-question';
import Minus from 'lucide-react-native/icons/minus';
import ShieldAlert from 'lucide-react-native/icons/shield-alert';
import Terminal from 'lucide-react-native/icons/terminal';
import { AppIcon, type IconName } from '../../components';
import { useTheme } from '../../theme';

const EXTRA = {
  'calendar-clock': CalendarClock,
  'chevron-left': ChevronLeft,
  history: History,
  inbox: Inbox,
  'message-circle-question': MessageCircleQuestion,
  minus: Minus,
  'shield-alert': ShieldAlert,
  terminal: Terminal,
} satisfies Record<string, LucideIcon>;

export type FeatureIconName = IconName | keyof typeof EXTRA;

export function Icon({ name, size = 24, strokeWidth = 2, color }: { name: FeatureIconName; size?: number; strokeWidth?: number; color?: string }) {
  const { theme } = useTheme();
  if (!(name in EXTRA)) return <AppIcon name={name as IconName} size={size} strokeWidth={strokeWidth} color={color} />;
  const Mark = EXTRA[name as keyof typeof EXTRA];
  return <Mark size={size} strokeWidth={strokeWidth} color={color ?? theme.fg} />;
}
