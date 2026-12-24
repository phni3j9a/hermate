// Paper cards of the grouped Kanban board (design/mock/js/board.js + pages.css):
// stage label, blocked reason or description, progress beads, assignee + compact
// meta, first-in-column peeking BotFace and later mini faces. Long-press starts
// the drag (RNGH v3 pan with activateAfterLongPress so normal scrolling still
// works); tap opens or toggles selection; the ellipsis is the tap-only move entry.
import React, { memo, useCallback, useRef } from 'react';
import { Text, View } from 'react-native';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import { AppIcon, BotFace, Spinner, Tap, faceColors, faceOf, hapticSelection } from '../../components';
import type { KanbanTask } from '../../hermes/kanban/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useBot } from '../bots/use-bot';
import {
  BOARD_PEEK_FACE_SIZE, BOARD_PEEK_TOP, type BoardCardModel,
} from './kanban-board-logic';
import { useAgentName } from './parts';

export interface CardDragStartInfo {
  x: number;
  y: number;
  width: number;
  height: number;
  grabX: number;
  grabY: number;
  fingerX: number;
  fingerY: number;
}

export interface BoardCardProps {
  card: BoardCardModel;
  canWrite: boolean;
  selecting?: boolean;
  selected?: boolean;
  staleWorker?: boolean;
  onOpen: (task: KanbanTask) => void;
  onOpenMove: (task: KanbanTask) => void;
  onToggleSelect: (id: string) => void;
  onDragStart: (card: BoardCardModel, info: CardDragStartInfo) => void;
  onDragMove: (fingerX: number, fingerY: number) => void;
  onDragEnd: (task: KanbanTask, fingerX: number, fingerY: number, canceled: boolean) => void;
}

interface PendingDrag {
  active: boolean;
  ready: boolean;
  fingerX: number;
  fingerY: number;
  startFingerX: number;
  startFingerY: number;
}

function PeekFace({ name }: { name: string }) {
  const { face, meta } = useBot(name);
  return <BotFace name={face} size={BOARD_PEEK_FACE_SIZE} color={meta.color} outline={meta.outline} />;
}

export interface BoardCardSurfaceProps {
  card: BoardCardModel;
  canWrite?: boolean;
  selecting?: boolean;
  selected?: boolean;
  ghost?: boolean;
  staleWorker?: boolean;
}

