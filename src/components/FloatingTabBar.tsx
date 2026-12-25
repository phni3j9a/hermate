// The bottom tab bar: the mock's ink pill (#dock) with the pinned tabs (1–4) plus 管理 and the right-aligned
// inverse 依頼 button. Keyboard hiding, attention dots and TalkBack roles stay on the tab bar; tab editing
// is tap-only in the root TabBarEditor screen.
import React, { useSyncExternalStore } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import type { NavigationProp } from '@react-navigation/native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, fontStyle } from '../theme';
import { AttentionDot, FEATURES } from '../features/hub/feature-meta';
import { featureLink, featureOfRoute, hubAttention, tabBarGeometry, visibleTabRoutes } from '../navigation/hub-layout';
import type { RootStackParamList } from '../navigation/types';
import { usePrefs } from '../storage/prefs-store';
import { requestAsk } from '../features/bots/ask-store';
import { dismissFirstAskTipIfVisible } from '../features/notifications/first-run-store';
import { AppIcon } from './AppIcon';
import { hapticSelection } from './motion';
import { Tap } from './Tap';

// --- the room content leaves at its foot (for a 12 px minimum foot) ---
/** Input bar, then tabs (the roots of the home and connect tabs). */
export const DOCK_PAD = 152;
/** Input bar alone (a conversation one level in). */
export const DOCK_B_PAD = 96;
/** Tabs alone. */
export const DOCK_T_PAD = 98;
/** Height of the ink bar; the bar's foot is max(12, bottom inset). */
export const TAB_ROW = 68;

/** Minimum 12 px foot, or the system bar's inset when that is taller. */
export function useDockFoot(): number {
  return Math.max(12, useSafeAreaInsets().bottom);
}

/** DOCK_PAD / DOCK_B_PAD / DOCK_T_PAD plus whatever the system bar takes beyond the 12 px foot. */
export function useDockPad(kind: 'dock' | 'dockb' | 'dockt'): number {
  const extra = useDockFoot() - 12;
  return { dock: DOCK_PAD, dockb: DOCK_B_PAD, dockt: DOCK_T_PAD }[kind] + extra;
}

// --- attention: an ink dot on a tab or the Hub that is not open ---
type TabKey = 'home' | 'inbox';
let attention: Record<TabKey, boolean> = { home: false, inbox: false };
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

const HUB = { label: '管理', rest: 'layout-grid-circles', open: 'layout-grid-circles-fill' } as const;

export interface FloatingTabBarProps extends BottomTabBarProps {
  /** Replaces the 「依頼」 action (defaults to opening Team's Ask state). */
  onRequest?: () => void;
}

export function FloatingTabBar({ state, navigation, onRequest }: FloatingTabBarProps) {
  const { theme } = useTheme();
  const foot = useDockFoot();
  const flags = useTabAttention();
  const { pinnedTabs } = usePrefs();
  const routes = visibleTabRoutes(pinnedTabs).map(name => state.routes.find(route => route.name === name)).filter((route): route is NonNullable<typeof route> => !!route);
  const { left, right } = useSafeAreaInsets();
  const { marginHorizontal, requestWidth, gap, padding, pillWidth } = tabBarGeometry(routes.length, useWindowDimensions().width - left - right);
  const focused = state.routes[state.index];
  const active = routes.some(route => route.key === focused.key) ? focused.key : routes[routes.length - 1].key;

  // Ask lives on Team: from any tab, open Team (HomeTab when pinned, HubTeam when the Team tab is hidden).
  const openRequest = onRequest ?? (() => {
    requestAsk();
    (navigation.getParent() as NavigationProp<RootStackParamList> | undefined)
      ?.navigate('Main', featureLink(pinnedTabs, 'home', { screen: 'BotsHome', pop: true }));
  });

  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left, right, bottom: 0, paddingBottom: foot }}>
      <View
        accessibilityRole="tablist"
        accessibilityLabel="メイン"
        onStartShouldSetResponderCapture={() => {
          dismissFirstAskTipIfVisible();
          return false;
        }}
        style={{
          height: TAB_ROW,
          marginHorizontal,
          borderRadius: TAB_ROW / 2,
          backgroundColor: theme.inv,
          // mock #dock: a 1.5 dp light edge in light mode, no edge in dark mode
          boxShadow: theme.dark ? undefined : '0 0 0 1.5px rgba(255, 255, 255, 0.14)',
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: padding,
          paddingVertical: 6,
        }}
      >
        {routes.map((route) => {
          const id = featureOfRoute(route.name);
          const meta = id ? FEATURES[id] : HUB;
          const on = route.key === active;
          const waiting = !on && (id === 'inbox' ? flags.inbox : id === 'home'
            ? flags.home || (!pinnedTabs.includes('inbox') && flags.inbox)
            : !id && hubAttention(pinnedTabs, flags));
          const label = waiting ? `${meta.label}、要対応あり` : meta.label;
          const onPress = () => {
            const e = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (route.key !== focused.key && !e.defaultPrevented) {
              hapticSelection();
              if (on) navigation.navigate('Hub', { screen: 'HubHome', pop: true });
              else navigation.navigate(route.name);
            }
          };
          return (
            <Tap
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: on }}
              onPress={onPress}
              style={{ flex: 1, height: TAB_ROW - 12, borderRadius: 24, alignItems: 'center', justifyContent: 'center', gap: 2 }}
            >
              {on && <View pointerEvents="none" style={{ position: 'absolute', width: pillWidth, height: 52, borderRadius: 26, backgroundColor: theme.dockActive }} />}
              <View style={{ position: 'relative', alignItems: 'center', justifyContent: 'center' }}>
                <AppIcon name={on ? meta.open : meta.rest} size={on ? 26 : 24} strokeWidth={on ? 2.3 : 2} color={on ? theme.invfg : theme.invfg2} />
                {waiting && <AttentionDot border={theme.inv} />}
              </View>
              <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2} style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 16, color: on ? theme.invfg : theme.invfg2 }}>
                {meta.label}
              </Text>
            </Tap>
          );
        })}
        <Tap
          accessibilityLabel="依頼"
          onPress={openRequest}
          style={{
            width: requestWidth,
            height: 52,
            marginLeft: gap,
            borderRadius: 26,
            backgroundColor: theme.invfg,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text numberOfLines={1} adjustsFontSizeToFit style={{ ...fontStyle('800'), fontSize: 16, lineHeight: 22, color: theme.inv }}>依頼</Text>
        </Tap>
      </View>
    </View>
  );
}
