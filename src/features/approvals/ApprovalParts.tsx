// Shared approval-card pieces (facts, notices, file diff, job checklist) used by the chat cards and the Inbox.
// Presentation comes from the pure helpers in `approval-card.ts`, so both screens word and order them alike.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { AppIcon, Tap } from '../../components';
import { fontStyle, mix, TABULAR_NUMS, useTheme } from '../../theme';
import {
  approvalFacts, approvalFileDiffPresentation, approvalNotices, approvalSelectionSummary,
  defaultApprovalSelection, normalizeApprovalSelection, toggleApprovalJob,
  type ApprovalDetails, type ApprovalFileDiff, type ApprovalJob,
} from './approval-card';

export function ApprovalNotices({ card, kind, now, style }: {
  card: ApprovalDetails & { kind?: 'approval' | 'clarify' };
  kind?: 'approval' | 'clarify';
  now?: number;
  style?: object;
}) {
  const { theme } = useTheme();
  const notices = approvalNotices(card, kind ?? card.kind ?? 'approval', now ?? Date.now());
  if (!notices.length) return null;
  return (
    <View style={[{ gap: 5 }, style]}>
      {notices.map((notice) => (
        <View key={notice.text} accessibilityRole={notice.tone === 'warn' ? 'alert' : undefined}
          style={{
            flexDirection: 'row', alignItems: 'flex-start', gap: 6,
            ...(notice.tone === 'warn' ? {
              paddingVertical: 7, paddingHorizontal: 10, borderRadius: 12, backgroundColor: theme.warnbg,
            } : null),
          }}>
          <View style={{ height: 20, justifyContent: 'center' }}>
            <AppIcon name={notice.tone === 'warn' ? 'circle-alert' : 'info'} size={14} strokeWidth={2.2}
              color={notice.tone === 'warn' ? theme.warn : theme.fg2} />
          </View>
          <Text style={{
            flex: 1, minWidth: 0, ...fontStyle(notice.tone === 'warn' ? '600' : '400'), fontSize: 13, lineHeight: 20,
            color: notice.tone === 'warn' ? theme.warn : theme.fg2,
          }}>{notice.text}</Text>
        </View>
      ))}
    </View>
  );
}

