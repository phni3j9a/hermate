import { View } from 'react-native';
import { BotFace } from '../../components/BotFace';
import type { ProfileRow } from '../../hermes/transport/client';
import { faceKeyOf, type BotMeta } from '../../hermes/bots/bot-meta';
import { useBotAvatar } from './use-bot';

/** `box`: the mock's face box (bface) — the face is drawn at `size` centred in it, a picture fills it round. */
export function BotAvatar({ row, meta, size, box, running }: { row?: ProfileRow; meta?: BotMeta; size: number; box?: number; running?: boolean }) {
  const uri = useBotAvatar(row, meta);
  const face = faceKeyOf(row ?? { name: '', path: '' }, meta);
  const img = <BotFace name={running && face === 'ren' ? 'ren-thinking' : face} size={uri && box ? box : size} uri={uri} />;
  return box ? <View style={{ width: box, height: box, alignItems: 'center', justifyContent: 'center' }}>{img}</View> : img;
}
