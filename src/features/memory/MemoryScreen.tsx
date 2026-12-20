// The memory screen (#199): one vertical ScrollView with the graph on top, then MEMORY.md and
// USER.md entries. The graph and controls are read only; tapping an entry opens the shared editor.
import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, EmptyState, HeaderBack, PressableRow, PrimaryButton, ScreenHeader, Spinner, Tap, useHeaderPad } from '../../components';
import { loadMemoryGraph } from '../../hermes/bots/memory-api';
import { useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { MemoryGraphView, MemoryLegend } from './MemoryGraphView';
import {
  MEMORY_FILE_NAMES, buildMemoryEntries, formatMemoryFileCount, layoutMemoryGraph, memoryEntryForNodeId,
  memoryFileEntries, memoryFileTotals, type MemoryEntry, type MemoryGraph, type MemoryGraphLayoutNode,
  type MemoryLimits, type MemorySource,
} from './memory-logic';

type ScreenState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'unsupported' }
  | { kind: 'ready'; graph: MemoryGraph; limits: MemoryLimits };

const EMPTY_STATE = { flex: 0, paddingHorizontal: 32 } as const;
const PRIMARY_ACTION = { marginTop: 16, paddingLeft: 22, paddingRight: 28, height: 'auto', minHeight: 52, paddingVertical: 10 } as const;

function Section({ source, entries, total, limit, showNumbers, onOpen }: {
  source: MemorySource;
  entries: readonly MemoryEntry[];
  total: number | null;
  limit: number;
  showNumbers: boolean;
  onOpen: (entry: MemoryEntry) => void;
}) {
  const { theme } = useTheme();
  return (
    <View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 12, marginBottom: 6 }}>
        <Text accessibilityRole="header" style={{ fontSize: 15, lineHeight: 22, ...fontStyle('600'), color: theme.fg }}>
          {MEMORY_FILE_NAMES[source]}
        </Text>
        <Text style={{
          marginLeft: 'auto', fontSize: 13, lineHeight: 20, ...fontStyle('400'), ...TABULAR_NUMS, color: theme.fg2,
        }}>{formatMemoryFileCount(total, limit)}</Text>
      </View>
      {entries.length ? entries.map((entry) => (
        <PressableRow
          key={entry.key}
          accessibilityLabel={`${entry.fileName}、${entry.number}番、${entry.displayTitle}`}
          onPress={() => onOpen(entry)}
          style={{ minHeight: 52, paddingVertical: 12, paddingHorizontal: 0, flexDirection: 'row', alignItems: 'center' }}
        >
          {showNumbers ? (
            <Text style={{
              width: 26, marginRight: 8, textAlign: 'center', fontSize: 13, lineHeight: 20,
              ...fontStyle('500'), ...TABULAR_NUMS, color: theme.fg2,
            }}>{entry.number}</Text>
          ) : null}
          <Text numberOfLines={2} ellipsizeMode="tail"
            style={{ flex: 1, fontSize: 16, lineHeight: 24, ...fontStyle('400'), color: theme.fg }}>
            {entry.displayTitle}
          </Text>
          <View style={{ marginLeft: 12 }}>
            <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
          </View>
        </PressableRow>
      )) : (
        <Text style={{ paddingVertical: 12, fontSize: 14, lineHeight: 22, ...fontStyle('400'), color: theme.fg2 }}>
          まだ項目がありません
        </Text>
      )}
    </View>
  );
}

