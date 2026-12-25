// D-Offline (#240 Phase 7): stone/night ground with dozing faces at the bottom edge and four real states
// (down, trying/reconnecting, back, auth expired). Host, last connection and actions all use live snapshot data.
import React, { useEffect, useRef } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, mix, useTheme } from '../../theme';
import { OfflineScene } from '../agent-world';
import { WorldSceneLayer, useAgentWorld, useAgentWorldFocus } from '../agent-world/react';
import { GateButton, useGateWorldScene } from './gate-parts';
import { offlineGround, offlinePhase, offlineView, type OfflineActionKind } from './gate-logic';

export function OfflineScreen({ navigation, route }: RootScreenProps<'Offline'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const active = useAgentWorldFocus();
  const { invalidate } = useAgentWorld();
  const client = useHermesClient();
  const snap = useAuthState();
  const sceneRef = useRef<OfflineScene | null>(null);
  if (!sceneRef.current) sceneRef.current = new OfflineScene();
  const scene = sceneRef.current;
  const profiles = route.params.reason === 'down' && snap.profiles.length ? snap.profiles : undefined;
  useGateWorldScene(scene, active && !profiles);

  const phase = offlinePhase({ reason: route.params.reason, state: snap.state });
  scene.setPhase(phase);
  useEffect(() => {
    scene.setPhase(phase);
    invalidate();
  }, [phase, scene, invalidate]);

  const view = offlineView({ phase, origin: snap.origin, lastConnectedAt: snap.lastConnectedAt });
  const ground = offlineGround(theme.bg, theme.dark);
  const quietWash = theme.dark ? undefined : { backgroundColor: mix(theme.fg, ground, 0.065) };
  const stackSecondary = width < 360 || fontScale > 1.25;
  const secondaryStyle = stackSecondary
    ? { alignSelf: 'stretch' as const, minHeight: 52, borderRadius: 26, paddingHorizontal: 16 }
    : { flexGrow: 1, flexBasis: 140, minHeight: 52, borderRadius: 26, paddingHorizontal: 8 };

  const run = (kind: OfflineActionKind) => {
    if (kind === 'reconnect') { void client.reconnect().catch(() => {}); return; }
    if (kind === 'cancel') { client.cancelReconnect(); return; }
    if (kind === 'signin') { navigation.navigate('SignIn'); return; }
    if (kind === 'server') { navigation.navigate('Server'); return; }
    // 前回の内容を見る / チャットに戻る: reveal the cached app behind this screen when available.
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('Main');
  };

  return (
    <View style={{ flex: 1 }}>
      <WorldSceneLayer active={active} scene={scene} ground={ground} profiles={profiles} />
      <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          flexGrow: 1, paddingTop: insets.top + 26, paddingHorizontal: 24,
          paddingBottom: Math.max(170, insets.bottom + 150),
        }}>
        <Text
          accessibilityRole="header"
          accessibilityLiveRegion={phase === 'trying' || phase === 'back' ? 'polite' : 'none'}
          style={{ ...fontStyle('700'), fontSize: 32, lineHeight: 42, letterSpacing: -0.3, color: theme.fg }}>
          {view.title}
        </Text>
        <Text style={{ marginTop: 6, ...fontStyle('400'), fontSize: 15, lineHeight: 26, color: theme.fg }}>
          {view.body}
        </Text>

        {view.checks ? (
          <View
            accessible
            accessibilityLabel={`確認すること。${view.checks.join('。')}`}
            style={{
              marginTop: 16, paddingHorizontal: 18, paddingVertical: 15, borderRadius: 26,
              backgroundColor: theme.surface,
            }}>
            <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 23, color: theme.fg }}>確認すること</Text>
            <View style={{ marginTop: 6, gap: 4 }}>
              {view.checks.map((item) => (
                <View key={item} style={{ flexDirection: 'row', gap: 8 }}>
                  <Text style={{ ...fontStyle('400'), fontSize: 15, lineHeight: 25, color: theme.fg }}>・</Text>
                  <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 15, lineHeight: 25, color: theme.fg }}>{item}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {view.lastConnection ? (
          <Text style={{ marginTop: 12, ...fontStyle('700'), fontSize: 14, lineHeight: 22, color: theme.fg }}>
            {view.lastConnection}
          </Text>
        ) : null}

        <View style={{ marginTop: 20, gap: 8 }}>
          <GateButton
            label={view.primary.label}
            icon={view.primary.kind === 'reconnect' ? 'refresh-cw' : undefined}
            quiet={view.primary.kind === 'cancel'}
            style={view.primary.kind === 'cancel' ? quietWash : undefined}
            onPress={() => run(view.primary.kind)}
          />
          {view.secondary.length > 0 ? (
            <View style={{
              flexDirection: stackSecondary ? 'column' : 'row', flexWrap: stackSecondary ? undefined : 'wrap',
              gap: 8, alignItems: 'stretch',
            }}>
              {view.secondary.map((a) => (
                <GateButton
                  key={a.kind} label={a.label} quiet onPress={() => run(a.kind)}
                  style={[secondaryStyle, quietWash]}
                />
              ))}
            </View>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}
