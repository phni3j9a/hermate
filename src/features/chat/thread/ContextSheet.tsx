// Session Settings shares this context meter between its summary and its usage / compaction detail (#57, #180).
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { AppIcon, Card, PressableRow, PrimaryButton, Spinner } from '../../../components';
import { TABULAR_NUMS, fontStyle, mix, useTheme, type Theme } from '../../../theme';
import { UsageLimitsSection, type UsageLimitsData } from '../../rate-limits/UsageLimitsSection';
import {
  contextTier, formatTokens, formatUsd, percentLabel, type ContextBreakdown, type ContextUsage,
} from '../logic/context';
import { tierColor } from './ContextIndicator';

/** The category colours of Desktop's context meter (styles.css `--context-usage-*`) in this app's palette. */
function categoryColor(theme: Theme, id: string): string {
  switch (id) {
    case 'system_prompt': return mix(theme.fg2, theme.surface, 0.6);
    case 'tool_definitions': return theme.magenta;
    case 'rules': return theme.green;
    case 'skills': return theme.yellow;
    case 'mcp': return mix(theme.red, theme.magenta, 0.72);
    case 'subagent_definitions': return mix(theme.blue, theme.cyan, 0.7);
    case 'memory': return mix(theme.red, theme.yellow, 0.4);
    case 'conversation': return theme.cyan;
    default: return theme.fg2;
  }
}

const clock = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

function Label({ children }: { children: string }) {
  const { theme } = useTheme();
  return <Text accessibilityRole="header" style={{ fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 }}>{children}</Text>;
}

function Quiet({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  return <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{children}</Text>;
}

function Stat({ label, value }: { label: string; value: string }) {
  const { theme } = useTheme();
  return (
    <View accessible accessibilityLabel={`${label} ${value}`}
      style={{ flexGrow: 1, flexBasis: '40%', paddingVertical: 10, paddingHorizontal: 14, borderRadius: 14, backgroundColor: theme.fill2, gap: 2 }}>
      <Text style={{ ...fontStyle(), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>{label}</Text>
      <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 16, lineHeight: 22, color: theme.fg }}>{value}</Text>
    </View>
  );
}

function Bar({ usage, breakdown }: { usage?: ContextUsage | null; breakdown?: ContextBreakdown | null }) {
  const { theme } = useTheme();
  const categories = breakdown?.categories.filter(c => c.tokens > 0);
  // The categories are estimates. On the summary, fit their proportions to the actual window occupancy.
  const percent = usage ? usage.percent : breakdown ? 100 * breakdown.categories.reduce((sum, c) => sum + c.tokens, 0) / breakdown.scale : 0;
  return (
    <View style={{ height: 10, borderRadius: 5, overflow: 'hidden', backgroundColor: theme.fill2 }}>
      <View style={{ width: `${percent}%`, flex: 1, flexDirection: 'row', borderRadius: 5, overflow: 'hidden',
        backgroundColor: tierColor(theme, contextTier(percent)) }}>
        {categories?.map(c => <View key={c.id} style={{ flex: c.tokens, backgroundColor: categoryColor(theme, c.id) }} />)}
      </View>
    </View>
  );
}

export function ContextSummary({ usage, breakdown, loading, onPress }: Pick<ContextDetailsProps, 'usage' | 'breakdown' | 'loading'> & { onPress: () => void }) {
  const { theme } = useTheme();
  const status = loading ? '読み込んでいます…' : '未取得';
  const value = usage ? `${formatTokens(usage.used)} / ${formatTokens(usage.max)} トークン、${usage.estimated ? '約' : ''}${usage.percent}%` : status;
  return <Card style={{ boxShadow: theme.elevSoft }}>
    <PressableRow accessibilityLabel={`コンテキスト使用量、${value}。使用状況を開く`} accessibilityState={{ busy: !usage && loading }}
      onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 }}>
      <View style={{ flex: 1, gap: 10 }}>
        {usage ? <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 8 }}>
          <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 28, lineHeight: 34, color: theme.fg }}>{formatTokens(usage.used)}</Text>
          <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 14, lineHeight: 20, color: theme.fg2 }}>/ {formatTokens(usage.max)} トークン</Text>
          <Text style={{ marginLeft: 'auto', ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 16, lineHeight: 22, color: theme.fg2 }}>{percentLabel(usage)}</Text>
        </View> : <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <Label>コンテキスト使用量</Label>
          {loading && <Spinner size={16} />}
          <Quiet>{status}</Quiet>
        </View>}
        {(usage || breakdown) && <Bar usage={usage} breakdown={breakdown} />}
      </View>
      <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
    </PressableRow>
  </Card>;
}

function BreakdownView({ data }: { data: ContextBreakdown }) {
  const { theme } = useTheme();
  const shown = data.categories.filter((c) => c.tokens > 0);
  const cacheWarm = data.cacheUntil !== null && data.cacheUntil * 1000 > Date.now();
  return (
    <View style={{ gap: 10 }}>
      <View accessible accessibilityLabel={'内訳: ' + shown.map((c) => `${c.label} ${c.percent}%`).join('、')}>
        <Bar breakdown={data} />
      </View>
      <View>
        {data.categories.map((c) => (
          <View key={c.id} accessible accessibilityLabel={`${c.label} ${formatTokens(c.tokens)} トークン、${c.percent}%`}
            style={{ minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: categoryColor(theme, c.id) }} />
            <Text style={{ flex: 1, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg }}>{c.label}</Text>
            <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 14, lineHeight: 20, color: theme.fg }}>{formatTokens(c.tokens)}</Text>
            <Text style={{ minWidth: 52, textAlign: 'right', ...fontStyle(), ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
              {c.percent}%
            </Text>
          </View>
        ))}
      </View>
      {data.files.count ? (
        <Quiet>
          コンテキストファイル {data.files.loaded} / {data.files.count} 件読み込み
          {data.files.tokens ? ` · 約 ${formatTokens(data.files.tokens)} トークン` : ''}
        </Quiet>
      ) : null}
      {cacheWarm ? <Quiet>プロンプトキャッシュ: {clock(data.cacheUntil!)} ごろまで有効</Quiet> : null}
      <Quiet>内訳は文字数からの推定で、合計は上の使用量と一致しないことがあります。</Quiet>
    </View>
  );
}

