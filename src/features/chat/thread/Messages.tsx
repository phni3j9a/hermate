// The rows of a conversation: the person's bubble ([[mine]], with D-ChatError's unsent line), a reply turn
// ([[turn]]: text, thinking, tools, notes, then copy / regenerate), a quiet system line, and a slash command's
// own outlined block (the typed line and what it answered).
import React, { memo, useRef, useState } from 'react';
import { Animated, Easing, Text, View } from 'react-native';
import Motion, { useAnimatedStyle, useDerivedValue, withSpring } from 'react-native-reanimated';
import { SPRING_SNAPPY, PillButton, SecondaryButton, Spinner, Tap, useReducedMotion } from '../../../components';
import { fontStyle, useTheme } from '../../../theme';
import type { CommandItem } from '../logic/thread';
import { MessageAttachments } from './Attachments';
import { errorDetail, turnErrorBody } from './format';
import { useCopy, useDelayed } from './hooks';
import { Icon } from './Icon';
import { Markdown } from './Markdown';
import { AssistantText } from '../../artifacts/Artifacts';
import type { Row, UserItem } from './rows';
import { NoteLine, Pulse, ThinkingBlock, ToolRow } from './TurnParts';

type TurnRow = Extract<Row, { kind: 'turn' }>;

/** D-ChatError's line under an unsent bubble (the normal chat and Bot Chat): an uncertain one is retried as the same
 *  submission (same id, text and attachments), a failed one as a new one. */
export function SendProblem({ uncertain, canRetry, onRetry, onDelete }: {
  uncertain: boolean; canRetry: boolean; onRetry: () => void; onDelete?: () => void;
}) {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="alert" style={{ height: 44, marginBottom: -10, flexDirection: 'row', alignItems: 'center' }}>
      <Icon name="circle-alert" size={15} strokeWidth={2.2} color={uncertain ? theme.yellow : theme.red} />
      <Text style={{ marginLeft: 6, marginRight: 4, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg }}>
        {uncertain ? '送信できたか確認できません' : '送信できませんでした'}
      </Text>
      <Tap
        accessibilityLabel="再送信"
        accessibilityHint={uncertain ? '同じ送信としてやり直すため、二重には届きません' : undefined}
        accessibilityState={{ disabled: !canRetry }}
        disabled={!canRetry}
        onPress={onRetry}
        style={{ height: 44, minWidth: 44, paddingHorizontal: 9, justifyContent: 'center', opacity: canRetry ? 1 : 0.5 }}
      >
        <Text style={{ fontSize: 13, lineHeight: 20, ...fontStyle('600'), color: theme.fg, textDecorationLine: 'underline' }}>再送信</Text>
      </Tap>
      {onDelete ? (
        <Tap accessibilityLabel="削除" onPress={onDelete} style={{ minWidth: 44, height: 44, justifyContent: 'center', alignItems: 'center' }}>
          <Text style={{ fontSize: 13, lineHeight: 20, ...fontStyle('600'), color: theme.fg2 }}>削除</Text>
        </Tap>
      ) : null}
    </View>
  );
}

