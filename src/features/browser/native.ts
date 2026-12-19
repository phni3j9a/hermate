import { NativeModules } from 'react-native';

// Older builds do not include the Android config plugin yet.
export const nativeBrowser = NativeModules.HermateBrowser as {
  clearData(): Promise<void>;
  harden(viewTag: number): Promise<void>;
  showKeyboard?(viewTag: number): void;
  tap?(viewTag: number, xRatio: number, yRatio: number): Promise<void>;
} | undefined;
