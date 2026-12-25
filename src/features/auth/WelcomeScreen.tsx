// D-Welcome (#240 Phase 7, #251 flow): the shared gate cast drops into the PC frame drawn under it.
// First-time (from Intro) leads with PC setup; a revisit leads with sign-in. Copy matches design/mock/js/gate.js.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import type { SkCanvas } from '@shopify/react-native-skia';
import { buzz } from '../../components/motion';
import { useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { WelcomeScene, type Region } from '../agent-world';
import { WorldSceneLayer, useAgentWorld, useAgentWorldFocus } from '../agent-world/react';
import { startDemoFromGate } from './gate-demo';
import { GateBackButton, GateButton, GatePlainButton, drawWelcomePcFrame, useGateWorldScene } from './gate-parts';
import {
  WELCOME_BODY, WELCOME_HEADING, welcomeActions, welcomeGround, welcomePcLayout,
  type WelcomeActionKey, type WelcomePcBox,
} from './gate-logic';

const EMPTY_BOX: WelcomePcBox = { x: 0, y: 0, w: 0, h: 0 };

export function WelcomeScreen({ navigation, route }: RootScreenProps<'Welcome'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const client = useHermesClient();
  const active = useAgentWorldFocus();
  const { invalidate } = useAgentWorld();
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const fromIntro = route.params?.fromIntro === true;
  const regionRef = useRef<Region>({ x0: 7, y0: 30, x1: 377, y1: 400 });
  const boxRef = useRef<WelcomePcBox>(EMPTY_BOX);
  const sceneRef = useRef<WelcomeScene | null>(null);
  if (!sceneRef.current) sceneRef.current = new WelcomeScene({ region: () => regionRef.current, poses: route.params?.poses });
  const scene = sceneRef.current;
  const world = useGateWorldScene(scene, active);

  const layout = stage.width > 0 && stage.height > 0
    ? welcomePcLayout({ width: stage.width, height: stage.height, insetTop: insets.top, fromIntro })
    : null;
  if (layout) {
    boxRef.current = layout.box;
    regionRef.current = layout.region;
  }

  const onStageLayout = (e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    if (w > 0 && h > 0) {
      const next = welcomePcLayout({ width: w, height: h, insetTop: insets.top, fromIntro });
      boxRef.current = next.box;
      regionRef.current = next.region;
    }
    setStage((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    invalidate();
  };
  useEffect(() => { invalidate(); }, [insets.top, fromIntro, invalidate]);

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

  const under = useCallback((canvas: SkCanvas) => {
    drawWelcomePcFrame(canvas, world, boxRef.current, scene.dropOffset(world, fromIntro));
  }, [world, scene, fromIntro]);

  const actions = welcomeActions(fromIntro);
  const run = (key: WelcomeActionKey) => {
    if (key === 'guide') navigation.navigate('SetupGuide');
    else if (key === 'signin') navigation.navigate('SignIn');
    else void startDemoFromGate(client);
  };
  const goBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('Intro');
  };

  const ground = welcomeGround(theme.bg, theme.surface, theme.dark);
  const compact = height < 620;
  const short = height < 700;
  const headingSize = compact ? 21 : short ? 24 : 30;
  const narrow = width <= 345;

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1, minHeight: 140 }} onLayout={onStageLayout}>
        {stage.width > 0 && stage.height > 0 ? (
          <GestureDetector gesture={pan}>
            <View style={StyleSheet.absoluteFill} collapsable={false}
              accessible={false} importantForAccessibility="no-hide-descendants">
              <WorldSceneLayer active={active} scene={scene} ground={ground} under={under}
                clip={{ x0: 0, y0: 0, x1: stage.width, y1: stage.height }} />
            </View>
          </GestureDetector>
        ) : null}
      </View>

      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false}
        bounces={false} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 0, paddingBottom: insets.bottom + (compact ? 14 : 18) }}>
        <Text accessibilityRole="header" style={{
          ...fontStyle('700'), fontSize: headingSize, lineHeight: Math.round(headingSize * 1.32),
          letterSpacing: headingSize * (narrow ? -0.04 : -0.02), color: theme.fg,
        }}>{WELCOME_HEADING}</Text>
        <Text style={{
          marginTop: compact ? 6 : 8, ...fontStyle('400'),
          fontSize: compact ? 14 : 15, lineHeight: compact ? 22 : 26, color: theme.fg,
        }}>{WELCOME_BODY}</Text>
        <View style={{ marginTop: short ? 14 : 20, gap: 8 }}>
          {actions.map((action) => action.plain ? (
            <GatePlainButton key={action.key} label={action.label} onPress={() => run(action.key)} />
          ) : (
            <GateButton key={action.key} label={action.label} quiet={!action.primary}
              onPress={() => run(action.key)}
              style={compact ? { minHeight: 50, paddingVertical: 10 } : undefined} />
          ))}
        </View>
      </ScrollView>

      {fromIntro ? (
        <GateBackButton onPress={goBack}
          style={{ position: 'absolute', zIndex: 5, left: 8, top: insets.top + 2 }} />
      ) : null}
    </View>
  );
}
