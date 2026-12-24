// The conversation rows shared with Agent Chat: the unsent bubble's error line and a slash command's own
// outlined block (the typed line and what it answered).
import React, { memo, useState } from 'react';
import { Text, View } from 'react-native';
import { Spinner, Tap } from '../../../components';
import { fontStyle, useTheme } from '../../../theme';
import type { CommandItem } from '../logic/thread';
import { Icon } from './Icon';
import { Markdown } from './Markdown';

/** D-ChatError's line under an unsent bubble (agent chat): an uncertain one is retried as the same submission (same
 *  id, text and attachments), a failed one as a new one. */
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
    <View style={{ borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elevSoft,
      paddingLeft: 14, paddingBottom: long ? 0 : 14, paddingRight: pending ? 0 : 2 }}>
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
              <Markdown text={keepLines(item.text)} base={OUTPUT} onSurface />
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
