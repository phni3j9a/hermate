// A Bot's face: a blobatar shape (faces.ts) in the One Half colours of the theme, or the Bot's own picture.
import React from 'react';
import { Image } from 'react-native';
import Animated, { useAnimatedProps, type SharedValue } from 'react-native-reanimated';
import Svg, { G, Path } from 'react-native-svg';
import { useTheme } from '../theme/ThemeProvider';
import { faceColors, faceOf } from './face-colors';
import { FACES } from './faces';
import { EYE_Y, eyeMatrix } from './face-motion';

const AnimatedG = Animated.createAnimatedComponent(G<{ matrix?: number[] }>);
type Motion = { clock: SharedValue<number>; amplitude: SharedValue<number> };

function MovingEyes({ clock, amplitude, centerY, children }: Motion & { centerY: number; children: React.ReactNode }) {
  const props = useAnimatedProps(() => ({ matrix: eyeMatrix(clock.value, amplitude.value, centerY) }));
  return <AnimatedG animatedProps={props}>{children}</AnimatedG>;
}

export interface BotFaceProps {
  /** A face key (haru, ren, …) or a profile name. */
  name?: string;
  size: number;
  /** The Bot's own picture (file URI or data URL); drawn round instead of a face. */
  uri?: string;
  motion?: Motion;
  /** One layer alone, for a face whose eyes move over a still head (LivingFace). */
  part?: 'head' | 'eyes';
}

export function BotFace({ name, size, uri, motion, part }: BotFaceProps) {
  const { theme } = useTheme();
  if (uri) {
    return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2 }} accessibilityIgnoresInvertColors />;
  }
  const face = faceOf(name);
  const data: { dy?: number; head: string[]; eyes: string[] } = FACES[face];
  const { head, eyes } = faceColors(face, theme);
  const paths = data.eyes.map((d) => <Path key={d} d={d} fill={eyes} />);
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessible={false}>
      <G transform={data.dy ? `translate(0 ${data.dy})` : undefined}>
        {part === 'eyes' ? null : data.head.map((d) => <Path key={d} d={d} fill={head} />)}
        {part === 'head' ? null : motion ? <MovingEyes {...motion} centerY={EYE_Y[face]}>{paths}</MovingEyes> : paths}
      </G>
    </Svg>
  );
}
