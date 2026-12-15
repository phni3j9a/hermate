// D-BotChat: Markdown turns, live tool rows, attachments and approval / clarification cards.
import React, { memo, useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import * as Clipboard from 'expo-clipboard';
import Terminal from 'lucide-react-native/icons/terminal';
import { hapticSuccess, SecondaryButton, Spinner, Tap, useReducedMotion } from '../../components';
import type { Attachment } from '../chat/logic/attachments';
import { Fill } from '../chat/thread/Fill';
import { AssistantText } from '../artifacts/Artifacts';
import { MessageAttachments } from '../chat/thread/Attachments';
import { SendProblem } from '../chat/thread/Messages';
import { ThinkingBlock } from '../chat/thread/TurnParts';
import type { BotMeta } from '../../hermes/bots/bot-meta';
import type { ChatItem } from '../../hermes/bots/canonical-chat';
import { timeLabel } from '../../hermes/bots/roster';
import type { ProfileRow } from '../../hermes/transport/client';
import type { CanonicalPendingPrompt } from '../../hermes/vendor/gateway-contract.generated';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { BotAvatar } from './BotAvatar';
import { BotIcon } from './bot-icons';
import { summarizeBotTools } from './tool-summary';

export type BotItem = Extract<ChatItem, { kind: 'bot' }>;
export type Prompt = CanonicalPendingPrompt;
export interface Who { row?: ProfileRow; meta: BotMeta; name: string }

export function DayMark({ label }: { label: string }) {
  const { theme } = useTheme();
  return <Text style={{ ...fontStyle(), ...TABULAR_NUMS, alignSelf: 'center', fontSize: 12, lineHeight: 16, color: theme.fg2 }}>{label}</Text>;
}

/** `problem`: S-6's unsent line under it (uncertain: retried as the same submission; failed: as a new one). */
export const UserBubble = memo(function UserBubble({ text, attachments, highlighted, problem, canRetry, onRetry, onDelete }: {
  text: string; highlighted?: boolean; attachments?: Attachment[];
  problem?: 'uncertain' | 'failed'; canRetry?: boolean; onRetry?: () => void; onDelete?: () => void;
}) {
  const { theme } = useTheme();
  const bubble = text.trim() ? (
    <View style={{ alignSelf: 'flex-end', maxWidth: 308, paddingVertical: 10, paddingHorizontal: 16, borderRadius: 22, backgroundColor: theme.fill }}>
      {highlighted && <Fill radius={22} color={theme.blue_t} />}
      <Text selectable style={{ ...fontStyle(), fontSize: 16, lineHeight: 26, color: theme.fg }}>{text}</Text>
    </View>
  ) : null;
  const body = !attachments?.length ? bubble : (
    <View style={{ alignSelf: 'flex-end', maxWidth: 308, alignItems: 'flex-end', gap: 6 }}>
      <MessageAttachments items={attachments} />
      {bubble}
    </View>
  );
  if (!problem) return body;
  return (
    <View style={{ alignSelf: 'flex-end', alignItems: 'flex-end' }}>
      {body}
      <SendProblem uncertain={problem === 'uncertain'} canRetry={!!canRetry && !!onRetry} onRetry={() => onRetry?.()} onDelete={onDelete} />
    </View>
  );
});

/** An internal notification (a background process finished…): a quiet line, never a bubble. */
export function Notice({ text }: { text: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <BotIcon name="info" size={14} strokeWidth={2.2} color={theme.fg2} />
      <Text numberOfLines={3} style={{ ...fontStyle(), flexShrink: 1, fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{text}</Text>
    </View>
  );
}

function ToolRow({ label, running, failed, progress, expanded, onPress }: {
  label: string; running: boolean; failed?: boolean; progress?: string; expanded?: boolean; onPress: () => void;
}) {
  const { theme } = useTheme();
  const color = failed && expanded !== undefined ? theme.red : theme.fg2;
  const text = { ...fontStyle(), fontSize: 14, lineHeight: 20, color };
  return (
    <Tap onPress={onPress} accessibilityRole="button" accessibilityState={expanded === undefined ? undefined : { expanded }}
      accessibilityHint={expanded === undefined ? '詳細を開く' : expanded ? '操作を折りたたむ' : '操作を展開する'}
      accessibilityLabel={[label, running ? '実行中' : failed && !progress ? '失敗' : '', progress].filter(Boolean).join('、')}
      style={{ alignSelf: 'flex-start', maxWidth: '100%', height: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {failed ? <BotIcon name="x" size={16} strokeWidth={2.6} color={theme.red} />
        : running ? <Spinner size={16} />
        : <BotIcon name="check" size={16} strokeWidth={2.6} color={theme.green} />}
      <Text numberOfLines={1} style={[text, { flexShrink: 1 }]}>{label}</Text>
      {progress ? <Text numberOfLines={1} style={[text, TABULAR_NUMS]}>· {progress}</Text> : null}
      <BotIcon name={expanded ? 'chevron-down' : 'chevron-right'} size={14} color={theme.fg2} />
    </Tap>
  );
}

/** [[copybtn]]: copy 18 → a green tick for 1.5 s. */
function CopyButton({ text }: { text: string }) {
  const { theme } = useTheme();
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => {
    void Clipboard.setStringAsync(text).then(() => {
      hapticSuccess(); clearTimeout(timer.current); setDone(true);
      timer.current = setTimeout(() => setDone(false), 1500);
    }).catch(() => {});
  };
  return (
    <Tap accessibilityLabel={done ? 'コピーしました' : 'コピー'} onPress={copy} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      {done ? <BotIcon name="check" size={18} strokeWidth={2.6} color={theme.green} /> : <BotIcon name="copy" size={18} color={theme.fg2} />}
    </Tap>
  );
}

function Pulse() {
  const { theme } = useTheme();
  const reduced = useReducedMotion(), v = useSharedValue(1);
  useEffect(() => {
    const timing = { duration: 550, easing: Easing.inOut(Easing.ease) };
    v.value = reduced ? 1 : withRepeat(withSequence(withTiming(0, timing), withTiming(1, timing)), -1);
    return () => cancelAnimation(v);
  }, [reduced, v]);
  const motion = useAnimatedStyle(() => ({ opacity: 0.35 + 0.65 * v.value, transform: [{ scale: 0.7 + 0.3 * v.value }] }));
  return <Animated.View accessible accessibilityRole="progressbar" accessibilityLabel="応答を生成しています"
    style={[{ width: 10, height: 10, marginVertical: 4, marginLeft: 2, borderRadius: 5, backgroundColor: theme.fg }, motion]} />;
}

export const BotTurn = memo(function BotTurn({ item, who, profile, sessionId, actions, highlighted, expanded, onToggleTools, onTool, onRegen, onRoutine }: {
  profile: string; sessionId: string | null; expanded: boolean; onToggleTools: (keys: string[]) => void;
  highlighted: boolean; onTool: (key: string) => void; item: BotItem; who: Who; actions: boolean; onRegen?: () => void; onRoutine: () => void;
}) {
  const { theme } = useTheme();
  const title = item.routine?.title;
  const summary = summarizeBotTools(item.tools);
  return (
    <View style={{ gap: 6 }}>
      <View style={{ height: 28, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ marginLeft: -2 }}><BotAvatar row={who.row} meta={who.meta} size={32} box={24} running={item.live} /></View>
        <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg }}>{who.name}</Text>
        {item.ts ? <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 12, lineHeight: 20, color: theme.fg2 }}>{timeLabel(item.ts, new Date(item.ts * 1000))}</Text> : null}
      </View>
      {title ? (
        <Tap accessibilityRole="link" accessibilityLabel={`ルーティン「${title}」の結果。ルーティンを開く`} onPress={onRoutine}
          style={{ alignSelf: 'flex-start', maxWidth: '100%', height: 44, marginVertical: -6, justifyContent: 'center' }}>
          <View style={{ height: 30, paddingLeft: 10, paddingRight: 8, borderRadius: 15, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <BotIcon name="calendar-clock" size={14} strokeWidth={2.2} color={theme.fg2} />
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, ...fontStyle('500'), lineHeight: 20, color: theme.fg }}>{title}</Text>
            <BotIcon name="chevron-right" size={13} strokeWidth={2.4} color={theme.fg2} />
          </View>
        </Tap>
      ) : null}
      {item.thinking ? <ThinkingBlock text={item.thinking} done={!item.live || item.thinkingDone !== false} /> : null}
      {summary && <ToolRow label={summary.label} running={!!summary.running} failed={!!summary.failed} progress={summary.progress}
        expanded={expanded} onPress={() => onToggleTools(item.tools.map((tool) => tool.key))} />}
      {(!summary || expanded) && item.tools.map((t) => <ToolRow key={t.key} label={t.label} running={!t.done} failed={t.failed} onPress={() => onTool(t.key)} />)}
      {item.text ? <View>
        {highlighted && <Fill radius={8} color={theme.blue_t} />}
        <AssistantText text={item.text} complete={!item.live} profile={profile} sessionId={sessionId} />
      </View> : null}
      {item.live && <Pulse />}
      {actions && (item.text || onRegen) ? (
        <View style={{ flexDirection: 'row', marginTop: -4, marginBottom: -8, marginLeft: -13 }}>
          {item.text ? <CopyButton text={item.text} /> : null}
          {onRegen ? (
            <Tap accessibilityLabel="もう一度生成" onPress={onRegen} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <BotIcon name="rotate-cw" size={18} color={theme.fg2} />
            </Tap>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

/** Runs `answer` once at a time; the card goes away when the screen drops it from its list. */
function useAnswer(answer: (value: string) => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const run = (value: string) => {
    if (busy) return;
    setBusy(true);
    void answer(value).finally(() => setBusy(false));
  };
  return [busy, run] as const;
}

const CARD = { borderRadius: 24, padding: 16, gap: 12 } as const;
const APPROVAL: Record<string, string> = { once: '今回だけ許可', deny: '拒否', session: 'このセッション中は許可', always: '常に許可' };

/** D-Chat 承認の依頼: 拒否 / 今回だけ許可, then このセッション中は許可 · 常に許可 — only the choices the prompt offers. */
export function ApprovalCard({ card, onAnswer }: { card: Prompt; onAnswer: (choice: string) => Promise<void> }) {
  const { theme } = useTheme();
  const [busy, run] = useAnswer(onAnswer);
  const offered = card.choices?.length ? card.choices.filter((c) => c in APPROVAL) : Object.keys(APPROVAL);
  const has = (c: string) => offered.includes(c);
  const quiet = ['session', 'always'].filter(has);
  return (
    <View accessibilityLabel="承認の依頼" style={{ ...CARD, paddingBottom: 2, backgroundColor: theme.surface, boxShadow: theme.elev }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.warnbg, alignItems: 'center', justifyContent: 'center' }}>
          <Terminal size={18} strokeWidth={2.3} color={theme.warnfg} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text accessibilityRole="header" style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>コマンドの実行を許可しますか？</Text>
          {card.description ? <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{card.description}</Text> : null}
        </View>
      </View>
      {card.command ? (
        // Up to 4 lines rather than the mock's single ellipsised line: what is approved must be readable.
        <Text numberOfLines={4} selectable style={{ fontSize: 13.5, lineHeight: 22, ...fontStyle('400', true), color: theme.fg, backgroundColor: theme.codebg,
          paddingVertical: 11, paddingHorizontal: 14, borderRadius: 14, overflow: 'hidden' }}>
          <Text style={{ ...fontStyle('400', true), color: theme.fg2 }}>$ </Text>{card.command}
        </Text>
      ) : null}
      {has('deny') || has('once') ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {has('deny') ? <SecondaryButton label="拒否" disabled={busy} onPress={() => run('deny')} /> : null}
          {has('once') ? (
            <Tap accessibilityLabel="今回だけ許可" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => run('once')}
              style={{ flex: 1.6, height: 48, borderRadius: 24, backgroundColor: theme.inv, alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.6 : 1 }}>
              <Text style={{ fontSize: 15, ...fontStyle('600'), color: theme.invfg }}>今回だけ許可</Text>
            </Tap>
          ) : null}
        </View>
      ) : null}
      <View style={{ marginTop: -12, minHeight: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2 }}>
        {quiet.map((c, i) => (
          <React.Fragment key={c}>
            {i ? <View style={{ width: 3, height: 3, borderRadius: 2, backgroundColor: theme.fg2, opacity: 0.6 }} /> : null}
            <Tap accessibilityLabel={APPROVAL[c]} accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => run(c)}
              style={{ height: 44, paddingHorizontal: 10, justifyContent: 'center' }}>
              <Text style={{ fontSize: 13, ...fontStyle('600'), color: theme.fg }}>{APPROVAL[c]}</Text>
            </Tap>
          </React.Fragment>
        ))}
      </View>
    </View>
  );
}

const RECOMMENDED = /\s*\(Recommended\)$/;

/** D-Group qcard: the Bot's question, 48 dp choices, その他, then スキップ (an empty answer) / 回答する. */
export function ClarifyCard({ card, who, onAnswer }: { card: Prompt; who: Who; onAnswer: (answer: string) => Promise<void> }) {
  const { theme } = useTheme();
  const [busy, run] = useAnswer(onAnswer);
  const [picked, setPicked] = useState<string[]>([]);
  const [other, setOther] = useState('');
  const multi = !!card.multi_select;
  const choices = card.choices ?? [];
  const typed = other.trim();
  // Desktop's wire format: a bare choice (no "(Recommended)"), the typed words, or a JSON list when multi-select.
  const parts = [...picked.map((c) => c.replace(RECOMMENDED, '')), ...(typed ? [typed] : [])];
  const answer = !parts.length ? null : multi ? JSON.stringify(parts) : parts[parts.length - 1];
  const pick = (c: string) => {
    if (multi) setPicked((p) => (p.includes(c) ? p.filter((x) => x !== c) : [...p, c]));
    else { setPicked([c]); setOther(''); }
  };
  return (
    <View accessibilityLabel={`${who.name}からの質問`} style={{ ...CARD, backgroundColor: theme.surface, boxShadow: theme.elev }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <BotAvatar row={who.row} meta={who.meta} size={46} box={36} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{`${who.name}からの質問`}</Text>
          {card.question ? <Text accessibilityRole="header" style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{card.question}</Text> : null}
          {choices.length ? <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{multi ? '当てはまるものをすべて選べます' : '1 つ選んでください'}</Text> : null}
        </View>
      </View>
      <View style={{ gap: 6 }}>
        {choices.map((c) => {
          const on = picked.includes(c), rec = RECOMMENDED.test(c);
          const fg = on ? theme.invfg : theme.fg, sub = on ? theme.invfg2 : theme.fg2;
          return (
            <Tap key={c} haptic="selection" accessibilityRole={multi ? 'checkbox' : 'radio'} accessibilityState={{ checked: on, disabled: busy }} disabled={busy} onPress={() => pick(c)}
              style={{ minHeight: 48, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 16, backgroundColor: theme.fill2,
                flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              {on && <Fill radius={16} color={theme.inv} />}
              {multi ? (
                <View style={{ width: 20, height: 20, borderRadius: 6, borderWidth: 2, borderColor: sub, alignItems: 'center', justifyContent: 'center' }}>
                  {on ? <BotIcon name="check" size={13} strokeWidth={3.4} color={fg} /> : null}
                </View>
              ) : null}
              <Text style={{ flex: 1, fontSize: 15, ...fontStyle('500'), lineHeight: 22, color: fg }}>{c.replace(RECOMMENDED, '')}</Text>
              {rec ? <Text style={{ fontSize: 12, ...fontStyle('600'), color: sub }}>おすすめ</Text> : null}
            </Tap>
          );
        })}
        <TextInput value={other} editable={!busy} placeholder="その他（回答を入力）" accessibilityLabel="その他の回答" placeholderTextColor={theme.fg2}
          onChangeText={(v) => { setOther(v); if (!multi && v.trim()) setPicked([]); }}
          cursorColor={theme.fg} selectionColor={theme.badge}
          style={{ ...fontStyle(), height: 48, paddingHorizontal: 14, paddingVertical: 0, borderRadius: 16, backgroundColor: theme.fill2, fontSize: 15, color: theme.fg }} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <SecondaryButton label="スキップ" disabled={busy} onPress={() => run('')} />
        <Tap accessibilityLabel="回答する" accessibilityState={{ disabled: !answer || busy }} disabled={!answer || busy} onPress={() => answer && run(answer)}
          style={{ flex: 1.6, height: 48, borderRadius: 24, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.6 : 1 }}>
          {answer ? <Fill radius={24} color={theme.inv} /> : null}
          <Text style={{ fontSize: 15, ...fontStyle('600'), color: answer ? theme.invfg : theme.fg2 }}>回答する</Text>
        </Tap>
      </View>
    </View>
  );
}
