import React, { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, Card, HeaderBack, HeaderCircleButton, PressableRow, ScreenHeader, SectionLabel, Separator, Spinner, useHeaderPad } from '../../components';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { formatAbsoluteReset, formatRelativeReset, paceLabel, type RateProvider, type RateWindow, type SessionLimits } from '../rate-limits/logic';
import { RemainingBar } from '../rate-limits/RateLimitSummary';
import { useRateLimits } from '../rate-limits/useRateLimits';

const states = { ready: '利用可能', limited: '制限中', unknown: '不明', unavailable: '利用不可' };
const clock = (ms: number) => {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
};
const release = (ms: number | null, now: number) => !ms ? '解除時刻は不明' : ms <= now ? '更新待ち' : `${formatAbsoluteReset(ms)}に解除予定`;

function Note({ children, warning }: { children: React.ReactNode; warning?: boolean }) {
  const { theme } = useTheme();
  return <Text style={[{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: theme.fg2 },
    warning && { padding: 12, borderRadius: 14, color: theme.warnfg, backgroundColor: theme.warnbg }]}>{children}</Text>;
}

function WindowCard({ window: w, now, details }: { window: RateWindow; now: number; details?: string[] }) {
  const { theme } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const remaining = `残り ${w.remainingPercent}%`;
  const pace = w.pace && paceLabel(w.pace.state);
  const reset = w.resetsAtMs ? formatRelativeReset(w.resetsAtMs, now) : null;
  const resetLabel = reset?.endsWith('後') ? `${reset}にリセット` : reset;
  return (
    <Card>
      <PressableRow accessibilityLabel={[w.label, remaining, pace, resetLabel, expanded ? '詳細を閉じる' : '詳細を見る'].filter(Boolean).join('、')}
        accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={{ padding: 16, gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ flex: 1, ...fontStyle('600'), fontSize: 16, color: theme.fg }}>{w.label}</Text>
          <View style={{ transform: [{ rotate: expanded ? '180deg' : '0deg' }] }}><AppIcon name="chevron-down" size={18} color={theme.fg2} /></View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 26, lineHeight: 34, color: theme.fg }}>{remaining}</Text>
          {pace && <Note>{pace}</Note>}
        </View>
        <RemainingBar percent={w.remainingPercent} pace={w.pace} />
        {resetLabel && <Note>{resetLabel}</Note>}
      </PressableRow>
      {expanded && <>
        <Separator />
        <View style={{ padding: 16, gap: 4 }}>
          <Note>リセット: {w.resetsAtMs ? formatAbsoluteReset(w.resetsAtMs) : '不明'}</Note>
          {w.pace && <Note>均等に使った場合の残り: {Math.round(w.pace.expectedRemainingPercent)}%（縦線）</Note>}
          <Note>対象: {w.scope === 'model' ? 'モデル別' : 'アカウント全体'}</Note>
          {details?.map(line => <Note key={line}>{line}</Note>)}
        </View>
      </>}
    </Card>
  );
}

function Provider({ provider: p, now }: { provider: RateProvider; now: number }) {
  const { theme } = useTheme();
  const limit = p.limit;
  const details: string[] = [];
  if (p.accountLimited) details.push(`アカウント全体を制限中 · ${release(p.accountLimitedUntilMs, now)}`);
  if (limit?.scope === 'models') {
    details.push('モデル別の制限');
    for (const [id, ms] of Object.entries(limit.models)) {
      details.push(id === p.limitedModel ? `${id}（現在のモデル） · ${release(p.limitedUntilMs, now)}` : `${id} · ${release(ms, now)}`);
    }
  }
  if (p.pausedReason) details.push(`一時停止中: ${p.pausedReason}`);
  const warning = details.join('\n');
  const credits = p.creditsPay === null ? null : `クレジット払い: ${p.creditsPay ? '利用可能' : '利用不可'}`;
  if (credits) details.push(credits);
  const cards = (windows: RateWindow[]) => windows.map((w, i) => <WindowCard key={`${w.label}:${i}`} window={w} now={now} details={details} />);
  return (
    <View style={{ gap: 12 }}>
      <Text accessibilityRole="header" style={{ ...fontStyle('600'), fontSize: 20, color: theme.fg }}>{p.name}{p.plan ? ` · ${p.plan}` : ''}</Text>
      {warning ? <Note warning>{warning}</Note> : null}
      {credits && <Note>{credits}</Note>}
      {p.needsReauth ? <Note warning>利用可能なアカウントがありません（再認証が必要）</Note>
        : p.unavailable ? <Note>このプロバイダーの使用状況は取得できません</Note> : null}
      {p.modelShares.map(s => <Note key={s.modelId}>{s.modelId} の使用割合: {s.percent}%</Note>)}
      {!p.unavailable && !p.windows.length && !p.accounts.length && !p.modelShares.length && !details.length && <Note>利用枠の情報はありません</Note>}
      {cards(p.windows)}
      {p.accounts.map(a => (
        <View key={a.id} style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ flex: 1, ...fontStyle('600'), fontSize: 15, color: theme.fg }}>{a.label}</Text>
            <Text style={{ ...fontStyle('600'), fontSize: 12, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 12,
              color: a.state === 'limited' ? theme.warnfg : theme.fg, backgroundColor: a.state === 'limited' ? theme.warnbg : theme.fill }}>{states[a.state]}</Text>
          </View>
          {a.state === 'limited' && <Note>{release(a.resetsAtMs, now)}</Note>}
          {cards(a.windows)}
        </View>
      ))}
    </View>
  );
}

