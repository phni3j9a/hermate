// Ink / paper message parts for the Agent conversation (#229 Phase 5a): the ink user bubble (tap and long-press
// actions, failed-send retry), the Bot turn (folded progress with real transcript tools, Markdown answer, preview
// cards, footer copy / regenerate / branch) and the standalone transcript steps row.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, Text, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import type { Attachment } from '../logic/attachments';
import type { ToolPart } from '../logic/thread';
import type { BotItem, Who } from '../../bots/chat-parts';
import type { PreviewRef } from '../../browser/preview-cards';
import { useReducedMotion, Tap } from '../../../components';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../../theme';
import { AssistantText } from '../../artifacts/Artifacts';
import { openPreviewCard } from '../../browser/bridge';
import { browserStore } from '../../browser/store';
import { previewCards, tapPreviewCard } from '../../browser/preview-cards';
import { BotAvatar } from '../../bots/BotAvatar';
import { BotIcon } from '../../bots/bot-icons';
import { steadyStatus } from '../../bots/live-status';
import { timeLabel } from '../../../hermes/bots/roster';
import { turnText, botWarningText } from '../../bots/turn-text';
import { ChatIcon } from '../parts';
import { MessageAttachments } from './Attachments';
import { Fill } from './Fill';
import { useCopy } from './hooks';
import { SendProblem } from './Messages';
import { ToolRow } from './TurnParts';
import { replyGazePoint } from '../logic/chat-motion';
import { emptyGazeProbe, gazeLineCount, gazeProbeNeeded } from '../logic/stream-gaze';

const previewTap = { open: openPreviewCard, show: (sessionId: string) => browserStore.show(sessionId) };
const HIT = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;

/** 墨のユーザー吹き出し. Tap and long-press both open the message actions (edit-resend / branch / copy). */
export function InkUserBubble({ text, attachments, highlighted, problem, canRetry, onRetry, onDelete, onOpenActions }: {
  text: string;
  attachments?: Attachment[];
  highlighted?: boolean;
  problem?: 'uncertain' | 'failed';
  canRetry?: boolean;
  onRetry?: () => void;
  onDelete?: () => void;
  onOpenActions?: () => void;
}) {
  const { theme } = useTheme();
  const { width } = useWindowDimensions();
  const maxWidth = Math.min(420, Math.max(220, Math.round(width * 0.86) - 40));
  const bubbleStyle = {
    alignSelf: 'flex-end' as const,
    maxWidth,
    paddingVertical: 11,
    paddingHorizontal: 18,
    borderRadius: 24,
    borderBottomRightRadius: 7,
    backgroundColor: theme.inv,
    ...(highlighted ? { boxShadow: `0 0 0 2px ${theme.blue}` } : null),
  };
  const hasText = text.trim() !== '';
  const words = <Text selectable={!onOpenActions} style={{ ...fontStyle(), fontSize: 16, lineHeight: 26, color: theme.invfg }}>{text}</Text>;
  const bubble = !hasText ? null : onOpenActions ? (
    <Tap accessibilityRole="button" accessibilityLabel={text}
      accessibilityHint="タップまたは長押しで、修正して再送・分岐・コピーを開く"
      haptic="light"
      onLongPress={onOpenActions} onPress={onOpenActions} style={bubbleStyle}>
      {words}
    </Tap>
  ) : <View style={bubbleStyle}>{words}</View>;
  const body = (
    <View style={{ alignSelf: 'flex-end', maxWidth: '100%', alignItems: 'flex-end', gap: 6 }}>
      {attachments?.length ? <MessageAttachments items={attachments} onLongPress={onOpenActions} /> : null}
      {bubble}
      {!hasText && onOpenActions && attachments?.length ? (
        <Tap accessibilityLabel="添付した発言の操作" onPress={onOpenActions} style={HIT}>
          <ChatIcon name="ellipsis" size={19} color={theme.fg2} />
        </Tap>
      ) : null}
    </View>
  );
  if (!problem) return body;
  return (
    <View style={{ alignSelf: 'flex-end', alignItems: 'flex-end' }}>
      {body}
      <SendProblem uncertain={problem === 'uncertain'} canRetry={!!canRetry && !!onRetry}
        onRetry={() => onRetry?.()} onDelete={onDelete} />
    </View>
  );
}

