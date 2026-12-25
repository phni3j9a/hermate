// Shared diagnostics cards (mock .dg): wash cards with a severity line, title,
// detail, an optional task row and recovery pills. Used by the board
// diagnostics screen and the task detail's diagnostics fold so tone, labels and
// action handling stay identical. Reclaim/reassign render only while writable;
// comment/unblock/open-task actions become a single 「タスクを開く」 button in
// read-only mode; cli_hint rows copy their command.
import * as Clipboard from 'expo-clipboard';
import React from 'react';
import { Text, View } from 'react-native';
import { AppIcon, PressableRow, Tap, type IconName } from '../../components';
import type { KanbanDiagnostic, KanbanDiagnosticAction, KanbanTaskDiagnostics } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { diagnosticActionLabel, diagnosticTone, formatRelativeTime } from './kanban-phase3-logic';
import type { Theme } from '../../theme';
import { AssigneeFace } from './parts';

function actionIcon(action: KanbanDiagnosticAction): IconName {
  if (action.kind === 'reclaim') return 'refresh-cw';
  if (action.kind === 'reassign') return 'user-round';
  if (action.kind === 'comment') return 'message-circle';
  if (action.kind === 'unblock') return 'circle-check';
  return 'chevron-right';
}

const isWriteAction = (action: KanbanDiagnosticAction) =>
  action.kind === 'reclaim' || action.kind === 'reassign';

function severityLabel(severity: string): string {
  switch ((severity ?? '').trim().toLowerCase()) {
    case 'critical': return '重大';
    case 'error': return 'エラー';
    case 'warning': return '警告';
    default: return '情報';
  }
}

function DiagAction({ label, icon, onPress, disabled, theme, primary }: {
  label: string; icon: IconName; onPress: () => void; disabled?: boolean; theme: Theme; primary?: boolean;
}) {
  const fg = primary ? theme.invfg : theme.fg;
  return (
    <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} haptic="light"
      onPress={onPress}
      style={{ minHeight: 44, flexGrow: 1, flexBasis: 120, justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}>
      <View style={{ minHeight: 40, paddingHorizontal: 16, borderRadius: 20,
        backgroundColor: primary ? theme.inv : theme.surface, boxShadow: theme.elevSoft,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
        <AppIcon name={icon} size={15} strokeWidth={2.2} color={fg} />
        <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: fg }}>{label}</Text>
      </View>
    </Tap>
  );
}

export type DiagnosticTaskInfo = Pick<KanbanTaskDiagnostics, 'task_id' | 'task_title' | 'task_assignee'>;

export interface DiagnosticListProps {
  diagnostics: readonly KanbanDiagnostic[];
  readOnly: boolean;
  /** Reclaim the task (write action); hidden while read-only. */
  onReclaim?: () => void;
  /** Reassign the task (write action); hidden while read-only. */
  onReassign?: () => void;
  /**
   * Open the task detail for comment/unblock/unknown actions. Omit when the
   * task is already open (task detail) so those actions are not shown.
   */
  onOpenTask?: () => void;
  /** When given with `onOpenTask`, each card carries this task's paper row. */
  task?: DiagnosticTaskInfo | null;
  onToast: (message: string) => void;
  /** Disable write actions while a recovery action is running. */
  busy?: boolean;
  /** Fired before any diagnostic action runs (owner clears its action error). */
  onActionStart?: () => void;
}

