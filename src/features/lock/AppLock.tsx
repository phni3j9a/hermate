// AppLock (#240 Phase 7): full-screen agent-coloured lock with one large sleeping face, ロック中 and ロックを解除.
// A successful device credential shows a short happy smile before the app appears; backgrounding cancels the smile
// and leaves the normal grace-period protection in charge.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Modal, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, useReducedMotion } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { GATE_CAST, LEAD_FACE_ID, LEAD_FACE_LIGHT, LockGateScene, gateLead, hexOf } from '../agent-world';
import { AgentWorldHost, useAgentWorld } from '../agent-world/react';
import { GateButton } from '../auth/gate-parts';
import { gateLockGround } from '../auth/gate-logic';
import { lockPresentation, unlockCelebrationMs } from './lock-logic';
import {
  changeLock, finishUnlockSmile, loadLock, mountLock, useLock,
} from './lock-store';

function useAppActive(): boolean {
  const [active, setActive] = useState(() => AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => sub.remove();
  }, []);
  return active;
}

/** The shared Skia face inside the lock overlay (reuses the gate face when no roster is present). */
function LockFaceLayer({ active, unlocked }: { active: boolean; unlocked: boolean }) {
  const { width, height } = useWindowDimensions();
  const { world, syncMates, invalidate } = useAgentWorld();
  const sceneRef = useRef<LockGateScene | null>(null);
  if (!sceneRef.current) sceneRef.current = new LockGateScene();
  const scene = sceneRef.current;
  const unlockedRef = useRef(unlocked);
  unlockedRef.current = unlocked;

  useLayoutEffect(() => {
    if (!active) return;
    if (world.mates.length === 0) syncMates(GATE_CAST);
    scene.enter(world, unlockedRef.current);
    invalidate();
    return () => {
      scene.leave(world);
      invalidate();
    };
  }, [active, world, syncMates, invalidate, scene]);

  useLayoutEffect(() => {
    if (!active) return;
    scene.setUnlocked(unlocked);
    invalidate();
  }, [active, unlocked, scene, invalidate]);

  return (
    <AgentWorldHost active={active} scene={scene} width={width} height={height} style={StyleSheet.absoluteFill} />
  );
}

export function AppLock({ children }: React.PropsWithChildren) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const lock = useLock();
  const appActive = useAppActive();
  const { world } = useAgentWorld();

  useEffect(mountLock, []);
  useEffect(() => {
    // Cancellation leaves an error until an explicit retry, even on return from the PIN Activity.
    if (lock.locked && !lock.error && !lock.busy && AppState.currentState === 'active') void changeLock();
  }, [lock]);

  useEffect(() => {
    if (!lock.celebrating) return;
    const timer = setTimeout(finishUnlockSmile, unlockCelebrationMs(reduced));
    return () => clearTimeout(timer);
  }, [lock.celebrating, reduced]);

  const presentation = lockPresentation(lock);
  const childrenVisible = presentation.phase === 'open';
  const lead = gateLead(world.mates, LEAD_FACE_ID);
  const leadColor = lead ? hexOf(theme.dark ? lead.night : lead.day) : LEAD_FACE_LIGHT;
  const ground = gateLockGround(leadColor, theme.dark, theme.bg);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View
        style={{ flex: 1, opacity: childrenVisible ? 1 : 0 }}
        pointerEvents={childrenVisible ? 'auto' : 'none'}
        importantForAccessibility={childrenVisible ? 'auto' : 'no-hide-descendants'}
        accessibilityElementsHidden={!childrenVisible}>
        {children}
      </View>

      {presentation.overlay ? (
        // Sheets have their own Android windows; this opaque Modal sits above them and consumes Back.
        <Modal animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => {}}>
          <View accessibilityViewIsModal style={{ flex: 1, backgroundColor: ground }}>
            <LockFaceLayer active={appActive} unlocked={presentation.face === 'happy'} />
            <View style={{
              position: 'absolute', left: 24, right: 24, top: Math.round(height * 0.58),
              bottom: insets.bottom + 16,
            }}>
              <ScrollView contentContainerStyle={{ alignItems: 'center', paddingBottom: 16 }}
                showsVerticalScrollIndicator={false} bounces={false}>
                {presentation.title ? (
                  <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={{
                    ...fontStyle('700'), fontSize: 32, lineHeight: 42, letterSpacing: -0.3,
                    color: theme.fg, textAlign: 'center',
                  }}>{presentation.title}</Text>
                ) : null}
                {presentation.showError && lock.error ? (
                  <View accessibilityRole="alert" style={{
                    marginTop: 14, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 10,
                    backgroundColor: theme.surface, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10,
                    minHeight: 44,
                  }}>
                    <AppIcon name="circle-alert" size={20} strokeWidth={2.1} color={theme.warn} />
                    <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg }}>
                      {lock.error}
                    </Text>
                  </View>
                ) : null}
                {presentation.showUnlock ? (
                  <View style={{ marginTop: 20, alignItems: 'center' }}>
                    <GateButton
                      label="ロックを解除" icon="key-round" busy={lock.busy}
                      disabled={!presentation.canUnlock && !lock.busy}
                      onPress={() => void changeLock()}
                      style={{ paddingHorizontal: 34 }}
                    />
                  </View>
                ) : null}
                {presentation.showRetry ? (
                  <View style={{ alignSelf: 'stretch', marginTop: 20 }}>
                    <GateButton label="再試行" icon="refresh-cw" busy={lock.busy} onPress={() => void loadLock()} />
                  </View>
                ) : null}
              </ScrollView>
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}
