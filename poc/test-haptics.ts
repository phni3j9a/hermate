// bun poc/test-haptics.ts — exercise the real dispatcher with a device-free native boundary.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const calls: string[] = [];
let unsupported = false;
mock.module('react-native', () => ({ Platform: { OS: 'android' }, Animated: {}, AccessibilityInfo: {}, Easing: {} }));
mock.module('react-native-reanimated', () => ({ ReduceMotion: { System: 'system' }, Easing: {}, useSharedValue: mock(), withSpring: mock(), withTiming: mock() }));
mock.module('react-native-worklets', () => ({ scheduleOnRN: mock() }));
mock.module('expo-haptics', () => ({
  ImpactFeedbackStyle: {}, impactAsync: mock(), AndroidHaptics: { Virtual_Key: 'light', Clock_Tick: 'tick' },
  NotificationFeedbackType: { Success: 'double' },
  performAndroidHapticsAsync: async (kind: string) => {
    if (unsupported) throw new Error('no haptics');
    calls.push(kind);
  },
  selectionAsync: async () => { calls.push('fallback'); throw new Error('no vibration'); },
  notificationAsync: (kind: string) => {
    if (unsupported) throw new Error('missing native module');
    calls.push(kind);
    return Promise.resolve();
  },
}));
const { buzz } = await import('../src/components/motion');
for (const k of ['light', 'selection', 'double'] as const) buzz(k, true);
assert.deepEqual(calls, []);
for (const k of ['light', 'selection', 'double'] as const) buzz(k, false);
assert.deepEqual(calls, ['light', 'tick', 'double']);
unsupported = true;
buzz('selection', false);
buzz('double', false);
await new Promise(resolve => setTimeout(resolve, 0));
assert.deepEqual(calls, ['light', 'tick', 'double', 'fallback']);
console.log('test-haptics: feedback, reduced motion and unsupported devices passed');