export function ApprovalFacts({ card, style }: { card: ApprovalDetails; style?: object }) {
  const { theme } = useTheme();
  const facts = approvalFacts(card);
  const hasDetail = !!facts.effect || !!facts.runsOn || facts.boundaryLines.length > 0;
  if (!facts.kindLabel && !facts.why && !hasDetail) return null;
  return (
    <View style={[{ gap: 7 }, style]}>
      {facts.kindLabel ? (
        <View style={{ alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, backgroundColor: theme.fill2 }}>
          <Text style={{ ...fontStyle('600'), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>{facts.kindLabel}</Text>
        </View>
      ) : null}
      {facts.why ? (
        <Text selectable style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 20, color: theme.fg }}>{facts.why}</Text>
      ) : null}
      {hasDetail ? (
        <View style={{ gap: 7, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 14, backgroundColor: theme.codebg }}>
          {facts.effect ? (
            <View style={{ gap: 2 }}>
              <Text style={{ ...fontStyle('700'), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>{facts.effect.title}</Text>
              {facts.effect.lines.map((line, i) => (
                <Text key={i} selectable style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg }}>{line}</Text>
              ))}
            </View>
          ) : null}
          {facts.runsOn || facts.boundaryLines.length ? (
            <View style={{ gap: 2 }}>
              {facts.runsOn ? (
                <Text selectable style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 20, color: theme.fg }}>{facts.runsOn}</Text>
              ) : null}
              {facts.boundaryLines.map((line, i) => (
                <Text key={i} selectable style={{ ...fontStyle(), fontSize: 12.5, lineHeight: 19, color: theme.fg2 }}>{line}</Text>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const DIFF_PREVIEW_LINES = 10;

export function ApprovalDiffView({ fileDiff, command }: { fileDiff: ApprovalFileDiff; command?: string | null }) {
  const { theme } = useTheme();
  const info = useMemo(
    () => approvalFileDiffPresentation(fileDiff),
    [fileDiff.path, fileDiff.diff, fileDiff.partial],
  );
  const [all, setAll] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  useEffect(() => { setAll(false); setShowOriginal(false); }, [fileDiff.path, fileDiff.diff, command]);
  const truncated = info.lines.length > DIFF_PREVIEW_LINES;
  const shown = all ? info.lines : info.lines.slice(0, DIFF_PREVIEW_LINES);
  const renderLines = (lines: typeof info.lines) => lines.map((line, i) => (
    <View key={i} style={{
      borderRadius: 4,
      backgroundColor: line.kind === 'add' ? mix(theme.green, theme.codebg, 0.16)
        : line.kind === 'remove' ? mix(theme.warn, theme.codebg, 0.13) : undefined,
      paddingHorizontal: 2,
    }}>
      <Text selectable style={{ ...fontStyle('400', true), fontSize: 12, lineHeight: 18, color: line.kind === 'context' ? theme.fg2 : theme.fg }}>
        <Text style={{ color: line.kind === 'add' ? theme.green : line.kind === 'remove' ? theme.warn : theme.fg2 }}>
          {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
        </Text>
        {line.text}
      </Text>
    </View>
  ));
  return (
    <View accessibilityLabel="ファイルの変更" style={{ marginTop: 10, gap: 6, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 14, backgroundColor: theme.codebg }}>
      <View style={{ gap: 2 }}>
        <Text selectable style={{ ...fontStyle('500', true), fontSize: 12.5, lineHeight: 18, color: theme.fg }}>{info.path}</Text>
        <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 12, lineHeight: 18, color: theme.fg2 }}>{info.summary}</Text>
        {info.partialNote ? (
          <Text style={{ ...fontStyle(), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>{info.partialNote}</Text>
        ) : null}
      </View>
      {info.lines.length ? (
        all && truncated ? (
          <ScrollView nestedScrollEnabled showsVerticalScrollIndicator style={{ maxHeight: 240 }}
            contentContainerStyle={{ gap: 1 }}>
            {renderLines(info.lines)}
          </ScrollView>
        ) : (
          <View style={{ gap: 1 }}>{renderLines(shown)}</View>
        )
      ) : null}
      {truncated ? (
        <Tap accessibilityRole="button" accessibilityLabel={all ? '差分を折りたたむ' : `差分をすべて表示、全 ${info.lines.length} 行`}
          accessibilityState={{ expanded: all }} onPress={() => setAll((value) => !value)}
          style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', paddingHorizontal: 2 }}>
          <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg }}>
            {all ? '差分を折りたたむ' : `差分をすべて表示（全 ${info.lines.length} 行）`}
          </Text>
        </Tap>
      ) : null}
      {fileDiff.partial && command?.trim() ? (
        <View>
          <Tap accessibilityRole="button" accessibilityState={{ expanded: showOriginal }}
            onPress={() => setShowOriginal(value => !value)} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ ...fontStyle('600'), fontSize: 13, color: theme.fg }}>
              {showOriginal ? '承認の原文を閉じる' : '承認の原文を確認'}
            </Text>
          </Tap>
          {showOriginal ? (
            <ScrollView nestedScrollEnabled style={{ maxHeight: 240 }}>
              <Text selectable style={{ ...fontStyle('400', true), fontSize: 12, lineHeight: 18, color: theme.fg }}>{command}</Text>
            </ScrollView>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function ApprovalJobList({ jobs, selected, onToggle, onSelectAll, onClear, disabled, title = '対象のジョブ' }: {
  jobs: readonly ApprovalJob[];
  selected?: readonly number[];
  onToggle?: (index: number) => void;
  onSelectAll?: () => void;
  onClear?: () => void;
  disabled?: boolean;
  title?: string;
}) {
  const { theme } = useTheme();
  const summary = approvalSelectionSummary(jobs, selected);
  const active = new Set(selected === undefined ? defaultApprovalSelection(jobs) : normalizeApprovalSelection(jobs, selected));
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
        <Text style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg }}>
          {`${title}（${summary.total} 件）`}
        </Text>
        {jobs.length > 1 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: 'auto' }}>
            {onSelectAll ? (
              <Tap accessibilityRole="button" accessibilityLabel="すべてのジョブを選択"
                accessibilityState={{ disabled: !!disabled || summary.all }} disabled={!!disabled || summary.all}
                onPress={onSelectAll}
                style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 6, opacity: disabled || summary.all ? 0.45 : 1 }}>
                <Text style={{ ...fontStyle('600'), fontSize: 12, lineHeight: 18, color: theme.fg }}>すべて選択</Text>
              </Tap>
            ) : null}
            {onClear ? (
              <Tap accessibilityRole="button" accessibilityLabel="すべてのジョブを解除"
                accessibilityState={{ disabled: !!disabled || summary.none }} disabled={!!disabled || summary.none}
                onPress={onClear}
                style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 6, opacity: disabled || summary.none ? 0.45 : 1 }}>
                <Text style={{ ...fontStyle('600'), fontSize: 12, lineHeight: 18, color: theme.fg }}>すべて解除</Text>
              </Tap>
            ) : null}
          </View>
        ) : null}
      </View>
      <View style={{ gap: 2, padding: 4, borderRadius: 14, backgroundColor: theme.codebg }}>
        {jobs.map((job, position) => {
          const on = active.has(job.index);
          const name = job.name?.trim() ?? '';
          const text = job.summary?.trim() ?? '';
          const heading = name || text || '（内容なし）';
          const note = name && text && text !== name ? text : '';
          return (
            <Tap key={`${job.index}:${position}`} accessibilityRole="checkbox"
              accessibilityLabel={`ジョブ ${job.index}、${heading}${note ? `、${note}` : ''}`}
              accessibilityState={{ checked: on, disabled: !!disabled }} disabled={!!disabled}
              onPress={() => onToggle?.(job.index)}
              style={{
                minHeight: 48, flexDirection: 'row', alignItems: 'flex-start', gap: 10,
                paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10,
                backgroundColor: on ? theme.fill : 'transparent', opacity: disabled ? 0.62 : 1,
              }}>
              <View style={{
                width: 20, height: 20, marginTop: 1, borderRadius: 6, borderWidth: 2,
                borderColor: on ? theme.inv : theme.fg2, backgroundColor: on ? theme.inv : 'transparent',
                alignItems: 'center', justifyContent: 'center',
              }}>
                {on ? <AppIcon name="check" size={13} strokeWidth={3.2} color={theme.invfg} /> : null}
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                <Text style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{`${job.index}. ${heading}`}</Text>
                {note ? <Text style={{ ...fontStyle(), fontSize: 12.5, lineHeight: 19, color: theme.fg2 }}>{note}</Text> : null}
              </View>
            </Tap>
          );
        })}
      </View>
      <Text accessibilityLiveRegion="polite" style={{
        ...fontStyle('500'), ...TABULAR_NUMS, fontSize: 12, lineHeight: 18,
        color: summary.none ? theme.warn : theme.fg2,
      }}>{summary.text}</Text>
      {summary.hint ? (
        <Text accessibilityRole="alert" style={{ ...fontStyle('600'), fontSize: 12, lineHeight: 18, color: theme.warn }}>
          {summary.hint}
        </Text>
      ) : null}
    </View>
  );
}

