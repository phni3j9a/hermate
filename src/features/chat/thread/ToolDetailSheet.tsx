// D-ToolDetail: what one tool did — its status, the command or arguments it took, its output (copyable), and
// when it ran. Stored transcripts often keep no output; the sheet says so instead of showing an empty box.
import React, { useEffect, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { BottomSheet, Spinner, Tap } from '../../../components';
import { useTheme } from '../../../theme';
import type { ToolPart } from '../logic/thread';
import { MONO, clock, duration, toolArgs, toolCommand, toolIcon, toolTitle } from './format';
import { useCopy } from './hooks';
import { Icon } from './Icon';

const MAX_LINES = 200;

/** The arguments as indented JSON; `omit` drops what is already shown on the `$` line. */
function prettyArgs(args: unknown, omit: string[]): string {
  let v = toolArgs(args);
  if (v == null || v === '') return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && !Array.isArray(v)) {
    v = Object.fromEntries(Object.entries(v).filter(([k]) => !omit.includes(k)));
    if (!Object.keys(v as object).length) return '';
  }
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

function Label({ children }: { children: string }) {
  const { theme } = useTheme();
  return <Text accessibilityRole="header" style={{ fontSize: 13, fontWeight: '600', lineHeight: 20, color: theme.fg2 }}>{children}</Text>;
}

function Body({ tool }: { tool: ToolPart }) {
  const { theme } = useTheme();
  const { height } = useWindowDimensions();
  const { copied, copy } = useCopy();
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [tool.toolId]);
  const command = toolCommand(tool);
  const args = prettyArgs(tool.args, command ? ['command', 'cmd'] : []);
  const lines = tool.output.replace(/\n+$/, '').split('\n');
  const cut = !all && lines.length > MAX_LINES;
  const shown = cut ? lines.slice(0, MAX_LINES).join('\n') : tool.output.replace(/\n+$/, '');
  const running = tool.status === 'running';
  const status = running ? '実行中' : tool.status === 'error' ? '失敗' : '完了';
  const took = tool.startedAt !== null && tool.endedAt !== null ? duration(tool.endedAt - tool.startedAt) : null;
  const code = { fontFamily: MONO, fontSize: 12.5, lineHeight: 20, color: theme.fg } as const;
  const kv = { height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 } as const;
  return (
    <ScrollView style={{ maxHeight: height * 0.72 }} contentContainerStyle={{ paddingBottom: 4 }} showsVerticalScrollIndicator={false}>
      <View style={{ marginTop: 4, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={toolIcon(tool.name)} size={21} strokeWidth={1.9} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View accessible accessibilityLiveRegion="polite" accessibilityLabel={status}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {running ? (
              <Spinner size={14} />
            ) : tool.status === 'error' ? (
              <Icon name="circle-x" size={14} strokeWidth={2.4} color={theme.red} />
            ) : (
              <Icon name="check" size={14} strokeWidth={2.8} color={theme.green} />
            )}
            <Text style={{ fontSize: 13, lineHeight: 18, color: tool.status === 'error' ? theme.fg : theme.fg2 }}>{status}</Text>
          </View>
          {tool.name ? <Text numberOfLines={1} style={{ fontFamily: MONO, fontSize: 12, lineHeight: 18, color: theme.fg2 }}>{tool.name}</Text> : null}
        </View>
      </View>

      <View style={{ marginTop: 14, paddingHorizontal: 4 }}><Label>入力</Label></View>
      {command ? (
        <View style={{ marginTop: 6, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 14, backgroundColor: theme.codebg }}>
          <Text selectable style={{ fontFamily: MONO, fontSize: 13, lineHeight: 22, color: theme.fg }}>
            <Text style={{ color: theme.fg2 }}>{'$ '}</Text>
            {command}
          </Text>
        </View>
      ) : null}
      {args ? (
        <ScrollView nestedScrollEnabled style={{ marginTop: 6, maxHeight: 200, borderRadius: 14, backgroundColor: theme.codebg }}
          contentContainerStyle={{ paddingVertical: 12, paddingHorizontal: 14 }}>
          <Text selectable style={code}>{args}</Text>
        </ScrollView>
      ) : !command ? (
        <Text style={{ marginTop: 6, paddingHorizontal: 4, fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {tool.preview || '保存された入力はありません'}
        </Text>
      ) : null}

      <View style={{ marginTop: 10, height: 44, paddingLeft: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Label>出力</Label>
        {tool.output ? (
          <Tap accessibilityLabel={copied ? 'コピーしました' : '出力をコピー'} onPress={() => void copy(tool.output)}
            style={{ height: 44, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            {copied ? <Icon name="check" size={14} strokeWidth={2.6} color={theme.green} /> : <Icon name="copy" size={14} strokeWidth={2.2} color={theme.fg2} />}
            <Text style={{ fontSize: 13, fontWeight: '600', color: theme.fg2 }}>{copied ? 'コピーしました' : 'コピー'}</Text>
          </Tap>
        ) : null}
      </View>
      {running && tool.progress ? (
        <Text style={{ marginBottom: 6, paddingHorizontal: 4, fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{tool.progress}</Text>
      ) : null}
      {tool.output ? (
        <ScrollView nestedScrollEnabled accessibilityLabel="出力の内容" style={{ maxHeight: 224, borderRadius: 14, backgroundColor: theme.codebg }}
          contentContainerStyle={{ paddingVertical: 12, paddingHorizontal: 14 }}>
          <Text selectable style={code}>{shown}</Text>
        </ScrollView>
      ) : (
        <Text style={{ paddingHorizontal: 4, fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {running ? '実行が終わると、ここに結果が出ます' : '保存された結果はありません'}
        </Text>
      )}
      {lines.length > MAX_LINES ? (
        <View style={{ height: 44, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
            {all ? `${lines.length} 行すべてを表示` : `${lines.length} 行のうち ${MAX_LINES} 行を表示`}
          </Text>
          <Tap accessibilityState={{ expanded: all }} onPress={() => setAll(!all)} style={{ height: 44, paddingHorizontal: 4, justifyContent: 'center' }}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: theme.fg }}>{all ? '折りたたむ' : 'すべて表示'}</Text>
          </Tap>
        </View>
      ) : null}

      {tool.startedAt !== null || took ? (
        <View style={{ marginTop: 6, paddingHorizontal: 4, borderTopWidth: 1, borderTopColor: theme.line }}>
          {tool.startedAt !== null ? (
            <View style={kv}>
              <Text style={{ fontSize: 14, color: theme.fg2 }}>開始</Text>
              <Text style={{ fontSize: 14, color: theme.fg, fontVariant: ['tabular-nums'] }}>{clock(tool.startedAt)}</Text>
            </View>
          ) : null}
          {took ? (
            <View style={[kv, tool.startedAt !== null ? { marginTop: -8 } : null]}>
              <Text style={{ fontSize: 14, color: theme.fg2 }}>かかった時間</Text>
              <Text style={{ fontSize: 14, color: theme.fg, fontVariant: ['tabular-nums'] }}>{took}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

/** `tool` is the live part (it keeps updating while it runs); null closes the sheet. */
export function ToolDetailSheet({ tool, onClose }: { tool: ToolPart | null; onClose: () => void }) {
  // keep the last tool on screen while the sheet slides away
  const [kept, setKept] = useState<ToolPart | null>(tool);
  useEffect(() => {
    if (tool) setKept(tool);
  }, [tool]);
  const shown = tool ?? kept;
  return (
    <BottomSheet visible={!!tool} onClose={onClose} title={shown ? toolTitle(shown.name, shown.status === 'running') : ''}>
      {shown ? <Body tool={shown} /> : null}
    </BottomSheet>
  );
}
