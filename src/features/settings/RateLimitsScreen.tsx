// D-Limits: every provider's remaining usage, following design/mock PAGES.limits: which two gauges 管理 shows (a pin
// beside each), すべて + provider pills, thick colored meters with their reset line, the updated time and a detail
// sheet (remaining, used, next reset, pace).
// The shared usage section (conversation / Hub) keeps the same logic exports and hook.
import React, { useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, BottomSheet, BrandTile, HeaderBack, HeaderCircleButton, PressableRow, ScreenHeader, Tap, useHeaderPad,
} from '../../components';
import type { RootScreenProps } from '../../navigation/types';
import { updatePrefs, usePrefs } from '../../storage/prefs-store';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useToast } from '../bots/Toast';
import {
  Blank, Chip, Loading, MainButton, Note, Notice, PageHead, PageSection, PageSlab, PillRow,
} from '../connectors/parts';
import { RichRemainingBar } from '../rate-limits/bars';
import { meterColorIndex, stateText } from '../rate-limits/colors';
import { GAUGE_MAX, gaugeKey, pinnedGauges, toggleGauge, type GaugeRef } from '../rate-limits/gauges';
import {
  formatAbsoluteReset, paceLabel, resolveDetail, resetSummary, severity, windowDetails, windowGroups,
  type DetailTarget, type RateAccount, type RateProvider, type RateWindow,
} from '../rate-limits/logic';
import { useRateLimits } from '../rate-limits/useRateLimits';

type Detail = { provider: RateProvider; account: RateAccount | null; window: RateWindow };
type Open = (target: DetailTarget) => void;

/** 管理に表示するゲージ: what the pins below do, and how many are used. */
function PinHead({ count }: { count: number }) {
  const { theme } = useTheme();
  return (
    <View accessible accessibilityLabel={`管理に表示するゲージ。ピンで${GAUGE_MAX}本まで選べます。${count}本を選択中`}
      style={{ marginTop: 12, minHeight: 64, paddingVertical: 10, paddingHorizontal: 16, borderRadius: 20, backgroundColor: theme.fill,
        flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <AppIcon name="pin" size={20} strokeWidth={2} color={theme.fg} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>管理に表示するゲージ</Text>
        <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>{`ピンで${GAUGE_MAX}本まで選べます`}</Text>
      </View>
      <Text style={{ ...fontStyle('700'), ...TABULAR_NUMS, fontSize: 15, lineHeight: 22, color: theme.fg }}>{`${count} / ${GAUGE_MAX}本`}</Text>
    </View>
  );
}

type Pins = { keys: ReadonlySet<string>; toggle: (ref: GaugeRef) => void };

function ProviderLimits({ provider: p, now, open, pins }: { provider: RateProvider; now: number; open: Open; pins: Pins }) {
  const { theme } = useTheme();
  const rows = windowGroups(p).flatMap((group) => group.entries.map((entry, i) => {
    const { account, window: w } = entry;
    const label = account ? `${group.label} · ${account.label}`
      : group.entries.length > 1 ? `${group.label} · プロバイダー全体` : group.label;
    const reset = resetSummary(w.resetsAtMs, now);
    const description = [label, `残り ${w.remainingPercent}%`, reset, w.pace && paceLabel(w.pace.state), '詳細を見る'].filter(Boolean).join('、');
    const colorIndex = meterColorIndex(p.slug, w);
    const ref: GaugeRef = { slug: p.slug, accountId: account?.id ?? null, label: w.label, scope: w.scope };
    const on = pins.keys.has(gaugeKey(ref));
    const full = !on && pins.keys.size >= GAUGE_MAX;
    return (
      <View key={`${group.scope}:${group.label}:${account?.id ?? 'all'}:${i}`} style={{ flexDirection: 'row', gap: 8 }}>
        <PressableRow accessibilityLabel={description} onPress={() => open(ref)} style={{ flex: 1, minWidth: 0, borderRadius: 20, gap: 5 }}>
          <RichRemainingBar percent={w.remainingPercent} label={label} colorIndex={colorIndex} />
          <Text style={{ paddingHorizontal: 4, ...fontStyle('400'), ...TABULAR_NUMS, fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{reset}</Text>
        </PressableRow>
        <Tap accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel={`${p.name}の${label}を管理に表示`}
          onPress={() => pins.toggle(ref)}
          style={{ width: 52, height: 58, borderRadius: 20, backgroundColor: on ? theme.inv : theme.fill, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ opacity: full ? 0.45 : 1 }}>
            <AppIcon name="pin" size={20} strokeWidth={2.1} color={on ? theme.invfg : theme.fg2} />
          </View>
        </Tap>
      </View>
    );
  }));
  return (
    <View>
      <PageSection title={p.name} aside={[p.plan, p.isCurrent && '既定のモデルで使用中'].filter(Boolean).join(' · ') || undefined} />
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

export function RateLimitsScreen({ navigation, route }: RootScreenProps<'RateLimits'>) {
  const { theme } = useTheme();
  const top = useHeaderPad(60), insets = useSafeAreaInsets();
  const { providers, now, loading, refreshing, offline, checkedAt, error, refresh } = useRateLimits(route.params);
  const { hubGauges } = usePrefs();
  const toast = useToast();
  const [filter, setFilter] = useState<string | null>(null);
  const [target, setTarget] = useState<DetailTarget | null>(null);
  const detail = target && resolveDetail(target, providers);
  if (target && !detail) setTarget(null);
  const selected = providers.find((p) => p.slug === filter) ?? null;
  const shown = selected ? [selected] : providers;
  const update = () => { if (!offline && !loading && !refreshing) void refresh(); };
  const pinned = pinnedGauges(providers, hubGauges);
  const pins: Pins = {
    keys: new Set(pinned.map((g) => gaugeKey(g.ref))),
    toggle: (ref) => {
      const next = toggleGauge(providers, hubGauges, ref);
      if (!next) { toast.show(`表示できるのは${GAUGE_MAX}本までです。先に1本外してください`); return; }
      void updatePrefs({ hubGauges: next }).catch(() => {});
    },
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, paddingTop: top }}
        refreshControl={<RefreshControl refreshing={refreshing} enabled={!offline} onRefresh={update} progressViewOffset={top}
          colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />}>
        <PageHead title="利用枠" />
        <PageSlab style={{ paddingBottom: 28 + insets.bottom }}>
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
          {providers.length > 0 ? <PinHead count={pinned.length} /> : null}

          {loading && !providers.length ? <Loading /> : null}
          {!providers.length && !loading && !offline && !error ? (
            <Blank title="使用状況はまだありません"
              action={<MainButton label="プロバイダーを追加" tone="secondary" height={48} onPress={() => navigation.navigate('Providers')} style={{ alignSelf: 'flex-start' }} />}>
              AI プロバイダーを接続すると、利用枠の残りがここに表示されます。
            </Blank>
          ) : null}
          {shown.map((p) => <ProviderLimits key={p.slug} provider={p} now={now} open={setTarget} pins={pins} />)}
          {checkedAt && providers.length > 0 ? (
            <Note style={{ marginTop: 14 }}>{`${formatAbsoluteReset(checkedAt).slice(-5)} 更新`}</Note>
          ) : null}
        </PageSlab>
      </ScrollView>

      <ScreenHeader left={<HeaderBack onPress={() => navigation.goBack()} />} right={
        <HeaderCircleButton icon="refresh-cw" label="使用状況を更新" accessibilityState={{ disabled: offline, busy: loading || refreshing }} onPress={update} />
      } />

      <DetailSheet detail={detail} now={now} close={() => setTarget(null)} />
      {toast.node}
    </View>
  );
}
