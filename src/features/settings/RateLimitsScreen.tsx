import React, { useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, BottomSheet, BrandTile, Card, HeaderBack, HeaderCircleButton, PressableRow, ScreenHeader,
  SectionLabel, Separator, Spinner, StatusDot, Tap, useHeaderPad } from '../../components';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { CompactBar, RichRemainingBar } from '../rate-limits/bars';
import { stateText } from '../rate-limits/colors';
import { accountStates, formatAbsoluteReset, idleAccounts, paceLabel, paceShort, providerNotices, release, resetCountdown,
  resolveDetail, severity, windowDetails, windowGroups, type DetailTarget, type RateAccount, type RateProvider, type RateWindow, type SessionLimits } from '../rate-limits/logic';
import { useRateLimits } from '../rate-limits/useRateLimits';

type Detail = { provider: RateProvider | null; account: RateAccount | null; window: RateWindow };
type Layout = { now: number; wide: boolean; open: (target: DetailTarget) => void };
const row = { flexDirection: 'row', alignItems: 'center', gap: 8 } as const;
const padding = { paddingHorizontal: 16, paddingVertical: 13, gap: 8 };
const centered = { maxWidth: 760, width: '100%', alignSelf: 'center' } as const;

function lines<T>(items: T[], columns: number) {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += columns) result.push(items.slice(i, i + columns));
  return result;
}

function Notice({ children, tone = 'info' }: { children: React.ReactNode; tone?: 'danger' | 'warning' | 'info' }) {
  const { theme } = useTheme();
  const style = { ...fontStyle(), ...TABULAR_NUMS, fontSize: 13, lineHeight: 19 };
  if (tone === 'info') return <Text style={{ ...style, color: theme.fg2 }}>{children}</Text>;
  return (
    <View style={{ ...row, backgroundColor: tone === 'danger' ? theme.red_t : theme.warnbg, padding: 10, borderRadius: 12 }}>
      <StatusDot tone={tone === 'danger' ? 'error' : 'attention'} />
      <Text style={{ ...style, flex: 1, color: theme.fg }}>{children}</Text>
    </View>
  );
}

function Badge({ children, state }: { children: string; state?: RateAccount['state'] }) {
  const { theme } = useTheme();
  const backgroundColor = state === 'limited' ? theme.warnbg : state === 'unavailable' ? theme.red_t : theme.fill;
  return <View style={{ backgroundColor, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12 }}>
    <Text style={{ ...fontStyle('500'), fontSize: 12, color: theme.fg }}>{children}</Text>
  </View>;
}

function WindowRow({ provider, account, window: w, now, wide, open, compare = false, sessionName }: Detail & Layout & {
  compare?: boolean; sessionName?: string | null;
}) {
  const { theme } = useTheme();
  const split = wide && !compare;
  const percent = w.remainingPercent;
  const small = { ...fontStyle(), fontSize: 12, color: theme.fg2 };
  const label = compare ? account?.label ?? 'プロバイダー全体' : account ? `${w.label} · ${account.label}` : w.label;
  const reset = w.resetsAtMs === null ? '不明' : resetCountdown(w.resetsAtMs, now);
  const description = [w.label, account?.label ?? (compare && label), account && accountStates[account.state], `残り ${percent}%`,
    w.pace && paceLabel(w.pace.state), `リセット: ${reset}`, '詳細を見る'].filter(Boolean).join('、');
  const remaining = <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: split ? 20 : compare ? 15 : 17,
    color: stateText(theme, severity(percent), theme.surface, theme.fill) }}>{percent}%{!compare && <Text style={small}> 残り</Text>}</Text>;
  const bar = <RichRemainingBar percent={percent} pace={w.pace} resetsAtMs={w.resetsAtMs} now={now} wide={split}
    slug={provider?.slug ?? sessionName ?? undefined} name={provider?.name ?? sessionName ?? undefined} />;
  return (
    <PressableRow accessibilityLabel={description} onPress={() => open(provider
      ? { slug: provider.slug, accountId: account?.id ?? null, label: w.label, scope: w.scope } : { gauge: w.label, provider: sessionName ?? null })}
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
            {account && account.state !== 'ready' && <Badge state={account.state}>{accountStates[account.state]}</Badge>}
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
  const groups = windowGroups(p), idle = idleAccounts(p), notices = providerNotices(p, layout.now);
  const hasRows = !!(groups.length || idle.length);
  return (
    <View style={{ gap: 10 }}>
      <View style={{ ...row, gap: 10 }}>
        <BrandTile slug={p.slug} name={p.name} size={34} radius={10} />
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={{ ...fontStyle('600'), fontSize: 16, color: theme.fg }}>{p.name}</Text>
          {p.plan && <Text style={{ ...fontStyle(), fontSize: 12, color: theme.fg2 }}>{p.plan}</Text>}
        </View>
        {p.isCurrent && <Badge>使用中</Badge>}
      </View>
      {notices.map(n => <Notice key={n.text} tone={n.tone}>{n.text}</Notice>)}
      {p.modelShares.map(s => <Notice key={s.modelId}>{s.modelId} の使用割合: {s.percent}%</Notice>)}
      {!hasRows && !p.modelShares.length && !notices.length && <Notice>利用枠の情報はありません</Notice>}
      {hasRows && <Card>
        {groups.map(({ label, scope, entries }, i) => (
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
        {idle.map((a, i) => <React.Fragment key={a.id}>
          {(i > 0 || groups.length > 0) && <Separator />}
          <View style={{ ...padding, ...row, flexWrap: 'wrap' }}>
            <Text numberOfLines={1} style={{ flex: 1, minWidth: 90, ...fontStyle('600'), fontSize: 13, color: theme.fg }}>{a.label}</Text>
            <Badge state={a.state}>{accountStates[a.state]}</Badge>
            {a.state === 'limited' && <Notice>{release(a.resetsAtMs, layout.now, true)}</Notice>}
          </View>
        </React.Fragment>)}
      </Card>}
    </View>
  );
}

function Session({ session, ...layout }: Layout & { session: SessionLimits }) {
  const { theme } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <Notice>{session.provider ? `${session.provider} · ` : ''}記録: {formatAbsoluteReset(session.capturedAtMs)}</Notice>
      <Card>
        {lines(session.buckets, layout.wide ? 2 : 1).map((line, i) => (
          <React.Fragment key={i}>
            {i > 0 && <Separator />}
            <View style={{ ...padding, flexDirection: 'row', gap: 24 }}>
              {line.map(b => (
                <View key={b.label} style={{ flex: 1, gap: 6 }}>
                  <View style={{ ...row, justifyContent: 'space-between', flexWrap: 'wrap' }}>
                    <Text style={{ ...fontStyle('600'), fontSize: 14, color: theme.fg }}>{b.label}</Text>
                    <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 14, color: theme.fg }}>
                      {b.expired ? '更新待ち' : `残り ${b.remaining.toLocaleString()} / ${b.limit.toLocaleString()}`}
                    </Text>
                  </View>
                  {!b.expired && <CompactBar percent={b.remaining / b.limit * 100} />}
                  {!b.expired && b.resetsAtMs && <Notice>リセット: {resetCountdown(b.resetsAtMs, layout.now)}</Notice>}
                </View>
              ))}
            </View>
          </React.Fragment>
        ))}
        {session.planGauge && <>
          {!!session.buckets.length && <Separator />}
          <WindowRow {...layout} provider={null} account={null} sessionName={session.provider} window={session.planGauge} />
        </>}
      </Card>
    </View>
  );
}

