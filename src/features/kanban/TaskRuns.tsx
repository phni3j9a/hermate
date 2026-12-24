// 実行履歴 for the task detail: newest-first runs with status badge, profile,
// start/end/duration and expandable error/summary. Tapping a run opens the run
// inspect sheet (`GET /runs/{id}` + `GET /runs/{id}/inspect`) with live psutil
// stats (or the ended/no-pid reason) and a confirmed 実行停止 when running and
// writable. Reads stay available while read-only; write UI disappears.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  BottomSheet, ConfirmDialog, DangerButton, SecondaryButton, Tap,
} from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanRun, KanbanRunInspect, KanbanTask, KanbanWorkflow } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { Note, Notice } from '../connectors/parts';
import { MetaRow } from './detail-parts';
import {
  describeKanbanFailure, formatAttachmentSize, formatTaskTime, isLongKanbanText,
} from './kanban-logic';
import {
  formatRunDuration, formatRunMetadata, heartbeatInfo, inspectReasonText, mergeRunSnapshot, runIsActive,
  runIsFailed, runStatusLabel, runningRunById, sortKanbanRuns,
} from './kanban-phase3-logic';
import { KanbanLoading, PaperRow, PersonLabel, SectionTitle } from './parts';

export interface TaskRunsProps {
  task: KanbanTask;
  runs: KanbanRun[];
  workflow: KanbanWorkflow;
  readOnly: boolean;
  api: KanbanApi;
  onChanged: () => Promise<void>;
  onWriteError: (error: unknown) => unknown;
  onToast: (message: string) => void;
}

const SLOW_RUN_LABEL = '実行中';

