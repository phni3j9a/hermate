// Live worker block for a running task: child-progress beads, PID / profile /
// start / heartbeat freshness from `GET /workers/active`, and the mock's warning
// banner with an inline 実行権を回収 action when the heartbeat is 2+ minutes old.
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { faceColors, faceOf } from '../../components';
import type { KanbanActiveWorker } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { useBot } from '../bots/use-bot';
import { formatTaskTime } from './kanban-logic';
import { heartbeatInfo } from './kanban-phase3-logic';
import { ActionBanner, useAgentName } from './parts';

export interface TaskLiveWorkerCardProps {
  worker: KanbanActiveWorker | null;
  /** Override for tests; defaults to Date.now() each render. */
  nowMs?: number;
  /** Task assignee (used for the beads colour when no worker profile is known). */
  assignee?: string | null;
  progress?: { done: number; total: number } | null;
  readOnly?: boolean;
  reclaimBusy?: boolean;
  onReclaim?: () => void;
}

export function TaskLiveWorkerCard({
  worker, nowMs, assignee, progress, readOnly = false, reclaimBusy = false, onReclaim,
}: TaskLiveWorkerCardProps) {
  const { theme } = useTheme();
  const nameOf = useAgentName();
  // Keep the freshness label (and stale warning) current without network polling.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!worker) return;
    const timer = setInterval(() => setTick((value) => value + 1), 10_000);
    return () => clearInterval(timer);
  }, [worker]);
  void tick;

  const colorName = worker ? (worker.profile || worker.task_assignee || assignee || '') : (assignee ?? '');
  const bot = useBot(colorName);
  if (!worker && !progress) return null;
  const effectiveNowMs = nowMs ?? Date.now();
  const heartbeat = worker ? heartbeatInfo(worker.last_heartbeat_at, effectiveNowMs) : null;
  const started = worker?.started_at ? formatTaskTime(worker.started_at) : '';
  const profile = worker ? (worker.profile || worker.task_assignee || '') : '';
  const beadColor = colorName ? faceColors(faceOf(bot.face), theme, bot.meta.color).head : theme.fg;
  const pid = worker?.worker_pid != null ? String(worker.worker_pid) : '不明';
  const hbLabel = heartbeat ? heartbeat.label.replace(/^Heartbeat\s*/, '最後の心拍 ') : '';

  const shownTotal = progress && progress.total > 0 ? Math.min(progress.total, 12) : 0;
  const filled = progress && shownTotal > 0
    ? (progress.done > 0 ? Math.max(1, Math.round((progress.done / progress.total) * shownTotal)) : 0)
    : 0;

  return (
    <View style={{ gap: 10 }}>
      {worker && heartbeat?.stale ? (
        <ActionBanner tone="warn" icon="activity"
          text="ワーカーから 2 分以上、心拍が届いていません。"
          actionLabel={!readOnly && onReclaim ? '実行権を回収' : undefined}
          actionBusy={reclaimBusy}
          onAction={onReclaim}
        />
      ) : null}
      {progress && shownTotal > 0 ? (
        <View accessible accessibilityLabel={`進捗 ${progress.done}/${progress.total}`}
          style={{ flexDirection: 'row', gap: 5 }}>
          {Array.from({ length: shownTotal }, (_, index) => (
            <View key={index} style={{ flex: 1, height: 12, borderRadius: 6, backgroundColor: theme.fill, overflow: 'hidden' }}>
              {index < filled ? <View style={{ flex: 1, borderRadius: 6, backgroundColor: beadColor }} /> : null}
            </View>
          ))}
        </View>
      ) : null}
      {worker ? (
        <Text selectable
          style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 23, color: theme.fg2 }}>
          {[
            `ワーカー PID ${pid}`,
            profile ? `プロファイル ${nameOf(profile)}` : '',
            `開始 ${started || '不明'}`,
            hbLabel,
          ].filter(Boolean).join('・')}
        </Text>
      ) : null}
    </View>
  );
}