export const UserBubble = memo(function UserBubble({ item, canRetry, onRetry, onDelete, onLongPress }: {
  item: UserItem;
  onLongPress?: (item: UserItem) => void;
  canRetry: boolean;
  onRetry: (id: string) => void;
  /** Drops a failed local message (削除 beside 再送信). */
  onDelete?: (id: string) => void;
}) {
  const { theme } = useTheme();
  const sending = item.status === 'sending';
  const slow = useDelayed(sending, 700);
  const uncertain = item.status === 'uncertain';
  const problem = item.status === 'failed' || uncertain;
  const longPress = onLongPress ? () => onLongPress(item) : undefined;
  const content = (
    <>
      {item.attachments?.length ? (
        <View style={{ marginBottom: item.text.trim() ? 6 : 0, opacity: sending ? 0.7 : 1 }}>
          <MessageAttachments items={item.attachments} at={item.at} onLongPress={longPress} />
        </View>
      ) : null}
      {item.text.trim() ? (
        <View style={{ paddingVertical: 10, paddingHorizontal: 16, borderRadius: 22, backgroundColor: theme.fill, opacity: sending ? 0.7 : 1 }}>
          <Text selectable={!onLongPress} style={{ ...fontStyle(), fontSize: 16, lineHeight: 26, color: theme.fg }}>{item.text}</Text>
        </View>
      ) : null}
    </>
  );
  return (
    <View style={{ alignSelf: 'flex-end', maxWidth: '85%', alignItems: 'flex-end' }}>
      {onLongPress ? (
        <Tap accessibilityHint="長押しで発言の操作を開く" onLongPress={longPress} style={{ alignItems: 'flex-end' }}>
          {content}
        </Tap>
      ) : content}
      {slow ? (
        <View accessible accessibilityLiveRegion="polite" accessibilityLabel="送信しています"
          style={{ height: 44, marginBottom: -10, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Spinner size={13} />
          <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>送信しています…</Text>
        </View>
      ) : null}
      {problem ? (
        <SendProblem uncertain={uncertain} canRetry={canRetry} onRetry={() => onRetry(item.id)}
          onDelete={item.status === 'failed' && item.submissionId && onDelete ? () => onDelete(item.id) : undefined} />
      ) : null}
    </View>
  );
});

function TurnActions({ text, canRegen, onRegenerate }: { text: string; canRegen: boolean; onRegenerate: () => void }) {
  const { theme } = useTheme();
  const { copied, copy } = useCopy();
  const done = useDerivedValue(() => withSpring(copied ? 1 : 0, SPRING_SNAPPY));
  const leave = useAnimatedStyle(() => ({ opacity: 1 - done.value, transform: [{ scale: 1 - 0.5 * done.value }] }));
  const enter = useAnimatedStyle(() => ({ opacity: done.value, transform: [{ scale: 0.5 + 0.5 * done.value }] }));
  const reduced = useReducedMotion();
  const turn = useRef(new Animated.Value(0)).current;
  const regen = () => {
    if (!reduced) {
      turn.setValue(0);
      Animated.timing(turn, { toValue: 1, duration: 800, easing: Easing.out(Easing.ease), useNativeDriver: true }).start();
    }
    onRegenerate();
  };
  const hit = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;
  return (
    <View style={{ flexDirection: 'row', marginTop: -6, marginBottom: -8, marginLeft: -13 }}>
      <Tap accessibilityLabel={copied ? 'コピーしました' : 'コピー'} onPress={() => void copy(text)} style={hit}>
        <Motion.View style={leave}><Icon name="copy" size={18} strokeWidth={2} color={theme.fg2} /></Motion.View>
        <Motion.View style={[{ position: 'absolute' }, enter]}><Icon name="check" size={18} strokeWidth={2.6} color={theme.green} /></Motion.View>
      </Tap>
      {canRegen ? (
        <Tap accessibilityLabel="もう一度生成" onPress={regen} style={hit}>
          <Animated.View style={{ transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}>
            <Icon name="rotate-cw" size={18} strokeWidth={2} color={theme.fg2} />
          </Animated.View>
        </Tap>
      ) : null}
    </View>
  );
}

function TurnError({ errorText, actionable, canRetry, onRetry, onChangeModel }: {
  errorText?: string;
  actionable: boolean;
  canRetry: boolean;
  onRetry: () => void;
  onChangeModel: () => void;
}) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const detail = errorDetail(errorText);
  return (
    <View accessibilityRole="alert" style={{ borderRadius: 24, backgroundColor: theme.surface, boxShadow: theme.elev, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <View style={{ width: 36, height: 36, marginTop: 3, borderRadius: 18, backgroundColor: theme.red_t, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="circle-alert" size={18} strokeWidth={2.3} color={theme.red} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text accessibilityRole="header" style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>応答を作れませんでした</Text>
          <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{turnErrorBody(errorText)}</Text>
        </View>
      </View>
      {open && detail ? (
        <View style={{ paddingVertical: 10, paddingHorizontal: 14, borderRadius: 14, backgroundColor: theme.codebg }}>
          <Text selectable style={{ ...fontStyle('400', true), fontSize: 12.5, lineHeight: 20, color: theme.fg2 }}>{detail}</Text>
        </View>
      ) : null}
      {actionable ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <SecondaryButton label="モデルを変更" onPress={onChangeModel} />
          {canRetry ? (
            <Tap onPress={onRetry} accessibilityLabel="もう一度試す"
              style={{ flex: 1.3, height: 48, borderRadius: 24, backgroundColor: theme.inv, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <Icon name="rotate-cw" size={16} strokeWidth={2.4} color={theme.invfg} />
              <Text style={{ fontSize: 15, lineHeight: 20, ...fontStyle('600'), color: theme.invfg }}>もう一度試す</Text>
            </Tap>
          ) : null}
        </View>
      ) : null}
      {detail ? (
        <Tap accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}
          style={{ alignSelf: 'center', height: 44, marginTop: -10, marginBottom: -12, paddingHorizontal: 10, justifyContent: 'center' }}>
          <Text style={{ fontSize: 13, lineHeight: 20, ...fontStyle('600'), color: theme.fg2 }}>{open ? '詳細を閉じる' : 'エラーの詳細'}</Text>
        </Tap>
      ) : null}
    </View>
  );
}

function Stopped({ canRegen, onRegenerate }: { canRegen: boolean; onRegenerate: () => void }) {
  const { theme } = useTheme();
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon name="square" size={12} strokeWidth={2.6} color={theme.fg2} />
        <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>生成を停止しました</Text>
      </View>
      {canRegen ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <PillButton label="やり直す" onPress={onRegenerate} leading={<Icon name="rotate-cw" size={14} strokeWidth={2.4} />} />
        </View>
      ) : null}
    </>
  );
}

export interface TurnProps {
  row: TurnRow;
  profile: string;
  sessionId: string | null;
  /** The breathing dot: this reply is still coming and nothing else shows progress. */
  pulse: boolean;
  /** Connected and idle: regenerate / retry may run (they only ever act on the last turn). */
  canAct: boolean;
  /** The last prompt can be sent again (false when its attachments exist only on the server). */
  canRegen?: boolean;
  onOpenTool: (key: string) => void;
  onRegenerate: () => void;
  onChangeModel: () => void;
}

function sameTurn(a: TurnProps, b: TurnProps): boolean {
  const x = a.row, y = b.row;
  return a.profile === b.profile && a.sessionId === b.sessionId
    && a.pulse === b.pulse && a.canAct === b.canAct && a.canRegen === b.canRegen && a.onOpenTool === b.onOpenTool && a.onRegenerate === b.onRegenerate
    && a.onChangeModel === b.onChangeModel && x.key === y.key && x.status === y.status && x.errorText === y.errorText
    && x.last === y.last && x.copyText === y.copyText && x.parts.length === y.parts.length
    && x.parts.every((p, i) => p.key === y.parts[i].key && p.part === y.parts[i].part);
}

export const Turn = memo(function Turn({ row, profile, sessionId, pulse, canAct, canRegen = true, onOpenTool, onRegenerate, onChangeModel }: TurnProps) {
  const live = row.status === 'streaming';
  const lastAct = canAct && row.last;
  const regen = lastAct && canRegen;
  return (
    <View style={{ gap: 8 }}>
      {row.parts.map(({ key, part }) => {
        switch (part.type) {
          case 'text':
            return part.text.trim() ? <AssistantText key={key} text={part.text} complete={!live} profile={profile} sessionId={sessionId} /> : null;
          case 'thinking':
            return <ThinkingBlock key={key} text={part.text} done={part.done || !live} />;
          case 'tool':
            return <ToolRow key={key} tool={part} onOpen={() => onOpenTool(key)} />;
          case 'note':
            return <NoteLine key={key} note={part} />;
        }
      })}
      {pulse ? <Pulse /> : null}
      {row.status === 'interrupted' ? <Stopped canRegen={regen} onRegenerate={onRegenerate} /> : null}
      {row.status === 'error' ? (
        <TurnError errorText={row.errorText} actionable={lastAct} canRetry={regen} onRetry={onRegenerate} onChangeModel={onChangeModel} />
      ) : null}
      {row.status === 'complete' && row.copyText ? (
        <TurnActions text={row.copyText} canRegen={regen} onRegenerate={onRegenerate} />
      ) : null}
    </View>
  );
}, sameTurn);

export function SystemLine({ row }: { row: Extract<Row, { kind: 'system' }> }) {
  return <NoteLine note={row.note} />;
}

const OUTPUT = { fontSize: 14, lineHeight: 22 };
const FOLD = 260;

/** Command output is often plain terminal text: its single line breaks are kept (as Markdown hard breaks), except
 *  inside fenced code. */
function keepLines(text: string): string {
  let code = false;
  return text.split('\n').map((l) => {
    if (/^\s{0,3}(`{3,}|~{3,})/.test(l)) code = !code;
    return code || !l.trim() ? l : l + '  ';
  }).join('\n');
}

export const CommandRow = memo(function CommandRow({ item, onDismiss }: { item: CommandItem; onDismiss(id: string): void }) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(0);
  const pending = item.tone === 'pending';
  const long = !pending && full > FOLD + 1;
  return (
    <View style={{ borderRadius: 18, borderWidth: 1, borderColor: theme.line, paddingLeft: 14, paddingBottom: long ? 0 : 14 }}>
      <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: pending ? 14 : 0 }}>
        <Icon name="terminal" size={15} strokeWidth={2.2} color={theme.fg2} />
        <Text numberOfLines={1} accessibilityLabel={`コマンド ${item.command}`}
          style={{ flex: 1, ...fontStyle('400', true), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{item.command}</Text>
        {pending ? null : (
          <Tap accessibilityLabel="この結果を閉じる" onPress={() => onDismiss(item.id)}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="x" size={16} strokeWidth={2.2} color={theme.fg2} />
          </Tap>
        )}
      </View>
      {pending ? (
        <View accessible accessibilityLiveRegion="polite" accessibilityLabel={item.text}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 14 }}>
          <Spinner size={14} />
          <Text style={{ flexShrink: 1, ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{item.text}</Text>
        </View>
      ) : (
        // closed, the output stops at FOLD; the inner view keeps its full height, which says whether it overflows
        <View style={{ maxHeight: open ? undefined : FOLD, overflow: 'hidden', paddingRight: 14 }}>
          <View onLayout={(e) => setFull(e.nativeEvent.layout.height)}>
            {item.tone === 'error' ? (
              <View accessibilityRole="alert" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                <View style={{ height: 22, justifyContent: 'center' }}>
                  <Icon name="circle-alert" size={15} strokeWidth={2.2} color={theme.red} />
                </View>
                <Text selectable style={{ flex: 1, ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg }}>{item.text}</Text>
              </View>
            ) : (
              <Markdown text={keepLines(item.text)} base={OUTPUT} />
            )}
          </View>
          {long && !open ? (
            <View pointerEvents="none"
              style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 44, backgroundImage: `linear-gradient(${theme.bg0}, ${theme.bg})` }} />
          ) : null}
        </View>
      )}
      {long ? (
        <Tap accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}
          style={{ alignSelf: 'flex-start', height: 44, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Text style={{ fontSize: 13, lineHeight: 20, ...fontStyle('600'), color: theme.fg2 }}>{open ? '閉じる' : 'すべて表示'}</Text>
          <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
            <Icon name="chevron-down" size={14} strokeWidth={2.4} color={theme.fg2} />
          </View>
        </Tap>
      ) : null}
    </View>
  );
});