export function TaskRuns({
  task, runs, workflow, readOnly, api, onChanged, onWriteError, onToast,
}: TaskRunsProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const sorted = useMemo(() => sortKanbanRuns(runs), [runs]);

  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [inspectRunId, setInspectRunId] = useState<number | null>(null);
  const [runDetail, setRunDetail] = useState<KanbanRun | null>(null);
  const [inspect, setInspect] = useState<KanbanRunInspect | null>(null);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [terminateAskId, setTerminateAskId] = useState<number | null>(null);
  const seqRef = useRef(0);
  const terminateBusyRef = useRef(false);
  const inspectEndedRef = useRef<number | null>(null);

  // The parent updates `runs` via live sync: the latest prop row overrides the
  // opened snapshot so an ended run never keeps showing a stale "実行中".
  const selectedRow = useMemo(
    () => (inspectRunId == null ? null : runs.find((run) => run.id === inspectRunId) ?? null),
    [runs, inspectRunId],
  );
  const shownRun = useMemo(() => mergeRunSnapshot(runDetail, selectedRow), [runDetail, selectedRow]);
  const selectedEnded = selectedRow != null && !runIsActive(selectedRow);

  const closeInspect = () => {
    seqRef.current++;
    inspectEndedRef.current = null;
    setInspectRunId(null);
    setRunDetail(null);
    setInspect(null);
    setSheetLoading(false);
    setSheetError(null);
    setInspectError(null);
  };

  // Cancel a pending terminate confirmation once its pinned run is no longer
  // running (ended or replaced), never falling through to a different run.
  // Declared before the task reset so switching tasks clears any stale notice.
  useEffect(() => {
    if (terminateAskId == null) return;
    if (runningRunById(runs, terminateAskId)) return;
    const endedId = terminateAskId;
    setTerminateAskId(null);
    setError(`実行 #${endedId} はすでに終了しています。最新の状態を読み込み直してください。`);
  }, [runs, terminateAskId]);

  useEffect(() => {
    seqRef.current++;
    inspectEndedRef.current = null;
    terminateBusyRef.current = false;
    setExpanded({});
    setError(null);
    setInspectRunId(null);
    setRunDetail(null);
    setInspect(null);
    setSheetLoading(false);
    setSheetError(null);
    setInspectError(null);
    setTerminateAskId(null);
  }, [task.id]);

  useEffect(() => {
    if (readOnly) setTerminateAskId(null);
  }, [readOnly]);

  // If the inspected run ends while its sheet is open, refresh the inspect
  // payload once so live psutil stats are replaced by the ended reason.
  useEffect(() => {
    if (inspectRunId == null || !selectedEnded || !inspect || inspect.alive !== true) return;
    if (inspectEndedRef.current === inspectRunId) return;
    inspectEndedRef.current = inspectRunId;
    const seq = seqRef.current;
    void (async () => {
      try {
        const next = await api.inspectRun(inspectRunId);
        if (seq !== seqRef.current) return;
        setInspect(next);
      } catch (e) {
        if (seq !== seqRef.current) return;
        setInspectError(describeKanbanFailure(e, workflow));
      }
    })();
  }, [api, inspect, inspectRunId, selectedEnded, workflow]);

  const openInspect = (run: KanbanRun) => {
    const seq = ++seqRef.current;
    setInspectRunId(run.id);
    setRunDetail(run);
    setInspect(null);
    setSheetLoading(true);
    setSheetError(null);
    setInspectError(null);
    void (async () => {
      const [runRes, inspectRes] = await Promise.allSettled([api.fetchRun(run.id), api.inspectRun(run.id)]);
      if (seq !== seqRef.current) return;
      if (runRes.status === 'fulfilled') setRunDetail(runRes.value);
      else setSheetError(describeKanbanFailure(runRes.reason, workflow));
      if (inspectRes.status === 'fulfilled') setInspect(inspectRes.value);
      else setInspectError(describeKanbanFailure(inspectRes.reason, workflow));
      setSheetLoading(false);
    })();
  };

  const requestTerminate = () => {
    if (readOnly || !shownRun) return;
    const latestActive = runningRunById(runs, shownRun.id);
    if (!latestActive) return;
    closeInspect();
    setTerminateAskId(latestActive.id);
  };

  const confirmTerminate = async () => {
    const targetId = terminateAskId;
    if (targetId == null || readOnly || terminateBusyRef.current) return;
    setTerminateAskId(null);
    if (!runningRunById(runs, targetId)) {
      setError(`実行 #${targetId} はすでに終了しています。最新の状態を読み込み直してください。`);
      return;
    }
    terminateBusyRef.current = true;
    setError(null);
    try {
      await api.terminateRun(targetId);
      onToast('実行を停止しました');
      await onChanged();
    } catch (e) {
      onWriteError(e);
      setError(describeKanbanFailure(e, workflow));
    } finally {
      terminateBusyRef.current = false;
    }
  };

  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const canStop = !readOnly && !!shownRun && !!runningRunById(runs, shownRun.id);
  const shownActive = !!shownRun && runIsActive(shownRun);
  const heartbeat = heartbeatInfo(shownRun?.last_heartbeat_at, nowMs);
  const metadataText = formatRunMetadata(shownRun?.metadata);
  const outcomeText = shownRun?.outcome
    ? `${runStatusLabel({ status: shownRun.outcome, outcome: shownRun.outcome })}（${shownRun.outcome}）`
    : '';
  const sheetScrollMax = Math.max(180, Math.min(height * 0.62, height - 250));
  const inspectMemory = inspect
    ? [
      inspect.memory_rss_bytes != null ? `RSS ${formatAttachmentSize(inspect.memory_rss_bytes)}` : '',
      inspect.memory_vms_bytes != null ? `VMS ${formatAttachmentSize(inspect.memory_vms_bytes)}` : '',
    ].filter(Boolean).join(' / ')
    : '';
  const cmdline = inspect?.cmdline?.length ? inspect.cmdline.join(' ') : '';

  return (
    <View>
      {error ? (
        <View style={{ marginBottom: 10 }}>
          <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} />
        </View>
      ) : null}

      {sorted.length ? (
        <View style={{ paddingTop: 2 }}>
          {sorted.map((run, index) => {
            const failed = runIsFailed(run);
            const statusText = runStatusLabel(run);
            const startText = formatTaskTime(run.started_at);
            const ended = run.ended_at != null;
            const endText = ended ? formatTaskTime(run.ended_at) : '';
            const duration = formatRunDuration(run.started_at, ended ? run.ended_at : nowSec);
            const isExpanded = expanded[run.id] === true;
            const texts = [run.error, run.summary && run.summary !== run.error ? run.summary : ''].filter(Boolean) as string[];
            const canExpand = texts.some((text) => isLongKanbanText(text, 70, 3));
            const timing = ended
              ? `終了 ${endText || '不明'}${duration ? `・${duration}` : ''}`
              : `${SLOW_RUN_LABEL}${duration ? `・${duration}` : ''}`;
            return (
              <View key={run.id}>
                <PaperRow
                  first={index === 0}
                  title={`実行 #${run.id}`}
                  subtitle={`${startText ? `開始 ${startText}` : '開始 不明'}・${timing}`}
                  right={(
                    <Text style={{ ...fontStyle('700'), fontSize: 13.5, lineHeight: 20, color: failed ? theme.red : theme.fg2 }}>
                      {statusText}
                    </Text>
                  )}
                  accessibilityLabel={`実行 #${run.id}、${statusText}${run.profile ? `、${run.profile}` : ''}、タップで詳細を表示`}
                  onPress={() => openInspect(run)}
                />
                {texts.length ? (
                  <View style={{ paddingBottom: 12, gap: 4 }}>
                    {run.error ? (
                      <Text selectable numberOfLines={isExpanded ? undefined : 3}
                        style={{ ...fontStyle('400'), fontSize: 13.5, lineHeight: 20, color: theme.red }}>
                        {run.error}
                      </Text>
                    ) : null}
                    {run.summary && run.summary !== run.error ? (
                      <Text selectable numberOfLines={isExpanded ? undefined : 3}
                        style={{ ...fontStyle('400'), fontSize: 13.5, lineHeight: 20, color: theme.fg2 }}>
                        {run.summary}
                      </Text>
                    ) : null}
                    {canExpand ? (
                      <Tap accessibilityLabel={isExpanded ? `実行 #${run.id} の詳細を折りたたむ` : `実行 #${run.id} の詳細を表示`}
                        onPress={() => setExpanded((prev) => ({ ...prev, [run.id]: !isExpanded }))}
                        style={{ alignSelf: 'flex-start', minHeight: 36, justifyContent: 'center', paddingRight: 10 }}>
                        <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
                          {isExpanded ? '折りたたむ' : 'もっと見る'}
                        </Text>
                      </Tap>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : (
        <Text style={{ paddingHorizontal: 2, paddingTop: 2, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          実行履歴はまだありません。
        </Text>
      )}

      <BottomSheet
        visible={inspectRunId !== null}
        onClose={closeInspect}
        title={shownRun ? `実行 #${shownRun.id}` : '実行'}>
        <ScrollView style={{ maxHeight: sheetScrollMax }} showsVerticalScrollIndicator={false}
          contentContainerStyle={{ gap: 12, paddingTop: 4, paddingBottom: 8 }}>
          {sheetError ? <Notice tone="error" text={sheetError} action="閉じる" onAction={() => setSheetError(null)} /> : null}
          {shownRun ? (
            <>
              <View>
                <MetaRow first label="状態" value={runStatusLabel(shownRun)} />
                {outcomeText ? <MetaRow label="結果" value={outcomeText} /> : null}
                <MetaRow label="プロファイル">
                  <PersonLabel name={shownRun.profile} unassigned="プロファイル不明" size={20}
                    textStyle={{ fontSize: 14, lineHeight: 20, color: theme.fg2 }} />
                </MetaRow>
                <MetaRow label="開始" value={formatTaskTime(shownRun.started_at) || '不明'} />
                <MetaRow label="終了" value={shownRun.ended_at != null ? (formatTaskTime(shownRun.ended_at) || '不明') : '実行中'} />
                <MetaRow label="所要時間"
                  value={formatRunDuration(shownRun.started_at, shownRun.ended_at ?? nowSec) || '—'} />
                {shownRun.worker_pid != null ? (
                  <MetaRow label="ワーカー PID" value={String(shownRun.worker_pid)} />
                ) : null}
                {shownRun.step_key ? (
                  <MetaRow label="ステップ" value={shownRun.step_key} mono />
                ) : null}
                {shownRun.last_heartbeat_at != null ? (
                  <MetaRow label="最後の心拍">
                    <Text style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 21, color: shownActive && heartbeat.stale ? theme.red : theme.fg }}>
                      {heartbeat.label.replace(/^Heartbeat\s*/, '')}
                    </Text>
                  </MetaRow>
                ) : null}
                {metadataText ? <MetaRow label="メタデータ" value={metadataText} mono /> : null}
              </View>

              {shownRun.error ? (
                <View style={{ gap: 8 }}>
                  <SectionTitle>エラー</SectionTitle>
                  <Notice tone="error" text={shownRun.error} />
                </View>
              ) : null}
              {shownRun.summary && shownRun.summary !== shownRun.error ? (
                <View style={{ gap: 6 }}>
                  <SectionTitle>サマリー</SectionTitle>
                  <Text selectable style={{ paddingHorizontal: 2, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg }}>
                    {shownRun.summary}
                  </Text>
                </View>
              ) : null}

              <View style={{ gap: 6 }}>
                <SectionTitle>プロセス情報</SectionTitle>
                {sheetLoading && !inspect ? <KanbanLoading label="実行を検査しています" /> : null}
                {inspectError ? <Notice tone="error" text={inspectError} action="閉じる" onAction={() => setInspectError(null)} /> : null}
                {inspect ? (
                  inspect.alive ? (
                    inspect.error ? (
                      <Notice tone="error" text={`プロセス情報を取得できませんでした（${inspect.error}）`} />
                    ) : (
                      <View>
                        <MetaRow first label="PID" value={inspect.pid != null ? String(inspect.pid) : '—'} />
                        <MetaRow label="CPU"
                          value={inspect.cpu_percent != null && Number.isFinite(inspect.cpu_percent) ? `${inspect.cpu_percent.toFixed(1)}%` : '—'} />
                        <MetaRow label="メモリ" value={inspectMemory || '—'} />
                        <MetaRow label="スレッド" value={inspect.num_threads != null ? String(inspect.num_threads) : '—'} />
                        <MetaRow label="FD" value={inspect.num_fds != null ? String(inspect.num_fds) : '—'} />
                        {inspect.status ? <MetaRow label="状態" value={inspect.status} /> : null}
                        {inspect.create_time != null && Number.isFinite(inspect.create_time) ? (
                          <MetaRow label="起動時刻" value={formatTaskTime(inspect.create_time) || String(inspect.create_time)} />
                        ) : null}
                        {cmdline ? <MetaRow label="コマンド" mono value={cmdline} /> : null}
                      </View>
                    )
                  ) : (
                    <Note icon="info">
                      {`${inspectReasonText(inspect.reason)}${inspect.pid != null ? `（PID: ${inspect.pid}）` : ''}`}
                    </Note>
                  )
                ) : null}
              </View>
            </>
          ) : null}
        </ScrollView>
        <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
          <SecondaryButton label="閉じる" onPress={closeInspect} />
          {canStop ? <DangerButton label="実行停止" icon="square" onPress={requestTerminate} /> : null}
        </View>
      </BottomSheet>

      <ConfirmDialog
        visible={terminateAskId != null && !readOnly}
        title="実行を停止しますか？"
        body={terminateAskId != null ? `実行 #${terminateAskId} のワーカーを停止し、タスクをキューに戻します。` : ''}
        confirmLabel="停止する"
        confirmIcon="square"
        onCancel={() => { if (!terminateBusyRef.current) setTerminateAskId(null); }}
        onConfirm={() => void confirmTerminate()}
      />
    </View>
  );
}
