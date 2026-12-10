// A connected service's mark (brand-icons.ts) on a fill tile in both themes, or a Geist monogram when it has none.
import React from 'react';
import { Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { fontStyle, useTheme } from '../theme';
import { BRANDS, brandColours, brandKey, monogram } from '../theme/brand-icons';

type MarkProps = { slug?: string; name?: string; size?: number; color?: string };
const decorative = { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' } as const;

function Glyph({ id, name, size, color }: { id: string | null; name: string; size: number; color: string }) {
  const brand = id ? BRANDS[id] : null;
  if (!brand?.paths.length) return (
    <Text {...decorative} allowFontScaling={false} style={{ ...fontStyle('600'), color, fontSize: Math.round(size * 0.77),
      lineHeight: size, textAlign: 'center' }}>{monogram(name || brand?.name || '')}</Text>
  );
  const filled = brand.kind === 'filled';
  return (
    <Svg {...decorative} width={size} height={size} viewBox="0 0 24 24" fill={filled ? color : 'none'}
      stroke={filled ? 'none' : color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      {brand.paths.map(d => <Path key={d} d={d} />)}
    </Svg>
  );
}

export function BrandMark({ slug, name, size = 24, color }: MarkProps) {
  const { theme } = useTheme();
  const id = brandKey(slug) ?? brandKey(name);
  return <Glyph id={id} name={name || slug || ''} size={size} color={color ?? (id ? brandColours(id, theme).fg : theme.fg2)} />;
}

export function BrandTile({ slug, name, size = 44, onCard, radius }: Omit<MarkProps, 'color'> & { onCard?: boolean; radius?: number }) {
  const { theme } = useTheme();
  const id = brandKey(slug) ?? brandKey(name);
  const { fg, bg, known } = brandColours(id, theme, onCard);
  return (
    <View {...decorative} style={{ width: size, height: size, borderRadius: radius ?? Math.round(size * 14 / 44),
      alignItems: 'center', justifyContent: 'center', backgroundColor: bg }}>
      <Glyph id={id} name={name || slug || ''} size={Math.round(size * 0.52)} color={known ? fg : theme.fg2} />
    </View>
  );
}
