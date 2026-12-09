import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { HermesClientProvider } from './src/hermes/client-context';
import { AppNavigator } from './src/navigation/AppNavigator';
import { ThemeProvider, useTheme } from './src/theme';

function ThemedStatusBar() {
  const { theme } = useTheme();
  return <StatusBar style={theme.dark ? 'light' : 'dark'} />;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <HermesClientProvider>
          <AppNavigator />
          <ThemedStatusBar />
        </HermesClientProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