function PreviewCards({ refs, sessionId }: { refs: readonly PreviewRef[]; sessionId: string | null }) {
  const { theme } = useTheme();
  const snapshot = useSyncExternalStore(browserStore.subscribe, browserStore.getSnapshot);
  const cards = previewCards(refs, { blockedHost: browserStore.blockedHost, sessionId, snapshot });
  if (!cards.length) return null;
  return (
    <View style={{ gap: 6 }}>
      {cards.map((card) => (
        <Tap key={card.url} accessibilityRole="link" accessibilityLabel={`「${card.title}」をアプリ内ブラウザで開く`}
          accessibilityHint={card.title === card.host ? undefined : card.host} haptic="light"
          onPress={() => { Keyboard.dismiss(); tapPreviewCard(previewTap, sessionId, card); }}
          style={{ minHeight: 44, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 18, backgroundColor: theme.surface,
            boxShadow: theme.elevSoft, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <ChatIcon name="globe" size={14} strokeWidth={2.2} color={theme.fg2} />
            <Text numberOfLines={1} ellipsizeMode="middle"
              style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>{card.host}</Text>
          </View>
          <Text numberOfLines={2} style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 21, color: theme.fg }}>{card.title}</Text>
        </Tap>
      ))}
    </View>
  );
}

function LiveStatus({ target }: { target: string }) {
  const { theme } = useTheme();
  const [shown, setShown] = useState(() => ({ text: target, since: Date.now() }));
  useEffect(() => {
    if (shown.text === target) return;
    const now = Date.now(), next = steadyStatus(shown, target, now);
    if (!next.wakeAt) { setShown(next); return; }
    const timer = setTimeout(() => setShown({ text: target, since: Date.now() }), next.wakeAt - now);
    return () => clearTimeout(timer);
  }, [shown, target]);
  const reduced = useReducedMotion(), opacity = useSharedValue(1);
  useEffect(() => {
    opacity.value = reduced ? 1 : withRepeat(withTiming(0.7, { duration: 1100, easing: Easing.inOut(Easing.ease) }), -1, true);
    return () => cancelAnimation(opacity);
  }, [reduced, opacity]);
  const motion = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View accessible accessibilityRole="progressbar" accessibilityLabel={shown.text} accessibilityLiveRegion="polite"
      style={[{ flexShrink: 1 }, motion]}>
      <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{shown.text}</Text>
    </Animated.View>
  );
}

/** Folded 途中経過: interim text (when any) plus the turn's real transcript tool rows; tapping a row opens the
 *  existing ToolDetailSheet. */
