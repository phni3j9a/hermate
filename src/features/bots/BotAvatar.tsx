import { BotFace } from '../../components/BotFace';
import type { ProfileRow } from '../../hermes/transport/client';
import { faceKeyOf, type BotMeta } from '../../hermes/bots/bot-meta';
import { useBotAvatar } from './use-bot';

export function BotAvatar({ row, meta, size, running }: { row?: ProfileRow; meta?: BotMeta; size: number; running?: boolean }) {
  const uri = useBotAvatar(row, meta);
  const face = faceKeyOf(row ?? { name: '', path: '' }, meta);
  return <BotFace name={running && face === 'ren' ? 'ren-thinking' : face} size={size} uri={uri} />;
}
