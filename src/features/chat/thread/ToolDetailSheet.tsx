// D-ToolDetail: what one tool did — its status, start and duration first, then the command or arguments it took
// and its output (copyable). Stored transcripts often keep no output; the sheet says so instead of showing an empty box.
import React, { useEffect, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { BottomSheet, CopyButton, Spinner, Tap } from '../../../components';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../../theme';
import type { ToolPart } from '../logic/thread';
import { argumentRows, clock, duration, terminalExitCode, toolCommand, toolIcon, toolOutputText, toolTitle } from './format';
import Animated, { LinearTransition } from 'react-native-reanimated';
import { Icon } from './Icon';

const MAX_LINES = 11;
const resize = LinearTransition.springify().damping(22);

function Label({ children }: { children: string }) {
  const { theme } = useTheme();
  return <Text accessibilityRole="header" style={{ fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 }}>{children}</Text>;
}

function Body({ tool }: { tool: ToolPart }) {
  const { theme } = useTheme();
  const { height } = useWindowDimensions();
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [tool.toolId]);
  const command = toolCommand(tool);
  const args = argumentRows(tool.args);
  const output = toolOutputText(tool.name, tool.output);
  const trimmed = output.replace(/\n+$/, '');
  const lines = trimmed.split('\n');
  const cut = !all && lines.length > MAX_LINES;
  const shown = cut ? lines.slice(0, MAX_LINES).join('\n') : trimmed;
  const running = tool.status === 'running';
  const exit = tool.exitCode ?? (tool.name === 'terminal' ? terminalExitCode(tool.output) : null);
  const failed = tool.status === 'error' || !!exit;
  const status = running ? '実行中' : exit ? `失敗 · 終了コード ${exit}` : failed ? '失敗' : '完了';
  const took = tool.startedAt !== null && tool.endedAt !== null ? duration(tool.endedAt - tool.startedAt) : null;
  const code = { ...fontStyle('400', true), fontSize: 12.5, lineHeight: 20, color: theme.fg } as const;
  const kv = { minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 } as const;
  return (
    <>
      {/* Occupy BottomSheet’s empty title slot without intercepting its drag or close target. */}
      <View pointerEvents="none" style={{ height: 44, marginTop: -44, marginRight: 44, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={toolIcon(tool.name)} size={21} strokeWidth={1.9} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text accessibilityRole="header" numberOfLines={1} style={{ fontSize: 17, lineHeight: 24, ...fontStyle('600'), color: theme.fg }}>{toolTitle(tool.name, running)}</Text>
          <Text numberOfLines={1} style={{ ...fontStyle('400', true), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>{tool.name}</Text>
        </View>
      </View>

      <ScrollView style={{ maxHeight: height * 0.72 }} contentContainerStyle={{ paddingBottom: 4 }} showsVerticalScrollIndicator={false}>
        <View style={{ marginTop: 12, paddingHorizontal: 4 }}>
          <View style={kv}>
            <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>状態</Text>
            <View accessible accessibilityLiveRegion="polite" accessibilityLabel={status}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
              {running ? (
                <Spinner size={14} />
              ) : failed ? (
                <Icon name="circle-x" size={14} strokeWidth={2.4} color={theme.red} />
              ) : (
                <Icon name="check" size={14} strokeWidth={2.8} color={theme.green} />
              )}
              <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: failed ? theme.fg : theme.fg2 }}>{status}</Text>
            </View>
          </View>
          {tool.startedAt !== null ? (
            <View style={[kv, { borderTopWidth: 1, borderTopColor: theme.line }]}>
              <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>開始</Text>
              <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg, ...TABULAR_NUMS }}>{clock(tool.startedAt)}</Text>
            </View>
          ) : null}
          {took ? (
            <View style={[kv, tool.startedAt !== null ? { borderTopWidth: 1, borderTopColor: theme.line } : null]}>
              <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>所要時間</Text>
              <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg, ...TABULAR_NUMS }}>{took}</Text>
            </View>
          ) : null}
        </View>

        <View style={{ marginTop: 14, paddingHorizontal: 4 }}><Label>入力</Label></View>
        {command ? (
          <View style={{ marginTop: 6, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 14, backgroundColor: theme.codebg }}>
            <Text selectable style={{ ...fontStyle('400', true), fontSize: 13, lineHeight: 22, color: theme.fg }}>
              <Text style={{ color: theme.fg2 }}>{'$ '}</Text>
              {command}
            </Text>
          </View>
        ) : null}
        {args.length ? (
          <View style={{ marginTop: 6, paddingHorizontal: 14, borderRadius: 16, backgroundColor: theme.fill2 }}>
            {args.map(({ key, label, value }, i) => (
              <View key={key} style={{ ...kv, paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderColor: theme.line }}>
                <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
                <Text selectable style={[code, { flexShrink: 1 }]}>{value}</Text>
              </View>
            ))}
          </View>
        ) : !command ? (
          <Text style={{ marginTop: 6, paddingHorizontal: 4, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
            {tool.preview || '保存された入力はありません'}
          </Text>
        ) : null}

        <View style={{ marginTop: 10, height: 44, paddingLeft: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Label>出力</Label>
          {output ? (
            <CopyButton value={output} onCard accessibilityLabel="出力をコピー" />
          ) : null}
        </View>
        {running && tool.progress ? (
          <Text style={{ marginBottom: 6, paddingHorizontal: 4, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{tool.progress}</Text>
        ) : null}
        {output ? (
          <Animated.View layout={resize} accessibilityLabel="出力の内容" style={{ borderRadius: 14, backgroundColor: theme.codebg, paddingVertical: 12, paddingHorizontal: 14, overflow: 'hidden' }}>
            <Text selectable style={code}>{shown}</Text>
          </Animated.View>
        ) : (
          <Text style={{ paddingHorizontal: 4, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
            {running ? '実行が終わると、ここに結果が出ます' : '保存された結果はありません'}
          </Text>
        )}
        {lines.length > MAX_LINES ? (
          <View style={{ height: 44, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
              {all ? `${lines.length} 行すべてを表示` : `${lines.length} 行のうち ${MAX_LINES} 行を表示`}
            </Text>
            <Tap accessibilityState={{ expanded: all }} onPress={() => setAll(!all)} style={{ height: 44, paddingHorizontal: 4, justifyContent: 'center' }}>
              <Text style={{ fontSize: 13, lineHeight: 20, ...fontStyle('600'), color: theme.fg }}>{all ? '折りたたむ' : 'すべて表示'}</Text>
            </Tap>
          </View>
        ) : null}

      </ScrollView>
    </>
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
    <BottomSheet visible={!!tool} onClose={onClose} title="">
      {shown ? <Body tool={shown} /> : null}
    </BottomSheet>
  );
}
