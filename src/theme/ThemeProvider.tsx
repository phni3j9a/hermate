// The app theme: One Half Light / Dark, following the system or the user's choice (persisted in prefs-store).
import * as SystemUI from 'expo-system-ui';
import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { Appearance, useColorScheme } from 'react-native';
import { loadPrefs, updatePrefs, usePrefs } from '../storage/prefs-store';
import { THEMES, type Theme, type ThemeMode } from './tokens';

interface ThemeValue {
  theme: Theme;
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
}

const Ctx = createContext<ThemeValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  const mode = usePrefs().themeMode;
  useEffect(() => void loadPrefs().catch(() => {}), []);
  useEffect(() => {
    Appearance.setColorScheme?.(mode === 'system' ? 'auto' : mode);
  }, [mode]);
  const value = useMemo<ThemeValue>(
    () => ({
      theme: THEMES[mode === 'system' ? (system === 'dark' ? 'dark' : 'light') : mode],
      mode,
      setMode: (themeMode) => void updatePrefs({ themeMode }).catch(() => {}),
    }),
    [mode, system],
  );
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(value.theme.bg).catch(() => {});
  }, [value.theme.bg]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeValue {
  const v = useContext(Ctx);
  if (!v) throw Error('useTheme outside ThemeProvider');
  return v;
}
