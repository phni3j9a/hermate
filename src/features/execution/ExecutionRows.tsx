import React, { useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { AppIcon, PressableRow, Spinner, StatusDot, Tap, type StatusTone } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { formatElapsed, isSubagentRunning } from './logic';
import type { AutomationRow, ProcessView, SectionState, SubagentView } from './types';

export function Note({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  return <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{children}</Text>;
}

export function Heading({ title, children }: { title: string; children?: React.ReactNode }) {
  const { theme } = useTheme();
  return <View style={{ minHeight: 36, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, paddingHorizontal: 4 }}>
    <Text accessibilityRole="header" style={{ flexShrink: 1, ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{title}</Text>
    {children}
  </View>;
}

export function SectionNotice({ section, retry, label }: {
  section: Pick<SectionState<unknown>, 'status' | 'error'>; retry: () => void; label: string;
}) {
  const { theme } = useTheme();
  if (section.status === 'ready') return null;
  if (section.status === 'unavailable') return <Note>このサーバーでは未対応</Note>;
  if (section.status === 'error') return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
    <View style={{ flex: 1 }}><Note>{section.error ?? '読み込めませんでした'}</Note></View>
    <Tap accessibilityLabel={`${label}の読み込みを再試行`} onPress={retry}
      style={{ minHeight: 44, minWidth: 44, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <AppIcon name="refresh-cw" size={15} />
      <Text style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: theme.fg }}>再試行</Text>
    </Tap>
  </View>;
  return <View accessible accessibilityLabel={`${label}を読み込んでいます`} accessibilityState={{ busy: true }}
    style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
    <Spinner size={16} /><Note>読み込んでいます…</Note>
  </View>;
}

export function StopButton({ label = '停止', target, pending, disabled, onPress }: {
  label?: string; target: string; pending: boolean; disabled: boolean; onPress: () => void;
}) {
  const { theme } = useTheme();
  return <Tap accessibilityLabel={`${target}を${label}`} accessibilityState={{ busy: pending, disabled }} disabled={disabled}
    onPress={onPress} style={{ marginLeft: 'auto', minHeight: 44, justifyContent: 'center', opacity: disabled && !pending ? 0.5 : 1 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 18, backgroundColor: theme.red_t, paddingHorizontal: 12, paddingVertical: 6 }}>
      {pending ? <Spinner size={14} /> : <AppIcon name="square" color={theme.red} size={14} strokeWidth={2.5} />}
      <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg }}>{label}</Text>
    </View>
  </Tap>;
}

/** Follow new output until the reader scrolls back to an earlier line. */
export function OutputLog({ text, live = false }: { text: string; live?: boolean }) {
  const { theme } = useTheme();
  const { height, fontScale } = useWindowDimensions();
  // Reserve up to nine log lines so a live update doesn't move the buttons under a finger.
  const viewport = Math.min(height * 0.32, 9 * 20 * fontScale + 24);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const follow = useRef(true);
  const toEnd = () => { if (follow.current) scroll.current?.scrollToEnd({ animated: false }); };
  return <ScrollView ref={scroll} nestedScrollEnabled onContentSizeChange={toEnd} onLayout={toEnd}
    onScroll={({ nativeEvent: e }) => { follow.current = e.contentOffset.y + e.layoutMeasurement.height >= e.contentSize.height - 24; }}
    style={{ maxHeight: viewport, minHeight: live ? viewport : undefined, borderRadius: 14, backgroundColor: theme.codebg }}
    contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 12 }}>
    <Text selectable style={{ ...fontStyle('400', true), fontSize: 13, lineHeight: 20, color: theme.fg }}>{text.trimEnd()}</Text>
  </ScrollView>;
}

function Status({ label, tone, detail }: { label: string; tone: StatusTone; detail?: string | null }) {
  const { theme } = useTheme();
  return <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 10 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <StatusDot tone={tone} />
      <Text style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 20, color: theme.fg }}>{label}</Text>
    </View>
    {detail ? <Note>{detail}</Note> : null}
  </View>;
}

