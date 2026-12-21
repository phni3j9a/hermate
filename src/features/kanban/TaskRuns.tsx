// 実行履歴 for the task detail: newest-first runs with status badge, profile,
// start/end/duration and expandable error/summary. Tapping a run opens the run
// inspect sheet (`GET /runs/{id}` + `GET /runs/{id}/inspect`) with live psutil
// stats (or the ended/no-pid reason) and a confirmed 実行停止 when running and
// writable. Reads stay available while read-only; write UI disappears.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, BottomSheet, Card, ConfirmDialog, DangerButton, PressableRow, SecondaryButton, Separator, Tap,
} from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanRun, KanbanRunInspect, KanbanTask, KanbanWorkflow } from '../../hermes/kanban/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Note, Notice } from '../connectors/parts';
import { MetaRow } from './detail-parts';
import {
  describeKanbanFailure, formatAttachmentSize, formatTaskTime, isLongKanbanText,
} from './kanban-logic';
import {
  formatRunDuration, inspectReasonText, runIsActive, runIsFailed, runStatusLabel, sortKanbanRuns,
} from './kanban-phase3-logic';
import { KanbanLoading, PersonLabel, SectionTitle } from './parts';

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
  const [terminateAsk, setTerminateAsk] = useState<KanbanRun | null>(null);
  const seqRef = useRef(0);
  const terminateBusyRef = useRef(false);

  const closeInspect = () => {
    seqRef.current++;
    setInspectRunId(null);
    setRunDetail(null);
    setInspect(null);
    setSheetLoading(false);
    setSheetError(null);
    setInspectError(null);
  };

  useEffect(() => {
    seqRef.current++;
    terminateBusyRef.current = false;
    setExpanded({});
    setError(null);
    setInspectRunId(null);
    setRunDetail(null);
    setInspect(null);
    setSheetLoading(false);
    setSheetError(null);
    setInspectError(null);
    setTerminateAsk(null);
  }, [task.id]);

  useEffect(() => {
    if (readOnly) setTerminateAsk(null);
  }, [readOnly]);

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
    if (readOnly || !runDetail || !runIsActive(runDetail)) return;
    const target = runDetail;
    closeInspect();
    setTerminateAsk(target);
  };

  const confirmTerminate = async () => {
    const target = terminateAsk;
    if (!target || readOnly || terminateBusyRef.current) return;
    setTerminateAsk(null);
    terminateBusyRef.current = true;
    setError(null);
    try {
      await api.terminateRun(target.id);
      onToast('実行を停止しました');
      await onChanged();
    } catch (e) {
      onWriteError(e);
      setError(describeKanbanFailure(e, workflow));
    } finally {
      terminateBusyRef.current = false;
    }
  };

  const nowSec = Math.floor(Date.now() / 1000);
  const canStop = !readOnly && !!runDetail && runIsActive(runDetail);
  const sheetScrollMax = Math.max(180, Math.min(height * 0.62, height - 250));
  const inspectMemory = inspect
    ? [
      inspect.memory_rss_bytes != null ? `RSS ${formatAttachmentSize(inspect.memory_rss_bytes)}` : '',
      inspect.memory_vms_bytes != null ? `VMS ${formatAttachmentSize(inspect.memory_vms_bytes)}` : '',
    ].filter(Boolean).join(' / ')
    : '';
  const cmdline = inspect?.cmdline?.length ? inspect.cmdline.join(' ') : '';

  return (
    <View style={{ gap: 8 }}>
      <View style={{ paddingHorizontal: 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <SectionTitle style={{ paddingHorizontal: 0 }}>実行履歴</SectionTitle>
        <Text accessibilityLabel={`実行 ${sorted.length} 件`}
          style={{ ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {sorted.length} 件
        </Text>
      </View>

      {error ? <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} /> : null}

      {sorted.length ? (
        <Card>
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
            return (
              <View key={run.id}>
                {index > 0 ? <Separator left={12} /> : null}
                <PressableRow
                  accessibilityLabel={`実行 #${run.id}、${statusText}${run.profile ? `、${run.profile}` : ''}、タップで詳細を表示`}
                  onPress={() => openInspect(run)}
                  style={{ paddingHorizontal: 12, paddingTop: 10, paddingBottom: 8, gap: 6 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <View style={{ height: 22, paddingHorizontal: 8, borderRadius: 11, backgroundColor: failed ? theme.red_t : theme.fill2, justifyContent: 'center' }}>
                      <Text style={{ fontSize: 11.5, ...fontStyle('600'), lineHeight: 16, color: failed ? theme.red : theme.fg }}>{statusText}</Text>
                    </View>
                    <Text style={{ ...TABULAR_NUMS, ...fontStyle('500'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>{`#${run.id}`}</Text>
                    <PersonLabel name={run.profile} unassigned="プロファイル不明" size={16}
                      textStyle={{ fontSize: 12.5, ...fontStyle('500'), lineHeight: 18, color: theme.fg2 }} />
                    <View style={{ flex: 1 }} />
                    <AppIcon name="chevron-right" size={15} strokeWidth={2.2} color={theme.fg2} />
                  </View>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, rowGap: 2 }}>
                    <Text style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>
                      {`開始 ${startText || '不明'}`}
                    </Text>
                    <Text style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>
                      {ended
                        ? `終了 ${endText || '不明'}${duration ? `・${duration}` : ''}`
                        : `${SLOW_RUN_LABEL}${duration ? `・${duration}` : ''}`}
                    </Text>
                  </View>
                </PressableRow>
                {texts.length ? (
                  <View style={{ paddingHorizontal: 12, paddingBottom: 10, gap: 4 }}>
                    {run.error ? (
                      <Text selectable numberOfLines={isExpanded ? undefined : 3}
                        style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.red }}>
                        {run.error}
                      </Text>
                    ) : null}
                    {run.summary && run.summary !== run.error ? (
                      <Text selectable numberOfLines={isExpanded ? undefined : 3}
                        style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: failed ? theme.fg : theme.fg2 }}>
                        {run.summary}
                      </Text>
                    ) : null}
                    {canExpand ? (
                      <Tap accessibilityLabel={isExpanded ? `実行 #${run.id} の詳細を折りたたむ` : `実行 #${run.id} の詳細を表示`}
                        onPress={() => setExpanded((prev) => ({ ...prev, [run.id]: !isExpanded }))}
                        style={{ alignSelf: 'flex-start', minHeight: 36, justifyContent: 'center', paddingRight: 10 }}>
                        <Text style={{ ...fontStyle('600'), fontSize: 12.5, lineHeight: 18, color: theme.blue }}>
                          {isExpanded ? '折りたたむ' : 'もっと見る'}
                        </Text>
                      </Tap>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })}
        </Card>
      ) : (
        <Text style={{ paddingHorizontal: 4, ...fontStyle('400'), fontSize: 13.5, lineHeight: 21, color: theme.fg2 }}>
          実行履歴はまだありません。
        </Text>
      )}

      <BottomSheet
        visible={inspectRunId !== null}
        onClose={closeInspect}
        title={runDetail ? `実行 #${runDetail.id}` : '実行'}>
        <ScrollView style={{ maxHeight: sheetScrollMax }} showsVerticalScrollIndicator={false}
          contentContainerStyle={{ gap: 12, paddingTop: 4, paddingBottom: 8 }}>
          {sheetError ? <Notice tone="error" text={sheetError} action="閉じる" onAction={() => setSheetError(null)} /> : null}
          {runDetail ? (
            <>
              <Card>
                <MetaRow first label="状態" value={runStatusLabel(runDetail)} />
                <MetaRow label="プロファイル">
                  <PersonLabel name={runDetail.profile} unassigned="プロファイル不明" size={20}
                    textStyle={{ fontSize: 14, lineHeight: 20, color: theme.fg2 }} />
                </MetaRow>
                <MetaRow label="開始" value={formatTaskTime(runDetail.started_at) || '不明'} />
                <MetaRow label="終了" value={runDetail.ended_at != null ? (formatTaskTime(runDetail.ended_at) || '不明') : '実行中'} />
                <MetaRow label="所要時間"
                  value={formatRunDuration(runDetail.started_at, runDetail.ended_at ?? nowSec) || '—'} />
                {runDetail.worker_pid != null ? (
                  <MetaRow label="ワーカー PID" value={String(runDetail.worker_pid)} />
                ) : null}
              </Card>

              {runDetail.error ? (
                <View style={{ gap: 6 }}>
                  <SectionTitle style={{ paddingHorizontal: 2 }}>エラー</SectionTitle>
                  <Notice tone="error" text={runDetail.error} />
                </View>
              ) : null}
              {runDetail.summary && runDetail.summary !== runDetail.error ? (
                <View style={{ gap: 6 }}>
                  <SectionTitle style={{ paddingHorizontal: 2 }}>サマリー</SectionTitle>
                  <Text selectable style={{ paddingHorizontal: 2, ...fontStyle('400'), fontSize: 13.5, lineHeight: 21, color: theme.fg }}>
                    {runDetail.summary}
                  </Text>
                </View>
              ) : null}

              <View style={{ gap: 6 }}>
                <SectionTitle style={{ paddingHorizontal: 2 }}>プロセス情報</SectionTitle>
                {sheetLoading && !inspect ? <KanbanLoading label="実行を検査しています" /> : null}
                {inspectError ? <Notice tone="error" text={inspectError} action="閉じる" onAction={() => setInspectError(null)} /> : null}
                {inspect ? (
                  inspect.alive ? (
                    inspect.error ? (
                      <Notice tone="error" text={`プロセス情報を取得できませんでした（${inspect.error}）`} />
                    ) : (
                      <Card>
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
                      </Card>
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
        visible={!!terminateAsk && !readOnly}
        title="実行を停止しますか？"
        body={terminateAsk ? `実行 #${terminateAsk.id} のワーカーを停止し、タスクをキューに戻します。` : ''}
        confirmLabel="停止する"
        confirmIcon="square"
        onCancel={() => { if (!terminateBusyRef.current) setTerminateAsk(null); }}
        onConfirm={() => void confirmTerminate()}
      />
    </View>
  );
}
