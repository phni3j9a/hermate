import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, ScrollView, Text, View } from 'react-native';
import {
  AppIcon, AppSwitch, BottomSheet, ConfirmDialog, EmptyState, HeaderCircleButton, Separator, Spinner, StatusDot, Tap,
  type ConfirmDialogProps,
} from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { AutomationItem, Heading, Note, ProcessRow, SectionNotice, StopButton, SubagentSummary } from './ExecutionRows';
import { SubagentDetail } from './SubagentDetail';
import { isSubagentRunning } from './logic';
import type { ActionResult, SectionState } from './types';
import { useExecution, useSubagentTail, type UseExecutionResult } from './useExecution';

type Action = () => Promise<ActionResult>;
type Confirmation = Pick<ConfirmDialogProps, 'title' | 'body' | 'confirmIcon' | 'confirmLabel'> & { action: Action };
const PAUSE_NOTE = '全セッションが対象です。実行中のサブエージェントは停止しません。';
const EMPTY_TITLE = '実行中のアクティビティはありません';
const ACTIVE_AUTOMATION = ['active', 'running', 'executing', 'in_progress', 'waiting', 'awaiting', 'awaiting_response', 'queued'];

function Section<T extends { id: string } | { kind: string }>({ title, section, retry, action, children }: {
  title: string; section: SectionState<T[]>; retry: () => void; action?: React.ReactNode; children: (item: T) => React.ReactNode;
}) {
  const { theme } = useTheme();
  return <View>
    <Heading title={title}>{action}</Heading>
    {section.status === 'ready' && section.data?.length ? (
      <View style={{ borderRadius: 18, overflow: 'hidden', backgroundColor: theme.fill }}>
        {section.data.map((item, i) => <React.Fragment key={'id' in item ? item.id : item.kind}>
          {i > 0 && <Separator left={12} />}
          {children(item)}
        </React.Fragment>)}
      </View>
    ) : <View style={{ paddingHorizontal: 4, paddingVertical: 4 }}>
      {section.status === 'ready' ? <Note>該当なし</Note> : <SectionNotice section={section} label={title} retry={retry} />}
    </View>}
  </View>;
}

