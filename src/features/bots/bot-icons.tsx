import Star from 'lucide-react-native/icons/star';
import Pencil from 'lucide-react-native/icons/pencil';
import Copy from 'lucide-react-native/icons/copy';
import Folder from 'lucide-react-native/icons/folder';
import FolderPlus from 'lucide-react-native/icons/folder-plus';
import Trash2 from 'lucide-react-native/icons/trash-2';
import CalendarClock from 'lucide-react-native/icons/calendar-clock';
import Puzzle from 'lucide-react-native/icons/puzzle';
import Bell from 'lucide-react-native/icons/bell';
import Cpu from 'lucide-react-native/icons/cpu';
import SlidersHorizontal from 'lucide-react-native/icons/sliders-horizontal';
import Dices from 'lucide-react-native/icons/dices';
import Image from 'lucide-react-native/icons/image';
import Camera from 'lucide-react-native/icons/camera';
import Sparkles from 'lucide-react-native/icons/sparkles';
import Info from 'lucide-react-native/icons/info';
import History from 'lucide-react-native/icons/history';
import ArrowUpLeft from 'lucide-react-native/icons/arrow-up-left';
import CircleX from 'lucide-react-native/icons/circle-x';
import SearchX from 'lucide-react-native/icons/search-x';
import RotateCw from 'lucide-react-native/icons/rotate-cw';
import Shield from 'lucide-react-native/icons/shield';
import ShieldAlert from 'lucide-react-native/icons/shield-alert';
import MessageCircleQuestion from 'lucide-react-native/icons/message-circle-question';
import Square from 'lucide-react-native/icons/square';
import Inbox from 'lucide-react-native/icons/inbox';
import CircleStop from 'lucide-react-native/icons/circle-stop';
import Brain from 'lucide-react-native/icons/brain';
import Heart from 'lucide-react-native/icons/heart';
import List from 'lucide-react-native/icons/list';
import Wrench from 'lucide-react-native/icons/wrench';
import Kanban from 'lucide-react-native/icons/kanban';
import { AppIcon, type IconName } from '../../components/AppIcon';
import { useTheme } from '../../theme';

const extra = { star: Star, pencil: Pencil, copy: Copy, folder: Folder, 'folder-plus': FolderPlus, 'trash-2': Trash2,
  'calendar-clock': CalendarClock, puzzle: Puzzle, bell: Bell, cpu: Cpu, 'sliders-horizontal': SlidersHorizontal,
  dices: Dices, image: Image, camera: Camera, sparkles: Sparkles, info: Info, history: History, 'arrow-up-left': ArrowUpLeft,
  'circle-x': CircleX, 'search-x': SearchX, 'rotate-cw': RotateCw, shield: Shield, 'shield-alert': ShieldAlert, 'message-circle-question': MessageCircleQuestion,
  square: Square, inbox: Inbox, 'circle-stop': CircleStop, brain: Brain,
  heart: Heart, list: List, tools: Wrench, board: Kanban };
export type BotIconName = IconName | keyof typeof extra;
export function BotIcon({ name, size = 24, strokeWidth = 2, color }: { name: BotIconName; size?: number; strokeWidth?: number; color?: string }) {
  const { theme } = useTheme();
  const Icon = extra[name as keyof typeof extra];
  return Icon ? <Icon size={size} strokeWidth={strokeWidth} color={color ?? theme.fg} /> : <AppIcon name={name as IconName} size={size} strokeWidth={strokeWidth} color={color} />;
}
