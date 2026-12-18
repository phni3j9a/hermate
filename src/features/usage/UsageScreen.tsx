import React, { useState } from 'react';
import { RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, Card, EmptyState, FieldNote, HeaderBack, HeaderCircleButton, ScreenHeader, Spinner, Tap,
  useDockPad, useHeaderPad } from '../../components';
import { useProfiles } from '../../hermes/client-context';
import { BACK_TO_HUB } from '../../navigation/hub-mode';
import type { HubStackScreenProps, MainTabScreenProps, RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { chatProfile } from '../chat/logic/api';
import { RateLimitsSection } from '../rate-limits/RateLimitsSection';
import { useRateLimits } from '../rate-limits/useRateLimits';
import type { UsageMetricKey, UsagePeriod } from './types';
import { UsageChart } from './UsageChart';
import { UsageControls } from './UsageControls';
import { UsageModels } from './UsageModels';
import { UsageSummary } from './UsageSummary';
import { useUsageAnalytics } from './useUsageAnalytics';

const centered = { maxWidth: 760, width: '100%', alignSelf: 'center' } as const;

type Props = RootScreenProps<'Usage'> | MainTabScreenProps<'UsageTab'> | HubStackScreenProps<'HubUsage'>;

export function UsageScreen({ navigation, route }: Props) {
  const { theme } = useTheme();
  const { width } = useWindowDimensions();
  const top = useHeaderPad(), dockPad = useDockPad('dockt'), insets = useSafeAreaInsets();
  const [selectedProfile, setProfile] = useState(route.params?.profile);
  const [days, setDays] = useState<UsagePeriod>(30);
  const [metric, setMetric] = useState<UsageMetricKey>('cost');
  const profiles = useProfiles();
  const profile = !profiles.length || profiles.some(p => p.name === selectedProfile) ? selectedProfile : undefined;
  const analytics = useUsageAnalytics({ profile, days });
  const provider = analytics.profile === (route.params?.profile || chatProfile()) ? route.params?.provider : undefined;
  const limits = useRateLimits({ profile: analytics.profile, provider });
  const { data, offline, loading, error, unsupported } = analytics;
  const refreshing = analytics.refreshing || limits.refreshing;
  const busy = loading || limits.loading || refreshing;
  const update = () => {
    if (offline || busy) return;
    void analytics.refresh();
    void limits.refresh();
  };
  const empty = data && !data.models.length && !Object.values(data.totals).some(Boolean)
    && !data.days.some(d => d.tokens || d.estimatedCost || d.actualCost || d.sessions || d.apiCalls || d.cacheReadTokens || d.reasoningTokens);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false}
        contentContainerStyle={[{ paddingTop: top, paddingHorizontal: 16, paddingBottom: route.name === 'Usage' ? insets.bottom + 28 : dockPad,
          gap: 8 }, width >= 600 && centered]}
        refreshControl={<RefreshControl refreshing={refreshing} enabled={!offline} onRefresh={update} progressViewOffset={top}
          colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />}>
        <UsageControls profiles={profiles} profile={analytics.profile} onProfile={setProfile}
          days={unsupported && !data ? null : days} onDays={setDays} />
        {offline ? <FieldNote icon={<AppIcon name="cloud-off" size={16} color={theme.fg2} />}>オフラインです。接続後に更新してください。</FieldNote>
          : unsupported ? <FieldNote icon={<AppIcon name="info" size={16} color={theme.fg2} />}>このサーバーは期間別の使用量に対応していません</FieldNote>
          : error ? <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
            <FieldNote alert icon={<AppIcon name="circle-alert" size={16} color={theme.red} />}>
              {data ? `${error}。前回の内容を表示しています。` : error}
            </FieldNote>
            <Tap accessibilityLabel="使用量の取得を再試行" onPress={() => void analytics.refresh()}
              style={{ minWidth: 44, minHeight: 44, paddingHorizontal: 8, justifyContent: 'center' }}>
              <Text style={{ ...fontStyle('600'), fontSize: 14, color: theme.fg }}>再試行</Text>
            </Tap>
          </View> : null}
        {loading && <View accessible accessibilityState={{ busy: true }} accessibilityLabel="使用量を取得しています"
          style={{ minHeight: 120, alignItems: 'center', justifyContent: 'center' }}><Spinner size={24} /></View>}
        {data && (empty ? <Card>
          <EmptyState title="この期間の使用量はありません" body="ほかの期間を選んでみてください。"
            style={{ flex: 0, paddingVertical: 28, paddingHorizontal: 16 }} />
        </Card> : <>
          <UsageSummary totals={data.totals} />
          <UsageChart data={data} metric={metric} onChange={setMetric} />
          {!!data.models.length && <UsageModels key={`${analytics.profile}:${days}`} models={data.models} />}
        </>)}
        <RateLimitsSection key={analytics.profile} limits={limits} />
      </ScrollView>
      <ScreenHeader title="Usage" left={route.name === 'UsageTab' ? null : <HeaderBack label={route.name === 'HubUsage' ? 'Hub に戻る' : undefined}
        onPress={() => route.name === 'HubUsage' ? navigation.dispatch(BACK_TO_HUB) : navigation.goBack()} />}
        right={<HeaderCircleButton icon="refresh-cw" label="使用状況を更新" accessibilityState={{ disabled: offline || busy, busy }} onPress={update} />} />
    </View>
  );
}
