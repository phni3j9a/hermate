// The context sheet (#57 / #229 design hereSheet), from the header's ring + conversation title row: how full the
// window is (used / max, an estimate or the provider's count), its breakdown, the session's token counters and
// cost, model and 思考の深さ rows, in-conversation search and compaction.
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { AppIcon, BottomSheet, PressableRow, PrimaryButton, SecondaryButton, Spinner, type IconName } from '../../../components';
import { TABULAR_NUMS, agentColor, fontStyle, useTheme, type Theme } from '../../../theme';
import { UsageLimitsSection, type UsageLimitsData } from '../../rate-limits/UsageLimitsSection';
import {
  contextTier, formatTokens, formatUsd, percentLabel, type ContextBreakdown, type ContextUsage, type ContextTier,
} from '../logic/context';

/** The category colours of Desktop's context meter (styles.css `--context-usage-*`) in this app's palette. */
function categoryColor(theme: Theme, id: string): string {
  switch (id) {
    case 'system_prompt': return theme.fg2;
    case 'tool_definitions': return theme.magenta;
    case 'rules': return theme.green;
    case 'skills': return theme.yellow;
    case 'mcp': return theme.fg;
    case 'subagent_definitions': return theme.blue;
    case 'memory': return theme.yellow;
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
  return <Text accessibilityRole="header" style={{ fontSize: 15, ...fontStyle('700'), lineHeight: 22, color: theme.fg, marginTop: 4 }}>{children}</Text>;
}

function Quiet({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  return <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{children}</Text>;
}

function StatLine({ label, value }: { label: string; value: string }) {
  const { theme } = useTheme();
  return (
    <View accessible accessibilityLabel={`${label} ${value}`}
      style={{ minHeight: 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{label}</Text>
      <Text style={{ ...fontStyle('700'), ...TABULAR_NUMS, fontSize: 15, lineHeight: 22, color: theme.fg }}>{value}</Text>
    </View>
  );
}

/** One setting row on the context sheet (モデル / 思考の深さ): icon, label, value and a chevron when it can change. */
function SettingRow({ icon, label, value, mono, onPress, accessibilityLabel }: {
  icon: IconName; label: string; value: string; mono?: boolean; onPress?: () => void; accessibilityLabel: string;
}) {
  const { theme } = useTheme();
  return (
    <PressableRow
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !onPress }}
      disabled={!onPress}
      onPress={onPress}
      style={{ minHeight: 52, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 12 }}
    >
      <AppIcon name={icon} size={20} strokeWidth={2} color={theme.fg2} />
      <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{label}</Text>
      <Text numberOfLines={1} style={{ maxWidth: '48%', ...fontStyle(mono ? '500' : '700', mono), fontSize: 15, lineHeight: 22,
        color: mono ? theme.fg : theme.fg2 }}>
        {value}
      </Text>
      {onPress ? <AppIcon name="chevron-right" size={18} strokeWidth={2.2} color={theme.fg2} /> : null}
    </PressableRow>
  );
}

function Bar({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={{ height: 10, borderRadius: 5, overflow: 'hidden', backgroundColor: theme.fill, flexDirection: 'row' }}>
      {children}
    </View>
  );
}

function BreakdownView({ data }: { data: ContextBreakdown }) {
  const { theme } = useTheme();
  const shown = data.categories.filter((c) => c.tokens > 0);
  const max = Math.max(...shown.map((c) => c.tokens), 1);
  const cacheWarm = data.cacheUntil !== null && data.cacheUntil * 1000 > Date.now();
  return (
    <View style={{ gap: 10 }}>
      <View accessible accessibilityLabel={'内訳: ' + shown.map((c) => `${c.label} ${c.percent}%`).join('、')}>
        <Bar>
          {shown.map((c) => (
            <View key={c.id} style={{ width: `${(c.tokens / data.scale) * 100}%`, backgroundColor: categoryColor(theme, c.id) }} />
          ))}
        </Bar>
      </View>
      <View style={{ gap: 4 }}>
        {shown.map((c) => {
          const color = categoryColor(theme, c.id);
          return (
            <View key={c.id} accessible accessibilityLabel={`${c.label} ${formatTokens(c.tokens)} トークン、${c.percent}%`}
              style={{ minHeight: 30, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ width: 8, height: 8, borderRadius: 2.5, backgroundColor: color }} />
              <Text numberOfLines={1} style={{ flex: 1, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg }}>{c.label}</Text>
              <View style={{ width: 64, height: 8, borderRadius: 4, backgroundColor: theme.fill, overflow: 'hidden' }}>
                <View style={{ width: `${Math.max(4, (c.tokens / max) * 100)}%`, height: 8, borderRadius: 4, backgroundColor: color }} />
              </View>
              <Text style={{ width: 58, textAlign: 'right', ...fontStyle('700'), ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: theme.fg }}>
                {formatTokens(c.tokens)}
              </Text>
            </View>
          );
        })}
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

/** The tank from the mock hereSheet: a pale wash with a coloured fill and two text layers so text stays legible
 *  on both the wash and the filled part (clipped clone, as in the mock's `twice()`). */
function UsageTank({ usage, fill, fillFg }: { usage: ContextUsage; fill: string; fillFg: string }) {
  const { theme } = useTheme();
  const [width, setWidth] = useState(0);
  const pct = Math.max(0, Math.min(100, usage.percent));
  const onLayout = (e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width));
  const content = (fg: string, muted: string) => (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
        <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: fg }}>使用率</Text>
        <Text style={{ marginLeft: 8, ...fontStyle('800'), ...TABULAR_NUMS, fontSize: 21, lineHeight: 26, color: fg }}>{percentLabel(usage)}</Text>
      </View>
      <Text style={{ ...fontStyle('700'), ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: muted }}>
        {formatTokens(usage.used)} / {formatTokens(usage.max)}
      </Text>
    </>
  );
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`コンテキスト使用率${usage.estimated ? '（推定）' : ''}`}
      accessibilityValue={{ min: 0, max: 100, now: usage.percent, text: `${usage.percent}%、${formatTokens(usage.used)} / ${formatTokens(usage.max)} トークン` }}
      onLayout={onLayout}
      style={{ height: 58, borderRadius: 20, backgroundColor: theme.fill, overflow: 'hidden' }}
    >
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${pct}%`, backgroundColor: fill }} />
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        {content(theme.fg, theme.fg2)}
      </View>
      {width > 0 && pct > 0 ? (
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
          style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${pct}%`, overflow: 'hidden' }}>
          <View style={{ width, height: 58, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            {content(fillFg, fillFg)}
          </View>
        </View>
      ) : null}
    </View>
  );
}

