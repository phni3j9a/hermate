// ワーカーログ: an entry row that opens the log sheet with a monospace tail,
// scroll-to-bottom on load, 手動更新, コピー, size/path and missing-file /
// truncated notices. Polling (3 s while running, 15 s otherwise) is driven by
// `useWorkerLogPoll`, which stops while the sheet is closed, the screen is
// blurred or the app is backgrounded, and discards stale responses.
import * as Clipboard from 'expo-clipboard';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ScrollView, Text, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import {
  BottomSheet, PillButton, Spinner,
} from '../../components';
import { KANBAN_LOG_TAIL_BYTES, type KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanWorkflow } from '../../hermes/kanban/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Note, Notice } from '../connectors/parts';
import { describeKanbanFailure, formatAttachmentSize } from './kanban-logic';
import { KanbanLoading, PaperRow } from './parts';
import { useWorkerLogPoll } from './use-worker-log-poll';

export interface TaskWorkerLogProps {
  taskId: string;
  taskStatus: string;
  api: KanbanApi;
  workflow: KanbanWorkflow;
  /** Connection up; polling stops when false. */
  connected: boolean;
  onToast: (message: string) => void;
}

export function TaskWorkerLog({
  taskId, taskStatus, api, workflow, connected, onToast,
}: TaskWorkerLogProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const [sheetOpen, setSheetOpen] = useState(false);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const followBottomRef = useRef(true);
  const running = taskStatus === 'running';

  const fetchLog = useCallback(() => api.fetchTaskLog(taskId), [api, taskId]);
  const { log, error, loading, refresh } = useWorkerLogPoll({
    fetchLog,
    enabled: sheetOpen && connected,
    running,
    resetKey: taskId,
  });

  const openSheet = () => {
    followBottomRef.current = true;
    setSheetOpen(true);
  };

  // Opening the sheet (including cached content) starts pinned to the bottom.
  useEffect(() => {
    if (!sheetOpen) return;
    followBottomRef.current = true;
    const timer = setTimeout(() => {
      if (followBottomRef.current) scrollRef.current?.scrollToEnd({ animated: false });
    }, 60);
    return () => clearTimeout(timer);
  }, [sheetOpen]);

  const manualRefresh = () => {
    followBottomRef.current = true;
    refresh();
  };

  const copyLog = async () => {
    const content = log?.content ?? '';
    if (!content) return;
    try {
      await Clipboard.setStringAsync(content);
      onToast('ログをコピーしました');
    } catch {
      onToast('コピーできませんでした');
    }
  };

  const onLogScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distanceFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
    followBottomRef.current = distanceFromBottom <= 40;
  };

  const onLogContentSize = () => {
    if (followBottomRef.current) scrollRef.current?.scrollToEnd({ animated: false });
  };

  const logMax = Math.max(180, Math.min(height * 0.48, height - 320));
  const errorText = error ? describeKanbanFailure(error, workflow) : null;
  const modeLabel = running ? '3秒ごとに自動更新' : '15秒ごとに自動更新';
  const sizeLabel = log ? formatAttachmentSize(log.size_bytes) || '0 B' : '';
  const tailLabel = formatAttachmentSize(KANBAN_LOG_TAIL_BYTES) || '100 KB';

  return (
    <View>
      <PaperRow
        first
        icon="book-open"
        title="ワーカーログを表示"
        subtitle={`末尾 ${tailLabel}・手動更新とコピーに対応`}
        accessibilityLabel="ワーカーログを開く"
        onPress={openSheet}
      />

      <BottomSheet visible={sheetOpen} onClose={() => setSheetOpen(false)} title="ワーカーログ">
        <View style={{ gap: 10, paddingTop: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <PillButton
              label={loading ? '更新中…' : '手動更新'}
              icon={loading ? undefined : 'refresh-cw'}
              leading={loading ? <Spinner size={14} /> : undefined}
              disabled={loading}
              onPress={manualRefresh}
            />
            <PillButton
              label="コピー"
              icon="copy"
              disabled={!log?.content}
              onPress={() => void copyLog()}
            />
            <Text style={{ ...fontStyle('400'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>
              {`${modeLabel}${log && sizeLabel ? `・${sizeLabel}` : ''}`}
            </Text>
          </View>

          {errorText ? (
            <Notice tone="error" text={errorText} action={loading ? undefined : '再試行'} onAction={manualRefresh} />
          ) : null}

          {log ? (
            <View style={{ gap: 3 }}>
              <Text selectable numberOfLines={2}
                style={{ ...fontStyle('400', true), fontSize: 11.5, lineHeight: 17, color: theme.fg2 }}>
                {log.path || taskId}
              </Text>
              <Text style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>
                {`ファイルサイズ: ${sizeLabel}`}
              </Text>
            </View>
          ) : null}

          {!log && !errorText ? <KanbanLoading label="ログを読み込んでいます" /> : null}

          {log && !log.exists ? (
            <Note icon="info">ワーカーのログファイルはまだありません（ワーカーが起動すると作成されます）。</Note>
          ) : null}
          {log && log.exists && log.truncated ? (
            <Note icon="info">
              {`末尾 ${formatAttachmentSize(KANBAN_LOG_TAIL_BYTES)} のみ表示しています（全 ${sizeLabel}）。`}
            </Note>
          ) : null}
          {log && log.exists && !log.content.trim() ? (
            <Note icon="info">ログはまだ空です。</Note>
          ) : null}

          {log && log.exists && log.content ? (
            <View style={{ borderRadius: 18, backgroundColor: theme.codebg, overflow: 'hidden' }}>
              <ScrollView
                ref={scrollRef}
                style={{ maxHeight: logMax }}
                contentContainerStyle={{ padding: 14 }}
                showsVerticalScrollIndicator
                onScroll={onLogScroll}
                scrollEventThrottle={32}
                onContentSizeChange={onLogContentSize}>
                <Text selectable style={{ ...fontStyle('400', true), fontSize: 12.5, lineHeight: 19, color: theme.fg }}>
                  {log.content}
                </Text>
              </ScrollView>
            </View>
          ) : null}
        </View>
      </BottomSheet>
    </View>
  );
}
