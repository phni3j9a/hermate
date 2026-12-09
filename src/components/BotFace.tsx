// A Bot's face: a blobatar shape (faces.ts) in the One Half colours of the theme, or the Bot's own picture.
import React from 'react';
import { Image } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';
import { useTheme } from '../theme/ThemeProvider';
import { faceColors, faceOf } from './face-colors';
import { FACES } from './faces';

export interface BotFaceProps {
  /** A face key (haru, ren, …) or a profile name. */
  name?: string;
  size: number;
  /** The Bot's own picture (file URI or data URL); drawn round instead of a face. */
  uri?: string;
}

export function BotFace({ name, size, uri }: BotFaceProps) {
  const { theme } = useTheme();
  if (uri) {
    return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2 }} accessibilityIgnoresInvertColors />;
  }
  const face = faceOf(name);
  const data: { dy?: number; head: string[]; eyes: string[] } = FACES[face];
  const { head, eyes } = faceColors(face, theme);
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessible={false}>
      <G transform={data.dy ? `translate(0 ${data.dy})` : undefined}>
        {data.head.map((d) => <Path key={d} d={d} fill={head} />)}
        {data.eyes.map((d) => <Path key={d} d={d} fill={eyes} />)}
      </G>
    </Svg>
  );
}
