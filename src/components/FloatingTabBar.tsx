// The floating tab bar (build.py nav() + STYLES dock / dockt): three tabs over a backing that fades in from clear,
// with the content running on beneath it. Plus the attention flag of a tab and the room screens leave for the dock.
import React, { useSyncExternalStore } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useTheme } from '../theme';
import { AppIcon, type IconName } from './AppIcon';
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

export interface FloatingTabBarProps extends BottomTabBarProps {
  /** Tabs whose screen draws its own dock backing above the tabs (an input bar): the bar drops its fade there. */
  dockedRoutes?: readonly string[];
}

export function FloatingTabBar({ state, navigation, dockedRoutes = [] }: FloatingTabBarProps) {
  const { theme } = useTheme();
  const foot = useDockFoot();
  const flags = useTabAttention();
  const docked = dockedRoutes.includes(state.routes[state.index].name);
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
      <View accessibilityRole="tablist" accessibilityLabel="メイン" style={{ height: TAB_ROW, flexDirection: 'row', paddingHorizontal: 28 }}>
        {state.routes.map((route, i) => {
          const tab = TABS[route.name];
          if (!tab) return null;
          const on = i === state.index;
          const waiting = !on && !!tab.attention && flags[tab.attention];
          const onPress = () => {
            const e = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!on && !e.defaultPrevented) navigation.navigate(route.name, route.params);
          };
          return (
            <Tap
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={waiting ? `${tab.label}、要対応あり` : tab.label}
              accessibilityState={{ selected: on }}
              onPress={onPress}
              onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
              style={{ flex: 1, height: TAB_ROW, alignItems: 'center', justifyContent: 'center' }}
            >
              <View
                style={{
                  width: 64,
                  height: 40,
                  borderRadius: 20,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {on ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      top: 0,
                      right: 0,
                      bottom: 0,
                      left: 0,
                      borderRadius: 20,
                      backgroundColor: theme.navpill,
                    }}
                  />
                ) : null}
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
                        boxShadow: `0 0 0 2px ${theme.bg}`,
                      }}
                    />
                  ) : null}
                </View>
              </View>
            </Tap>
          );
        })}
      </View>
    </View>
  );
}
