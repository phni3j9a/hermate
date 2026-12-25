// D-Ready (#251): after the first Intro → sign-in succeeds on a real server, the actual server agents drop
// in and are named in order; the paper app-lock switch uses the real device-auth lock store; はじめる enters Main.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SkCanvas } from '@shopify/react-native-skia';
import { AppIcon, AppSwitch } from '../../components';
import { useAuthState } from '../../hermes/client-context';
import { displayName, readBotMeta } from '../../hermes/bots/bot-meta';
import { fontStyle, useTheme } from '../../theme';
import { ReadyScene, type Region } from '../agent-world';
import { WorldSceneLayer, useAgentWorld, useAgentWorldFocus } from '../agent-world/react';
import { agentLook, sceneProfiles } from '../bots/team-model';
import { changeLock, useLock } from '../lock/lock-store';
import { drawReadyNames, GateButton } from './gate-parts';
import {
  READY_LOCK_LABEL, READY_LOCK_SUB, READY_START_LABEL, readyHeading, readyStageRegion, welcomeGround,
} from './gate-logic';

const DEFAULT_REGION: Region = { x0: 7, y0: 30, x1: 383, y1: 500 };

export function ReadyScreen({ onStart }: { onStart: () => void }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const snap = useAuthState();
  const active = useAgentWorldFocus();
  const { world, syncMates, invalidate } = useAgentWorld();
  const lock = useLock();
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const regionRef = useRef<Region>(DEFAULT_REGION);

  const profiles = useMemo(() => sceneProfiles(snap.profiles), [snap.profiles]);
  const rows = useMemo(() => profiles.map((row) => {
    const meta = readBotMeta(row);
    return { row, meta, name: displayName(row, meta) || row.name, look: agentLook(row, meta) };
  }), [profiles]);
  const avatars = useMemo(() => rows.map(({ row, meta }) => ({ id: row.name, row, meta })), [rows]);

  const sceneRef = useRef<ReadyScene | null>(null);
  if (!sceneRef.current) sceneRef.current = new ReadyScene({ region: () => regionRef.current });
  const scene = sceneRef.current;

  useLayoutEffect(() => {
    if (!active) return;
    syncMates(rows.map(({ row, name, look }) => ({ id: row.name, name, state: 'idle', ...look })));
  }, [active, rows, syncMates]);

  useLayoutEffect(() => {
    if (!active) return;
    scene.enter(world);
    invalidate();
    return () => { scene.leave(world); invalidate(); };
  }, [active, world, scene, invalidate]);

  const onStageLayout = (e: LayoutChangeEvent) => {
    const { width, height: h } = e.nativeEvent.layout;
    if (width > 0 && h > 0) {
      regionRef.current = readyStageRegion({ width, height: h, insetTop: insets.top });
    }
    setStage((prev) => (prev.width === width && prev.height === h ? prev : { width, height: h }));
    invalidate();
  };
  useEffect(() => { if (stage.width > 0 && stage.height > 0) invalidate(); }, [insets.top, stage.width, stage.height, invalidate]);
  if (stage.width > 0 && stage.height > 0) {
    regionRef.current = readyStageRegion({ width: stage.width, height: stage.height, insetTop: insets.top });
  }

  const over = useCallback((canvas: SkCanvas) => {
    drawReadyNames(canvas, world, scene);
  }, [world, scene]);

  const lockReady = lock.settings !== null;
  const lockOn = lock.settings?.enabled === true;
  const toggleLock = (enabled: boolean) => {
    if (snap.demo || !lock.settings || lock.busy) return;
    void changeLock({ ...lock.settings, enabled });
  };

  const ground = welcomeGround(theme.bg, theme.surface, theme.dark);
  const compact = height < 620;
  const short = height < 700;
  const headingSize = compact ? 21 : short ? 24 : 30;

  return (
    <View style={{ flex: 1 }}>
      <WorldSceneLayer active={active} scene={scene} ground={ground} avatars={avatars} over={over} />

      <View style={{ flex: 1, minHeight: 140 }} onLayout={onStageLayout} />

      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false}
        bounces={false} contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: insets.bottom + (compact ? 14 : 24) }}>
        <Text accessibilityRole="header" style={{
          ...fontStyle('700'), fontSize: headingSize, lineHeight: Math.round(headingSize * 1.32),
          letterSpacing: -headingSize * 0.02, color: theme.fg,
        }}>{readyHeading(rows.length)}</Text>

        <View style={{
          marginTop: 16, paddingVertical: 4, paddingHorizontal: 18, borderRadius: 26,
          backgroundColor: theme.surface, boxShadow: `0 0 0 1.5px ${theme.line}`,
        }}>
          <View style={{ minHeight: 58, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 24, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name="lock" size={21} strokeWidth={2} color={theme.fg} />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
              <Text style={{ ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{READY_LOCK_LABEL}</Text>
              <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{READY_LOCK_SUB}</Text>
            </View>
            <AppSwitch label={READY_LOCK_LABEL} value={lockOn}
              disabled={snap.demo || !lockReady || lock.busy} onValueChange={toggleLock} />
          </View>
          {lock.error ? (
            <Text accessibilityRole="alert" style={{ marginBottom: 8, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.warn }}>
              {lock.error}
            </Text>
          ) : null}
        </View>

        <View style={{ marginTop: short ? 14 : 20, gap: 8 }}>
          <GateButton label={READY_START_LABEL} onPress={onStart} disabled={lock.busy}
            style={compact ? { minHeight: 50, paddingVertical: 10 } : undefined} />
        </View>
      </ScrollView>
    </View>
  );
}
