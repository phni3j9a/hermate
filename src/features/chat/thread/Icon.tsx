// AppIcon plus the Lucide marks only the conversation uses (D-Chat / D-ChatRich / D-ChatDictate / D-ToolDetail /
// D-ChatError).
// Kept here because src/components is shared; these can move into AppIcon when another screen needs them.
import React from 'react';
import type { LucideIcon } from 'lucide-react-native';
import Brain from 'lucide-react-native/icons/brain';
import Camera from 'lucide-react-native/icons/camera';
import CircleX from 'lucide-react-native/icons/circle-x';
import ChevronUp from 'lucide-react-native/icons/chevron-up';
import Copy from 'lucide-react-native/icons/copy';
import FilePenLine from 'lucide-react-native/icons/file-pen-line';
import FileText from 'lucide-react-native/icons/file-text';
import Globe from 'lucide-react-native/icons/globe';
import ImageIcon from 'lucide-react-native/icons/image';
import Mic from 'lucide-react-native/icons/mic';
import MessageCircleQuestion from 'lucide-react-native/icons/message-circle-question-mark';
import Minus from 'lucide-react-native/icons/minus';
import Paperclip from 'lucide-react-native/icons/paperclip';
import RotateCw from 'lucide-react-native/icons/rotate-cw';
import Square from 'lucide-react-native/icons/square';
import Terminal from 'lucide-react-native/icons/terminal';
import WifiOff from 'lucide-react-native/icons/wifi-off';
import Wrench from 'lucide-react-native/icons/wrench';
import { AppIcon, type IconName } from '../../../components';
import { useTheme } from '../../../theme';

const EXTRA = {
  brain: Brain,
  camera: Camera,
  'circle-x': CircleX,
  'chevron-up': ChevronUp,
  copy: Copy,
  'file-pen-line': FilePenLine,
  'file-text': FileText,
  globe: Globe,
  image: ImageIcon,
  'message-circle-question': MessageCircleQuestion,
  mic: Mic,
  minus: Minus,
  paperclip: Paperclip,
  'rotate-cw': RotateCw,
  square: Square,
  terminal: Terminal,
  'wifi-off': WifiOff,
  wrench: Wrench,
} satisfies Record<string, LucideIcon>;

export type ThreadIconName = IconName | keyof typeof EXTRA;

export function Icon({ name, size = 24, strokeWidth = 2, color }: { name: ThreadIconName; size?: number; strokeWidth?: number; color?: string }) {
  const { theme } = useTheme();
  if (name in EXTRA) {
    const Mark = EXTRA[name as keyof typeof EXTRA];
    return <Mark size={size} strokeWidth={strokeWidth} color={color ?? theme.fg} />;
  }
  return <AppIcon name={name as IconName} size={size} strokeWidth={strokeWidth} color={color} />;
}