/** Selection for one card: defaults to every job, and keeps the choice when the same rows re-render/poll.
 *  A different prompt starts at every job; the same prompt whose rows changed externally clears the
 *  selection instead of carrying ticks onto different jobs. */
export function useApprovalSelection(key: string, jobs?: readonly ApprovalJob[] | null) {
  const rows = (jobs ?? []).map((job) => `${job.index}:${job.name ?? ''}:${job.summary ?? ''}`).join('\u0001');
  const resetKey = `${key}\u0000${rows}`;
  const [selected, setSelected] = useState<number[]>(() => defaultApprovalSelection(jobs));
  const last = useRef({ key, resetKey });
  useLayoutEffect(() => {
    if (last.current.resetKey === resetKey) return;
    const sameCard = last.current.key === key;
    last.current = { key, resetKey };
    setSelected(sameCard ? [] : defaultApprovalSelection(jobs));
  }, [resetKey, key, jobs]);
  const active = useMemo(() => normalizeApprovalSelection(jobs, selected), [jobs, selected]);
  const toggle = useCallback((index: number) => setSelected((previous) => toggleApprovalJob(jobs, previous, index)), [jobs]);
  const selectAll = useCallback(() => setSelected(defaultApprovalSelection(jobs)), [jobs]);
  const clearAll = useCallback(() => setSelected([]), []);
  return { selected: active, toggle, selectAll, clearAll };
}
