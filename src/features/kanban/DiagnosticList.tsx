// Shared diagnostics cards: severity-toned items with recovery actions. Used
// by the board diagnostics sheet and the task detail's diagnostics section so
// tone, labels and action handling stay identical. Reclaim/reassign render only
// while writable; comment/unblock/open-task actions become a single
// 「タスクを開く」 button in read-only mode instead of looking like writes;
// cli_hint rows copy their command.
import * as Clipboard from 'expo-clipboard';
import React from 'react';
import { Text, View } from 'react-native';
import { AppIcon, PillButton, Tap, type IconName } from '../../components';
import type { KanbanDiagnostic, KanbanDiagnosticAction } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { diagnosticActionLabel, diagnosticTone, formatRelativeTime } from './kanban-phase3-logic';

function actionIcon(action: KanbanDiagnosticAction): IconName {
  if (action.kind === 'reclaim') return 'refresh-cw';
  if (action.kind === 'reassign') return 'user-round';
  if (action.kind === 'comment') return 'message-circle';
  if (action.kind === 'unblock') return 'circle-check';
  return 'chevron-right';
}

const isWriteAction = (action: KanbanDiagnosticAction) =>
  action.kind === 'reclaim' || action.kind === 'reassign';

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
  onToast: (message: string) => void;
  /** Disable write actions while a recovery action is running. */
  busy?: boolean;
  /** Fired before any diagnostic action runs (owner clears its action error). */
  onActionStart?: () => void;
}

export function DiagnosticList({
  diagnostics, readOnly, onReclaim, onReassign, onOpenTask, onToast, busy, onActionStart,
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

  return (
    <>
      {diagnostics.map((diag, diagIndex) => {
        const tone = diagnosticTone(diag.severity);
        const danger = tone === 'danger';
        const warn = tone === 'warning';
        const bg = danger ? theme.red_t : warn ? theme.warnbg : theme.fill2;
        const fg = warn ? theme.warnfg : theme.fg;
        const accent = danger ? theme.red : warn ? theme.warnfg : theme.fg2;
        const icon: IconName = danger ? 'circle-alert' : warn ? 'triangle-alert' : 'info';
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
                <PillButton key={key} label={diagnosticActionLabel(action)} icon={actionIcon(action)}
                  disabled={busy} onPress={() => { onActionStart?.(); onReclaim(); }} />,
              );
            }
            return;
          }
          if (action.kind === 'reassign') {
            if (!readOnly && onReassign) {
              renderedActions.push(
                <PillButton key={key} label={diagnosticActionLabel(action)} icon={actionIcon(action)}
                  disabled={busy} onPress={() => { onActionStart?.(); onReassign(); }} />,
              );
            }
            return;
          }
          if (readOnly || !onOpenTask) return;
          renderedActions.push(
            <PillButton key={key} label={diagnosticActionLabel(action)} icon={actionIcon(action)}
              onPress={() => { onActionStart?.(); onOpenTask(); }} />,
          );
        });
        // Read-only: never present comment/unblock as writable-looking labels;
        // collapse them into one clearly navigation-only button.
        if (readOnly && onOpenTask && buttonActions.some((action) => !isWriteAction(action))) {
          renderedActions.push(
            <PillButton key="open-task" label="タスクを開く" icon="chevron-right"
              onPress={() => { onActionStart?.(); onOpenTask(); }} />,
          );
        }

        return (
          <View key={`${diag.kind}-${diag.run_id ?? 'task'}-${diag.last_seen_at}-${diagIndex}`}
            style={{ borderRadius: 16, backgroundColor: bg, padding: 12, gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
              <View style={{ height: 20, justifyContent: 'center' }}>
                <AppIcon name={icon} size={16} strokeWidth={2.2} color={accent} />
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text selectable style={{ ...fontStyle('600'), fontSize: 13.5, lineHeight: 20, color: fg }}>
                  {`${diag.title}${diag.count > 1 ? ` ×${diag.count}` : ''}`}
                </Text>
                {lastSeen ? (
                  <Text style={{ ...fontStyle('400'), fontSize: 11.5, lineHeight: 17, color: fg, opacity: 0.8 }}>{lastSeen}</Text>
                ) : null}
              </View>
            </View>
            <Text selectable style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: fg }}>{diag.detail}</Text>
            {renderedActions.length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 8, rowGap: 2, marginTop: 2 }}>
                {renderedActions}
              </View>
            ) : null}
            {hintActions.map((action, index) => (
              <Tap key={`${action.kind}-${action.label}-${index}`} accessibilityLabel={`${action.label} をコピー`}
                onPress={() => void copyHint(action)}
                style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6, minHeight: 36, paddingVertical: 4 }}>
                <View style={{ height: 20, justifyContent: 'center' }}>
                  <AppIcon name="copy" size={14} strokeWidth={2} color={fg} />
                </View>
                <Text selectable style={{ flex: 1, ...fontStyle('400'), fontSize: 12, lineHeight: 18, color: fg }}>
                  {action.label}
                </Text>
              </Tap>
            ))}
          </View>
        );
      })}
    </>
  );
}
