// D-Welcome (#240 Phase 7): the shared Skia cast drops and jostles in the top stage; tap/drag pokes and smiles.
// Reduced motion lays the faces out once and keeps them still. Copy follows design/mock/js/gate.js.
import React, { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { buzz } from '../../components/motion';
import { useHermesClient } from '../../hermes/client-context';
import { DemoBackend } from '../../hermes/demo/backend';
import type { RootScreenProps } from '../../navigation/types';
import { updatePrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { WelcomeScene, type Region } from '../agent-world';
import { AgentWorldHost, useAgentWorld, useAgentWorldFocus } from '../agent-world/react';
import { GateButton, GatePlainButton, useGateWorldScene } from './gate-parts';
import { welcomeGround } from './gate-logic';

function regionFor(width: number, height: number, insetTop: number): Region {
  const y1 = Math.max(120, height - 14);
  const y0 = Math.max(0, Math.min(Math.max(30, insetTop + 6), y1 - 100));
  return { x0: 7, y0, x1: Math.max(40, width - 7), y1 };
}

export function WelcomeScreen({ navigation }: RootScreenProps<'Welcome'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const client = useHermesClient();
  const active = useAgentWorldFocus();
  const { invalidate } = useAgentWorld();
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const regionRef = useRef<Region>({ x0: 7, y0: 30, x1: 377, y1: 400 });
  const sceneRef = useRef<WelcomeScene | null>(null);
  if (!sceneRef.current) sceneRef.current = new WelcomeScene({ region: () => regionRef.current });
  const scene = sceneRef.current;
  const world = useGateWorldScene(scene, active);

  const onStageLayout = (e: LayoutChangeEvent) => {
    const { width, height: h } = e.nativeEvent.layout;
    regionRef.current = regionFor(width, h, insets.top);
    setStage((prev) => (prev.width === width && prev.height === h ? prev : { width, height: h }));
    invalidate();
  };

  const pan = usePanGesture({
    runOnJS: true,
    enabled: active,
    maxPointers: 1,
    minDistance: 0,
    onBegin: (e) => {
      world.ptr.x = e.x; world.ptr.y = e.y; world.ptr.t = world.t;
      if (scene.dragStart(world, e.x, e.y)) buzz('light', world.reducedMotion);
      invalidate();
    },
    onUpdate: (e) => {
      world.ptr.x = e.x; world.ptr.y = e.y; world.ptr.t = world.t;
      if (scene.drag) scene.dragMove(e.x, e.y);
      invalidate();
    },
    onFinalize: (e) => {
      if (scene.drag) scene.dragEnd(e.canceled === true);
      invalidate();
    },
  });

  const startSignIn = () => {
    void updatePrefs({ onboardingSeen: true }).catch(() => {});
    navigation.navigate('SignIn');
  };
  const startDemo = () => { void client.startDemo(new DemoBackend()).catch(() => {}); };
  const ground = welcomeGround(theme.bg, theme.surface, theme.dark);
  const headingSize = height < 700 ? 44 : 56;

  return (
    <View style={{ flex: 1, backgroundColor: ground }}>
      <View style={{ flex: 1, minHeight: 140 }} onLayout={onStageLayout}>
        {stage.width > 0 && stage.height > 0 ? (
          <GestureDetector gesture={pan}>
            <View style={StyleSheet.absoluteFill} collapsable={false}
              accessible={false} importantForAccessibility="no-hide-descendants">
              <AgentWorldHost active={active} scene={scene} width={stage.width} height={stage.height}
                style={StyleSheet.absoluteFill} />
            </View>
          </GestureDetector>
        ) : null}
      </View>

      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false}
        bounces={false} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 4, paddingBottom: insets.bottom + 18 }}>
        <Text accessibilityRole="header" style={{
          ...fontStyle('700'), fontSize: headingSize, lineHeight: Math.round(headingSize * 1.1),
          letterSpacing: -headingSize * 0.04, color: theme.fg,
        }}>Hermate</Text>
        <Text style={{ marginTop: 8, ...fontStyle('700'), fontSize: 19, lineHeight: 30, color: theme.fg }}>
          自分の PC で動くエージェントに、どこからでも依頼できます。
        </Text>
        <Text style={{ marginTop: 8, ...fontStyle('400'), fontSize: 15, lineHeight: 26, color: theme.fg }}>
          接続先は、自分の Hermes だけです。Hermate 開発元のサーバーは経由しません。
        </Text>
        <View style={{ marginTop: 20, gap: 8 }}>
          <GateButton label="サインイン" onPress={startSignIn} />
          <GateButton label="PC に Hermes を導入する" quiet onPress={() => navigation.navigate('SetupGuide')} />
          <GatePlainButton label="接続せずにデモを試す" onPress={startDemo} />
        </View>
      </ScrollView>
    </View>
  );
}