export function MemoryScreen({ navigation, route }: RootScreenProps<'Memory'>) {
  const { profile } = route.params;
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(72);
  const window = useWindowDimensions();
  const client = useHermesClient();

  const [state, setState] = useState<ScreenState>({ kind: 'loading' });
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pressedId, setPressedId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);

  const alive = useRef(true);
  const seqRef = useRef(0);
  const retryRef = useRef(false);
  const refreshingRef = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      seqRef.current++;
    };
  }, []);

  const load = useCallback((mode: 'initial' | 'refresh' | 'retry') => {
    if (mode === 'retry') {
      if (retryRef.current) return;
      retryRef.current = true;
    }
    const seq = ++seqRef.current;
    refreshingRef.current = mode === 'refresh';
    if (mode !== 'refresh') setState({ kind: 'loading' });
    loadMemoryGraph(client, profile).then((res) => {
      if (mode === 'retry') retryRef.current = false;
      if (!alive.current || seq !== seqRef.current) return;
      refreshingRef.current = false;
      if ('unsupported' in res) {
        setState((prev) => (mode === 'refresh' && prev.kind === 'ready' ? prev : { kind: 'unsupported' }));
        return;
      }
      setState({ kind: 'ready', graph: res.graph, limits: res.limits });
    }, () => {
      if (mode === 'retry') retryRef.current = false;
      if (!alive.current || seq !== seqRef.current) return;
      refreshingRef.current = false;
      setState((prev) => (mode === 'refresh' && prev.kind === 'ready' ? prev : { kind: 'failed' }));
    });
  }, [client, profile]);

  useFocusEffect(useCallback(() => {
    load(stateRef.current.kind === 'ready' ? 'refresh' : 'initial');
    return () => {
      seqRef.current++;
      refreshingRef.current = false;
      setPressedId(null);
      setFocusedId(null);
    };
  }, [load]));

  useEffect(() => {
    if (state.kind !== 'ready' || !selectedId) return;
    if (!state.graph.nodes.some((node) => node.id === selectedId)) setSelectedId(null);
  }, [state, selectedId]);

  const horizontalInset = insets.left + insets.right + 40;
  const fallbackWidth = Math.min(640, Math.max(0, window.width - horizontalInset));
  const width = measuredWidth ?? fallbackWidth;

  const ready = state.kind === 'ready' ? state : null;
  const entries = useMemo(() => (ready ? buildMemoryEntries(ready.graph) : []), [ready]);
  const layout = useMemo(() => (ready ? layoutMemoryGraph(ready.graph, width) : null), [ready, width]);
  const totals = useMemo(() => (ready ? memoryFileTotals(ready.graph) : null), [ready]);

  const graphLayout = layout && layout.visible ? layout : null;
  const activeId = pressedId ?? focusedId ?? selectedId;
  const activeNode = graphLayout && activeId
    ? graphLayout.nodes.find((node) => node.id === activeId) ?? null
    : null;
  const selectedLabel = activeNode?.label ?? '';
  const selectedSkill = activeNode && activeNode.nodeClass === 'skill' && activeNode.id === selectedId
    ? activeNode
    : null;

  const openEntry = useCallback((entry: MemoryEntry, nodeId?: string) => {
    if (refreshingRef.current) return;
    const id = nodeId ?? entry.nodeId ?? `memory:${entry.source}:${entry.globalIndex}`;
    setSelectedId(null);
    navigation.navigate('MemoryEntry', { profile, id, source: entry.source });
  }, [navigation, profile]);

  const pressNode = useCallback((node: MemoryGraphLayoutNode) => {
    if (refreshingRef.current) return;
    const entry = memoryEntryForNodeId(entries, node.id);
    if (entry) {
      openEntry(entry, node.id);
      return;
    }
    setSelectedId((current) => (current === node.id ? null : node.id));
  }, [entries, openEntry]);

  const statusPadding = {
    paddingTop: top,
    paddingBottom: insets.bottom + 40,
    paddingLeft: insets.left,
    paddingRight: insets.right,
  };

  let body: React.ReactNode;
  if (state.kind === 'loading') {
    body = (
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[statusPadding, { flexGrow: 1, justifyContent: 'center' }]}>
        <View accessible accessibilityLabel="読み込んでいます" accessibilityState={{ busy: true }}
          style={{ alignItems: 'center', justifyContent: 'center' }}>
          <Spinner size={24} />
        </View>
      </ScrollView>
    );
  } else if (state.kind === 'failed' || state.kind === 'unsupported') {
    const unsupported = state.kind === 'unsupported';
    body = (
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[statusPadding, { flexGrow: 1, justifyContent: 'center' }]}>
        <View style={{ width: '100%', maxWidth: 440, alignSelf: 'center' }}>
          <EmptyState
            icon={unsupported ? 'info' : 'circle-alert'}
            title={unsupported ? 'Gateway が未対応です' : '読み込めませんでした'}
            body={unsupported ? 'Gateway を更新してから\nもう一度お試しください。' : '接続を確認して、\nもう一度お試しください。'}
            style={EMPTY_STATE}
          >
            <PrimaryButton label="再試行" icon="refresh-cw" onPress={() => load('retry')} style={PRIMARY_ACTION} />
          </EmptyState>
        </View>
      </ScrollView>
    );
  } else {
    const memoryEntries = memoryFileEntries(entries, 'memory');
    const profileEntries = memoryFileEntries(entries, 'profile');
    const hasEntries = entries.length > 0;
    const showNumbers = graphLayout?.mode === 'number';
    const centeredEmpty = !graphLayout && !hasEntries;
    body = (
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{
          ...statusPadding,
          paddingLeft: insets.left + 20,
          paddingRight: insets.right + 20,
          flexGrow: 1,
          justifyContent: centeredEmpty ? 'center' : 'flex-start',
        }}
      >
        <View
          onLayout={(e) => {
            const next = e.nativeEvent.layout.width;
            setMeasuredWidth((prev) => (prev != null && Math.abs(prev - next) < 0.5 ? prev : next));
          }}
          style={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}
        >
          {graphLayout ? (
            <>
              <MemoryGraphView
                layout={graphLayout}
                selectedId={selectedId}
                activeId={activeId}
                onPressIn={setPressedId}
                onPressOut={(id) => setPressedId((current) => (current === id ? null : current))}
                onFocus={setFocusedId}
                onBlur={(id) => setFocusedId((current) => (current === id ? null : current))}
                onPressNode={pressNode}
                onClear={() => setSelectedId(null)}
              />
              <View style={{ marginTop: 4 }}>
                <MemoryLegend showOther={graphLayout.nodes.some((node) => node.nodeClass === 'other')} />
              </View>
              <View style={{ marginTop: 4, minHeight: 20, justifyContent: 'center' }}>
                {selectedLabel && selectedSkill ? (
                  <Tap
                    key="selected-skill"
                    accessibilityRole="link"
                    accessibilityLabel={`${selectedLabel} を開く`}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    onPress={() => navigation.navigate('BotSkill', { profile, name: selectedSkill.id })}
                    style={{
                      alignSelf: 'center', maxWidth: '100%', minHeight: 20, paddingHorizontal: 8,
                      flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3,
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      style={{ flexShrink: 1, fontSize: 13, lineHeight: 20, ...fontStyle('500'), color: theme.fg }}
                    >{selectedLabel}</Text>
                    <AppIcon name="chevron-right" size={14} strokeWidth={2.2} color={theme.fg2} />
                  </Tap>
                ) : selectedLabel ? (
                  <Text
                    key="selected-name"
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={{ fontSize: 13, lineHeight: 20, ...fontStyle('500'), color: theme.fg, textAlign: 'center' }}
                  >{selectedLabel}</Text>
                ) : (
                  <Text
                    key="empty-name"
                    accessible={false}
                    importantForAccessibility="no"
                    accessibilityElementsHidden
                    style={{ fontSize: 13, lineHeight: 20, ...fontStyle('500'), color: theme.fg, textAlign: 'center' }}
                  >{'\u200B'}</Text>
                )}
              </View>
            </>
          ) : null}

          {hasEntries ? (
            <View style={{ marginTop: graphLayout ? 8 : 0 }}>
              <Section source="memory" entries={memoryEntries} total={totals?.memory ?? null}
                limit={state.limits.memory} showNumbers={showNumbers} onOpen={openEntry} />
              <View style={{ height: 24 }} />
              <Section source="profile" entries={profileEntries} total={totals?.profile ?? null}
                limit={state.limits.profile} showNumbers={showNumbers} onOpen={openEntry} />
            </View>
          ) : (
            <View style={{
              marginTop: graphLayout ? 24 : 0, width: '100%', maxWidth: 440, alignSelf: 'center',
            }}>
              <EmptyState icon="book-open" title="まだメモリーがありません" style={EMPTY_STATE} />
            </View>
          )}
        </View>
      </ScrollView>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      {body}
      <ScreenHeader title="メモリー" left={<HeaderBack label="戻る" onPress={() => navigation.goBack()} />} />
    </View>
  );
}
