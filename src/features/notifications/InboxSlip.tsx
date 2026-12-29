// The edge of the inbox above the tab bar (design/mock/js/inbox.js drawSlip): what waits on the person, on every
// root the same. Team always shows it; the others only while something waits.
import React, { useEffect } from 'react';
import { Text, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, SPRING_SNAPPY, TAB_ROW, Tap, hapticSelection, useDockFoot } from '../../components';
import { useProfiles } from '../../hermes/client-context';
import { tabBarGeometry } from '../../navigation/tabs';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useFirstAskTipVisible } from './first-run-store';
import { unreadCount } from './inbox-model';
import { openInboxTray, setSlipWaiting, useTray } from './tray-store';
import { useWaiting } from './use-waiting';
import { slipLabels } from './waiting-model';

export const SLIP_HEIGHT = 54;
/** How far it reaches under the tab bar. */
const TUCK = 14;
/** What the tab bar's box needs above the bar so the whole slip takes touches. */
export const SLIP_PEEK = SLIP_HEIGHT - TUCK;

export function InboxSlip({ home, hidden }: { home: boolean; hidden: boolean }) {
  const { theme } = useTheme();
  const foot = useDockFoot();
  const { left, right } = useSafeAreaInsets();
  const { marginHorizontal } = tabBarGeometry(useWindowDimensions().width - left - right);
  const hasAgents = useProfiles().length > 0;
  const { items, inbox, links } = useWaiting();
  const tray = useTray();
  const tip = useFirstAskTipVisible();
  const count = items.length;
  const waiting = hasAgents && count > 0;
  useEffect(() => { setSlipWaiting(waiting); }, [waiting]);

  const on = hasAgents && (home || count > 0) && !hidden && !tray.visible && !tip;
  const { sub, label } = slipLabels(count, unreadCount(inbox.items), links.length);
  const motion = useAnimatedStyle(() => ({
    opacity: withTiming(on ? 1 : 0, { duration: 150 }),
    transform: [{ translateY: withSpring(on ? 0 : 46, SPRING_SNAPPY) }],
  }));
  return (
    <Animated.View pointerEvents={on ? 'auto' : 'none'} accessibilityElementsHidden={!on} importantForAccessibility={on ? 'auto' : 'no-hide-descendants'}
      style={[{ position: 'absolute', left: left + marginHorizontal + 20, bottom: foot + TAB_ROW - TUCK, height: SLIP_HEIGHT }, motion]}>
      <Tap accessibilityLabel={label} onPress={() => { hapticSelection(); openInboxTray(); }} hitSlop={{ top: 6, left: 8, right: 8 }}
        style={{ height: SLIP_HEIGHT, paddingLeft: 14, paddingRight: 17, paddingBottom: TUCK, flexDirection: 'row', alignItems: 'center', gap: 8,
          borderTopLeftRadius: 21, borderTopRightRadius: 21, backgroundColor: theme.dark ? '#424751' : theme.surface,
          boxShadow: theme.dark ? '0 -3px 20px rgba(0, 0, 0, 0.35)' : '0 -3px 20px rgba(33, 37, 43, 0.17)' }}>
        <AppIcon name="inbox" size={21} strokeWidth={2.2} color={theme.fg} />
        <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 21, color: theme.fg }}>受信トレイ</Text>
        {count ? (
          <Text numberOfLines={1} maxFontSizeMultiplier={1.2}
            style={{ minWidth: 24, height: 24, paddingHorizontal: 7, borderRadius: 12, overflow: 'hidden', backgroundColor: theme.inv, color: theme.invfg,
              ...TABULAR_NUMS, ...fontStyle('800'), fontSize: 14, lineHeight: 24, textAlign: 'center' }}>{count}</Text>
        ) : null}
        {sub ? <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ marginLeft: 3, ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>{sub}</Text> : null}
      </Tap>
    </Animated.View>
  );
}
