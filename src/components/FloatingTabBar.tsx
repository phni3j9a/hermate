// The floating tab bar (build.py nav() + STYLES dock / dockt): three tabs in a floating capsule over a backing that
// fades in from clear, with the content running on beneath it; one pill glides to the open tab on the UI thread.
// Plus the attention flag of a tab and the room screens leave for the dock.
import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useTheme } from '../theme';
import { AppIcon, type IconName } from './AppIcon';
import { SPRING_PILL, hapticSelection } from './motion';
import { Tap } from './Tap';

// --- the room content leaves at its foot (STYLES dockpad / dockbpad / docktpad, for a 16 px foot) ---
/** Input bar, then tabs (the roots of the Chat and Bot tabs). */
export const DOCK_PAD = 146;
/** Input bar alone (a conversation one level in). */
export const DOCK_B_PAD = 84;
/** Tabs alone. */
export const DOCK_T_PAD = 92;
/** Height of the tab row; the bar's foot is max(16, bottom inset). */
export const TAB_ROW = 56;

/** The mock's 16 px foot, or the system bar's inset when that is taller. */
export function useDockFoot(): number {
  return Math.max(16, useSafeAreaInsets().bottom);
}

/** DOCK_PAD / DOCK_B_PAD / DOCK_T_PAD plus whatever the system bar takes beyond the mock's 16 px foot. */
export function useDockPad(kind: 'dock' | 'dockb' | 'dockt'): number {
  const extra = useDockFoot() - 16;
  return { dock: DOCK_PAD, dockb: DOCK_B_PAD, dockt: DOCK_T_PAD }[kind] + extra;
}

// --- attention: a yellow dot on a tab that is not open (Wave 2 drives it) ---
type TabKey = 'bots';
let attention: Record<TabKey, boolean> = { bots: false };
const listeners = new Set<() => void>();

export function setTabAttention(tab: TabKey, on: boolean): void {
  if (attention[tab] === on) return;
  attention = { ...attention, [tab]: on };
  for (const l of listeners) l();
}

export function useTabAttention(): Record<TabKey, boolean> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => attention,
  );
}

// --- the bar ---
const TABS: Record<string, { label: string; rest: IconName; open: IconName; attention?: TabKey }> = {
  Chat: { label: 'チャット', rest: 'message-circle', open: 'message-circle-fill' },
  Bots: { label: 'Bot', rest: 'face', open: 'face-fill', attention: 'bots' },
  Connectors: { label: 'コネクタ', rest: 'plug', open: 'plug-fill' },
};
// the mock's 64×40 pill; the capsule's hairline sits inside its 56 dp, so the pill is placed inside that border
const PILL_W = 64;
const PILL_H = 40;
const HAIR = StyleSheet.hairlineWidth;

export interface FloatingTabBarProps extends BottomTabBarProps {
  /** Tabs whose screen draws its own dock backing above the tabs (an input bar): the bar drops its fade there. */
  dockedRoutes?: readonly string[];
}

export function FloatingTabBar({ state, navigation, dockedRoutes = [] }: FloatingTabBarProps) {
  const { theme } = useTheme();
  const foot = useDockFoot();
  const flags = useTabAttention();
  const docked = dockedRoutes.includes(state.routes[state.index].name);
  const active = state.routes[state.index].key;
  // tab cells by route key (onLayout), and the pill: its x on the UI thread, hidden until first placed
  const cells = useRef(new Map<string, { x: number; width: number }>()).current;
  const placed = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;
  const x = useSharedValue(0);
  const shown = useSharedValue(0);
  const place = () => {
    const c = cells.get(activeRef.current);
    if (!c) return;
    const to = c.x - HAIR + (c.width - PILL_W) / 2;
    x.value = placed.current ? withSpring(to, SPRING_PILL) : to;
    shown.value = 1;
    placed.current = true;
  };
  useEffect(place, [active]); // a cell laid out later places it from onLayout
  const pill = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ translateX: x.value }] }));
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        paddingTop: docked ? 0 : 14,
        paddingBottom: foot,
        ...(docked
          ? { backgroundColor: theme.bg }
          : { backgroundImage: `linear-gradient(${theme.bg0}, ${theme.bg} 18px)` }),
      }}
    >
      <View
        accessibilityRole="tablist"
        accessibilityLabel="メイン"
        style={{
          height: TAB_ROW,
          marginHorizontal: 24,
          paddingHorizontal: 4,
          flexDirection: 'row',
          borderRadius: TAB_ROW / 2,
          borderWidth: HAIR,
          borderColor: theme.line,
          backgroundColor: theme.surface,
          boxShadow: theme.elev2,
        }}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            { position: 'absolute', left: 0, top: (TAB_ROW - 2 * HAIR - PILL_H) / 2, width: PILL_W, height: PILL_H },
            { borderRadius: PILL_H / 2, backgroundColor: theme.navpill },
            pill,
          ]}
        />
        {state.routes.map((route, i) => {
          const tab = TABS[route.name];
          if (!tab) return null;
          const on = i === state.index;
          const waiting = !on && !!tab.attention && flags[tab.attention];
          const onPress = () => {
            const e = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!on && !e.defaultPrevented) {
              hapticSelection();
              navigation.navigate(route.name, route.params);
            }
          };
          const onLayout = (e: LayoutChangeEvent) => {
            const { x: cx, width } = e.nativeEvent.layout;
            cells.set(route.key, { x: cx, width });
            if (route.key === activeRef.current) place();
          };
          return (
            <Tap
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={waiting ? `${tab.label}、要対応あり` : tab.label}
              accessibilityState={{ selected: on }}
              onPress={onPress}
              onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
              onLayout={onLayout}
              style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
            >
              <View>
                <AppIcon name={on ? tab.open : tab.rest} size={24} strokeWidth={on ? 2 : 1.9} color={on ? theme.fg : theme.fg2} />
                {waiting ? (
                  <View
                    style={{
                      position: 'absolute',
                      top: -1,
                      right: -3,
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: theme.yellow,
                      boxShadow: `0 0 0 2px ${theme.surface}`,
                    }}
                  />
                ) : null}
              </View>
            </Tap>
          );
        })}
      </View>
    </View>
  );
}
