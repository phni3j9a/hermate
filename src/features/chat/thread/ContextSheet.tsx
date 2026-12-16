// The context sheet (#57), from the header's context ring: how full the window is (used / max, an estimate or the
// provider's count), the session's token counters, what fills it (session.context_breakdown, fetched each time it
// opens) and /compact. The breakdown is optional: an older gateway or a failed read leaves the rest usable.
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { BottomSheet, PrimaryButton, Spinner } from '../../../components';
import { useHermesClient } from '../../../hermes/client-context';
import { TABULAR_NUMS, fontStyle, mix, useTheme, type Theme } from '../../../theme';
import { UsageLimitsSection, type UsageLimitsData } from '../../rate-limits/UsageLimitsSection';
import { contextBreakdown } from '../logic/api';
import {
  contextTier, formatTokens, formatUsd, parseBreakdown, percentLabel, type ContextBreakdown, type ContextUsage,
} from '../logic/context';
import { tierColor } from './ContextIndicator';

type Breakdown =
  | { kind: 'loading' }
  | { kind: 'ok'; data: ContextBreakdown }
  | { kind: 'empty' }
  | { kind: 'error'; unsupported: boolean };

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
// JSON-RPC method not found: a gateway older than session.context_breakdown
const unsupported = (e: unknown) => (e as { code?: unknown } | null)?.code === -32601 || /method not found|unknown method/i.test(String(e));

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

function Bar({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={{ height: 10, borderRadius: 5, overflow: 'hidden', backgroundColor: theme.fill2, flexDirection: 'row' }}>
      {children}
    </View>
  );
}

function BreakdownView({ data }: { data: ContextBreakdown }) {
  const { theme } = useTheme();
  const shown = data.categories.filter((c) => c.tokens > 0);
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
      <View>
        {data.categories.map((c) => (
          <View key={c.id} accessible accessibilityLabel={`${c.label} ${formatTokens(c.tokens)} トークン、${c.percent}%`}
            style={{ minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: categoryColor(theme, c.id) }} />
            <Text numberOfLines={1} style={{ flex: 1, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg }}>{c.label}</Text>
            <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 14, lineHeight: 20, color: theme.fg }}>{formatTokens(c.tokens)}</Text>
            <Text style={{ width: 52, textAlign: 'right', ...fontStyle(), ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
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
  /** useChatThread.compact: true when it compacted (or found nothing to do). */
  onCompact: () => Promise<boolean>;
  /** The session's profile (a Bot Chat's Bot); the normal chat's by default. */
  profile?: string;
}

export function ContextSheet({ visible, onClose, usage, limits, sessionId, running, offline, compacting, onCompact, profile }: ContextSheetProps) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const { height } = useWindowDimensions();
  const [breakdown, setBreakdown] = useState<Breakdown>({ kind: 'loading' });
  const [result, setResult] = useState<'ok' | 'error' | null>(null);
  // the read a newer one replaced (or the sheet closed on) is dropped
  const token = useRef(0);
  const max = usage?.max ?? 0;
  // read after a compaction, which may outlast this render
  const open = useRef({ visible, sessionId });
  open.current = { visible, sessionId };
  const load = (id: string) => {
    const mine = ++token.current;
    setBreakdown({ kind: 'loading' });
    contextBreakdown(client, id, profile).then(
      (r) => {
        if (mine !== token.current) return;
        const data = parseBreakdown(r, max);
        setBreakdown(data ? { kind: 'ok', data } : { kind: 'empty' });
      },
      (e: unknown) => {
        if (mine === token.current) setBreakdown({ kind: 'error', unsupported: unsupported(e) });
      },
    );
  };
  useEffect(() => {
    if (!visible) {
      token.current++;
      return;
    }
    setResult(null);
    if (sessionId) load(sessionId);
    else setBreakdown({ kind: 'empty' });
    // a fresh read per opening (and per session), not per render
  }, [visible, sessionId]);
  // a compaction (this button or a typed /compact) that ends while open changed what fills the window
  const wasCompacting = useRef(compacting);
  useEffect(() => {
    if (wasCompacting.current && !compacting && open.current.visible && open.current.sessionId) load(open.current.sessionId);
    wasCompacting.current = compacting;
  }, [compacting]);

  const compact = async () => {
    if (compacting || running || offline || !sessionId) return;
    setResult(null);
    const ok = await onCompact();
    if (open.current.visible) setResult(ok ? 'ok' : 'error');
  };

  const tier = usage ? contextTier(usage.percent) : 'normal';
  const color = tierColor(theme, tier);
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
    <BottomSheet visible={visible} onClose={onClose} title="使用状況">
      <ScrollView style={{ maxHeight: height * 0.72 }} contentContainerStyle={{ paddingHorizontal: 4, paddingBottom: 4, gap: 18 }}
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
              <Bar>
                <View style={{ width: `${usage.percent}%`, borderRadius: 5, backgroundColor: color }} />
              </Bar>
            </View>
            {usage.estimated ? <Quiet>推定値です（プロバイダーが返した実測ではありません）。</Quiet> : null}
            {tier !== 'normal' ? (
              <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg }}>
                {tier === 'critical' ? 'まもなく上限です。' : '上限に近づいています。'}圧縮すると古いやり取りを要約して空きを作れます。
              </Text>
            ) : null}
          </View>
        ) : (
          <Quiet>使用量はまだありません。次の応答のあとに表示されます。</Quiet>
        )}

        {stats.length ? (
          <View style={{ gap: 8 }}>
            <Label>このチャットの合計</Label>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {stats.map(([label, value]) => <Stat key={label} label={label} value={value} />)}
            </View>
          </View>
        ) : null}

        <View style={{ gap: 8 }}>
          <Label>内訳</Label>
          {breakdown.kind === 'loading' ? (
            <View accessible accessibilityLabel="内訳を読み込んでいます" style={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Spinner size={16} />
              <Quiet>読み込んでいます…</Quiet>
            </View>
          ) : breakdown.kind === 'ok' ? (
            <BreakdownView data={breakdown.data} />
          ) : breakdown.kind === 'error' ? (
            <Quiet>{breakdown.unsupported ? 'このサーバーは内訳の表示に対応していません。' : '内訳を読み込めませんでした。'}</Quiet>
          ) : (
            <Quiet>まだ内訳はありません。最初の応答のあとに表示されます。</Quiet>
          )}
        </View>

        <View style={{ gap: 8 }}>
          <PrimaryButton label="会話を圧縮（/compact）" accessibilityLabel="会話を圧縮してコンテキストを空ける"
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
    </BottomSheet>
  );
}
