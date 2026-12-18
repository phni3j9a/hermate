import React, { useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, BottomSheet, BrandTile, Card, HeaderBack, HeaderCircleButton, PressableRow, ScreenHeader,
  Separator, Spinner, Tap, useDockPad, useHeaderPad } from '../../components';
import { BACK_TO_HUB } from '../../navigation/hub-mode';
import type { HubStackScreenProps, MainTabScreenProps, RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { RichRemainingBar } from '../rate-limits/bars';
import { stateText } from '../rate-limits/colors';
import { formatAbsoluteReset, paceLabel, paceShort, resetCountdown,
  resolveDetail, severity, windowDetails, windowGroups, type DetailTarget, type RateAccount, type RateProvider, type RateWindow } from '../rate-limits/logic';
import { useRateLimits } from '../rate-limits/useRateLimits';

type Detail = { provider: RateProvider; account: RateAccount | null; window: RateWindow };
type Layout = { now: number; wide: boolean; open: (target: DetailTarget) => void };
const row = { flexDirection: 'row', alignItems: 'center', gap: 8 } as const;
const padding = { paddingHorizontal: 16, paddingVertical: 13, gap: 8 };
const centered = { maxWidth: 760, width: '100%', alignSelf: 'center' } as const;

function lines<T>(items: T[], columns: number) {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += columns) result.push(items.slice(i, i + columns));
  return result;
}

function Notice({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  return <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 13, lineHeight: 19, color: theme.fg2 }}>{children}</Text>;
}

function WindowRow({ provider, account, window: w, now, wide, open, compare = false }: Detail & Layout & { compare?: boolean }) {
  const { theme } = useTheme();
  const split = wide && !compare;
  const percent = w.remainingPercent;
  const small = { ...fontStyle(), fontSize: 12, color: theme.fg2 };
  const label = compare ? account?.label ?? 'プロバイダー全体' : account ? `${w.label} · ${account.label}` : w.label;
  const reset = w.resetsAtMs === null ? '不明' : resetCountdown(w.resetsAtMs, now);
  const description = [w.label, account?.label ?? (compare && label), `残り ${percent}%`,
    w.pace && paceLabel(w.pace.state), `リセット: ${reset}`, '詳細を見る'].filter(Boolean).join('、');
  const remaining = <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: split ? 20 : compare ? 15 : 17,
    color: stateText(theme, severity(percent), theme.surface, theme.fill) }}>{percent}%{!compare && <Text style={small}> 残り</Text>}</Text>;
  const bar = <RichRemainingBar percent={percent} pace={w.pace} resetsAtMs={w.resetsAtMs} now={now} wide={split}
    slug={provider.slug} name={provider.name} />;
  return (
    <PressableRow accessibilityLabel={description} onPress={() => open({ slug: provider.slug, accountId: account?.id ?? null, label: w.label, scope: w.scope })}
      style={[compare ? { minHeight: 44, gap: 6 } : padding, split && row]}>
      {split ? <>
        <View style={{ width: 164, gap: 2 }}>
          <Text style={{ ...fontStyle(), fontSize: 13, color: theme.fg2 }}>{label}</Text>
          {remaining}
          {w.pace && <View style={{ ...row, gap: 4 }}>
            <AppIcon name="activity" size={13} color={theme.fg2} />
            <Text style={small}>{paceShort(w.pace.state)}</Text>
          </View>}
        </View>
        <View style={{ flex: 1 }}>{bar}</View>
      </> : <>
        <View style={{ ...row, gap: 6 }}>
          <View style={{ ...row, flex: 1, gap: 6 }}>
            <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('600'), fontSize: compare ? 13 : 14, color: theme.fg }}>{label}</Text>
            {!compare && w.pace && <View style={{ backgroundColor: theme.fill, borderRadius: 12, paddingHorizontal: 7, paddingVertical: 2 }}>
              <Text style={small}>{paceShort(w.pace.state)}</Text>
            </View>}
          </View>
          {remaining}
        </View>
        {bar}
      </>}
    </PressableRow>
  );
}

function Provider({ provider: p, ...layout }: Layout & { provider: RateProvider }) {
  const { theme } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <View style={{ ...row, gap: 10 }}>
        <BrandTile slug={p.slug} name={p.name} size={34} radius={10} />
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={{ ...fontStyle('600'), fontSize: 16, color: theme.fg }}>{p.name}</Text>
          {p.plan && <Text style={{ ...fontStyle(), fontSize: 12, color: theme.fg2 }}>{p.plan}</Text>}
        </View>
      </View>
      <Card>
        {windowGroups(p).map(({ label, scope, entries }, i) => (
          <React.Fragment key={`${scope}:${label}`}>
            {i > 0 && <Separator />}
            {entries.length === 1 ? <WindowRow {...layout} provider={p} {...entries[0]} /> :
              <View style={padding}>
                <Text style={{ ...fontStyle('600'), fontSize: 14, color: theme.fg }}>{label}</Text>
                {lines(entries, layout.wide ? 3 : 1).map((line, j) => (
                  <View key={j} style={{ flexDirection: 'row', gap: 12 }}>
                    {line.map((entry, k) => <View key={k} style={{ flex: 1 }}>
                      <WindowRow {...layout} provider={p} compare {...entry} />
                    </View>)}
                  </View>
                ))}
              </View>}
          </React.Fragment>
        ))}
      </Card>
    </View>
  );
}

