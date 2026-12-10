// The quiet rows inside a turn: a tool row ([[toolrow]]), the collapsible thinking (D-ChatRich), an answer note
// (D-Chat 質問に回答 / 実行を拒否しました), and the streaming pulse (D-ChatError).
import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import Animated, { cancelAnimation, Easing, FadeIn, FadeOut, LinearTransition, useAnimatedStyle, useSharedValue, withRepeat, withSpring, withTiming } from 'react-native-reanimated';
import { SPRING_SNAPPY, Spinner, Tap, useReducedMotion } from '../../../components';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../../theme';
import type { ToolPart } from '../logic/thread';
import { toolPreview, toolTitle } from './format';
import { Icon } from './Icon';
import type { NotePart } from './rows';

const resize = LinearTransition.springify().damping(22);

export function ToolRow({ tool, onOpen }: { tool: ToolPart; onOpen: () => void }) {
  const { theme } = useTheme();
  const label = toolTitle(tool.name, tool.status === 'running');
  const preview = toolPreview(tool);
  const state = tool.status === 'running' ? '実行中' : tool.status === 'error' ? '失敗' : '完了';
  return (
    <Tap
      accessibilityLabel={`${label}${preview ? ' ' + preview : ''}、${state}。詳細を開く`}
      onPress={onOpen}
      style={{ alignSelf: 'flex-start', maxWidth: '100%', height: 44, marginVertical: -4, flexDirection: 'row', alignItems: 'center', gap: 8 }}
    >
      {tool.status === 'running' ? (
        <Spinner size={16} />
      ) : tool.status === 'error' ? (
        <Icon name="x" size={16} strokeWidth={2.6} color={theme.red} />
      ) : (
        <Icon name="check" size={16} strokeWidth={2.6} color={theme.green} />
      )}
      <Text style={{ flexShrink: 0, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
      {preview ? (
        <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('400', true), fontSize: 13, lineHeight: 20, color: theme.fg }}>{preview}</Text>
      ) : null}
      <Icon name="chevron-right" size={14} strokeWidth={2.4} color={theme.fg2} />
    </Tap>
  );
}

export function ThinkingBlock({ text, done }: { text: string; done: boolean }) {
  const { theme } = useTheme();
  // seconds are known only for thinking seen live; a stored one has no timing
  const began = useRef(done ? null : Date.now());
  const [took, setTook] = useState<number | null>(null);
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  useEffect(() => {
    if (done && began.current !== null && took === null) setTook(Math.max(1, Math.round((Date.now() - began.current) / 1000)));
  }, [done, took]);
  const open = userOpen ?? !done;
  const angle = useSharedValue(open ? 90 : 0);
  useEffect(() => { angle.value = withSpring(open ? 90 : 0, SPRING_SNAPPY); }, [open, angle]);
  const chevron = useAnimatedStyle(() => ({ transform: [{ rotate: `${angle.value}deg` }] }));
  const label = !done ? '考えています…' : took !== null ? `${took} 秒考えました` : '思考プロセス';
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return (
    <Animated.View layout={resize} style={{ overflow: 'hidden' }}>
      <Tap
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        onPress={() => setUserOpen(!open)}
        style={{ alignSelf: 'flex-start', height: 44, marginVertical: -4, flexDirection: 'row', alignItems: 'center', gap: 8 }}
      >
        <Icon name="brain" size={16} strokeWidth={2.1} color={theme.fg2} />
        <Text style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
        <Animated.View style={chevron}>
          <Icon name="chevron-right" size={14} strokeWidth={2.4} color={theme.fg2} />
        </Animated.View>
      </Tap>
      {open && paragraphs.length ? (
        <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(100)} style={{ marginTop: 4, marginBottom: 2, paddingVertical: 2, paddingLeft: 14, borderLeftWidth: 3, borderLeftColor: theme.fill2, gap: 4 }}>
          {paragraphs.map((p, i) => (
            <Text key={i} selectable style={{ ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{p}</Text>
          ))}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

export function NoteLine({ note }: { note: NotePart }) {
  const { theme } = useTheme();
  if (note.tone === 'info') {
    return (
      <Text numberOfLines={4} style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{note.text}</Text>
    );
  }
  return (
    <View accessible accessibilityLabel={note.detail ? `${note.text}: ${note.detail}` : note.text}
      style={{ minHeight: 36, marginVertical: -4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {note.tone === 'deny' ? (
        <Icon name="x" size={16} strokeWidth={2.6} color={theme.red} />
      ) : note.tone === 'skip' ? (
        <Icon name="minus" size={16} strokeWidth={2.6} color={theme.fg2} />
      ) : (
        <Icon name="check" size={16} strokeWidth={2.6} color={theme.green} />
      )}
      <Text style={{ flexShrink: 0, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{note.text}</Text>
      {note.detail ? (
        <Text numberOfLines={1}
          style={{ flexShrink: 1, fontSize: 13, lineHeight: 20, color: theme.fg, ...fontStyle('400', note.tone === 'deny' || note.text.endsWith('許可しました')) }}>
          {note.detail}
        </Text>
      ) : null}
    </View>
  );
}

/** "応答を生成しています": the 10 px dot that breathes at the end of a reply that is still coming. */
export function Pulse() {
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const v = useSharedValue(1);
  useEffect(() => {
    v.value = reduced ? 1 : withRepeat(withTiming(0, { duration: 550, easing: Easing.inOut(Easing.ease) }), -1, true);
    return () => cancelAnimation(v);
  }, [v, reduced]);
  const pulse = useAnimatedStyle(() => ({ opacity: 0.35 + 0.65 * v.value, transform: [{ scale: 0.7 + 0.3 * v.value }] }));
  return (
    <Animated.View accessible accessibilityRole="progressbar" accessibilityLabel="応答を生成しています"
      style={[{ width: 10, height: 10, marginVertical: 4, marginLeft: 2, borderRadius: 5, backgroundColor: theme.fg }, pulse]} />
  );
}

/** Before the first word of a reply: a spinner and 考えています… */
export function WaitingRow({ label = '考えています…' }: { label?: string }) {
  const { theme } = useTheme();
  return (
    <View accessible accessibilityLiveRegion="polite" accessibilityLabel={label}
      style={{ height: 36, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Spinner size={16} />
      <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
    </View>
  );
}
