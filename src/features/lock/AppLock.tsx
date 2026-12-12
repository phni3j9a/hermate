import React, { useEffect } from 'react';
import { AppState, Modal, Text, View } from 'react-native';
import { AppIcon, FieldNote, PrimaryButton } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { covered } from './lock-logic';
import { changeLock, loadLock, onLockAppState, useLock } from './lock-store';

export function AppLock({ children }: React.PropsWithChildren) {
  const { theme } = useTheme();
  const lock = useLock();
  const hidden = covered(lock);
  useEffect(() => {
    const sub = AppState.addEventListener('change', onLockAppState);
    void loadLock();
    return () => sub.remove();
  }, []);
  useEffect(() => {
    // Cancellation leaves an error until an explicit retry, even on return from the PIN Activity.
    if (lock.locked && !lock.error && !lock.busy && AppState.currentState === 'active') void changeLock();
  }, [lock]);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={{ flex: 1, opacity: hidden ? 0 : 1 }} pointerEvents={hidden ? 'none' : 'auto'}
        importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={hidden}>
        {children}
      </View>
      {/* Sheets have their own Android windows. A new opaque dialog sits above them and consumes Back. */}
      {hidden && (lock.settings || lock.error) ? (
        <Modal animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => {}}>
          <View accessibilityViewIsModal style={{ flex: 1, backgroundColor: theme.bg, justifyContent: 'center', padding: 32, gap: 16 }}>
            <View style={{ alignSelf: 'center' }}><AppIcon name="lock" size={32} color={theme.fg} /></View>
            <Text style={{ ...fontStyle('600'), fontSize: 20, color: theme.fg, textAlign: 'center' }}>アプリロック</Text>
            {lock.error ? <FieldNote alert>{lock.error}</FieldNote> : null}
            <PrimaryButton label={lock.settings ? 'ロックを解除' : '再試行'} busy={lock.busy}
              onPress={() => lock.settings ? void changeLock() : void loadLock()} />
          </View>
        </Modal>
      ) : null}
    </View>
  );
}
