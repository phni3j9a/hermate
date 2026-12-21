// The memory screen (#199): the ported desktop Star map on top, then MEMORY.md and
// USER.md entries. The map is interactive (tap/long-press/pinch/pan, playback,
// share codes); the list and the shared entry editor stay read/write on the live graph.
import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, BottomSheet, ConfirmDialog, EmptyState, FieldNote, HeaderBack, PillButton, PressableRow,
  PrimaryButton, ScreenHeader, Spinner, Tap, useHeaderPad,
} from '../../components';
import {
  deleteLearningNode, formatMemoryDeleteError, loadMemoryGraph, MemoryDeleteError, memoryDeleteKind,
} from '../../hermes/bots/memory-api';
import { useHermesClient } from '../../hermes/client-context';
import { UnsafeProfileTargetError } from '../../hermes/transport/profile-guard';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { verifyMemorySkill } from '../bots/skills-logic';
import { StarMap, type StarMapNodeTarget } from './starmap/StarMap';
import { PAGE_PADDING } from './starmap/constants';
import { phoneMapHeight } from './starmap/geometry';
import { toStarmapGraph } from './starmap/graph';
import type { StarmapGraph } from './starmap/types';
import {
  MEMORY_FILE_NAMES, buildMemoryEntries, formatMemoryFileCount, memoryActionMatches, memoryEntryForNodeId,
  memoryFileEntries, memoryFileTotals, parseMemoryNodeId, type MemoryEntry, type MemoryGraph,
  type MemoryLimits, type MemorySource,
} from './memory-logic';

type ScreenState =
  | { kind: 'loading' }
  | { kind: 'failed'; message?: string }
  | { kind: 'unsupported' }
  | { kind: 'ready'; graph: MemoryGraph; limits: MemoryLimits };

const EMPTY_STATE = { flex: 0, paddingHorizontal: 32 } as const;
const PRIMARY_ACTION = { marginTop: 16, paddingLeft: 22, paddingRight: 28, height: 'auto', minHeight: 52, paddingVertical: 10 } as const;

