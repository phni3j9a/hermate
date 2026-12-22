// The app's own icon as a rounded tile, the same in both themes (assets/brand, built by scripts/build-brand.mjs).
import React from 'react';
import { Image } from 'react-native';

export function AppLogo({ size }: { size: number }) {
  return <Image source={require('../../assets/app-logo.png')} style={{ width: size, height: size }} fadeDuration={0}
    accessible={false} accessibilityIgnoresInvertColors />;
}
