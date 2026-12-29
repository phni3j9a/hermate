// Lucide icons (ISC) by name, plus the marks drawn for Hermate.
import React from 'react';
import Svg, { Path } from 'react-native-svg';
import type { LucideIcon } from 'lucide-react-native';
import Activity from 'lucide-react-native/icons/activity';
import AppWindow from 'lucide-react-native/icons/app-window';
import Archive from 'lucide-react-native/icons/archive';
import ArrowDown from 'lucide-react-native/icons/arrow-down';
import ArrowLeft from 'lucide-react-native/icons/arrow-left';
import ArrowLeftRight from 'lucide-react-native/icons/arrow-left-right';
import ArrowUp from 'lucide-react-native/icons/arrow-up';
import BellOff from 'lucide-react-native/icons/bell-off';
import BellRing from 'lucide-react-native/icons/bell-ring';
import BookOpen from 'lucide-react-native/icons/book-open';
import Bot from 'lucide-react-native/icons/bot';
import Brain from 'lucide-react-native/icons/brain';
import Calendar from 'lucide-react-native/icons/calendar';
import Check from 'lucide-react-native/icons/check';
import CheckCheck from 'lucide-react-native/icons/check-check';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import ChevronUp from 'lucide-react-native/icons/chevron-up';
import CircleAlert from 'lucide-react-native/icons/circle-alert';
import CircleCheck from 'lucide-react-native/icons/circle-check';
import ClipboardList from 'lucide-react-native/icons/clipboard-list';
import Clock from 'lucide-react-native/icons/clock';
import CloudOff from 'lucide-react-native/icons/cloud-off';
import Copy from 'lucide-react-native/icons/copy';
import CreditCard from 'lucide-react-native/icons/credit-card';
import Ellipsis from 'lucide-react-native/icons/ellipsis';
import ExternalLink from 'lucide-react-native/icons/external-link';
import Eye from 'lucide-react-native/icons/eye';
import EyeOff from 'lucide-react-native/icons/eye-off';
import FlaskConical from 'lucide-react-native/icons/flask-conical';
import Folder from 'lucide-react-native/icons/folder';
import Gauge from 'lucide-react-native/icons/gauge';
import Globe from 'lucide-react-native/icons/globe';
import Hourglass from 'lucide-react-native/icons/hourglass';
import Image from 'lucide-react-native/icons/image';
import Inbox from 'lucide-react-native/icons/inbox';
import Info from 'lucide-react-native/icons/info';
import KeyRound from 'lucide-react-native/icons/key-round';
import Link from 'lucide-react-native/icons/link';
import List from 'lucide-react-native/icons/list';
import ListFilter from 'lucide-react-native/icons/list-filter';
import Lock from 'lucide-react-native/icons/lock';
import LogOut from 'lucide-react-native/icons/log-out';
import Mail from 'lucide-react-native/icons/mail';
import MessageCircle from 'lucide-react-native/icons/message-circle';
import Mic from 'lucide-react-native/icons/mic';
import Monitor from 'lucide-react-native/icons/monitor';
import Paperclip from 'lucide-react-native/icons/paperclip';
import Pause from 'lucide-react-native/icons/pause';
import GripHorizontal from 'lucide-react-native/icons/grip-horizontal';
import Hand from 'lucide-react-native/icons/hand';
import LayoutGridCircles from 'lucide-react-native/icons/layout-grid-circles';
import PinOff from 'lucide-react-native/icons/pin-off';
import Pin from 'lucide-react-native/icons/pin';
import Play from 'lucide-react-native/icons/play';
import Pencil from 'lucide-react-native/icons/pencil';
import Plug from 'lucide-react-native/icons/plug';
import Plus from 'lucide-react-native/icons/plus';
import Power from 'lucide-react-native/icons/power';
import Puzzle from 'lucide-react-native/icons/puzzle';
import RefreshCw from 'lucide-react-native/icons/refresh-cw';
import Scale from 'lucide-react-native/icons/scale';
import Search from 'lucide-react-native/icons/search';
import Send from 'lucide-react-native/icons/send';
import Server from 'lucide-react-native/icons/server';
import Settings from 'lucide-react-native/icons/settings';
import Shield from 'lucide-react-native/icons/shield';
import ShieldBan from 'lucide-react-native/icons/shield-ban';
import ShieldCheck from 'lucide-react-native/icons/shield-check';
import Sparkles from 'lucide-react-native/icons/sparkles';
import Square from 'lucide-react-native/icons/square';
import SquarePen from 'lucide-react-native/icons/square-pen';
import Terminal from 'lucide-react-native/icons/terminal';
import Trash2 from 'lucide-react-native/icons/trash-2';
import TriangleAlert from 'lucide-react-native/icons/triangle-alert';
import Unplug from 'lucide-react-native/icons/unplug';
import UserRound from 'lucide-react-native/icons/user-round';
import Volume2 from 'lucide-react-native/icons/volume-2';
import Wifi from 'lucide-react-native/icons/wifi';
import X from 'lucide-react-native/icons/x';
import Zap from 'lucide-react-native/icons/zap';
import { useTheme } from '../theme';

