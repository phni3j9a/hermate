// The full-screen mock page (design/mock core.js page / pages.css #pageBar, #pageHead, #pageSlab, .actb):
// a large 29 px heading with an optional subtitle and the real face of `who`, a paper slab holding the children,
// a compact 17 px title that fades in on the UI thread as the page scrolls, and a fixed bottom action bar.
import React from 'react';
import {
  KeyboardAvoidingView, ScrollView, Text, View, type ScrollViewProps, type StyleProp, type ViewStyle,
} from 'react-native';
import Animated, { Extrapolation, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BotAvatar } from '../features/bots/BotAvatar';
import type { ProfileRow } from '../hermes/transport/client';
import { fontStyle, useTheme } from '../theme';
import { AppIcon } from './AppIcon';
import { BottomActionBar } from './BottomActionBar';
import { Spinner } from './Spinner';
import { Tap } from './Tap';

export interface PageAction {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  icon?: React.ReactNode;
}

export interface MockPageProps {
  title: string;
  subtitle?: string;
  /** The agent this page belongs to; its real face is drawn beside the heading. */
  who?: ProfileRow;
  /** Use the × mark instead of the back chevron. */
  close?: boolean;
  /** Omit to hide the back control. */
  onBack?: () => void;
  backLabel?: string;
  right?: React.ReactNode;
  act?: PageAction | null;
  alt?: PageAction | null;
  children: React.ReactNode;
  refreshControl?: ScrollViewProps['refreshControl'];
  scrollRef?: React.Ref<React.ComponentRef<typeof ScrollView>>;
}

export interface PageSlabProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** A page's paper slab: surface, 34 dp top corners and 20 dp side padding (the mock's .paper.slab). */
export function PageSlab({ children, style }: PageSlabProps) {
  const { theme } = useTheme();
  return (
    <View style={[{ flexGrow: 1, backgroundColor: theme.surface, borderTopLeftRadius: 34, borderTopRightRadius: 34,
      paddingTop: 22, paddingHorizontal: 20 }, style]}>
      {children}
    </View>
  );
}