function Overview({ execution, saving, openDetail, confirm, resume, retry }: {
  execution: UseExecutionResult; saving: boolean; openDetail: (id: string) => void; confirm: (dialog: Confirmation) => void;
  resume: () => void; retry: () => void;
}) {
  const { theme } = useTheme();
  const { subagents, processes, automation, delegation } = execution;
  const idle = !execution.running && subagents.status === 'ready' && processes.status === 'ready'
    && (automation.status === 'unavailable' || (automation.status === 'ready'
      && !automation.data?.some(row => ACTIVE_AUTOMATION.includes(row.status))));
  const showSubagents = !idle || !!subagents.data?.length;
  const showProcesses = !idle || !!processes.data?.length;
  const showAutomation = automation.status !== 'unavailable' && (automation.status !== 'ready' || !!automation.data?.length);
  const compact = showSubagents || showProcesses || showAutomation;
  const stopAll = processes.status === 'ready' && processes.data?.some(p => p.running)
    ? <StopButton target="この会話のプロセス" label="すべて停止" pending={execution.pendingStop} disabled={saving}
        onPress={() => confirm({ title: 'すべて停止しますか？', confirmIcon: 'square', confirmLabel: 'すべて停止',
          body: 'この会話のバックグラウンドプロセスをすべて停止します。\n非同期の委任も中断されます。', action: execution.stopAll })} /> : null;
  return <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 12, paddingTop: 4, paddingBottom: 4 }}>
    {idle && (compact ? <Text accessibilityRole="header" accessibilityLiveRegion="polite"
      style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg, textAlign: 'center', paddingVertical: 8 }}>
      {EMPTY_TITLE}
    </Text> : <EmptyState icon="activity" title={EMPTY_TITLE} body="この会話の委任やプロセスを表示します。"
      style={{ flex: 0, paddingHorizontal: 0, paddingVertical: 36 }} />)}
    {showSubagents && <Section title="サブエージェント" section={subagents} retry={retry}>
      {agent => <SubagentSummary agent={agent} onPress={() => openDetail(agent.id)} />}
    </Section>}
    {showProcesses && <Section title="バックグラウンドプロセス" section={processes} retry={retry} action={stopAll}>
      {process => <ProcessRow process={process} pending={execution.pendingKill.has(process.id)} disabled={saving}
        onStop={() => confirm({ title: 'プロセスを停止しますか？', confirmIcon: 'square', confirmLabel: '停止',
          body: process.command, action: () => execution.killProcess(process.id) })} />}
    </Section>}
    {showAutomation && <Section title="自動化" section={automation} retry={retry}>
      {row => <AutomationItem row={row} />}
    </Section>}
    {delegation.status === 'ready' && delegation.data ? <View style={{ paddingHorizontal: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text style={{ flex: 1, ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>新規委任を一時停止</Text>
        {execution.pendingDelegation && <Spinner size={16} />}
        <AppSwitch label="全セッションで新規委任を一時停止" disabled={saving} value={delegation.data.paused}
          onValueChange={paused => paused ? confirm({ title: '新規委任を一時停止しますか？', body: PAUSE_NOTE,
            confirmIcon: 'pause', confirmLabel: '一時停止', action: () => execution.setDelegationPaused(true) }) : resume()} />
      </View>
      <Note>{PAUSE_NOTE}</Note>
    </View> : delegation.status !== 'unavailable' && <View style={{ paddingHorizontal: 4 }}>
      <Heading title="新規委任" />
      <SectionNotice section={delegation} label="委任の状態" retry={retry} />
    </View>}
  </ScrollView>;
}

/** The header owns its modal so polling never re-renders the chat transcript or composer. */
export function ExecutionButton({ profile, sessionId, busy, live, open, setOpen, notify, toast }: {
  profile: string; sessionId: string; busy: boolean; live: boolean; open: boolean;
  setOpen: (open: boolean) => void; notify: (message: string) => void; toast: React.ReactNode;
}) {
  const { theme } = useTheme();
  const execution = useExecution({ profile, sessionId, busy, active: open });
  const running = execution.running || live;
  const [selected, setSelected] = useState<string | null>(null);
  const agent = execution.subagents.data?.find(a => a.id === selected);
  const tail = useSubagentTail({ profile, sessionId, subagentId: agent?.origin === 'subagent' ? agent.id : null,
    active: open, running: isSubagentRunning(agent?.status) });
  const [dialog, setDialog] = useState<Confirmation | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Preserve the copy (not the active action) through the closing animation.
  const last = useRef(dialog);
  if (dialog || !open) last.current = dialog;
  const copy = last.current;

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try { await Promise.all([execution.refresh(), tail.refresh()]); }
    finally { setRefreshing(false); }
  };
  const run = async (action: Action) => {
    if (saving) return false;
    setSaving(true);
    try {
      const result = await action();
      if (mounted.current) notify(result.message);
      return result.ok;
    } finally { setSaving(false); }
  };
  const back = () => { Keyboard.dismiss(); setSelected(null); };
  return <View>
    <HeaderCircleButton icon="activity" iconSize={21} label={running ? '実行状況を開く、実行中の作業あり' : '実行状況を開く'}
      accessibilityState={{ expanded: open }} onPress={() => { back(); setOpen(true); }} />
    {running && <View pointerEvents="none" style={{ position: 'absolute', top: 4, right: 4, padding: 2, borderRadius: 6, backgroundColor: theme.bg }}>
      <StatusDot tone="busy" />
    </View>}
    <BottomSheet visible={open} title={agent ? '実行の詳細' : '実行状況'} onBack={agent ? back : undefined}
      onClose={() => { Keyboard.dismiss(); setOpen(false); }}
      headerAction={<Tap accessibilityLabel="実行状況を更新" accessibilityState={{ disabled: refreshing, busy: refreshing }} disabled={refreshing}
        onPress={refresh} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        {refreshing ? <Spinner size={18} /> : <AppIcon name="refresh-cw" size={19} />}
      </Tap>}>
      {agent ? <SubagentDetail key={agent.id} agent={agent} execution={execution} tail={tail} saving={saving} retry={refresh}
        onSend={text => run(() => execution.steer(agent.id, text))}
        onStop={() => setDialog({ title: 'サブエージェントを停止しますか？', body: agent.goal || agent.id,
          confirmIcon: 'square', confirmLabel: '停止', action: () => execution.interrupt(agent.id) })} />
      : <Overview execution={execution} saving={saving} openDetail={setSelected} retry={refresh} confirm={setDialog}
          resume={() => void run(() => execution.setDelegationPaused(false))} />}
      {open && toast}
      {copy && <ConfirmDialog visible={!!dialog} title={copy.title} body={copy.body} confirmLabel={copy.confirmLabel} confirmIcon={copy.confirmIcon}
        onCancel={() => setDialog(null)} onConfirm={() => { setDialog(null); if (dialog) void run(dialog.action); }} />}
    </BottomSheet>
  </View>;
}
