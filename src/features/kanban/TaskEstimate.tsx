// 規模の見積もり for the task detail: an explicit, user-tapped auxiliary-model
// call (`POST /tasks/{id}/estimate`). It never auto-runs and is not re-run by
// refreshes; success shows tokens + complexity + rationale, `ok: false` shows
// the server's reason inline. The control is hidden while read-only.
import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import {
  Card, PillButton, Spinner,
} from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanTaskEstimate } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { Notice } from '../connectors/parts';
import { describeKanbanFailure } from './kanban-logic';
import { estimateFailureMessage, formatEstimateSummary } from './kanban-phase3-logic';
import { SectionTitle } from './parts';

export interface TaskEstimateProps {
  taskId: string;
  /** Editing the title/body invalidates the shown result and discards in-flight responses. */
  title: string;
  body?: string | null;
  readOnly: boolean;
  api: KanbanApi;
}

export function TaskEstimate({ taskId, title, body, readOnly, api }: TaskEstimateProps) {
  const { theme } = useTheme();
  const bodyKey = body ?? '';
  const [estimate, setEstimate] = useState<KanbanTaskEstimate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seqRef = useRef(0);
  const busyRef = useRef(false);

  // Same rule as NewTaskSheet: any title/body change (including a live sync
  // refresh) invalidates the shown result and in-flight estimate.
  useEffect(() => {
    seqRef.current++;
    busyRef.current = false;
    setEstimate(null);
    setBusy(false);
    setError(null);
  }, [taskId, title, bodyKey]);

  const run = async () => {
    if (readOnly || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    const seq = ++seqRef.current;
    try {
      const result = await api.estimateTask(taskId);
      if (seq !== seqRef.current) return;
      if (result.ok) {
        setEstimate(result);
        setError(null);
      } else {
        setEstimate(null);
        setError(estimateFailureMessage(result));
      }
    } catch (e) {
      if (seq !== seqRef.current) return;
      setEstimate(null);
      setError(describeKanbanFailure(e));
    } finally {
      if (seq === seqRef.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };

  if (readOnly) return null;
  const summary = formatEstimateSummary(estimate);
  const model = (estimate?.model ?? '').trim();

  return (
    <View style={{ gap: 8 }}>
      <SectionTitle style={{ paddingHorizontal: 2 }}>規模の見積もり</SectionTitle>
      <Card>
        <View style={{ padding: 12, gap: 10 }}>
          {error ? <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} /> : null}
          {estimate?.ok && summary ? (
            <View style={{ borderRadius: 16, backgroundColor: theme.fill2, padding: 12, gap: 4 }}>
              <Text selectable style={{ ...fontStyle('600'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{summary}</Text>
              {estimate.rationale ? (
                <Text selectable style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 19, color: theme.fg2 }}>{estimate.rationale}</Text>
              ) : null}
              {model ? (
                <Text style={{ ...fontStyle('400'), fontSize: 11.5, lineHeight: 17, color: theme.fg2 }}>{`モデル: ${model}`}</Text>
              ) : null}
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <PillButton
              label={busy ? '見積もり中…' : estimate?.ok ? '再見積もり' : '規模を見積もる'}
              icon={busy ? undefined : 'scale'}
              leading={busy ? <Spinner size={14} /> : undefined}
              disabled={busy}
              onCard
              onPress={() => void run()}
            />
            <Text style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>
              補助モデルを呼び出して概算します（目安であり、請求ではありません）。
            </Text>
          </View>
        </View>
      </Card>
    </View>
  );
}