export interface PageHeadProps {
  title: string;
  subtitle?: string;
  leading?: React.ReactNode;
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** The big page heading on the stone background (29 / 700) with an optional subtitle and leading mark. */
export function PageHead({ title, subtitle, leading, children, style }: PageHeadProps) {
  const { theme } = useTheme();
  return (
    <View style={[{ paddingTop: 4, paddingHorizontal: 22, paddingBottom: 22, flexDirection: 'row', alignItems: 'center', gap: 12 }, style]}>
      {leading ? <View style={{ flexShrink: 0 }}>{leading}</View> : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 29, lineHeight: 37, letterSpacing: -0.4, color: theme.fg }}>{title}</Text>
        {subtitle ? <Text style={{ marginTop: 5, ...fontStyle('700'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{subtitle}</Text> : null}
      </View>
      {children}
    </View>
  );
}

function ActionPill({ action, tone, grow }: { action: PageAction; tone: 'act' | 'alt'; grow: boolean }) {
  const { theme } = useTheme();
  const off = !!(action.disabled || action.busy);
  const fg = theme.invfg;
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityState={{ disabled: off, busy: !!action.busy }}
      disabled={off}
      onPress={action.onPress}
      style={{
        flexGrow: grow ? 1 : 0,
        flexShrink: 1,
        flexBasis: grow ? 0 : undefined,
        minHeight: 56,
        paddingVertical: 10,
        paddingHorizontal: tone === 'alt' ? 20 : 18,
        borderRadius: 28,
        backgroundColor: tone === 'act' ? theme.inv : theme.dockActive,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        opacity: action.disabled ? 0.5 : 1,
      }}
    >
      {action.busy ? <Spinner size={18} color={fg} /> : action.icon ? <View style={{ flexShrink: 0 }}>{action.icon}</View> : null}
      <Text style={{ flexShrink: 1, textAlign: 'center', ...fontStyle('800'), fontSize: 16, lineHeight: 22, color: fg }}>{action.label}</Text>
    </Tap>
  );
}

export function MockPage({
  title, subtitle, who, close, onBack, backLabel, right, act, alt, children, refreshControl, scrollRef,
}: MockPageProps) {
  const { theme } = useTheme();
  const { top, bottom, left, right: rightInset } = useSafeAreaInsets();
  const scrollY = useSharedValue(0);
  // The title and bar background follow the scroll on the UI thread; no JS frame or state update per scroll.
  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      'worklet';
      scrollY.value = e.contentOffset.y;
    },
  });
  const titleStyle = useAnimatedStyle(() => {
    const p = interpolate(scrollY.value, [20, 34], [0, 1], Extrapolation.CLAMP);
    return { opacity: p, transform: [{ translateY: interpolate(p, [0, 1], [8, 0]) }] };
  });
  const barStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [20, 34], [0, 1], Extrapolation.CLAMP),
  }));
  const hasBar = !!(act || alt);
  const backTitle = backLabel ?? (close ? '閉じる' : '戻る');

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={{ flex: 1 }}>
        <Animated.ScrollView
          ref={scrollRef}
          style={{ flex: 1, marginLeft: left, marginRight: rightInset }}
          contentContainerStyle={{ flexGrow: 1 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={refreshControl}
          onScroll={onScroll}
          scrollEventThrottle={16}
        >
          <PageHead title={title} subtitle={subtitle} style={{
            paddingTop: top + 60, paddingBottom: who ? 26 : 20, alignItems: 'flex-start',
            minHeight: top + (who ? 146 : 122),
          }}>
            {who ? (
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ marginTop: 2 }}>
                <BotAvatar row={who} size={44} />
              </View>
            ) : null}
          </PageHead>
          {/* The fixed dock already reserves its own height and safe area outside the scroll view. */}
          <PageSlab style={{ paddingTop: 26, paddingBottom: hasBar ? 44 : 32 + bottom }}>
            {children}
          </PageSlab>
        </Animated.ScrollView>
        {hasBar ? (
          <View pointerEvents="none" style={{
            position: 'absolute', left: 0, right: 0, bottom: 0, height: 28,
            backgroundImage: `linear-gradient(${theme.bg0}, ${theme.surface})`,
          }} />
        ) : null}
      </View>

      {hasBar ? (
        <BottomActionBar>
          <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 6, padding: 6,
            minHeight: 68, borderRadius: 34, backgroundColor: theme.inv }}>
            {alt ? <ActionPill action={alt} tone="alt" grow={!act} /> : null}
            {act ? <ActionPill action={act} tone="act" grow /> : null}
          </View>
        </BottomActionBar>
      ) : null}

      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute', zIndex: 4, top: 0, left, right: rightInset,
          height: top + 56, paddingTop: top + 4, paddingHorizontal: 8,
          flexDirection: 'row', alignItems: 'center', gap: 4,
        }}
      >
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: theme.bg }, barStyle]} />
        {onBack ? (
          <Tap accessibilityRole="button" accessibilityLabel={backTitle} onPress={onBack}
            style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name={close ? 'x' : 'arrow-left'} size={26} strokeWidth={2.2} color={theme.fg} />
          </Tap>
        ) : (
          <View style={{ width: 12 }} />
        )}
        <Animated.Text
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          numberOfLines={1}
          style={[{ flex: 1, minWidth: 0, ...fontStyle('700'), fontSize: 17, lineHeight: 24, color: theme.fg }, titleStyle]}
        >
          {title}
        </Animated.Text>
        {right ? (
          <View style={{ flexShrink: 0, alignItems: 'flex-end', justifyContent: 'center' }}>{right}</View>
        ) : (
          <View style={{ width: 12 }} />
        )}
      </View>
    </KeyboardAvoidingView>
  );
}