function DetailSheet({ detail, now, sessionName, close }: { detail: Detail | null; now: number; sessionName?: string; close: () => void }) {
  const { theme } = useTheme();
  const last = useRef<Detail | null>(null);
  if (detail) last.current = detail; // Keep the content in place while the sheet slides out.
  const shown = last.current;
  const name = shown?.provider?.name ?? sessionName ?? 'このセッション';
  return (
    <BottomSheet visible={!!detail} title="利用枠の詳細" onClose={close}>
      {shown && <ScrollView contentContainerStyle={{ ...centered, gap: 12, paddingVertical: 8 }}>
        <View style={row}>
          <BrandTile slug={shown.provider?.slug ?? sessionName} name={name} size={28} radius={8} onCard />
          <Text style={{ flex: 1, ...fontStyle('600'), fontSize: 16, color: theme.fg }}>{name}{shown.account && ` · ${shown.account.label}`}</Text>
        </View>
        <Card style={{ paddingHorizontal: 16 }}>
          {windowDetails(shown.provider, shown.account, shown.window, now).map(([label, value], i) => (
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

export function RateLimitsScreen({ navigation, route }: RootScreenProps<'RateLimits'>) {
  const { theme } = useTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 600;
  const top = useHeaderPad(), insets = useSafeAreaInsets();
  const { current, providers, session, sessionLoading, sessionError, now, loading, refreshing, offline, checkedAt, error, refresh } = useRateLimits(route.params);
  const [filter, setFilter] = useState<string | null>(null);
  const [target, setTarget] = useState<DetailTarget | null>(null);
  const detail = target && resolveDetail(target, providers, session);
  if (target && !detail) setTarget(null);
  const selected = providers.length > 1 ? providers.find(p => p.slug === filter) : undefined;
  const layout = { now, wide, open: setTarget };
  const update = () => { if (!offline && !loading && !refreshing) void refresh(); };
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={[{ paddingTop: top, paddingHorizontal: 16, paddingBottom: insets.bottom + 28, gap: 12 }, wide && centered]}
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
        {offline ? <Notice tone="warning">オフラインです。接続後に更新してください。</Notice> : error ? <Notice tone="warning">{error}</Notice> : null}
        {loading && <View style={{ alignItems: 'center', padding: 24, gap: 10 }}><Spinner size={20} /><Notice>使用状況を取得しています…</Notice></View>}
        {!selected && !current && !loading && !offline && !error && <Notice>{providers.length || session ? '現在のプロバイダーの利用枠はありません' : 'このサーバーは使用状況を提供していません'}</Notice>}
        {!!providers.length && <View style={{ gap: 24 }}>
          {(selected ? [selected] : providers).map(p => <Provider key={p.slug} provider={p} {...layout} />)}
        </View>}
        {route.params?.sessionId && <View style={{ gap: 10 }}>
          <SectionLabel inset={4}>このセッションの API 制限</SectionLabel>
          {sessionError ? <Notice tone="warning">API 制限の取得に失敗しました</Notice>
            : !offline && sessionLoading ? <Notice>取得しています…</Notice>
            : !session?.buckets.length && <Notice>レート制限ヘッダーの情報はありません</Notice>}
          {session && <Session session={session} {...layout} />}
        </View>}
      </ScrollView>
      <ScreenHeader title="使用状況とレート制限" left={<HeaderBack onPress={() => navigation.goBack()} />}
        right={<HeaderCircleButton icon="refresh-cw" label="使用状況を更新" accessibilityState={{ disabled: offline, busy: loading || refreshing }} onPress={update} />} />
      <DetailSheet detail={detail} now={now} sessionName={session?.provider ?? undefined} close={() => setTarget(null)} />
    </View>
  );
}