export function DiagnosticList({
  diagnostics, readOnly, onReclaim, onReassign, onOpenTask, task, onToast, busy, onActionStart,
}: DiagnosticListProps) {
  const { theme } = useTheme();

  const copyHint = async (action: KanbanDiagnosticAction) => {
    const raw = action.payload?.command;
    const command = typeof raw === 'string' && raw.trim() ? raw.trim() : action.label;
    try {
      await Clipboard.setStringAsync(command);
      onToast('コマンドをコピーしました');
    } catch {
      onToast('コピーできませんでした');
    }
  };

  const taskRow = task && onOpenTask ? (
    <PressableRow accessibilityLabel={`${task.task_title || task.task_id}、タスクを開く`} onPress={onOpenTask}
      style={{ minHeight: 46, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      {task.task_assignee ? (
        <AssigneeFace name={task.task_assignee} size={34} />
      ) : (
        <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: theme.surface, alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name="plus" size={16} strokeWidth={2.2} color={theme.fg2} />
        </View>
      )}
      <Text numberOfLines={2} style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>
        {task.task_title || task.task_id}
      </Text>
      <View style={{ opacity: 0.5 }}>
        <AppIcon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
      </View>
    </PressableRow>
  ) : null;

  return (
    <View style={{ gap: 12 }}>
      {diagnostics.map((diag, diagIndex) => {
        const tone = diagnosticTone(diag.severity);
        const danger = tone === 'danger';
        const warn = tone === 'warning';
        const labelColor = danger ? theme.red : warn ? theme.warnfg : theme.fg2;
        const actions = diag.actions ?? [];
        const buttonActions = actions.filter((action) => action.kind !== 'cli_hint');
        const hintActions = actions.filter((action) => action.kind === 'cli_hint');
        const lastSeen = formatRelativeTime(diag.last_seen_at);

        const renderedActions: React.ReactNode[] = [];
        buttonActions.forEach((action, index) => {
          const key = `${action.kind}-${action.label}-${index}`;
          if (action.kind === 'reclaim') {
            if (!readOnly && onReclaim) {
              renderedActions.push(
                <DiagAction key={key} theme={theme} label={diagnosticActionLabel(action)} icon={actionIcon(action)}
                  primary={renderedActions.length === 0}
                  disabled={busy} onPress={() => { onActionStart?.(); onReclaim(); }} />,
              );
            }
            return;
          }
          if (action.kind === 'reassign') {
            if (!readOnly && onReassign) {
              renderedActions.push(
                <DiagAction key={key} theme={theme} label={diagnosticActionLabel(action)} icon={actionIcon(action)}
                  primary={renderedActions.length === 0}
                  disabled={busy} onPress={() => { onActionStart?.(); onReassign(); }} />,
              );
            }
            return;
          }
          if (readOnly || !onOpenTask) return;
          renderedActions.push(
            <DiagAction key={key} theme={theme} label={diagnosticActionLabel(action)} icon={actionIcon(action)}
              primary={renderedActions.length === 0}
              onPress={() => { onActionStart?.(); onOpenTask(); }} />,
          );
        });
        // Read-only: never present comment/unblock as writable-looking labels;
        // collapse them into one clearly navigation-only button.
        if (readOnly && onOpenTask && buttonActions.some((action) => !isWriteAction(action))) {
          renderedActions.push(
            <DiagAction key="open-task" theme={theme} label="タスクを開く" icon="chevron-right"
              primary={renderedActions.length === 0}
              onPress={() => { onActionStart?.(); onOpenTask(); }} />,
          );
        }

        return (
          <View key={`${diag.kind}-${diag.run_id ?? 'task'}-${diag.last_seen_at}-${diagIndex}`}
            style={{ borderRadius: 26, backgroundColor: theme.fill, paddingHorizontal: 18, paddingVertical: 16, gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: labelColor }}>
                {severityLabel(diag.severity)}
              </Text>
              <View style={{ flex: 1 }} />
              {lastSeen ? (
                <Text style={{ ...fontStyle('400'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>{lastSeen}</Text>
              ) : null}
            </View>
            <Text selectable style={{ ...fontStyle('700'), fontSize: 18, lineHeight: 26, color: theme.fg }}>
              {`${diag.title}${diag.count > 1 ? ` ×${diag.count}` : ''}`}
            </Text>
            <Text selectable style={{ ...fontStyle('400'), fontSize: 15, lineHeight: 25.5, color: theme.fg2 }}>
              {diag.detail}
            </Text>
            {taskRow}
            {renderedActions.length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 8, rowGap: 4, marginTop: 8 }}>
                {renderedActions}
              </View>
            ) : null}
            {hintActions.map((action, index) => (
              <Tap key={`${action.kind}-${action.label}-${index}`} accessibilityLabel={`${action.label} をコピー`}
                onPress={() => void copyHint(action)}
                style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6, minHeight: 40, paddingVertical: 6 }}>
                <View style={{ height: 20, justifyContent: 'center' }}>
                  <AppIcon name="copy" size={14} strokeWidth={2} color={theme.fg} />
                </View>
                <Text selectable style={{ flex: 1, ...fontStyle('400'), fontSize: 12.5, lineHeight: 19, color: theme.fg }}>
                  {action.label}
                </Text>
              </Tap>
            ))}
          </View>
        );
      })}
    </View>
  );
}
