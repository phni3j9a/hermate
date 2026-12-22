// The bottom tab bar: pinned icons and the Hub, named, laid directly on the bottom surface (no outer capsule),
// with a single soft active pill gliding between the icons on the UI thread via Reanimated springs.
// Plus the attention flag of a tab and the room screens leave for the dock.
import React, { useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import { Text, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { fontStyle, useTheme } from '../theme';
import { getFocusedRouteNameFromRoute } from '@react-navigation/native';
import { AttentionDot, FEATURES, moveLayout, useLayoutMenu } from '../features/hub/HubControls';
import { ReorderCell, useReorder } from '../features/hub/ReorderCell';
import { MAX_TAB_WIDTH, featureOfRoute, hubAttention, tabBarGeometry, visibleTabRoutes } from '../navigation/hub-layout';
import { LayoutEdit } from '../navigation/hub-mode';
import { usePrefs } from '../storage/prefs-store';
import { AppIcon } from './AppIcon';
import { PillButton } from './Buttons';
import { SPRING_PILL, hapticSelection } from './motion';
import { Tap } from './Tap';

// --- the room content leaves at its foot (for a 12 px minimum foot) ---
/** Input bar, then tabs (the roots of the Agents and Connectors tabs). */
export const DOCK_PAD = 136;
/** Input bar alone (a conversation one level in). */
export const DOCK_B_PAD = 80;
/** Tabs alone. */
export const DOCK_T_PAD = 82;
/** Height of the open tab row; the bar's foot is max(12, bottom inset). */
export const TAB_ROW = 52;

/** Minimum 12 px foot, or the system bar's inset when that is taller. */
export function useDockFoot(): number {
  return Math.max(12, useSafeAreaInsets().bottom);
}

/** DOCK_PAD / DOCK_B_PAD / DOCK_T_PAD plus whatever the system bar takes beyond the 12 px foot. */
export function useDockPad(kind: 'dock' | 'dockb' | 'dockt'): number {
  const extra = useDockFoot() - 12;
  return { dock: DOCK_PAD, dockb: DOCK_B_PAD, dockt: DOCK_T_PAD }[kind] + extra;
}

// --- attention: a yellow dot on a tab or the Hub that is not open ---
type TabKey = 'agents';
let attention: Record<TabKey, boolean> = { agents: false };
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
const HUB = { label: 'Hub', rest: 'layout-grid-circles', open: 'layout-grid-circles-fill' } as const;
const onMove = (from: number, to: number) => moveLayout('pinnedTabs', from, to);
/** The active pill: behind the icon alone, or behind the icon and its grip while the tabs are reordered (ReorderCell). */
const PILL = { top: 1, height: 30 }, EDIT_PILL = { top: 6, height: 40 };
/** Below this a name would be cut: icons only. */
const LABEL_MIN = 64;

export interface FloatingTabBarProps extends BottomTabBarProps {
  /** Tabs whose screen draws its own dock backing above the tabs (an input bar): the bar drops its fade there. */
  dockedRoutes?: readonly string[];
}

export function FloatingTabBar({ state, navigation, dockedRoutes = [] }: FloatingTabBarProps) {
  const { theme } = useTheme();
  const foot = useDockFoot();
  const flags = useTabAttention();
  const { pinnedTabs } = usePrefs();
  const { mode, setMode } = useContext(LayoutEdit);
  const editing = mode === 'tabs';
  const menu = useLayoutMenu('tabs');
  const visible = visibleTabRoutes(pinnedTabs).map(name => state.routes.find(route => route.name === name)!);
  const { width: screen, fontScale } = useWindowDimensions();
  const { marginHorizontal, pillWidth, cellWidth } = tabBarGeometry(visible.length, screen);
  const named = !editing && cellWidth / Math.min(fontScale, 1.2) >= LABEL_MIN;
  const drag = useReorder(editing, pinnedTabs, cellWidth, 0, onMove);
  const focused = state.routes[state.index];
  const docked = dockedRoutes.includes(focused.name === 'Hub' ? getFocusedRouteNameFromRoute(focused) ?? 'HubHome' : focused.name);
  const active = visible.some(route => route.key === focused.key) ? focused.key : visible[visible.length - 1].key;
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
    const to = c.x + (c.width - pillWidth) / 2;
    x.value = placed.current ? withSpring(to, SPRING_PILL) : to;
    shown.value = 1;
    placed.current = true;
  };
  // In edit mode the selected pin carries its own pill. Keep the resting pill ready for Done.
  const selectedPin = visible.findIndex(route => route.key === active && route.name !== 'Hub');
  const carried = editing && selectedPin >= 0;
  useEffect(() => {
    if (carried) x.value = selectedPin * cellWidth + (cellWidth - pillWidth) / 2;
    else place();
  }, [active, pillWidth, cellWidth, selectedPin]); // a cell laid out later places it from onLayout
  const pill = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ translateX: x.value }] }));
  const { held, target } = drag;
  const placeholder = useAnimatedStyle(() => ({
    opacity: held.value ? 1 : 0,
    transform: [{ translateX: target.value * cellWidth + (cellWidth - pillWidth) / 2 }],
  }));
  const { top, height } = named ? PILL : EDIT_PILL;
  const pillShape = { position: 'absolute', left: 0, top, width: pillWidth, height, borderRadius: height / 2 } as const;
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        paddingTop: editing ? 0 : docked ? 2 : 14,
        paddingBottom: foot,
        ...(editing ? { backgroundColor: theme.bg } : docked
          ? { backgroundColor: 'transparent' }
          : { backgroundImage: `linear-gradient(${theme.bg0}, ${theme.bg} 18px)` }),
      }}
    >
      {editing && <View onStartShouldSetResponder={() => true} style={{ height: 56, width: '100%', maxWidth: MAX_TAB_WIDTH,
        alignSelf: 'center', flexDirection: 'row', paddingHorizontal: 16, gap: 12, alignItems: 'center' }}>
        <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, ...fontStyle('600'), fontSize: 16, lineHeight: 22, color: theme.fg }}>タブを並べ替え</Text>
        <PillButton label="完了" onPress={() => setMode(null)} />
      </View>}
      <View
        accessibilityRole="tablist"
        accessibilityLabel="メイン"
        style={{
          height: TAB_ROW,
          marginHorizontal,
          flexDirection: 'row',
        }}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            pillShape,
            { backgroundColor: theme.navpill, display: carried ? 'none' : 'flex' },
            pill,
          ]}
        />
        {editing && <>
          <Animated.View pointerEvents="none" style={[pillShape, { backgroundColor: theme.fill }, placeholder]} />
          <View pointerEvents="none" style={{ flex: pinnedTabs.length }} />
        </>}
        {visible.map((route, i) => {
          const id = featureOfRoute(route.name);
          const tab = id ? FEATURES[id] : HUB;
          const on = route.key === active;
          const waiting = !on && (id === 'agents' ? flags.agents : !id && hubAttention(pinnedTabs, flags));
          const label = waiting ? `${tab.label}、要対応あり` : tab.label;
          const icon = (
            <View style={named ? { height: PILL.height, justifyContent: 'center' } : { top: editing && id ? -6 : 0 }}>
              <AppIcon name={on ? tab.open : tab.rest} size={24} strokeWidth={on ? tab.open === tab.rest ? 2.4 : 2 : 1.85} color={on ? theme.fg : theme.fg2} />
              {waiting && <View style={{ position: 'absolute', top: named ? 3 : 0, right: 0 }}><AttentionDot border={theme.bg} /></View>}
            </View>
          );
          if (editing && id) return (
            <ReorderCell key={route.key} drag={drag} index={i} width={cellWidth} height={TAB_ROW} pillWidth={pillWidth}
              accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: on }}>
              {icon}
              <View style={{ position: 'absolute', top: 32 }}>
                <AppIcon name="grip-horizontal" size={16} color={theme.fg2} />
              </View>
            </ReorderCell>
          );
          const longPress = () => navigation.emit({ type: 'tabLongPress', target: route.key });
          const onPress = () => {
            const e = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (route.key !== focused.key && !e.defaultPrevented) {
              hapticSelection();
              if (on) navigation.navigate('Hub', { screen: 'HubHome', pop: true });
              else navigation.navigate(route.name);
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
              accessibilityLabel={label}
              accessibilityState={{ selected: on }}
              {...(mode ? {} : id ? menu.actions(id, i >= visible.length / 2, longPress) : { onLongPress: longPress })}
              onPress={editing ? undefined : onPress}
              onLayout={onLayout}
              style={{ flex: 1, alignItems: 'center', justifyContent: named ? 'flex-start' : 'center', paddingTop: named ? PILL.top : 0 }}
            >
              {icon}
              {named ? <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ marginTop: 3, ...fontStyle(on ? '600' : '500'), fontSize: 11, lineHeight: 14,
                color: on ? theme.fg : theme.fg2 }}>{tab.label}</Text> : null}
            </Tap>
          );
        })}
      </View>
      {menu.popover}
    </View>
  );
}