/** The paper itself (also used for the drag ghost). */
export function BoardCardSurface({
  card, canWrite = false, selecting = false, selected = false, ghost = false, staleWorker = false,
}: BoardCardSurfaceProps) {
  const { theme } = useTheme();
  const nameOf = useAgentName();
  const assignee = (card.task.assignee ?? '').trim();
  const bot = useBot(assignee);
  const beadColor = assignee ? faceColors(faceOf(bot.face), theme, bot.meta.color).head : theme.fg;
  const name = assignee ? nameOf(assignee) : '未割当';
  const warn = card.warning || staleWorker;
  const priority = Number.isFinite(card.task.priority) ? Math.trunc(card.task.priority) : 0;
  const rightText = card.scheduledText || card.progressText;
  const reserveRight = !ghost && (selecting || canWrite);
  const cardStyle = {
    borderRadius: 26,
    backgroundColor: theme.surface,
    paddingHorizontal: 18,
    paddingTop: 15,
    paddingBottom: 14,
    boxShadow: ghost
      ? theme.elev2
      : selected
        ? `0 0 0 2px ${theme.inv}, ${theme.elevSoft}`
        : theme.elevSoft,
    ...(ghost ? { transform: [{ rotate: '-2deg' }] } : {}),
  } as const;

  let progressBars: React.ReactNode = null;
  if (card.progress) {
    const shownTotal = Math.min(card.progress.total, 12);
    const filledRaw = Math.round((card.progress.done / card.progress.total) * shownTotal);
    const filled = card.progress.done > 0 ? Math.max(1, filledRaw) : 0;
    progressBars = (
      <View accessible accessibilityLabel={`進捗 ${card.progress.done}/${card.progress.total}`}
        style={{ flexDirection: 'row', gap: 5, marginTop: 12 }}>
        {Array.from({ length: shownTotal }, (_, index) => (
          <View key={index} style={{ flex: 1, height: 10, borderRadius: 5, backgroundColor: theme.fill, overflow: 'hidden' }}>
            {index < filled ? <View style={{ flex: 1, borderRadius: 5, backgroundColor: beadColor }} /> : null}
          </View>
        ))}
      </View>
    );
  }

  const metaIcon = (icon: React.ComponentProps<typeof AppIcon>['name'], value: number, label: string) => (
    <View key={label} accessible accessibilityLabel={`${label} ${value}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
      <AppIcon name={icon} size={14} strokeWidth={2} color={theme.fg2} />
      <Text style={{ ...TABULAR_NUMS, ...fontStyle('500'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>{value}</Text>
    </View>
  );

  return (
    <View style={cardStyle}>
      {selecting && !ghost ? (
        <View style={{
          position: 'absolute', top: 13, right: 13, width: 26, height: 26, borderRadius: 9,
          borderWidth: selected ? 0 : 2.5, borderColor: theme.fg2,
          backgroundColor: selected ? theme.inv : 'transparent', alignItems: 'center', justifyContent: 'center',
        }}>
          {selected ? <AppIcon name="check" size={16} strokeWidth={3} color={theme.invfg} /> : null}
        </View>
      ) : null}

      <View style={{ minHeight: 20, paddingRight: reserveRight ? 38 : 0, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        {card.stage === 'running' ? <Spinner size={11} /> : null}
        <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
          {card.stageLabel}
        </Text>
        {card.blockedReason !== null ? (
          <View accessible={false} style={{ width: 15, height: 15 }}>
            <AppIcon name="circle-alert" size={14} strokeWidth={2.1} color={theme.fg2} />
          </View>
        ) : null}
      </View>

      <Text numberOfLines={3}
        style={{
          marginTop: 3, paddingRight: reserveRight ? 38 : 0,
          ...fontStyle('700'), fontSize: 17, lineHeight: 25, color: theme.fg,
        }}>
        {card.task.title}
      </Text>

      {card.blockedReason !== null ? (
        <Text numberOfLines={3}
          style={{ marginTop: 6, ...fontStyle('400'), fontSize: 15, lineHeight: 25, color: theme.fg }}>
          {card.blockedReason}
        </Text>
      ) : card.description ? (
        <Text numberOfLines={2}
          style={{ marginTop: 5, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          {card.description}
        </Text>
      ) : null}

      {progressBars}

      <View style={{ marginTop: 10, minHeight: 26, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {card.miniFace && assignee ? (
            <View style={{ marginLeft: -3 }}>
              <BotFace name={bot.face} size={24} color={bot.meta.color} outline={bot.meta.outline} />
            </View>
          ) : null}
          <Text numberOfLines={1}
            style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
            {name}
          </Text>
          {warn ? (
            <View accessible accessibilityLabel="警告あり" style={{ width: 18, height: 18, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name="triangle-alert" size={16} strokeWidth={2.2} color={theme.warn} />
            </View>
          ) : null}
          {priority !== 0 ? (
            <View accessible accessibilityLabel={`優先度 ${priority}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 1 }}>
              <AppIcon name={priority > 0 ? 'arrow-up' : 'arrow-down'} size={13} strokeWidth={2.4} color={theme.fg2} />
              <Text style={{ ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
                {priority}
              </Text>
            </View>
          ) : null}
          {card.counts.comments > 0 ? metaIcon('message-circle', card.counts.comments, 'コメント') : null}
          {card.counts.attachments > 0 ? metaIcon('paperclip', card.counts.attachments, '添付') : null}
          {card.counts.links > 0 ? metaIcon('link', card.counts.links, '依存') : null}
        </View>
        {rightText ? (
          <Text numberOfLines={1} style={{ ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
            {rightText}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function BoardCardView({
  card, canWrite, selecting = false, selected = false, staleWorker = false,
  onOpen, onOpenMove, onToggleSelect, onDragStart, onDragMove, onDragEnd,
}: BoardCardProps) {
  const { theme } = useTheme();
  const nameOf = useAgentName();
  const surfaceRef = useRef<React.ComponentRef<typeof View>>(null);
  const pendingRef = useRef<PendingDrag | null>(null);
  const latest = useRef({
    card, canWrite, selecting, onOpen, onOpenMove, onToggleSelect, onDragStart, onDragMove, onDragEnd,
  });
  latest.current = { card, canWrite, selecting, onOpen, onOpenMove, onToggleSelect, onDragStart, onDragMove, onDragEnd };

  const handleTap = useCallback(() => {
    const current = latest.current;
    if (current.selecting) current.onToggleSelect(current.card.task.id);
    else current.onOpen(current.card.task);
  }, []);

  const finishPending = useCallback((pending: PendingDrag, fingerX: number, fingerY: number, canceled: boolean) => {
    if (pendingRef.current !== pending) return;
    pendingRef.current = null;
    pending.active = false;
    latest.current.onDragEnd(latest.current.card.task, fingerX, fingerY, canceled);
  }, []);

  const pan = usePanGesture({
    runOnJS: true,
    enabled: canWrite && !selecting,
    activateAfterLongPress: 300,
    maxPointers: 1,
    shouldCancelWhenOutside: false,
    onActivate: (event) => {
      if (!latest.current.canWrite || latest.current.selecting) return;
      const fingerX = Number.isFinite(event.absoluteX) ? event.absoluteX : event.x;
      const fingerY = Number.isFinite(event.absoluteY) ? event.absoluteY : event.y;
      hapticSelection();
      const pending: PendingDrag = {
        active: true,
        ready: false,
        fingerX,
        fingerY,
        startFingerX: fingerX,
        startFingerY: fingerY,
      };
      pendingRef.current = pending;
      const node = surfaceRef.current;
      if (!node) {
        pendingRef.current = null;
        return;
      }
      node.measureInWindow((x, y, width, height) => {
        if (pendingRef.current !== pending || !pending.active) return;
        if (!(width > 0) || !(height > 0)) {
          pendingRef.current = null;
          return;
        }
        pending.ready = true;
        const grabX = Math.max(0, Math.min(width, pending.startFingerX - x));
        const grabY = Math.max(0, Math.min(height, pending.startFingerY - y));
        latest.current.onDragStart(latest.current.card, {
          x, y, width, height, grabX, grabY, fingerX: pending.fingerX, fingerY: pending.fingerY,
        });
      });
    },
    onUpdate: (event) => {
      const pending = pendingRef.current;
      if (!pending || !pending.active) return;
      pending.fingerX = Number.isFinite(event.absoluteX) ? event.absoluteX : event.x;
      pending.fingerY = Number.isFinite(event.absoluteY) ? event.absoluteY : event.y;
      if (pending.ready) latest.current.onDragMove(pending.fingerX, pending.fingerY);
    },
    onDeactivate: (event) => {
      const pending = pendingRef.current;
      if (!pending) return;
      if (Number.isFinite(event.absoluteX)) pending.fingerX = event.absoluteX;
      if (Number.isFinite(event.absoluteY)) pending.fingerY = event.absoluteY;
      if (!pending.ready) {
        pending.active = false;
        pendingRef.current = null;
        return;
      }
      finishPending(pending, pending.fingerX, pending.fingerY, event.canceled === true);
    },
    onFinalize: () => {
      const pending = pendingRef.current;
      if (!pending) return;
      pendingRef.current = null;
      pending.active = false;
      if (pending.ready) {
        latest.current.onDragEnd(
          latest.current.card.task, pending.fingerX, pending.fingerY, true,
        );
      }
    },
  });

  const tap = useTapGesture({
    runOnJS: true,
    maxDuration: 450,
    maxDistance: 10,
    onActivate: handleTap,
  });

  // Competing (race): a quick release activates the tap, while holding still for
  // 300 ms activates the pan drag. Moving > touch slop before then fails both and
  // leaves the surrounding scroll views untouched.
  const gesture = useCompetingGestures(tap, pan);
  const assignee = (card.task.assignee ?? '').trim();
  const priority = Number.isFinite(card.task.priority) ? Math.trunc(card.task.priority) : 0;
  const label = [
    card.task.title,
    `段階 ${card.stageLabel}`,
    assignee ? `担当 ${nameOf(assignee)}` : '未割当',
    card.blockedReason ? `理由 ${card.blockedReason}` : '',
    priority !== 0 ? `優先度 ${priority}` : '',
    card.scheduledText ? `予定 ${card.scheduledText}` : '',
    card.progress ? `進捗 ${card.progressText}` : '',
  ].filter(Boolean).join('、');
  const menuOpen = canWrite && !selecting;

  return (
    <View style={{ position: 'relative', paddingTop: card.peeks ? BOARD_PEEK_TOP : 0 }}>
      {card.peeks && assignee ? (
        <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 28, zIndex: 0, width: BOARD_PEEK_FACE_SIZE, height: BOARD_PEEK_FACE_SIZE }}>
          <PeekFace name={assignee} />
        </View>
      ) : null}
      <View style={{ zIndex: 1 }}>
        <GestureDetector gesture={gesture}>
          <View
            ref={surfaceRef}
            collapsable={false}
            accessible
            focusable
            accessibilityRole={selecting ? 'checkbox' : 'button'}
            accessibilityState={selecting ? { checked: selected } : undefined}
            accessibilityLabel={label}
            accessibilityHint={selecting
              ? 'ダブルタップで選択を切り替えます'
              : canWrite ? 'ダブルタップで開く。長押しでドラッグして移動、メニューからも移動できます' : undefined}
            accessibilityActions={[
              { name: 'activate', label: selecting ? (selected ? '選択を解除' : '選択する') : '開く' },
              ...(menuOpen ? [{ name: 'menu', label: '移動先を表示' }] : []),
            ]}
            onAccessibilityTap={handleTap}
            onAccessibilityAction={(event) => {
              if (event.nativeEvent.actionName === 'menu') latest.current.onOpenMove(latest.current.card.task);
              else handleTap();
            }}
          >
            <BoardCardSurface
              card={card}
              canWrite={canWrite}
              selecting={selecting}
              selected={selected}
              staleWorker={staleWorker}
            />
          </View>
        </GestureDetector>
        {menuOpen ? (
          <Tap
            accessibilityRole="button"
            accessibilityLabel={`${card.task.title}のメニュー`}
            onPress={() => { hapticSelection(); onOpenMove(card.task); }}
            style={{
              position: 'absolute', top: 1, right: 1,
              width: 44, height: 44, alignItems: 'center', justifyContent: 'center', zIndex: 2,
            }}
          >
            <AppIcon name="ellipsis" size={18} strokeWidth={2.2} color={theme.fg2} />
          </Tap>
        ) : null}
      </View>
    </View>
  );
}

export const BoardCard = memo(BoardCardView);