export function SubagentSummary({ agent, onPress, action }: { agent: SubagentView; onPress?: () => void; action?: React.ReactNode }) {
  const { theme } = useTheme();
  const { status, statusLabel, toolCount, lastTool } = agent;
  const goal = agent.goal || agent.id;
  const tone = status === 'running' ? 'busy' : status === 'queued' ? 'attention' : status === 'completed' ? 'ok'
    : ['error', 'failed', 'timeout'].includes(status) ? 'error' : 'idle';
  const elapsed = isSubagentRunning(status) || agent.endedAt ? formatElapsed(agent.startedAt, Date.now(), agent.endedAt) : '';
  const detail = [elapsed, agent.model].filter(Boolean).join(' · ');
  const tools = [toolCount === null ? null : `ツール ${toolCount}回`, lastTool].filter(Boolean).join(' · ');
  const summary = <View style={{ flexShrink: 1, gap: 3 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Status label={statusLabel} tone={tone} detail={detail} />
      {action}
    </View>
    <Text selectable={!onPress} numberOfLines={onPress ? 2 : undefined}
      style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{goal}</Text>
    {tools ? <Note>{tools}</Note> : null}
    {agent.error && !onPress ? <Note>{agent.error}</Note> : null}
  </View>;
  if (!onPress) return summary;
  return <PressableRow accessibilityLabel={[goal, statusLabel, detail, tools].filter(Boolean).join('、')}
    accessibilityHint="サブエージェントの詳細を開きます" onPress={onPress}
    style={{ minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12, gap: 8 }}>
    {summary}
    <AppIcon name="chevron-right" size={17} color={theme.fg2} />
  </PressableRow>;
}

export function ProcessRow({ process, pending, disabled, onStop }: {
  process: ProcessView; pending: boolean; disabled: boolean; onStop: () => void;
}) {
  const { theme } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const { command, statusLabel, running, exitCode, outputTail } = process;
  const elapsed = running || process.exitedAt ? formatElapsed(process.startedAt, Date.now(), process.exitedAt) : '';
  const detail = [elapsed, exitCode !== null && `終了コード ${exitCode}`].filter(Boolean).join(' · ');
  const line = <View style={{ flex: 1, gap: 4 }}>
    <Status label={statusLabel} tone={running ? 'busy' : exitCode ? 'error' : 'idle'} detail={detail} />
    <Text numberOfLines={expanded ? undefined : 2} style={{ ...fontStyle('400', true), fontSize: 13, lineHeight: 20, color: theme.fg }}>{command}</Text>
  </View>;
  return <View style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 8 }}>
    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
      {outputTail ? <PressableRow accessibilityLabel={[command, statusLabel, detail].filter(Boolean).join('、')}
        accessibilityHint={expanded ? '出力を閉じます' : '出力の末尾を表示します'} accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)}
        style={{ flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', minHeight: 44, paddingVertical: 4 }}>
        {line}
        <View style={{ transform: [{ rotate: expanded ? '180deg' : '0deg' }] }}><AppIcon name="chevron-down" size={16} color={theme.fg2} /></View>
      </PressableRow> : line}
      {running && <StopButton target={command} pending={pending} disabled={disabled} onPress={onStop} />}
    </View>
    {expanded && outputTail ? <OutputLog text={outputTail} /> : null}
  </View>;
}

export function AutomationItem({ row }: { row: AutomationRow }) {
  const { theme } = useTheme();
  return <View style={{ padding: 12, gap: 4 }}>
    <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{row.kindLabel} · {row.statusLabel}</Text>
    {row.title !== row.kindLabel && <Text style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{row.title}</Text>}
    {row.text ? <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg }}>{row.text}</Text> : null}
    {row.detail ? <Note>{row.detail}</Note> : null}
  </View>;
}