function Section({ source, entries, total, limit, onOpen }: {
  source: MemorySource;
  entries: readonly MemoryEntry[];
  total: number | null;
  limit: number;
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
          accessibilityLabel={`${entry.fileName}、${entry.displayTitle}`}
          onPress={() => onOpen(entry)}
          style={{ minHeight: 52, paddingVertical: 12, paddingHorizontal: 0, flexDirection: 'row', alignItems: 'center' }}
        >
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

type ConfirmAction = { kind: 'archive' | 'delete'; target: StarMapNodeTarget };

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
  const [imported, setImported] = useState<StarmapGraph | null>(null);
  const [menuTarget, setMenuTarget] = useState<StarMapNodeTarget | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [staleAfterChange, setStaleAfterChange] = useState(false);

  const alive = useRef(true);
  const seqRef = useRef(0);
  const retryRef = useRef(false);
  const refreshingRef = useRef(false);
  const busyRef = useRef(false);
  const focusedRef = useRef(false);
  const verifySeqRef = useRef(0);
  const stateRef = useRef(state);
  stateRef.current = state;
  const staleRef = useRef(false);
  staleRef.current = staleAfterChange;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      seqRef.current++;
    };
  }, []);

  const load = useCallback((mode: 'initial' | 'refresh' | 'retry' | 'after-change'): Promise<boolean> => {
    if (mode === 'retry') {
      if (retryRef.current) return Promise.resolve(false);
      retryRef.current = true;
    }
    const seq = ++seqRef.current;
    const background = mode === 'refresh' || mode === 'after-change';
    refreshingRef.current = background;
    if (!background) setState({ kind: 'loading' });
    return loadMemoryGraph(client, profile).then((res) => {
      if (mode === 'retry') retryRef.current = false;
      if (!alive.current || seq !== seqRef.current) return false;
      refreshingRef.current = false;
      if ('unsupported' in res) {
        if (mode === 'after-change') setStaleAfterChange(true);
        setState((prev) => (background && prev.kind === 'ready' ? prev : { kind: 'unsupported' }));
        return false;
      }
      setState({ kind: 'ready', graph: res.graph, limits: res.limits });
      setStaleAfterChange(false);
      return true;
    }, (e) => {
      if (mode === 'retry') retryRef.current = false;
      if (!alive.current || seq !== seqRef.current) return false;
      refreshingRef.current = false;
      const failed = { kind: 'failed' as const, ...(e instanceof UnsafeProfileTargetError ? { message: e.message } : {}) };
      if (mode === 'after-change') {
        setStaleAfterChange(true);
        setState((prev) => (prev.kind === 'ready' ? prev : failed));
        return false;
      }
      setState((prev) => (mode === 'refresh' && prev.kind === 'ready' ? prev : failed));
      return false;
    });
  }, [client, profile]);

  useFocusEffect(useCallback(() => {
    focusedRef.current = true;
    void load(stateRef.current.kind === 'ready' ? 'refresh' : 'initial');
    return () => {
      focusedRef.current = false;
      verifySeqRef.current++;
      seqRef.current++;
      refreshingRef.current = false;
      setMenuTarget(null);
      setConfirmAction(null);
      setActionError(null);
    };
  }, [load]));

  const ready = state.kind === 'ready' ? state : null;
  const liveGraph = useMemo(() => (ready ? toStarmapGraph(ready.graph) : null), [ready]);
  // Drop a stale import whenever a fresh live profile graph arrives (desktop behaviour).
  useEffect(() => {
    setImported(null);
  }, [liveGraph]);

  const shownGraph = imported ?? liveGraph;
  const entries = useMemo(() => (ready ? buildMemoryEntries(ready.graph) : []), [ready]);
  const totals = useMemo(() => (ready ? memoryFileTotals(ready.graph) : null), [ready]);

  const selectedNode = useMemo(() => {
    if (!shownGraph || !selectedId) return null;
    return shownGraph.nodes.find((node) => node.id === selectedId) ?? null;
  }, [shownGraph, selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    if (!shownGraph || !shownGraph.nodes.some((node) => node.id === selectedId)) {
      setSelectedId(null);
    }
  }, [selectedId, shownGraph]);

  useEffect(() => {
    setActionError(null);
  }, [selectedId, imported]);

  const openEntry = useCallback((entry: MemoryEntry, nodeId?: string) => {
    if (refreshingRef.current || staleRef.current) return;
    const id = nodeId ?? entry.nodeId ?? `memory:${entry.source}:${entry.globalIndex}`;
    setSelectedId(null);
    navigation.navigate('MemoryEntry', { profile, id, source: entry.source });
  }, [navigation, profile]);

  const openMemoryNode = useCallback((nodeId: string) => {
    if (refreshingRef.current || staleRef.current) return;
    const entry = memoryEntryForNodeId(entries, nodeId);
    if (entry) {
      openEntry(entry, nodeId);
      return;
    }
    const parsed = parseMemoryNodeId(nodeId);
    setSelectedId(null);
    navigation.navigate('MemoryEntry', { profile, id: nodeId, source: parsed?.source ?? 'memory' });
  }, [entries, navigation, openEntry, profile]);

  const openSkill = useCallback(async (name: string) => {
    if (refreshingRef.current || staleRef.current) return;
    const request = ++verifySeqRef.current;
    setActionError(null);
    const check = await verifyMemorySkill(client, profile, name);
    if (!alive.current || !focusedRef.current || request !== verifySeqRef.current) return;
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    if (refreshingRef.current || staleRef.current) return;
    navigation.navigate('BotSkill', { profile, name });
  }, [client, navigation, profile]);

  const handleImport = useCallback((next: StarmapGraph) => {
    setImported(next);
    setSelectedId(null);
    setMenuTarget(null);
    setConfirmAction(null);
    setActionError(null);
  }, []);

  const resetMap = useCallback(() => {
    setImported(null);
    setSelectedId(null);
    setMenuTarget(null);
    setConfirmAction(null);
    setActionError(null);
  }, []);

  const runAction = useCallback(async (kind: 'archive' | 'delete', target: StarMapNodeTarget) => {
    if (busyRef.current) return;
    // Verify the confirmed action agrees with the id class the server routes on
    // (`memory:` → delete memory, everything else → archive skill) BEFORE sending.
    if (!memoryActionMatches(kind, target.kind, target.id)) {
      setConfirmAction(null);
      setActionError(kind === 'archive'
        ? 'この項目はスキルとしてアーカイブできません。一覧を更新してからもう一度お試しください。'
        : 'この項目はメモリーとして削除できません。一覧を更新してからもう一度お試しください。');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setConfirmAction(null);
    setActionError(null);
    try {
      if (kind === 'archive') {
        const request = ++verifySeqRef.current;
        const check = await verifyMemorySkill(client, profile, target.id);
        if (!alive.current || !focusedRef.current || request !== verifySeqRef.current) return;
        if (!check.ok) {
          setActionError(check.message);
          return;
        }
      }
      await deleteLearningNode(client, profile, target.id);
      if (!alive.current) return;
      setSelectedId(null);
      setMenuTarget(null);
      await load('after-change');
    } catch (e) {
      if (!alive.current) return;
      const deleteKind = memoryDeleteKind(target.id);
      const raw = e instanceof Error ? e.message : String(e);
      const message = e instanceof UnsafeProfileTargetError
        ? e.message
        : e instanceof MemoryDeleteError
          ? e.message
          : formatMemoryDeleteError(raw, deleteKind)
            || (deleteKind === 'skill' ? 'スキルをアーカイブできませんでした。' : 'メモリーを削除できませんでした。');
      setActionError(message);
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }, [client, load, profile]);

  const retryAfterChange = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    try {
      await load('after-change');
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }, [load]);

  const fullWidth = Math.max(0, window.width - insets.left - insets.right);
  const fallbackWidth = Math.min(680, fullWidth);
  const width = measuredWidth ?? fallbackWidth;
  // Mobile fit-to-phone-width: the map spans the full content width (up to the
  // 640dp cap) while the list below keeps its 20dp gutter; the canvas gets
  // extra height for the timeline and legend/share bands.
  const mapWidth = Math.min(width, 640);
  const mapHeight = phoneMapHeight(mapWidth);
  // Overlay controls sit inside the same gutter as the list below, even when the
  // 640dp map is centered in the wider (up to 680dp) column.
  const overlayInset = PAGE_PADDING + Math.max(0, width - mapWidth) / 2;

  const statusPadding = {
    paddingTop: top,
    paddingBottom: insets.bottom + 40,
    paddingLeft: insets.left,
    paddingRight: insets.right,
  };

  const deleteFile = (() => {
    if (!confirmAction) return 'MEMORY.md / USER.md';
    const source = parseMemoryNodeId(confirmAction.target.id)?.source;
    if (source === 'profile') return 'USER.md';
    if (source === 'memory') return 'MEMORY.md';
    return 'MEMORY.md / USER.md';
  })();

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
            body={unsupported ? 'Gateway を更新してから\nもう一度お試しください。'
              : state.kind === 'failed' && state.message ? state.message : '接続を確認して、\nもう一度お試しください。'}
            style={EMPTY_STATE}
          >
            <PrimaryButton label="再試行" icon="refresh-cw" onPress={() => void load('retry')} style={PRIMARY_ACTION} />
          </EmptyState>
        </View>
      </ScrollView>
    );
  } else {
    const memoryEntries = memoryFileEntries(entries, 'memory');
    const profileEntries = memoryFileEntries(entries, 'profile');
    const hasEntries = entries.length > 0;
    const showMap = !!shownGraph && (imported !== null || shownGraph.nodes.length > 0);
    const centeredEmpty = !showMap && !hasEntries;
    body = (
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{
          ...statusPadding,
          flexGrow: 1,
          justifyContent: centeredEmpty ? 'center' : 'flex-start',
        }}
      >
        <View
          onLayout={(e) => {
            const next = e.nativeEvent.layout.width;
            setMeasuredWidth((prev) => (prev != null && Math.abs(prev - next) < 0.5 ? prev : next));
          }}
          style={{ width: '100%', maxWidth: 680, alignSelf: 'center' }}
        >
          <View style={{ paddingHorizontal: PAGE_PADDING }}>
            {staleAfterChange ? (
              <View style={{
                marginBottom: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 16,
                backgroundColor: theme.surface, boxShadow: theme.elevSoft,
                flexDirection: 'row', alignItems: 'center', gap: 8,
              }}>
                <View style={{ flex: 1 }}>
                  <FieldNote alert icon={<AppIcon name="circle-alert" size={15} strokeWidth={2.2} color={theme.red} />}>
                    {'変更は完了しましたが、最新の状態を読み込めませんでした。再取得してから操作してください。'}
                  </FieldNote>
                </View>
                <PillButton
                  label={busy ? '再取得中' : '再取得'}
                  icon="refresh-cw"
                  disabled={busy}
                  accessibilityLabel="最新の状態を再取得"
                  onPress={() => void retryAfterChange()}
                  style={{ paddingRight: 2 }}
                />
              </View>
            ) : null}

            {imported ? (
              <View style={{
                marginBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 8,
                paddingLeft: 12, paddingRight: 6, paddingVertical: 6, borderRadius: 16,
                backgroundColor: theme.surface, boxShadow: theme.elevSoft,
              }}>
                <AppIcon name="info" size={16} strokeWidth={2.2} color={theme.fg2} />
                <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>
                  共有コードのマップ（読み取り専用）
                </Text>
                <Tap
                  accessibilityRole="button"
                  accessibilityLabel="自分のマップに戻る"
                  onPress={resetMap}
                  style={{ height: 36, paddingHorizontal: 12, borderRadius: 18, backgroundColor: theme.fill2, justifyContent: 'center' }}
                >
                  <Text style={{ ...fontStyle('600'), fontSize: 12, lineHeight: 18, color: theme.fg }}>自分のマップに戻る</Text>
                </Tap>
              </View>
            ) : null}
          </View>

          {showMap && shownGraph ? (
            <>
              <View style={{ alignItems: 'center' }} pointerEvents={staleAfterChange ? 'none' : 'auto'}>
                <StarMap
                  graph={shownGraph}
                  width={mapWidth}
                  height={mapHeight}
                  selectedId={selectedId}
                  imported={imported !== null}
                  overlayInset={overlayInset}
                  onSelect={(id) => { if (!staleRef.current) { verifySeqRef.current++; setSelectedId(id); } }}
                  onOpenMemory={openMemoryNode}
                  onLongPressNode={(node) => {
                    if (imported || staleRef.current || busyRef.current) return;
                    verifySeqRef.current++; // a new action drops a pending skill check
                    setSelectedId(node.id);
                    setMenuTarget(node);
                    setActionError(null);
                  }}
                  onImport={handleImport}
                />
              </View>

              <View style={{ paddingHorizontal: PAGE_PADDING }}>
                {/* Selection bar: name + the primary action for the selected node. */}
                <View style={{
                  minHeight: 48, marginTop: 2, flexDirection: 'row', alignItems: 'center', gap: 8,
                }}>
                  {selectedNode ? (
                    <>
                      <Text
                        key="selected-name"
                        numberOfLines={1}
                        ellipsizeMode="tail"
                        accessibilityLabel={`選択中、${selectedNode.label}`}
                        style={{ flex: 1, ...fontStyle('500'), fontSize: 14, lineHeight: 20, color: theme.fg }}
                      >{selectedNode.label}</Text>
                      {imported ? (
                        <Text style={{ ...fontStyle('400'), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>読み取り専用</Text>
                      ) : selectedNode.kind === 'memory' ? (
                        <PillButton
                          label="開く"
                          icon="book-open"
                          disabled={busy}
                          accessibilityLabel={`${selectedNode.label} を開く`}
                          onPress={() => openMemoryNode(selectedNode.id)}
                          style={{ paddingRight: 2 }}
                        />
                      ) : (
                        <PillButton
                          label="SKILL.md を開く"
                          icon="book-open"
                          disabled={busy}
                          accessibilityLabel={`${selectedNode.label} の SKILL.md を開く`}
                          onPress={() => { void openSkill(selectedNode.id); }}
                          style={{ paddingRight: 2 }}
                        />
                      )}
                    </>
                  ) : null}
                </View>

                {actionError ? (
                  <View style={{ marginBottom: 4, marginHorizontal: -4 }}>
                    <FieldNote alert icon={<AppIcon name="circle-alert" size={15} strokeWidth={2.2} color={theme.red} />}>
                      {actionError}
                    </FieldNote>
                  </View>
                ) : null}
              </View>
            </>
          ) : null}

          <View style={{ paddingHorizontal: PAGE_PADDING }}>
            {hasEntries ? (
              <View style={{ marginTop: showMap ? 4 : 0 }}>
                <Section source="memory" entries={memoryEntries} total={totals?.memory ?? null}
                  limit={state.limits.memory} onOpen={openEntry} />
                <View style={{ height: 24 }} />
                <Section source="profile" entries={profileEntries} total={totals?.profile ?? null}
                  limit={state.limits.profile} onOpen={openEntry} />
              </View>
            ) : (
              <View style={{
                marginTop: showMap ? 24 : 0, width: '100%', maxWidth: 440, alignSelf: 'center',
              }}>
                <EmptyState icon="book-open" title="まだメモリーがありません" style={EMPTY_STATE} />
              </View>
            )}
          </View>
        </View>
      </ScrollView>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      {body}
      <ScreenHeader title="メモリー" left={<HeaderBack label="戻る" onPress={() => navigation.goBack()} />} />

      <BottomSheet visible={!!menuTarget} onClose={() => setMenuTarget(null)} title={menuTarget?.label ?? ''}>
        {menuTarget ? (
          <View style={{ paddingTop: 8 }}>
            <PressableRow
              accessibilityLabel={menuTarget.kind === 'memory' ? '開く' : 'SKILL.md を開く'}
              onPress={() => {
                const target = menuTarget;
                setMenuTarget(null);
                if (target.kind === 'memory') openMemoryNode(target.id);
                else void openSkill(target.id);
              }}
              style={{ minHeight: 56, paddingHorizontal: 18, flexDirection: 'row', gap: 12, alignItems: 'center' }}
            >
              <AppIcon name="book-open" size={19} color={theme.fg} />
              <Text style={{ flex: 1, ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>
                {menuTarget.kind === 'memory' ? '開く' : 'SKILL.md を開く'}
              </Text>
            </PressableRow>
            <PressableRow
              accessibilityLabel={menuTarget.kind === 'skill' ? 'スキルをアーカイブ' : 'メモリーを削除'}
              onPress={() => {
                const target = menuTarget;
                setMenuTarget(null);
                setConfirmAction({ kind: target.kind === 'skill' ? 'archive' : 'delete', target });
              }}
              style={{ minHeight: 56, paddingHorizontal: 18, flexDirection: 'row', gap: 12, alignItems: 'center' }}
            >
              <AppIcon name={menuTarget.kind === 'skill' ? 'archive' : 'trash-2'} size={19} color={theme.red} />
              <Text style={{ flex: 1, ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>
                {menuTarget.kind === 'skill' ? 'スキルをアーカイブ' : 'メモリーを削除'}
              </Text>
            </PressableRow>
          </View>
        ) : null}
      </BottomSheet>

      <ConfirmDialog
        visible={confirmAction?.kind === 'archive'}
        title={confirmAction ? `${confirmAction.target.label}をアーカイブしますか？` : ''}
        body={confirmAction
          ? `このスキルは Agent のスキルから外れ、一覧や星図に表示されなくなります。\n\`hermes curator restore ${confirmAction.target.label}\` で復元できます。`
          : ''}
        confirmLabel="アーカイブ"
        confirmIcon="archive"
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => {
          if (confirmAction) void runAction('archive', confirmAction.target);
        }}
      />

      <ConfirmDialog
        visible={confirmAction?.kind === 'delete'}
        title="このメモリーを削除しますか？"
        body={confirmAction
          ? `${deleteFile} からこの項目を削除します。\nこの操作は取り消せません。`
          : ''}
        confirmLabel="削除"
        confirmIcon="trash-2"
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => {
          if (confirmAction) void runAction('delete', confirmAction.target);
        }}
      />
    </View>
  );
}