function Session({ session, now }: { session: SessionLimits; now: number }) {
  const { theme } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <Note>{session.provider ? `${session.provider} · ` : ''}記録: {formatAbsoluteReset(session.capturedAtMs)}</Note>
      {!!session.buckets.length && <Card>
        {session.buckets.map((b, i) => (
          <React.Fragment key={b.label}>
            {i > 0 && <Separator />}
            <View style={{ padding: 16, gap: 6 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <Text style={{ ...fontStyle('600'), fontSize: 15, color: theme.fg }}>{b.label}</Text>
                <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 15, color: theme.fg }}>
                  {b.expired ? '更新待ち' : `残り ${b.remaining.toLocaleString()} / ${b.limit.toLocaleString()}`}
                </Text>
              </View>
              {!b.expired && <RemainingBar percent={b.remaining / b.limit * 100} />}
              {!b.expired && b.resetsAtMs && <Note>リセット: {formatRelativeReset(b.resetsAtMs, now)}</Note>}
            </View>
          </React.Fragment>
        ))}
      </Card>}
      {session.planGauge && <WindowCard window={session.planGauge} now={now} />}
    </View>
  );
}

export function RateLimitsScreen({ navigation, route }: RootScreenProps<'RateLimits'>) {
  const { theme } = useTheme();
  const top = useHeaderPad(), insets = useSafeAreaInsets();
  const { current, providers, session, sessionLoading, sessionError, now, loading, refreshing, offline, checkedAt, error, refresh } = useRateLimits(route.params);
  const others = providers.filter(p => !p.isCurrent);
  const update = () => { if (!offline && !loading && !refreshing) void refresh(); };
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ paddingTop: top, paddingHorizontal: 16, paddingBottom: insets.bottom + 28, gap: 12 }}
        refreshControl={<RefreshControl refreshing={refreshing} enabled={!offline} onRefresh={update} progressViewOffset={top}
          colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />}>
        {checkedAt && <Note>最終取得: {clock(checkedAt)}</Note>}
        {offline ? <Note warning>オフラインです。接続後に更新してください。</Note> : error ? <Note warning>{error}</Note> : null}
        {loading && <View style={{ alignItems: 'center', padding: 24, gap: 10 }}><Spinner size={20} /><Note>使用状況を取得しています…</Note></View>}
        {current ? <View><SectionLabel inset={4}>現在のプロバイダー</SectionLabel><Provider key={current.slug} provider={current} now={now} /></View>
          : !loading && !offline && !error && <Note>{providers.length || session ? '現在のプロバイダーの利用枠はありません' : 'このサーバーは使用状況を提供していません'}</Note>}
        {route.params?.sessionId && <View style={{ gap: 10 }}>
          <SectionLabel inset={4}>このセッションの API 制限</SectionLabel>
          {sessionError ? <Note warning>API 制限の取得に失敗しました</Note>
            : !offline && sessionLoading ? <Note>取得しています…</Note>
            : !session?.buckets.length && <Note>レート制限ヘッダーの情報はありません</Note>}
          {session && <Session session={session} now={now} />}
        </View>}
        {!!others.length && <View>
          <SectionLabel inset={4}>その他のプロバイダー</SectionLabel>
          <View style={{ gap: 24 }}>{others.map(p => <Provider key={p.slug} provider={p} now={now} />)}</View>
        </View>}
      </ScrollView>
      <ScreenHeader title="使用状況とレート制限" left={<HeaderBack onPress={() => navigation.goBack()} />}
        right={<HeaderCircleButton icon="refresh-cw" label="使用状況を更新" accessibilityState={{ disabled: offline, busy: loading || refreshing }} onPress={update} />} />
    </View>
  );
}
