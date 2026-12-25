// D-Limits: every provider's remaining usage, following design/mock PAGES.limits: すべて + provider pills, thick
// colored meters with their reset line, the updated time and a detail sheet (remaining, used, next reset, pace).
// The shared usage section (conversation / Hub) keeps the same logic exports and hook.
import React, { useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BottomSheet, BrandTile, HeaderBack, HeaderCircleButton, PressableRow, ScreenHeader, useDockPad, useHeaderPad,
} from '../../components';
import { BACK_TO_HUB } from '../../navigation/hub-mode';
import type { HubStackScreenProps, MainTabScreenProps, RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import {
  Blank, Chip, Loading, MainButton, Note, Notice, PageHead, PageSection, PageSlab, PillRow,
} from '../connectors/parts';
import { RichRemainingBar } from '../rate-limits/bars';
import { meterColorIndex, stateText } from '../rate-limits/colors';
import {
  formatAbsoluteReset, paceLabel, resolveDetail, resetSummary, severity, windowDetails, windowGroups,
  type DetailTarget, type RateAccount, type RateProvider, type RateWindow,
} from '../rate-limits/logic';
import { useRateLimits } from '../rate-limits/useRateLimits';

type Detail = { provider: RateProvider; account: RateAccount | null; window: RateWindow };
type Open = (target: DetailTarget) => void;

function ProviderLimits({ provider: p, now, open }: { provider: RateProvider; now: number; open: Open }) {
  const { theme } = useTheme();
  const rows = windowGroups(p).flatMap((group) => group.entries.map((entry, i) => {
    const { account, window: w } = entry;
    const label = account ? `${group.label} · ${account.label}`
      : group.entries.length > 1 ? `${group.label} · プロバイダー全体` : group.label;
    const reset = resetSummary(w.resetsAtMs, now);
    const description = [label, `残り ${w.remainingPercent}%`, reset, w.pace && paceLabel(w.pace.state), '詳細を見る'].filter(Boolean).join('、');
    const colorIndex = meterColorIndex(p.slug, w);
    return (
      <PressableRow key={`${group.scope}:${group.label}:${account?.id ?? 'all'}:${i}`} accessibilityLabel={description}
        onPress={() => open({ slug: p.slug, accountId: account?.id ?? null, label: w.label, scope: w.scope })}
        style={{ borderRadius: 20, gap: 5 }}>
        <RichRemainingBar percent={w.remainingPercent} label={label} colorIndex={colorIndex} />
        <Text style={{ paddingHorizontal: 4, ...fontStyle('400'), ...TABULAR_NUMS, fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{reset}</Text>
      </PressableRow>
    );
  }));
  return (
    <View>
      <PageSection title={p.name} aside={p.plan ?? undefined} />
      <View style={{ gap: 14 }}>{rows}</View>
    </View>
  );
}

function DetailSheet({ detail, now, close }: { detail: Detail | null; now: number; close: () => void }) {
  const { theme } = useTheme();
  const last = useRef<Detail | null>(null);
  if (detail) last.current = detail; // keep the content while the sheet slides out
  const shown = last.current;
  return (
    <BottomSheet visible={!!detail} title={shown?.window.label ?? '利用枠の詳細'} onClose={close}>
      {shown && (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: 6, paddingBottom: 8, gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <BrandTile slug={shown.provider.slug} name={shown.provider.name} size={30} radius={10} onCard />
            <Text numberOfLines={2} style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>
              {shown.provider.name}{shown.account ? ` · ${shown.account.label}` : ''}
            </Text>
          </View>
          <RichRemainingBar percent={shown.window.remainingPercent} label={shown.window.label}
            colorIndex={meterColorIndex(shown.provider.slug, shown.window)} />
          <View>
            {windowDetails(shown.provider, shown.window, now).map(([label, value], i) => {
              const low = label === '残り' && severity(shown.window.remainingPercent) !== 'normal';
              const fast = label === '現在のペース' && shown.window.pace?.state === 'ahead';
              const warn = low || fast;
              const numeric = value.endsWith('%');
              return (
                <View key={label} accessible accessibilityLabel={warn ? `${label}、${value}、注意` : `${label}、${value}`}
                  style={{ minHeight: 46, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
                    borderTopWidth: i ? 1 : 0, borderTopColor: theme.line }}>
                  <Text style={{ flexShrink: 0, ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg2 }}>{label}</Text>
                  <Text style={{ flexShrink: 1, textAlign: 'right', ...fontStyle(numeric ? '800' : warn ? '700' : '400'), ...TABULAR_NUMS,
                    fontSize: 15, lineHeight: 22, color: warn ? stateText(theme, 'warning', theme.surface) : theme.fg }}>{value}</Text>
                </View>
              );
            })}
          </View>
        </ScrollView>
      )}
    </BottomSheet>
  );
}

export function RateLimitsScreen({ navigation, route }: RootScreenProps<'RateLimits'> | MainTabScreenProps<'LimitsTab'> | HubStackScreenProps<'HubLimits'>) {
  const dockPad = useDockPad('dockt');
  const { theme } = useTheme();
  const top = useHeaderPad(60), insets = useSafeAreaInsets();
  const { providers, now, loading, refreshing, offline, checkedAt, error, refresh } = useRateLimits(route.params);
  const [filter, setFilter] = useState<string | null>(null);
  const [target, setTarget] = useState<DetailTarget | null>(null);
  const detail = target && resolveDetail(target, providers);
  if (target && !detail) setTarget(null);
  const selected = providers.find((p) => p.slug === filter) ?? null;
  const shown = selected ? [selected] : providers;
  const update = () => { if (!offline && !loading && !refreshing) void refresh(); };
  const bottom = route.name === 'LimitsTab' ? dockPad + 24 : 28 + insets.bottom;
  const rootNavigation = navigation as RootScreenProps<'RateLimits'>['navigation'];
  const back = route.name === 'LimitsTab' ? null : (
    <HeaderBack label={route.name === 'HubLimits' ? '管理に戻る' : undefined}
      onPress={() => route.name === 'HubLimits' ? navigation.dispatch(BACK_TO_HUB) : navigation.goBack()} />
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, paddingTop: top }}
        refreshControl={<RefreshControl refreshing={refreshing} enabled={!offline} onRefresh={update} progressViewOffset={top}
          colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />}>
        <PageHead title="利用枠" />
        <PageSlab style={{ paddingBottom: bottom }}>
          {offline ? <Notice tone="offline" text={providers.length ? 'サーバーにつながっていません。前回の内容を表示しています。' : 'サーバーにつながっていません。つながると利用枠を表示します。'} style={{ marginBottom: 12 }} /> : null}
          {error ? <Notice tone="error" text={error} action={offline ? undefined : '再試行'} onAction={offline ? undefined : update} style={{ marginBottom: 12 }} /> : null}

          {providers.length > 0 ? (
            <PillRow accessibilityLabel="プロバイダー">
              <Chip label="すべて" on={!selected} onPress={() => setFilter(null)} />
              {providers.map((p) => (
                <Chip key={p.slug} label={p.name} on={selected?.slug === p.slug} onPress={() => setFilter(p.slug)} />
              ))}
            </PillRow>
          ) : null}

          {loading && !providers.length ? <Loading /> : null}
          {!providers.length && !loading && !offline && !error ? (
            <Blank title="使用状況はまだありません"
              action={<MainButton label="プロバイダーを追加" tone="secondary" height={48} onPress={() => rootNavigation.navigate('Providers')} style={{ alignSelf: 'flex-start' }} />}>
              AI プロバイダーを接続すると、利用枠の残りがここに表示されます。
            </Blank>
          ) : null}
          {shown.map((p) => <ProviderLimits key={p.slug} provider={p} now={now} open={setTarget} />)}
          {checkedAt && providers.length > 0 ? (
            <Note style={{ marginTop: 14 }}>{`${formatAbsoluteReset(checkedAt).slice(-5)} 更新`}</Note>
          ) : null}
        </PageSlab>
      </ScrollView>

      <ScreenHeader left={back} right={
        <HeaderCircleButton icon="refresh-cw" label="使用状況を更新" accessibilityState={{ disabled: offline, busy: loading || refreshing }} onPress={update} />
      } />

      <DetailSheet detail={detail} now={now} close={() => setTarget(null)} />
    </View>
  );
}
