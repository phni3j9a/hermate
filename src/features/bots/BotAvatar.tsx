import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useReducedMotion as useLiveReducedMotion } from '../../components/motion';
import { bodyMotion, LOOP_MS } from '../../components/face-motion';
import { BotFace, type BotFaceProps } from '../../components/BotFace';
import type { ProfileRow } from '../../hermes/transport/client';
import { faceKeyOf, type BotMeta } from '../../hermes/bots/bot-meta';
import { useBotAvatar } from './use-bot';

/** `box`: the mock's face box (bface) — the face is drawn at `size` centred in it, a picture fills it round. */
export function BotAvatar({ row, meta, size, box, running }: { row?: ProfileRow; meta?: BotMeta; size: number; box?: number; running?: boolean }) {
  const uri = useBotAvatar(row, meta);
  const face = faceKeyOf(row ?? { name: '', path: '' }, meta);
  const reduced = useReducedMotion();
  const [moving, setMoving] = useState(false);
  const props = { name: running && face === 'ren' ? 'ren-thinking' : face, size: uri && box ? box : size, uri };
  const img = !reduced && (running || moving)
    ? <MovingFace {...props} running={!!running} setMoving={setMoving} />
    : <BotFace {...props} />;
  return box ? <View style={{ width: box, height: box, alignItems: 'center', justifyContent: 'center' }}>{img}</View> : img;
}

function MovingFace({ running, setMoving, ...props }: BotFaceProps & { running: boolean; setMoving: (moving: boolean) => void }) {
  // Reanimated's useReducedMotion is a launch snapshot. Listen for changes only while moving.
  const reduced = useLiveReducedMotion();
  const clock = useSharedValue(0), amplitude = useSharedValue(0);
  useEffect(() => {
    if (reduced) { clock.value = 0; return; }
    clock.value = withRepeat(withTiming(1, { duration: LOOP_MS, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(clock);
  }, [clock, reduced]);
  useEffect(() => {
    if (reduced) {
      amplitude.value = 0;
      setMoving(false);
    } else if (running) {
      setMoving(true);
      amplitude.value = withTiming(1, { duration: 250 });
    } else {
      amplitude.value = withTiming(0, { duration: 180 }, (done) => {
        if (done) scheduleOnRN(setMoving, false);
      });
    }
    return () => cancelAnimation(amplitude);
  }, [running, reduced, amplitude, setMoving]);
  const { size } = props;
  const style = useAnimatedStyle(() => {
    const { scaleX, scaleY, float, tilt } = bodyMotion(clock.value, amplitude.value, size);
    return { transform: [{ translateY: float }, { rotate: `${tilt}deg` }, { scaleX }, { scaleY }] };
  });
  if (reduced) return <BotFace {...props} />;
  return <Animated.View style={style}><BotFace {...props} motion={{ clock, amplitude }} /></Animated.View>;
}