function TurnSteps({ progress, steps, profile, sessionId, onOpenTool }: {
  progress?: NonNullable<ReturnType<typeof turnText>['progress']>;
  steps: readonly ToolPart[];
  profile: string;
  sessionId: string | null;
  onOpenTool?: (tool: ToolPart) => void;
}) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(!!progress?.hit);
  useEffect(() => { if (progress?.hit) setOpen(true); }, [progress?.hit]);
  const label = steps.length ? `途中経過 ${steps.length}件` : progress?.label ?? '途中経過';
  return (
    <View style={{ marginBottom: 2 }}>
      <Tap accessibilityRole="button" accessibilityLabel={`${label}、${open ? '閉じる' : '開く'}`}
        accessibilityState={{ expanded: open }} onPress={() => setOpen((v) => !v)}
        style={{ minHeight: 44, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }}>
          <ChatIcon name="chevron-right" size={15} strokeWidth={2.8} color={theme.fg2} />
        </View>
        <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2, ...TABULAR_NUMS }}>{label}</Text>
      </Tap>
      {open ? (
        <View style={{ gap: 2, paddingTop: 2, paddingBottom: 2 }}>
          {progress?.text.trim() ? (
            <View style={{ marginBottom: 4 }}>
              {progress.hit ? <Fill radius={8} color={theme.blue_t} /> : null}
              <AssistantText text={progress.text} complete profile={profile} sessionId={sessionId} />
            </View>
          ) : null}
          {steps.map((tool) => (
            <ToolRow key={tool.toolId} tool={tool} onOpen={() => onOpenTool?.(tool)} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** A tool-only run (no visible answer) as its own folded 途中経過 row. */
export function ConversationStepsRow({ steps, onOpenTool }: {
  steps: readonly ToolPart[];
  onOpenTool?: (tool: ToolPart) => void;
}) {
  if (!steps.length) return null;
  return <TurnSteps steps={steps} profile="" sessionId={null} onOpenTool={onOpenTool} />;
}

function AnswerActions({ answer, onRegenerate, regenerateReason, onBranch, branchReason }: {
  answer: string;
  onRegenerate?: () => void;
  regenerateReason?: string | null;
  onBranch?: () => void;
  branchReason?: string | null;
}) {
  const { theme } = useTheme();
  const { copied, copy } = useCopy();
  const regenDisabled = !onRegenerate || !!regenerateReason;
  const branchDisabled = !onBranch || !!branchReason;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: -2, marginLeft: -8 }}>
      {answer ? (
        <Tap accessibilityLabel={copied ? 'コピーしました' : '回答をコピー'} onPress={() => void copy(answer)} style={HIT}>
          <ChatIcon name={copied ? 'check' : 'copy'} size={18} strokeWidth={2.2} color={copied ? theme.green : theme.fg2} />
        </Tap>
      ) : null}
      <Tap accessibilityLabel="再生成" accessibilityHint={regenerateReason ?? undefined}
        accessibilityState={{ disabled: regenDisabled }} disabled={regenDisabled} onPress={onRegenerate}
        style={[HIT, { opacity: regenDisabled ? 0.35 : 1 }]}>
        <ChatIcon name="rotate-cw" size={18} strokeWidth={2.2} color={theme.fg2} />
      </Tap>
      <Tap accessibilityLabel="この回答までで分岐" accessibilityHint={branchReason ?? undefined}
        accessibilityState={{ disabled: branchDisabled }} disabled={branchDisabled} onPress={onBranch}
        style={[HIT, { opacity: branchDisabled ? 0.35 : 1 }]}>
        <ChatIcon name="corner-left-up" size={18} strokeWidth={2.2} color={theme.fg2} />
      </Tap>
    </View>
  );
}

export function ConversationBotTurn({ item, who, profile, sessionId, previewSessionId, highlightQuery, steps, onOpenTool,
  onRegenerate, regenerateReason, onBranch, branchReason, onRoutine, onStreamGaze }: {
  item: BotItem;
  who: Who;
  profile: string;
  sessionId: string | null;
  previewSessionId?: string | null;
  highlightQuery?: string;
  steps?: readonly ToolPart[];
  onOpenTool?: (tool: ToolPart) => void;
  onRegenerate?: () => void;
  regenerateReason?: string | null;
  onBranch?: () => void;
  branchReason?: string | null;
  onRoutine?: () => void;
  /** Live reply only: reports the bottom of the streaming text so the Mate's eyes can follow it (mock speak()). */
  onStreamGaze?: (point: { x: number; y: number } | null) => void;
}) {
  const { theme } = useTheme();
  const { width: winW } = useWindowDimensions();
  const { answer, answerHit, progress } = turnText(item, highlightQuery);
  const warning = botWarningText(item);
  const title = item.routine?.title;
  const hasContent = !!(item.text || title);
  const liveStatus = item.live && item.status ? item.status : undefined;
  const tools = item.live === undefined ? (steps ?? []) : [];
  const showProgress = !!(progress || tools.length);
  const showFooter = !liveStatus && !!(answer || onRegenerate || regenerateReason || onBranch || branchReason);
  const answerRef = useRef<React.ComponentRef<typeof View>>(null);
  const probe = useRef(emptyGazeProbe());
  const measureId = useRef(0);
  const updateGaze = useCallback((event?: LayoutChangeEvent) => {
    if (!onStreamGaze) return;
    const node = answerRef.current;
    if (!node || !answer) {
      probe.current = emptyGazeProbe();
      onStreamGaze(null);
      return;
    }
    const prev = probe.current;
    const height = event?.nativeEvent.layout.height ?? prev.height;
    const lines = gazeLineCount(answer);
    if (!gazeProbeNeeded(prev, { height, lines, now: Date.now() })) {
      onStreamGaze(replyGazePoint(answer.length, prev.bottom, winW));
      return;
    }
    const id = ++measureId.current;
    node.measureInWindow((_x, y, _w, h) => {
      if (measureId.current !== id || !(h > 0)) return;
      probe.current = { measured: true, height: h, lines, at: Date.now(), bottom: y + h };
      onStreamGaze(replyGazePoint(answer.length, y + h, winW));
    });
  }, [answer, onStreamGaze, winW]);
  useLayoutEffect(() => {
    updateGaze();
    return () => { measureId.current++; };
  }, [updateGaze]);
  useLayoutEffect(() => () => onStreamGaze?.(null), [onStreamGaze]);
  return (
    <View style={{ gap: 6 }}>
      {!liveStatus ? (
        <View style={{ height: 28, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ marginLeft: -2 }}><BotAvatar row={who.row} meta={who.meta} size={32} box={24} running={item.live} /></View>
          <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, ...fontStyle('700'), lineHeight: 20, color: theme.fg }}>{who.name}</Text>
          {item.ts ? (
            <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 12, lineHeight: 20, color: theme.fg2 }}>
              {timeLabel(item.ts, new Date(item.ts * 1000))}
            </Text>
          ) : null}
        </View>
      ) : null}
      {title ? (
        <Tap accessibilityRole="link" accessibilityLabel={`ルーティン「${title}」の結果。ルーティンを開く`} onPress={onRoutine}
          style={{ alignSelf: 'flex-start', maxWidth: '100%', height: 44, marginVertical: -6, justifyContent: 'center' }}>
          <View style={{ height: 30, paddingLeft: 10, paddingRight: 8, borderRadius: 15, backgroundColor: theme.fill,
            flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <BotIcon name="calendar-clock" size={14} strokeWidth={2.2} color={theme.fg2} />
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, ...fontStyle('700'), lineHeight: 20, color: theme.fg }}>{title}</Text>
            <ChatIcon name="chevron-right" size={13} strokeWidth={2.4} color={theme.fg2} />
          </View>
        </Tap>
      ) : null}
      {showProgress ? (
        <TurnSteps progress={progress} steps={tools} profile={profile} sessionId={sessionId} onOpenTool={onOpenTool} />
      ) : null}
      {answer ? (
        <View ref={onStreamGaze ? answerRef : undefined} collapsable={!onStreamGaze}
          onLayout={onStreamGaze ? updateGaze : undefined}>
          {answerHit ? <Fill radius={8} color={theme.blue_t} /> : null}
          <AssistantText text={answer} complete={!item.live} profile={profile} sessionId={sessionId} />
        </View>
      ) : null}
      {warning ? (
        <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 2 }}>
          <View style={{ paddingTop: 2 }}>
            <ChatIcon name="circle-alert" size={15} strokeWidth={2.2} color={theme.yellow} />
          </View>
          <Text selectable style={{ flex: 1, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg }}>{warning}</Text>
        </View>
      ) : null}
      {liveStatus ? (
        <View style={{ height: 28, marginTop: hasContent ? 2 : 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ marginLeft: -2 }}><BotAvatar row={who.row} meta={who.meta} size={32} box={24} running /></View>
          <LiveStatus target={liveStatus} />
        </View>
      ) : null}
      {item.previews?.length ? <PreviewCards refs={item.previews} sessionId={previewSessionId ?? null} /> : null}
      {showFooter ? (
        <AnswerActions answer={answer} onRegenerate={onRegenerate} regenerateReason={regenerateReason}
          onBranch={onBranch} branchReason={branchReason} />
      ) : null}
    </View>
  );
}