const LUCIDE = {
  activity: Activity,
  'app-window': AppWindow,
  archive: Archive,
  'arrow-down': ArrowDown,
  'arrow-left': ArrowLeft,
  'arrow-left-right': ArrowLeftRight,
  'arrow-up': ArrowUp,
  'bell-off': BellOff,
  'bell-ring': BellRing,
  'book-open': BookOpen,
  bot: Bot,
  brain: Brain,
  calendar: Calendar,
  check: Check,
  'check-check': CheckCheck,
  'chevron-down': ChevronDown,
  'chevron-right': ChevronRight,
  'chevron-up': ChevronUp,
  'circle-alert': CircleAlert,
  'circle-check': CircleCheck,
  'clipboard-list': ClipboardList,
  clock: Clock,
  'cloud-off': CloudOff,
  copy: Copy,
  'credit-card': CreditCard,
  ellipsis: Ellipsis,
  'external-link': ExternalLink,
  eye: Eye,
  'eye-off': EyeOff,
  'flask-conical': FlaskConical,
  folder: Folder,
  gauge: Gauge,
  globe: Globe,
  hourglass: Hourglass,
  image: Image,
  inbox: Inbox,
  info: Info,
  'key-round': KeyRound,
  link: Link,
  list: List,
  'list-filter': ListFilter,
  lock: Lock,
  'log-out': LogOut,
  mail: Mail,
  'message-circle': MessageCircle,
  mic: Mic,
  monitor: Monitor,
  paperclip: Paperclip,
  pause: Pause,
  'grip-horizontal': GripHorizontal,
  hand: Hand,
  'layout-grid-circles': LayoutGridCircles,
  'pin-off': PinOff,
  pin: Pin,
  play: Play,
  pencil: Pencil,
  plug: Plug,
  plus: Plus,
  power: Power,
  puzzle: Puzzle,
  'refresh-cw': RefreshCw,
  scale: Scale,
  search: Search,
  send: Send,
  server: Server,
  settings: Settings,
  shield: Shield,
  'shield-ban': ShieldBan,
  'shield-check': ShieldCheck,
  sparkles: Sparkles,
  square: Square,
  'square-pen': SquarePen,
  terminal: Terminal,
  'trash-2': Trash2,
  'triangle-alert': TriangleAlert,
  unplug: Unplug,
  'user-round': UserRound,
  'volume-2': Volume2,
  wifi: Wifi,
  x: X,
  zap: Zap,
} satisfies Record<string, LucideIcon>;

/** A path of a custom mark; `filled` parts take the icon colour as their fill (`fill="currentColor"`). */
type Part = { d: string; filled?: boolean; unstroked?: boolean; evenOdd?: boolean };

const CUSTOM = {
  'layout-grid-circles-fill': [[2, 6.5], [13, 6.5], [2, 17.5], [13, 17.5]].map(([x, y]) => ({
    filled: true, unstroked: true, d: `M${x} ${y}a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0Z`,
  })),
  'menu-2': [{ d: 'M4 8.5h16' }, { d: 'M4 15.5h10' }],
  face: [
    {
      d:
        'M8.6 3.5C10.3 3 13.7 4 15.6 5.2C17.6 6.3 20.2 8.2 20.4 10.5C20.6 12.8 18.7 17.4 16.9 18.9' +
        'C15 20.5 11.4 20.5 9.2 19.7C7 18.9 4.3 16.2 3.7 14.2C3 12.3 4.4 9.9 5.2 8.1C6 6.3 6.8 4 8.6 3.5z',
    },
    { d: 'M9.8 9.4L9.4 12.2' },
    { d: 'M15.1 9L14.7 11.8' },
  ],
  'face-fill': [
    {
      filled: true,
      unstroked: true,
      evenOdd: true,
      d:
        'M8.2 2.5C10.1 2 13.8 3.1 16 4.4C18.2 5.7 21.1 7.8 21.4 10.4C21.6 12.9 19.5 18 17.4 19.7' +
        'C15.3 21.4 11.3 21.4 8.9 20.6C6.4 19.7 3.5 16.6 2.7 14.5C2 12.3 3.6 9.6 4.5 7.7C5.4 5.7 6.3 3.1 8.2 2.5z' +
        'M8.7 9.2A1.1 1.1 0 0 1 10.9 9.5L10.5 12.4A1.1 1.1 0 0 1 8.3 12.1z' +
        'M14 8.8A1.1 1.1 0 0 1 16.2 9.1L15.8 12A1.1 1.1 0 0 1 13.6 11.7z',
    },
  ],
  'message-circle-fill': [
    {
      filled: true,
      d:
        'M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 ' +
        '10 10 0 1 0-4.777-4.719',
    },
  ],
  'plug-fill': [
    { d: 'M12 22v-5' },
    { d: 'M15 8V2' },
    { d: 'M9 8V2' },
    { filled: true, d: 'M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1z' },
  ],
} satisfies Record<string, Part[]>;

export type IconName = keyof typeof LUCIDE | keyof typeof CUSTOM;

export interface AppIconProps {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  /** A theme token value; defaults to theme.fg. */
  color?: string;
  /** Fill for Lucide marks (e.g. a lit ⚡); defaults to none. */
  fill?: string;
}

export function AppIcon({ name, size = 24, strokeWidth = 2, color, fill }: AppIconProps) {
  const { theme } = useTheme();
  const c = color ?? theme.fg;
  if (name in CUSTOM) {
    const parts: Part[] = CUSTOM[name as keyof typeof CUSTOM];
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth={strokeWidth}
        strokeLinecap="round" strokeLinejoin="round">
        {parts.map((p) => (
          <Path key={p.d} d={p.d} fill={p.filled ? c : 'none'} stroke={p.unstroked ? 'none' : c}
            fillRule={p.evenOdd ? 'evenodd' : 'nonzero'} />
        ))}
      </Svg>
    );
  }
  const Icon = LUCIDE[name as keyof typeof LUCIDE];
  return <Icon size={size} strokeWidth={strokeWidth} color={c} fill={fill ?? 'none'} />;
}
