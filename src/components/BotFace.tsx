// A saved photo takes precedence over a drawn contour, then the named face.
import React, { useId } from 'react';
import Animated, { useAnimatedProps, type SharedValue } from 'react-native-reanimated';
import Svg, { ClipPath, Defs, G, Image as SvgImage, Path } from 'react-native-svg';
import { useTheme } from '../theme/ThemeProvider';
import { faceColors, faceOf } from './face-colors';
import { FACES, type FaceName } from './faces';
import { EYE_Y, eyeMatrix } from './face-motion';
import { SHAPES, outlineToSvgPath, type ShapeName } from './face-shapes';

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
  /** The Bot's saved outline (48 radial points); drawn instead of the built-in head when valid. */
  outline?: readonly number[];
  /** The saved agent colour (palette light or dark hex); an explicit colour wins over the face default. */
  color?: string;
  motion?: Motion;
}

/** The radial contour a photo is clipped to: a drawn outline, else the face's shape (mock outline()). */
function photoClipPath(face: FaceName, custom: string | undefined): string {
  if (custom) return custom;
  const key: ShapeName = face === 'ren-thinking' ? 'ren' : face === 'koharu' ? 'yui' : face;
  return outlineToSvgPath(SHAPES[key] ?? SHAPES.sora, 40);
}

export function BotFace({ name, size, uri, outline, color, motion }: BotFaceProps) {
  const { theme } = useTheme();
  const clipId = `botface-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const face = faceOf(name);
  // 40 is the mock create preview radius: at the 0.55–1.5 range even the smallest outline holds every eye.
  const custom = outline && outlineToSvgPath(outline, 40);
  if (uri) {
    return (
      <Svg width={size} height={size} viewBox="0 0 100 100" accessible={false}>
        <Defs>
          <ClipPath id={clipId}>
            <Path d={photoClipPath(face, custom || undefined)} />
          </ClipPath>
        </Defs>
        <SvgImage href={{ uri }} width="100" height="100" preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clipId})`} />
      </Svg>
    );
  }
  const data: { dy?: number; head: string[]; eyes: string[] } = FACES[face];
  const { head, eyes } = faceColors(face, theme, color);
  const heads = custom ? [custom] : data.head;
  const paths = data.eyes.map((d) => <Path key={d} d={d} fill={eyes} />);
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessible={false}>
      <G transform={data.dy ? `translate(0 ${data.dy})` : undefined}>
        {heads.map((d) => <Path key={d} d={d} fill={head} />)}
        {motion ? <MovingEyes {...motion} centerY={EYE_Y[face]}>{paths}</MovingEyes> : paths}
      </G>
    </Svg>
  );
}
