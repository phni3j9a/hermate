// The Lucide marks the Connectors screens draw beyond AppIcon's set (src/components stays shared). `Icon` takes either kind.
import React from 'react';
import type { LucideIcon } from 'lucide-react-native';
import BadgeCheck from 'lucide-react-native/icons/badge-check';
import BookOpen from 'lucide-react-native/icons/book-open';
import CircleX from 'lucide-react-native/icons/circle-x';
import ClipboardPaste from 'lucide-react-native/icons/clipboard-paste';
import Ellipsis from 'lucide-react-native/icons/ellipsis';
import ExternalLink from 'lucide-react-native/icons/external-link';
import KeySquare from 'lucide-react-native/icons/key-square';
import LayoutGrid from 'lucide-react-native/icons/layout-grid';
import Pencil from 'lucide-react-native/icons/pencil';
import Terminal from 'lucide-react-native/icons/terminal';
import Trash2 from 'lucide-react-native/icons/trash-2';
import Unplug from 'lucide-react-native/icons/unplug';
import UserRoundMinus from 'lucide-react-native/icons/user-round-minus';
import Vault from 'lucide-react-native/icons/vault';
import { AppIcon, type IconName } from '../../components';
import { useTheme } from '../../theme';

const EXTRA = {
  'badge-check': BadgeCheck,
  'book-open': BookOpen,
  'circle-x': CircleX,
  'clipboard-paste': ClipboardPaste,
  ellipsis: Ellipsis,
  'external-link': ExternalLink,
  'key-square': KeySquare,
  'layout-grid': LayoutGrid,
  pencil: Pencil,
  terminal: Terminal,
  'trash-2': Trash2,
  unplug: Unplug,
  'user-round-minus': UserRoundMinus,
  vault: Vault,
} satisfies Record<string, LucideIcon>;

export type ConnectorIconName = IconName | keyof typeof EXTRA;

export function Icon({ name, size = 24, strokeWidth = 2, color }: { name: ConnectorIconName; size?: number; strokeWidth?: number; color?: string }) {
  const { theme } = useTheme();
  if (!(name in EXTRA)) return <AppIcon name={name as IconName} size={size} strokeWidth={strokeWidth} color={color} />;
  const Mark = EXTRA[name as keyof typeof EXTRA];
  return <Mark size={size} strokeWidth={strokeWidth} color={color ?? theme.fg} />;
}
