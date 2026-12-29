// The bottom tab bar: the mock's ink pill (#dock) with the four fixed roots and the right-aligned inverse 依頼
// button. What waits on the person is the inbox slip's to say, so the tabs carry no dots.
import React from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import type { NavigationProp } from '@react-navigation/native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, fontStyle } from '../theme';
import { homeLink, tabBarGeometry, type TabRoute } from '../navigation/tabs';
import type { RootStackParamList } from '../navigation/types';
import { requestAsk } from '../features/bots/ask-store';
import { dismissFirstAskTipIfVisible } from '../features/notifications/first-run-store';
import { useSlipRoom } from '../features/notifications/tray-store';
import { AppIcon, type IconName } from './AppIcon';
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

/** DOCK_PAD / DOCK_B_PAD / DOCK_T_PAD plus whatever the system bar takes beyond the 12 px foot, and above the tabs the
 *  room of the inbox slip (`slip`: a root that always shows it). */
export function useDockPad(kind: 'dock' | 'dockb' | 'dockt', slip = false): number {
  const room = useSlipRoom(slip);
  const extra = useDockFoot() - 12 + (kind === 'dockt' ? room : 0);
  return { dock: DOCK_PAD, dockb: DOCK_B_PAD, dockt: DOCK_T_PAD }[kind] + extra;
}

const TABS = {
  HomeTab: { label: 'チーム', rest: 'face', open: 'face-fill' },
  TodayTab: { label: '今日', rest: 'calendar', open: 'calendar' },
  BoardTab: { label: 'タスク', rest: 'clipboard-list', open: 'clipboard-list' },
  Hub: { label: '管理', rest: 'layout-grid-circles', open: 'layout-grid-circles-fill' },
} as const satisfies Record<TabRoute, { label: string; rest: IconName; open: IconName }>;

export interface FloatingTabBarProps extends BottomTabBarProps {
  /** Replaces the 「依頼」 action (defaults to opening Team's Ask state). */
  onRequest?: () => void;
}

export function FloatingTabBar({ state, navigation, onRequest }: FloatingTabBarProps) {
  const { theme } = useTheme();
  const foot = useDockFoot();
  const { left, right } = useSafeAreaInsets();
  const { marginHorizontal, requestWidth, gap, padding, pillWidth } = tabBarGeometry(useWindowDimensions().width - left - right);
  const focused = state.routes[state.index];

  // Ask lives on Team: from any tab, open Team.
  const openRequest = onRequest ?? (() => {
    requestAsk();
    (navigation.getParent() as NavigationProp<RootStackParamList> | undefined)
      ?.navigate('Main', homeLink({ screen: 'BotsHome', pop: true }));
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
        {state.routes.map((route) => {
          const meta = TABS[route.name as TabRoute];
          const on = route.key === focused.key;
          const onPress = () => {
            const e = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!on && !e.defaultPrevented) {
              hapticSelection();
              navigation.navigate(route.name);
            }
          };
          return (
            <Tap
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={meta.label}
              accessibilityState={{ selected: on }}
              onPress={onPress}
              style={{ flex: 1, height: TAB_ROW - 12, borderRadius: 24, alignItems: 'center', justifyContent: 'center', gap: 2 }}
            >
              {on && <View pointerEvents="none" style={{ position: 'absolute', width: pillWidth, height: 52, borderRadius: 26, backgroundColor: theme.dockActive }} />}
              <AppIcon name={on ? meta.open : meta.rest} size={on ? 26 : 24} strokeWidth={on ? 2.3 : 2} color={on ? theme.invfg : theme.invfg2} />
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