function DetailSheet({ detail, now, close }: { detail: Detail | null; now: number; close: () => void }) {
  const { theme } = useTheme();
  const last = useRef<Detail | null>(null);
  if (detail) last.current = detail; // Keep the content in place while the sheet slides out.
  const shown = last.current;
  return (
    <BottomSheet visible={!!detail} title="利用枠の詳細" onClose={close}>
      {shown && <ScrollView contentContainerStyle={{ ...centered, gap: 12, paddingVertical: 8 }}>
        <View style={row}>
          <BrandTile slug={shown.provider.slug} name={shown.provider.name} size={28} radius={8} onCard />
          <Text style={{ flex: 1, ...fontStyle('600'), fontSize: 16, color: theme.fg }}>{shown.provider.name}{shown.account && ` · ${shown.account.label}`}</Text>
        </View>
        <Card style={{ paddingHorizontal: 16 }}>
          {windowDetails(shown.provider, shown.window, now).map(([label, value], i) => (
            <View key={label} accessible style={{ ...row, gap: 12, justifyContent: 'space-between', minHeight: 44,
              paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: theme.line }}>
              <Text style={{ ...fontStyle(), flexShrink: 0, fontSize: 15, lineHeight: 22, color: theme.fg2 }}>{label}</Text>
              <Text style={{ ...fontStyle(), ...TABULAR_NUMS, flexShrink: 1, textAlign: 'right', fontSize: 15, color: theme.fg }}>{value}</Text>
            </View>
          ))}
        </Card>
      </ScrollView>}
    </BottomSheet>
  );
}

export function RateLimitsScreen({ navigation, route }: RootScreenProps<'RateLimits'> | MainTabScreenProps<'RateLimitsTab'> | HubStackScreenProps<'HubRateLimits'>) {
  const dockPad = useDockPad('dockt');
  const { theme } = useTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 600;
  const top = useHeaderPad(), insets = useSafeAreaInsets();
  const { providers, now, loading, refreshing, offline, checkedAt, error, refresh } = useRateLimits(route.params);
  const [filter, setFilter] = useState<string | null>(null);
  const [target, setTarget] = useState<DetailTarget | null>(null);
  const detail = target && resolveDetail(target, providers);
  if (target && !detail) setTarget(null);
  const selected = providers.length > 1 ? providers.find(p => p.slug === filter) : undefined;
  const layout = { now, wide, open: setTarget };
  const update = () => { if (!offline && !loading && !refreshing) void refresh(); };
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={[{ paddingTop: top, paddingHorizontal: 16, paddingBottom: route.name === 'RateLimits' ? insets.bottom + 28 : dockPad, gap: 12 }, wide && centered]}
        refreshControl={<RefreshControl refreshing={refreshing} enabled={!offline} onRefresh={update} progressViewOffset={top}
          colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />}>
        {providers.length > 1 && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {[null, ...providers].map(p => {
            const on = (selected ?? null) === p;
            const label = p?.name ?? 'すべて';
            return <Tap key={p?.slug ?? ''} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: on }}
              onPress={() => setFilter(p?.slug ?? null)} style={{ minWidth: 44, height: 44, justifyContent: 'center' }}>
              <View style={{ height: 30, paddingHorizontal: 12, borderRadius: 15, backgroundColor: on ? theme.inv : theme.fill, justifyContent: 'center' }}>
                <Text style={{ ...fontStyle('500'), fontSize: 13, color: on ? theme.invfg : theme.fg }}>{label}</Text>
              </View>
            </Tap>;
          })}
        </ScrollView>}
        {!!checkedAt && <Notice>{formatAbsoluteReset(checkedAt).slice(-5)} 更新</Notice>}
        {offline ? <Notice>オフラインです。接続後に更新してください。</Notice> : error ? <Notice>{error}</Notice> : null}
        {loading && <View style={{ alignItems: 'center', padding: 24, gap: 10 }}><Spinner size={20} /><Notice>使用状況を取得しています…</Notice></View>}
        {!providers.length && !loading && !offline && !error && <Notice>このサーバーは使用状況を提供していません</Notice>}
        {!!providers.length && <View style={{ gap: 24 }}>
          {(selected ? [selected] : providers).map(p => <Provider key={p.slug} provider={p} {...layout} />)}
        </View>}
      </ScrollView>
      <ScreenHeader title="Rate Limits" left={route.name === 'RateLimitsTab' ? null : <HeaderBack label={route.name === 'HubRateLimits' ? 'Hub に戻る' : undefined}
        onPress={() => route.name === 'HubRateLimits' ? navigation.dispatch(BACK_TO_HUB) : navigation.goBack()} />}
        right={<HeaderCircleButton icon="refresh-cw" label="使用状況を更新" accessibilityState={{ disabled: offline, busy: loading || refreshing }} onPress={update} />} />
      <DetailSheet detail={detail} now={now} close={() => setTarget(null)} />
    </View>
  );
}
