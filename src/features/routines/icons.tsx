// The Lucide marks the routine and Inbox screens draw beyond AppIcon's set (src/components stays as Phase 1A left it).
// `Icon` takes either kind of name.
import React from 'react';
import type { LucideIcon } from 'lucide-react-native';
import CalendarClock from 'lucide-react-native/icons/calendar-clock';
import CheckCheck from 'lucide-react-native/icons/check-check';
import Clock from 'lucide-react-native/icons/clock';
import History from 'lucide-react-native/icons/history';
import Inbox from 'lucide-react-native/icons/inbox';
import Info from 'lucide-react-native/icons/info';
import Minus from 'lucide-react-native/icons/minus';
import ShieldAlert from 'lucide-react-native/icons/shield-alert';
import Terminal from 'lucide-react-native/icons/terminal';
import Trash2 from 'lucide-react-native/icons/trash-2';
import TriangleAlert from 'lucide-react-native/icons/triangle-alert';
import { AppIcon, type IconName } from '../../components';
import { useTheme } from '../../theme';

const EXTRA = {
  'calendar-clock': CalendarClock,
  'check-check': CheckCheck,
  clock: Clock,
  history: History,
  inbox: Inbox,
  info: Info,
  minus: Minus,
  'shield-alert': ShieldAlert,
  terminal: Terminal,
  'trash-2': Trash2,
  'triangle-alert': TriangleAlert,
} satisfies Record<string, LucideIcon>;

export type FeatureIconName = IconName | keyof typeof EXTRA;

export function Icon({ name, size = 24, strokeWidth = 2, color }: { name: FeatureIconName; size?: number; strokeWidth?: number; color?: string }) {
  const { theme } = useTheme();
  if (!(name in EXTRA)) return <AppIcon name={name as IconName} size={size} strokeWidth={strokeWidth} color={color} />;
  const Mark = EXTRA[name as keyof typeof EXTRA];
  return <Mark size={size} strokeWidth={strokeWidth} color={color ?? theme.fg} />;
}