export interface ContextDetailsProps {
  visible: boolean;
  onClose: () => void;
  usage: ContextUsage | null;
  limits: UsageLimitsData;
  sessionId: string | null;
  /** A turn is running: the server would refuse a compaction now. */
  running: boolean;
  offline: boolean;
  compacting: boolean;
  /** Agent Chat compact: true when it compacted (or found nothing to do). */
  onCompact: () => Promise<boolean>;
  breakdown: ContextBreakdown | null;
  loading: boolean;
}

export function ContextDetails({ visible, onClose, usage, limits, sessionId, running, offline, compacting, onCompact, breakdown, loading }: ContextDetailsProps) {
  const { theme } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const [result, setResult] = useState<'ok' | 'error' | null>(null);
  const open = useRef({ visible, sessionId });
  open.current = { visible, sessionId };
  useEffect(() => { setResult(null); }, [visible, sessionId]);

  const compact = async () => {
    if (compacting || running || offline || !sessionId) return;
    setResult(null);
    const ok = await onCompact();
    if (open.current.visible && open.current.sessionId === sessionId) setResult(ok ? 'ok' : 'error');
  };

  const tier = usage ? contextTier(usage.percent) : 'normal';
  const stats = usage
    ? ([
        usage.input !== null && ['入力トークン', formatTokens(usage.input)],
        usage.output !== null && ['出力トークン', formatTokens(usage.output)],
        usage.cacheHitPct !== null && ['キャッシュヒット', `${usage.cacheHitPct}%`],
        usage.costUsd !== null && ['費用', formatUsd(usage.costUsd)],
      ].filter(Boolean) as [string, string][])
    : [];
  const blocked = running ? '応答の実行中は圧縮できません' : offline ? '接続していません' : null;

  return (
    <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 4, paddingTop: 8, paddingBottom: 4, gap: 18 }}
      showsVerticalScrollIndicator={false}>
        <View style={{ gap: 4 }}>
          <Label>プロバイダーの利用枠（残り）</Label>
          <UsageLimitsSection limits={limits} onClose={onClose} />
        </View>
        <Label>コンテキスト使用率（使用量）</Label>
        {usage ? (
          <View style={{ gap: 10 }}>
            <View accessible accessibilityRole="progressbar"
              accessibilityLabel={`コンテキスト使用率${usage.estimated ? '（推定）' : ''}`}
              accessibilityValue={{ min: 0, max: 100, now: usage.percent, text: `${usage.percent}%、${formatTokens(usage.used)} / ${formatTokens(usage.max)} トークン` }}
              style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
                <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 28, lineHeight: 34, color: theme.fg }}>{percentLabel(usage)}</Text>
                <Text style={{ flexShrink: 1, ...fontStyle(), ...TABULAR_NUMS, fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
                  {formatTokens(usage.used)} / {formatTokens(usage.max)} トークン
                </Text>
              </View>
              <Bar usage={usage} />
            </View>
            {usage.estimated ? <Quiet>推定値です（プロバイダーが返した実測ではありません）。</Quiet> : null}
            {tier !== 'normal' ? (
              <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg }}>
                {tier === 'critical' ? 'まもなく上限です。' : '上限に近づいています。'}圧縮すると古いやり取りを要約して空きを作れます。
              </Text>
            ) : null}
          </View>
        ) : (
          <Quiet>—</Quiet>
        )}

        {stats.length ? (
          <View style={{ gap: 8 }}>
            <Label>このチャットの合計</Label>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {stats.map(([label, value]) => <Stat key={label} label={label} value={value} />)}
            </View>
          </View>
        ) : null}

        {loading || breakdown ? <View style={{ gap: 8 }}>
          <Label>内訳</Label>
          {breakdown ? <BreakdownView data={breakdown} /> : (
            <View accessible accessibilityLabel="内訳を読み込んでいます" style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Spinner size={16} />
              <Quiet>読み込んでいます…</Quiet>
            </View>
          )}
        </View> : null}

        <View style={{ gap: 8 }}>
          <PrimaryButton label={width - 40 < 184 * fontScale ? '会話を圧縮' : '会話を圧縮（/compact）'}
            style={{ height: 'auto', minHeight: 52, paddingVertical: 10 }} accessibilityLabel="会話を圧縮してコンテキストを空ける"
            busy={compacting} disabled={!!blocked || !sessionId} onPress={() => void compact()} />
          <View accessibilityLiveRegion="polite">
            <Quiet>
              {compacting ? '要約しています。数分かかることがあります…'
                : result === 'ok' ? '完了しました。結果はチャットに表示しています。'
                : result === 'error' ? '圧縮できませんでした。理由はチャットに表示しています。'
                : blocked ?? '古いやり取りを要約して、コンテキストの空きを増やします。'}
            </Quiet>
          </View>
        </View>
    </ScrollView>
  );
}
