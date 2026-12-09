import React from 'react';
import { View } from 'react-native';

/**
 * A chosen / ready colour mounted over a rounded view's base colour. Android Fabric drops a view's borderRadius
 * when its backgroundColor changes between transparent and a colour, so state colours are layers, not style flips.
 */
export function Fill({ radius, color }: { radius: number; color: string }) {
  return (
    <View pointerEvents="none"
      style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: radius, backgroundColor: color }} />
  );
}
