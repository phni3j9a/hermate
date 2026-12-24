// D-SetupGuide (#240 Phase 7): a pale 青磁 ground with the helper face in the page header and a paper slab holding
// the two PC modes, the three steps, the real prompt actions (copy/share) and a fixed sign-in CTA.
import React, { useEffect, useRef, useState } from 'react';
import {
  ScrollView, Share, StyleSheet, Text, View, useWindowDimensions,
  type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SegmentedControl, Tap } from '../../components';
import type { RootScreenProps } from '../../navigation/types';
import { updatePrefs } from '../../storage/prefs-store';
import { agentSurface, fontStyle, useTheme } from '../../theme';
import { GUIDE_FACE_LIGHT, GuideScene } from '../agent-world';
import { AgentWorldHost, useAgentWorld, useAgentWorldFocus } from '../agent-world/react';
import {
  GateBackButton, GateButton, GateCode, GateCopyButton, useGateWorldScene,
} from './gate-parts';
import {
  SETUP_MODE_OPTIONS, SETUP_PROMPT_LABEL, SETUP_SHARE_BUTTON, setupGuideContent, type SetupMode,
} from './gate-logic';

export function SetupGuideScreen({ navigation }: RootScreenProps<'SetupGuide'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const active = useAgentWorldFocus();
  const { invalidate } = useAgentWorld();
  const [mode, setMode] = useState<SetupMode>('fresh');
  const content = setupGuideContent(mode);
  const sceneRef = useRef<GuideScene | null>(null);
  if (!sceneRef.current) sceneRef.current = new GuideScene();
  const scene = sceneRef.current;
  useGateWorldScene(scene, active);

  const [headerHeight, setHeaderHeight] = useState(0);
  const headerHeightRef = useRef(0);
  const scrollYRef = useRef(0);
  const [stuck, setStuck] = useState(false);

  const syncSlabTop = () => {
    scene.setSlabTop(headerHeightRef.current - scrollYRef.current);
  };
  useEffect(() => {
    if (!active) return;
    syncSlabTop();
    invalidate();
  }, [active, headerHeight, invalidate, scene]);

  const onHeaderLayout = (e: LayoutChangeEvent) => {
    const next = e.nativeEvent.layout.height;
    headerHeightRef.current = next;
    setHeaderHeight((prev) => (prev === next ? prev : next));
    syncSlabTop();
    invalidate();
  };
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollYRef.current = e.nativeEvent.contentOffset.y;
    const next = scrollYRef.current > 34;
    if (next !== stuck) setStuck(next);
    syncSlabTop();
    invalidate();
  };

  const goSignIn = () => {
    void updatePrefs({ onboardingSeen: true }).catch(() => {});
    navigation.navigate('SignIn', undefined, { pop: true });
  };
  const share = () => {
    void Share.share({ message: content.prompt }).catch(() => {});
  };

  const ground = agentSurface(GUIDE_FACE_LIGHT, theme);
  const canGoBack = navigation.canGoBack();
  const minSlab = Math.max(300, height - (headerHeight || insets.top + 160));
  const stackActions = width < 360 || fontScale > 1.25;
  const actionStyle = stackActions
    ? { alignSelf: 'stretch' as const, minHeight: 56, borderRadius: 28, paddingHorizontal: 16 }
    : { flex: 1, minHeight: 56, borderRadius: 28, paddingHorizontal: 10 };

  return (
    <View style={{ flex: 1, backgroundColor: ground }}>
      <AgentWorldHost active={active} scene={scene} width={width} height={height} style={StyleSheet.absoluteFill} />

      <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} onScroll={onScroll} scrollEventThrottle={16}
        contentContainerStyle={{ flexGrow: 1 }}>
        <View onLayout={onHeaderLayout}
          style={{ paddingTop: insets.top + 60, paddingLeft: 22, paddingRight: 88, paddingBottom: 26 }}>
          <Text accessibilityRole="header" style={{
            ...fontStyle('700'), fontSize: 29, lineHeight: 37, letterSpacing: -0.4, color: theme.fg,
          }}>PC に導入する</Text>
          <Text style={{ marginTop: 5, ...fontStyle('700'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
            PC の AI エージェントが準備を進めます
          </Text>
        </View>

        <View style={{
          minHeight: minSlab, backgroundColor: theme.surface, borderTopLeftRadius: 34, borderTopRightRadius: 34,
          paddingTop: 26, paddingHorizontal: 20, paddingBottom: insets.bottom + 124,
        }}>
          <SegmentedControl<SetupMode>
            label="PC の状態" options={SETUP_MODE_OPTIONS} value={mode} onChange={setMode} stretch
          />

          <View style={{ marginTop: 16, gap: 14 }}>
            {content.steps.map((step, i) => (
              <View key={step} accessible accessibilityLabel={`手順 ${i + 1}。${step}`}
                style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 14 }}>
                <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
                  style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: theme.inv, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ ...fontStyle('800'), fontSize: 15, lineHeight: 19, color: theme.invfg }}>{i + 1}</Text>
                </View>
                <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 16, lineHeight: 27, color: theme.fg }}>{step}</Text>
              </View>
            ))}
          </View>

          <View style={{
            flexDirection: stackActions ? 'column' : 'row', gap: 8, marginTop: 18, alignItems: 'stretch',
          }}>
            <GateCopyButton value={content.prompt} label="依頼文をコピー" style={actionStyle} />
            <GateButton label={SETUP_SHARE_BUTTON} icon="external-link" quiet onPress={share} style={actionStyle} />
          </View>

          <GateCode text={content.prompt} label={SETUP_PROMPT_LABEL} />
        </View>
      </ScrollView>

      <View pointerEvents="box-none" style={{
        position: 'absolute', zIndex: 10, top: 0, left: 0, right: 0, height: insets.top + 56,
        backgroundColor: stuck ? ground : 'transparent',
      }}>
        {canGoBack ? (
          <GateBackButton onPress={() => navigation.goBack()} style={{ position: 'absolute', left: 8, top: insets.top + 2 }} />
        ) : null}
        {stuck ? (
          <View pointerEvents="none" style={{
            position: 'absolute', left: 68, right: 68, top: insets.top + 6, height: 44,
            alignItems: 'center', justifyContent: 'center',
          }}>
            <Text accessibilityRole="header" numberOfLines={1}
              style={{ ...fontStyle('700'), fontSize: 17, lineHeight: 24, color: theme.fg }}>
              PC に導入する
            </Text>
          </View>
        ) : null}
      </View>

      <View pointerEvents="box-none" style={{
        position: 'absolute', zIndex: 12, left: 12, right: 12, bottom: Math.max(12, insets.bottom),
      }}>
        <Tap accessibilityLabel="URL を入力してサインイン" onPress={goSignIn}
          style={{
            minHeight: 64, paddingVertical: 14, paddingHorizontal: 20, borderRadius: 32,
            backgroundColor: theme.inv, alignItems: 'center', justifyContent: 'center',
            boxShadow: theme.dark ? undefined : theme.elevSoft,
          }}>
          <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.invfg, textAlign: 'center' }}>
            URL を入力してサインイン
          </Text>
        </Tap>
      </View>
    </View>
  );
}
