import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AgentWorldProvider } from './src/features/agent-world/react';
import { BrowserHost } from './src/features/browser/BrowserHost';
import { AppLock } from './src/features/lock/AppLock';
import { HermesClientProvider } from './src/hermes/client-context';
import { AppNavigator } from './src/navigation/AppNavigator';
import { FONT, ThemeProvider, useTheme } from './src/theme';

void SplashScreen.preventAutoHideAsync().catch(() => {});

function ThemedStatusBar() {
  const { theme } = useTheme();
  return <StatusBar style={theme.dark ? 'light' : 'dark'} />;
}

export default function App() {
  const [loaded, error] = useFonts({
    [FONT.regular]: require('./assets/fonts/LINESeedJP-Regular.ttf'),
    [FONT.bold]: require('./assets/fonts/LINESeedJP-Bold.ttf'),
    [FONT.extraBold]: require('./assets/fonts/LINESeedJP-ExtraBold.ttf'),
    [FONT.mono]: require('./assets/fonts/GeistMono-Regular.ttf'),
    [FONT.monoMedium]: require('./assets/fonts/GeistMono-Medium.ttf'),
  });
  const [timedOut, setTimedOut] = useState(false);
  const ready = loaded || !!error || timedOut;
  useEffect(() => {
    if (ready) {
      void SplashScreen.hideAsync().catch(() => {});
      return;
    }
    const timer = setTimeout(() => setTimedOut(true), 2500);
    return () => clearTimeout(timer);
  }, [ready]);
  if (!ready) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <HermesClientProvider>
            <AgentWorldProvider>
              <AppLock>
                <AppNavigator />
                <BrowserHost />
              </AppLock>
            </AgentWorldProvider>
            <ThemedStatusBar />
          </HermesClientProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