export interface ContextSheetProps {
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
  /** Conversation title and Agent name (design hereSheet heading). */
  title?: string;
  subtitle?: string;
  /** Model shown in mono; tapping the row calls `onChangeModel` when provided. */
  model?: string | null;
  /** 思考の深さ shown in its own row (independent of the model); tapping calls `onChangeReasoning` when provided. */
  reasoning?: string | null;
  accentColor?: string;
  onChangeModel?: () => void;
  onChangeReasoning?: () => void;
  onSearchInConversation?: () => void;
}

export function ContextSheet({
  visible, onClose, usage, limits, sessionId, running, offline, compacting, onCompact, breakdown, loading,
  title, subtitle, model, reasoning, accentColor, onChangeModel, onChangeReasoning, onSearchInConversation,
}: ContextSheetProps) {
  const { theme } = useTheme();
  const { height } = useWindowDimensions();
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

  const tier: ContextTier = usage ? contextTier(usage.percent) : 'normal';
  const low = !!usage && usage.percent > 85;
  const accent = accentColor ? agentColor(accentColor, theme.dark) : null;
  const fill = low ? theme.warn : accent ?? theme.fg;
  const fillFg = low ? theme.invfg : accent ? (theme.dark ? theme.bg : theme.fg) : theme.invfg;
  const stats = usage
    ? ([
        usage.input !== null && ['入力トークン', formatTokens(usage.input)],
        usage.output !== null && ['出力トークン', formatTokens(usage.output)],
        usage.cacheHitPct !== null && ['キャッシュヒット', `${usage.cacheHitPct}%`],
        usage.costUsd !== null && ['費用', formatUsd(usage.costUsd)],
      ].filter(Boolean) as [string, string][])
    : [];
  const blocked = running ? '応答の実行中は圧縮できません' : offline ? '接続していません' : null;
  const hasModel = !!model || !!onChangeModel;
  const hasReasoning = reasoning !== undefined || !!onChangeReasoning;

  return (
    <BottomSheet visible={visible} onClose={onClose} title={title ?? '使用状況'}>
      <ScrollView style={{ maxHeight: height * 0.74 }} contentContainerStyle={{ paddingHorizontal: 4, paddingBottom: 4, gap: 16 }}
        showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {subtitle ? (
          <Text style={{ marginTop: -8, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{subtitle}</Text>
        ) : null}

        {hasModel || hasReasoning ? (
          <View style={{ borderTopWidth: 1, borderBottomWidth: 1, borderColor: theme.line }}>
            {hasModel ? (
              <SettingRow icon="brain" label="モデル" value={model ?? '—'} mono onPress={onChangeModel}
                accessibilityLabel={`モデル、${model ?? '未取得'}${onChangeModel ? '。タップでモデルを変更' : ''}`} />
            ) : null}
            {hasReasoning ? (
              <>
                {hasModel ? <View style={{ height: 1, marginHorizontal: 4, backgroundColor: theme.line }} /> : null}
                <SettingRow icon="gauge" label="思考の深さ" value={reasoning ?? '—'} onPress={onChangeReasoning}
                  accessibilityLabel={`思考の深さ、${reasoning ?? '未取得'}${onChangeReasoning ? '。タップで思考の深さを変更' : ''}`} />
              </>
            ) : null}
          </View>
        ) : null}

        <View style={{ gap: 8 }}>
          <Label>この会話の長さ</Label>
          {usage ? (
            <>
              <UsageTank usage={usage} fill={fill} fillFg={fillFg} />
              {usage.percent > 60 ? (
                <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: tier === 'critical' ? theme.warn : theme.fg2 }}>
                  {usage.percent > 85 ? 'ほぼ上限です。圧縮すると続けられます。' : '上限に近づいています。'}
                </Text>
              ) : null}
              {usage.estimated ? <Quiet>推定値です（プロバイダーが返した実測ではありません）。</Quiet> : null}
            </>
          ) : <Quiet>使用量はまだありません。</Quiet>}
        </View>

        {stats.length ? (
          <View style={{ gap: 2 }}>
            <Label>このチャットの合計</Label>
            <View style={{ borderTopWidth: 1, borderColor: theme.line }}>
              {stats.map(([label, value]) => <StatLine key={label} label={label} value={value} />)}
            </View>
          </View>
        ) : null}

        {loading || breakdown ? (
          <View style={{ gap: 8 }}>
            <Label>内訳</Label>
            {breakdown ? <BreakdownView data={breakdown} /> : (
              <View accessible accessibilityLabel="内訳を読み込んでいます" style={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Spinner size={16} />
                <Quiet>読み込んでいます…</Quiet>
              </View>
            )}
          </View>
        ) : null}

        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {onSearchInConversation ? (
              <SecondaryButton label="この会話を検索" icon="search" accessibilityLabel="この会話を検索"
                onPress={onSearchInConversation} style={{ flex: 1, height: 48, borderRadius: 24 }} />
            ) : null}
            <PrimaryButton
              label={compacting ? '圧縮しています…' : '圧縮する'}
              accessibilityLabel="会話を圧縮してコンテキストを空ける"
              busy={compacting}
              disabled={!!blocked || !sessionId}
              onPress={() => void compact()}
              style={{ flex: 1, height: 48, borderRadius: 24 }}
            />
          </View>
          <View accessibilityLiveRegion="polite">
            <Quiet>
              {compacting ? '要約しています。数分かかることがあります…'
                : result === 'ok' ? '完了しました。結果はチャットに表示しています。'
                : result === 'error' ? '圧縮できませんでした。理由はチャットに表示しています。'
                : blocked ?? '古いやり取りを要約して、コンテキストの空きを増やします。'}
            </Quiet>
          </View>
        </View>

        <View style={{ gap: 8 }}>
          <Label>プロバイダーの利用枠（残り）</Label>
          <UsageLimitsSection limits={limits} onClose={onClose} />
        </View>
      </ScrollView>
    </BottomSheet>
  );
}
