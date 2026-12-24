// The memory screen (#235): the night-sky tree map on top of the Agent's
// MEMORY.md / USER.md notes and skills. The paper list mode has search, type
// pills, capacity meters and share/import links. Map mode keeps the real
// selection/action guards (stale refresh, verified skill open/archive,
// read-only HML imports, delete confirmation) while matching the mock.
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { featureLink } from '../../navigation/hub-layout';
import {
  AppIcon, BottomSheet, ConfirmDialog, PressableRow, Spinner, Tap, hapticSuccess,
} from '../../components';
import {
  deleteLearningNode, formatMemoryDeleteError, loadMemoryGraph, MemoryDeleteError, memoryDeleteKind,
} from '../../hermes/bots/memory-api';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { UnsafeProfileTargetError } from '../../hermes/transport/profile-guard';
import type { RootScreenProps } from '../../navigation/types';
import { currentAccount } from '../../storage/account-data';
import { drafts } from '../../storage/drafts-store';
import { getPrefs } from '../../storage/prefs-store';
import { draftKey } from '../../storage/drafts-logic';
import { agentColor, fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { agentFaceColor } from '../bots/avatar-draft';
import { BotIcon } from '../bots/bot-icons';
import { conversationDraftKey, newDraftId } from '../bots/conversation';
import { queueQuickSend } from '../bots/quick-send';
import { useToast } from '../bots/Toast';
import { useBot } from '../bots/use-bot';
import { verifyMemorySkill } from '../bots/skills-logic';
import {
  MEMORY_LIST_FILTERS, MEMORY_LIST_KIND_LABELS, buildImportedMemoryList, buildLiveMemoryList,
  buildMemoryTalkDraft, captureMemoryActionProof, filterMemoryListEntries, memoryCapacities,
  renderedMemoryNodeCount, verifyMemoryActionProof,
  type MemoryActionProof, type MemoryListEntry, type MemoryListFilter, type MemoryListKind,
  type MemoryCapacity,
} from './memory-list';
import {
  buildMemoryEntries, memoryActionMatches, memoryEntryForNodeId, memoryFileTotals,
  parseMemoryNodeId, type MemoryEntry, type MemoryLimits, type MemoryGraph,
} from './memory-logic';
import { ShareSheet } from './starmap/ShareControls';
import { toStarmapGraph } from './starmap/graph';
import { StarMap, type StarMapNodeTarget } from './starmap/StarMap';
import { ageDaysForTimestamp, formatTreeAgeLabel } from './starmap/treering';
import { encodeShareCode } from './starmap/share-code';
import type { StarmapGraph, StarmapNode } from './starmap/types';

const NIGHT_BG = '#1B1E24';
const NIGHT_FG = '#DCDFE4';
const NIGHT_SOFT = '#BFC5D0';
const NIGHT_WARN = '#F0A0A5';
const PAPER = '#FFFFFF';
const INK = '#383A42';
const INK_SOFT = '#5D606B';
const PAPER_WASH = 'rgba(56, 58, 66, 0.065)';
const STALE_TARGET_ERROR = '項目が古くなっています。一覧を更新してからもう一度お試しください。';

const actionMismatchError = (kind: 'archive' | 'delete'): string => (kind === 'archive'
  ? 'この項目はスキルとしてアーカイブできません。一覧を更新してからもう一度お試しください。'
  : 'この項目はメモリーとして削除できません。一覧を更新してからもう一度お試しください。');

type ScreenState =
  | { kind: 'loading' }
  | { kind: 'failed'; message?: string }
  | { kind: 'unsupported' }
  | { kind: 'ready'; graph: MemoryGraph; limits: MemoryLimits };

type ConfirmAction = { kind: 'archive' | 'delete'; target: StarMapNodeTarget; proof: MemoryActionProof };
type DemoTalk = {
  text: string;
  draftId: string;
  owner: { account: ReturnType<typeof currentAccount>; epoch: number; scope: string | null };
};
type ViewMode = 'map' | 'list';

const kindLabelOf = (node: Pick<StarmapNode, 'kind' | 'memorySource'>): string =>
  node.kind === 'skill' ? MEMORY_LIST_KIND_LABELS.skill
    : node.memorySource === 'profile' ? MEMORY_LIST_KIND_LABELS.profile : MEMORY_LIST_KIND_LABELS.memory;

function ageLabelOfTimestamp(timestamp: number | null | undefined, nowSec: number): string {
  const raw = typeof timestamp === 'number' && Number.isFinite(timestamp)
    ? ageDaysForTimestamp(timestamp, nowSec) : null;
  return formatTreeAgeLabel(raw, raw !== null);
}

function metaForListEntry(entry: MemoryListEntry): string {
  const use = entry.kind === 'skill' && entry.useCount > 0 ? `・${entry.useCount}回使用` : '';
  return `${MEMORY_LIST_KIND_LABELS[entry.kind]}・${entry.ageLabel}${use}`;
}

// ---------------------------------------------------------------- small pieces

function TopBarButton({ icon, label, onPress, night, disabled, expanded }: {
  icon: React.ComponentProps<typeof AppIcon>['name'];
  label: string;
  onPress: () => void;
  night: boolean;
  disabled?: boolean;
  expanded?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Tap
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, ...(expanded !== undefined ? { expanded } : {}) }}
      disabled={disabled}
      onPress={onPress}
      style={{
        width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
        backgroundColor: night ? 'rgba(220,223,228,0.12)' : theme.surface,
        boxShadow: night ? undefined : theme.elevSoft,
        opacity: disabled ? 0.38 : 1,
      }}
    >
      <AppIcon name={icon} size={21} strokeWidth={2.1} color={night ? NIGHT_FG : theme.fg} />
    </Tap>
  );
}

function MemoryTopBar({ mode, title, subtitle, onBack, onToggleMode, onMore, canMore, moreOpen }: {
  mode: ViewMode;
  title: string;
  subtitle: string;
  onBack: () => void;
  onToggleMode: () => void;
  onMore: () => void;
  canMore: boolean;
  moreOpen: boolean;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const night = mode === 'map';
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute', zIndex: 40, top: 0, left: 0, right: 0,
        paddingTop: insets.top + 6, paddingLeft: 8, paddingRight: 10, paddingBottom: 6,
        flexDirection: 'row', alignItems: 'flex-start', gap: 2,
        backgroundColor: night ? undefined : theme.bg,
      }}
    >
      <TopBarButton icon="arrow-left" label="戻る" onPress={onBack} night={night} />
      <View pointerEvents="none" style={{ flex: 1, minWidth: 0, paddingTop: 2, paddingLeft: 4, paddingRight: 4 }}>
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          ellipsizeMode="tail"
          style={{ ...fontStyle('700'), fontSize: 21, lineHeight: 27, color: night ? NIGHT_FG : theme.fg }}
        >
          {title}
        </Text>
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={{ marginTop: 1, ...fontStyle('400'), fontSize: 13, lineHeight: 18, color: night ? NIGHT_SOFT : theme.fg2 }}
        >
          {subtitle}
        </Text>
      </View>
      {canMore ? (
        <Tap
          accessibilityLabel={mode === 'map' ? 'リスト表示' : '地図で見る'}
          onPress={onToggleMode}
          style={{
            width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
            backgroundColor: night ? 'rgba(220,223,228,0.12)' : theme.surface,
            boxShadow: night ? undefined : theme.elevSoft,
          }}
        >
          <BotIcon name={mode === 'map' ? 'list' : 'star'} size={21} strokeWidth={2.1} color={night ? NIGHT_FG : theme.fg} />
        </Tap>
      ) : <View style={{ width: 44, height: 44 }} />}
      <TopBarButton icon="ellipsis" label="地図の操作" onPress={onMore} night={night} disabled={!canMore} expanded={moreOpen} />
    </View>
  );
}

function NightButton({ label, icon, onPress, small }: {
  label: string;
  icon: React.ComponentProps<typeof AppIcon>['name'];
  onPress: () => void;
  small?: boolean;
}) {
  return (
    <Tap
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        height: small ? 36 : 48,
        paddingHorizontal: small ? 12 : 22,
        borderRadius: small ? 18 : 24,
        backgroundColor: NIGHT_FG,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
      }}
    >
      <AppIcon name={icon} size={small ? 14 : 18} strokeWidth={2.2} color={NIGHT_BG} />
      <Text style={{ ...fontStyle('700'), fontSize: small ? 12 : 15, lineHeight: small ? 18 : 22, color: NIGHT_BG }}>{label}</Text>
    </Tap>
  );
}

function MapNotice({ tone, icon, text, actionLabel, onAction, actionDisabled, busy }: {
  tone: 'info' | 'warn';
  icon: React.ComponentProps<typeof AppIcon>['name'];
  text: string;
  actionLabel?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
  busy?: boolean;
}) {
  const accent = tone === 'warn' ? NIGHT_WARN : NIGHT_FG;
  return (
    <View
      accessibilityLiveRegion={tone === 'warn' ? 'assertive' : 'polite'}
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 8,
        paddingLeft: 12, paddingRight: 6, paddingVertical: 7, borderRadius: 18,
        backgroundColor: tone === 'warn' ? 'rgba(240,160,165,0.12)' : 'rgba(49,54,64,0.92)',
        boxShadow: '0 2px 12px rgba(0, 0, 0, 0.22)',
      }}
    >
      <AppIcon name={icon} size={16} strokeWidth={2.2} color={accent} />
      <Text style={{
        flex: 1, ...fontStyle(tone === 'warn' ? '600' : '400'), fontSize: 12.5, lineHeight: 18,
        color: tone === 'warn' ? NIGHT_WARN : NIGHT_FG,
      }}>
        {text}
      </Text>
      {actionLabel && onAction ? (
        <Tap
          accessibilityLabel={actionLabel}
          accessibilityState={{ disabled: !!actionDisabled || !!busy, busy: !!busy }}
          disabled={!!actionDisabled || !!busy}
          onPress={onAction}
          style={{
            minHeight: 36, paddingHorizontal: 12, borderRadius: 18,
            backgroundColor: tone === 'warn' ? 'rgba(240,160,165,0.2)' : 'rgba(220,223,228,0.16)',
            alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 5,
            opacity: actionDisabled || busy ? 0.55 : 1,
          }}
        >
          {busy ? <Spinner size={12} color={accent} /> : null}
          <Text style={{ ...fontStyle('700'), fontSize: 12, lineHeight: 18, color: accent }}>{actionLabel}</Text>
        </Tap>
      ) : null}
    </View>
  );
}

function PaperBanner({ tone, icon, text, actionLabel, onAction, actionDisabled, busy }: {
  tone: 'info' | 'warn';
  icon: React.ComponentProps<typeof AppIcon>['name'];
  text: string;
  actionLabel?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
  busy?: boolean;
}) {
  const { theme } = useTheme();
  const color = tone === 'warn' ? theme.warn : theme.fg;
  return (
    <View
      accessibilityLiveRegion={tone === 'warn' ? 'assertive' : 'polite'}
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 10,
        paddingLeft: 12, paddingRight: 6, paddingVertical: 9, borderRadius: 18,
        backgroundColor: theme.surface, boxShadow: theme.elevSoft,
      }}
    >
      <AppIcon name={icon} size={17} strokeWidth={2.2} color={tone === 'warn' ? theme.warn : theme.fg2} />
      <Text style={{ flex: 1, ...fontStyle(tone === 'warn' ? '600' : '400'), fontSize: 13, lineHeight: 20, color }}>
        {text}
      </Text>
      {actionLabel && onAction ? (
        <Tap
          accessibilityLabel={actionLabel}
          accessibilityState={{ disabled: !!actionDisabled || !!busy, busy: !!busy }}
          disabled={!!actionDisabled || !!busy}
          onPress={onAction}
          style={{
            minHeight: 36, paddingHorizontal: 12, borderRadius: 18, backgroundColor: theme.fill,
            alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 5,
            opacity: actionDisabled || busy ? 0.55 : 1,
          }}
        >
          {busy ? <Spinner size={12} color={color} /> : null}
          <Text style={{ ...fontStyle('700'), fontSize: 12, lineHeight: 18, color }}>{actionLabel}</Text>
        </Tap>
      ) : null}
    </View>
  );
}

function MenuRow({ icon, label, onPress, danger, accessibilityLabel, hint }: {
  icon: React.ComponentProps<typeof AppIcon>['name'];
  label: string;
  onPress: () => void;
  danger?: boolean;
  accessibilityLabel?: string;
  hint?: string;
}) {
  const { theme } = useTheme();
  return (
    <PressableRow
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={hint}
      onPress={onPress}
      style={{ minHeight: 56, paddingHorizontal: 18, paddingVertical: 6, flexDirection: 'row', gap: 12, alignItems: 'center' }}
    >
      <AppIcon name={icon} size={19} strokeWidth={2.1} color={danger ? theme.red : theme.fg} />
      <Text style={{ flex: 1, ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{label}</Text>
    </PressableRow>
  );
}

function KindMark({ kind, agentTint, ink, surface }: { kind: MemoryListKind; agentTint: string; ink: string; surface: string }) {
  return (
    <View style={{
      width: 28, height: 28, borderRadius: 14, backgroundColor: surface,
      alignItems: 'center', justifyContent: 'center',
    }}>
      {kind === 'skill' ? (
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: agentTint }} />
      ) : kind === 'memory' ? (
        <View style={{
          width: 9, height: 9, borderRadius: 2, backgroundColor: ink, transform: [{ rotate: '45deg' }],
        }} />
      ) : (
        <View style={{
          width: 9, height: 9, borderRadius: 2, borderWidth: 2, borderColor: ink, transform: [{ rotate: '45deg' }],
        }} />
      )}
    </View>
  );
}

// ---------------------------------------------------------------- selected paper card

function CardAction({ label, onPress, primary, disabled, accessibilityLabel }: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <Tap
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        flex: primary ? 1 : undefined, minWidth: 0, height: 44, paddingHorizontal: 12,
        borderRadius: 22, alignItems: 'center', justifyContent: 'center',
        backgroundColor: primary ? INK : PAPER_WASH, opacity: disabled ? 0.45 : 1,
      }}
    >
      <Text
        numberOfLines={1}
        style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: primary ? '#FAFAFA' : INK }}
      >
        {label}
      </Text>
    </Tap>
  );
}

function SelectedMemoryCard({ node, entry, imported, ageLabel, busy, onOpen, onCut, onTalk }: {
  node: StarmapNode;
  entry: MemoryEntry | null;
  imported: boolean;
  ageLabel: string;
  busy: boolean;
  onOpen: () => void;
  onCut: () => void;
  onTalk: () => void;
}) {
  const kindLabel = kindLabelOf(node);
  const use = node.kind === 'skill' && node.useCount > 0 ? `・${node.useCount}回使用` : '';
  const meta = `${kindLabel}${use}・${ageLabel}${imported ? '・読み取り専用' : ''}`;
  const heading = node.kind === 'skill' ? (node.label.trim() || '無題') : null;
  const memoryText = entry?.body.trim() || node.label.trim() || '本文はありません';
  const skillText = node.category?.trim() ? `カテゴリ: ${node.category.trim()}` : 'SKILL.md を開いて手順を確認できます。';
  const bodyText = imported && node.kind === 'memory'
    ? `${memoryText}\n\n共有コードには本文が含まれません。`
    : node.kind === 'skill' ? skillText : memoryText;

  return (
    <View
      accessibilityLabel={`${kindLabel}、${node.label || '無題'}`}
      style={{
        borderRadius: 26, backgroundColor: PAPER, paddingTop: 16, paddingHorizontal: 18, paddingBottom: 12,
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.34)',
      }}
    >
      <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: INK_SOFT }}>{meta}</Text>
      {heading ? (
        <Text style={{ marginTop: 2, ...fontStyle('700'), fontSize: 18, lineHeight: 24, color: INK }}>
          {heading}
        </Text>
      ) : null}
      <Text
        numberOfLines={node.kind === 'skill' ? 3 : 4}
        ellipsizeMode="tail"
        style={{ marginTop: 2, ...fontStyle('400'), fontSize: 15, lineHeight: 25, color: INK }}
      >
        {bodyText}
      </Text>
      {!imported ? (
        <View style={{ marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <CardAction
            label="開く"
            accessibilityLabel={node.kind === 'skill'
              ? `${node.label || '無題'} の SKILL.md を開く`
              : `${node.label || entry?.displayTitle || '無題'} を開く`}
            onPress={onOpen}
            disabled={busy}
          />
          <CardAction
            label={node.kind === 'skill' ? 'アーカイブ' : '削除'}
            accessibilityLabel={node.kind === 'skill'
              ? `${node.label || '無題'} をアーカイブ`
              : `${node.label || entry?.displayTitle || '無題'} を削除`}
            onPress={onCut}
            disabled={busy}
          />
          <CardAction
            label="これについて話す"
            primary
            disabled={busy}
            accessibilityLabel={`${node.label || entry?.displayTitle || '無題'} について話す`}
            onPress={onTalk}
          />
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------- capacities

function CapacityMeter({ cap, tint }: { cap: MemoryCapacity; tint: string }) {
  const { theme } = useTheme();
  const percent = cap.ratio * 100;
  const color = cap.over ? theme.warn : tint;
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text style={{ width: 86, ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg }}>
          {cap.fileName}
        </Text>
        <View
          accessible
          accessibilityLabel={`${cap.fileName} の使用量 ${cap.percentLabel}`}
          style={{ flex: 1, height: 12, borderRadius: 6, backgroundColor: theme.fill, overflow: 'hidden' }}
        >
          <View style={{ width: `${percent}%`, height: 12, borderRadius: 6, backgroundColor: color }} />
        </View>
        <Text style={{
          width: 46, textAlign: 'right', ...fontStyle('800'), ...TABULAR_NUMS,
          fontSize: 13, lineHeight: 18, color: cap.over ? theme.warn : theme.fg,
        }}>
          {cap.percentLabel}
        </Text>
      </View>
      <Text style={{
        marginLeft: 96, ...fontStyle('400'), ...TABULAR_NUMS, fontSize: 11.5, lineHeight: 16,
        color: cap.over ? theme.warn : theme.fg2,
      }}>
        {cap.countLabel} 文字
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------- screen

export function MemoryScreen({ navigation, route }: RootScreenProps<'Memory'>) {
  const { profile } = route.params;
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const client = useHermesClient();
  const auth = useAuthState();
  const bot = useBot(profile);
  const { show: showToast, node: toastNode } = useToast();

  const [mode, setMode] = useState<ViewMode>('map');
  const [state, setState] = useState<ScreenState>({ kind: 'loading' });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [imported, setImported] = useState<StarmapGraph | null>(null);
  const [menuTarget, setMenuTarget] = useState<StarMapNodeTarget | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [staleAfterChange, setStaleAfterChange] = useState(false);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [listQuery, setListQuery] = useState('');
  const [listFilter, setListFilter] = useState<MemoryListFilter>('all');
  const [listOpen, setListOpen] = useState<MemoryListEntry | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [playSignal, setPlaySignal] = useState(0);
  const [demoTalk, setDemoTalk] = useState<DemoTalk | null>(null);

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
  const importedRef = useRef(imported);
  importedRef.current = imported;
  const liveGraphRef = useRef<MemoryGraph | null>(null);
  const graphVersionRef = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      seqRef.current++;
    };
  }, []);

  const load = useCallback((loadMode: 'initial' | 'refresh' | 'retry' | 'after-change'): Promise<boolean> => {
    if (loadMode === 'retry') {
      if (retryRef.current) return Promise.resolve(false);
      retryRef.current = true;
    }
    const seq = ++seqRef.current;
    const background = loadMode === 'refresh' || loadMode === 'after-change';
    refreshingRef.current = background;
    setRefreshing(background);
    // A load starts a new graph revision; any open sheet, confirmation or pending
    // verification belongs to the previous graph and is no longer actionable.
    graphVersionRef.current++;
    verifySeqRef.current++;
    setMenuTarget(null);
    setConfirmAction(null);
    setListOpen(null);
    setDemoTalk(null);
    if (!background) setState({ kind: 'loading' });
    return loadMemoryGraph(client, profile).then((res) => {
      if (loadMode === 'retry') retryRef.current = false;
      if (!alive.current || seq !== seqRef.current) return false;
      refreshingRef.current = false;
      setRefreshing(false);
      if ('unsupported' in res) {
        if (loadMode === 'after-change') setStaleAfterChange(true);
        setState((prev) => (background && prev.kind === 'ready' ? prev : { kind: 'unsupported' }));
        return false;
      }
      liveGraphRef.current = res.graph;
      graphVersionRef.current++;
      setNowSec(Math.floor(Date.now() / 1000));
      setState({ kind: 'ready', graph: res.graph, limits: res.limits });
      setStaleAfterChange(false);
      return true;
    }, (e) => {
      if (loadMode === 'retry') retryRef.current = false;
      if (!alive.current || seq !== seqRef.current) return false;
      refreshingRef.current = false;
      setRefreshing(false);
      const failed = { kind: 'failed' as const, ...(e instanceof UnsafeProfileTargetError ? { message: e.message } : {}) };
      if (loadMode === 'after-change') {
        setStaleAfterChange(true);
        setState((prev) => (prev.kind === 'ready' ? prev : failed));
        return false;
      }
      setState((prev) => (loadMode === 'refresh' && prev.kind === 'ready' ? prev : failed));
      return false;
    });
  }, [client, profile]);

  useFocusEffect(useCallback(() => {
    focusedRef.current = true;
    void load(stateRef.current.kind === 'ready' ? 'refresh' : 'initial');
    return () => {
      focusedRef.current = false;
      verifySeqRef.current++;
      graphVersionRef.current++;
      seqRef.current++;
      refreshingRef.current = false;
      setRefreshing(false);
      setMenuTarget(null);
      setConfirmAction(null);
      setListOpen(null);
      setDemoTalk(null);
      setMoreOpen(false);
      setShareOpen(false);
      setActionError(null);
    };
  }, [load]));

  const ready = state.kind === 'ready' ? state : null;
  liveGraphRef.current = ready?.graph ?? null;
  const liveGraph = useMemo(() => (ready ? toStarmapGraph(ready.graph) : null), [ready]);
  // Drop a stale import whenever a fresh live profile graph arrives (desktop behaviour),
  // and invalidate any action captured against the previous graph.
  useEffect(() => {
    setImported(null);
    graphVersionRef.current++;
    verifySeqRef.current++;
    setMenuTarget(null);
    setConfirmAction(null);
    setListOpen(null);
    setDemoTalk(null);
  }, [liveGraph]);

  const shownGraph = imported ?? liveGraph;
  const entries = useMemo(() => (ready ? buildMemoryEntries(ready.graph) : []), [ready]);
  const liveList = useMemo(() => (ready ? buildLiveMemoryList(ready.graph, nowSec) : []), [ready, nowSec]);
  const importedList = useMemo(() => (imported ? buildImportedMemoryList(imported, nowSec) : []), [imported, nowSec]);
  const shownList = imported ? importedList : liveList;
  const filteredList = useMemo(
    () => filterMemoryListEntries(shownList, listFilter, listQuery),
    [shownList, listFilter, listQuery],
  );
  const capacities = useMemo(
    () => (ready ? memoryCapacities(memoryFileTotals(ready.graph), ready.limits) : null),
    [ready],
  );
  const shareCode = useMemo(() => {
    if (!shownGraph) return '';
    try {
      return encodeShareCode(shownGraph);
    } catch {
      return '';
    }
  }, [shownGraph]);

  const selectedNode = useMemo(() => {
    if (!shownGraph || !selectedId) return null;
    return shownGraph.nodes.find((node) => node.id === selectedId) ?? null;
  }, [shownGraph, selectedId]);
  const selectedEntry = useMemo(() => {
    if (!selectedNode || selectedNode.kind !== 'memory' || imported) return null;
    return memoryEntryForNodeId(entries, selectedNode.id);
  }, [selectedNode, imported, entries]);
  const selectedAgeLabel = selectedNode ? ageLabelOfTimestamp(selectedNode.timestamp, nowSec) : '';

  useEffect(() => {
    if (!selectedId) return;
    if (!shownGraph || !shownGraph.nodes.some((node) => node.id === selectedId)) {
      setSelectedId(null);
    }
  }, [selectedId, shownGraph]);

  useEffect(() => {
    setActionError(null);
  }, [selectedId, imported, listOpen]);

  const actionsBlockedNow = () => importedRef.current || busyRef.current || refreshingRef.current || staleRef.current;

  const openEntry = useCallback((entry: MemoryEntry, nodeId?: string) => {
    if (actionsBlockedNow() || !focusedRef.current) return;
    const id = nodeId ?? entry.nodeId ?? `memory:${entry.source}:${entry.globalIndex}`;
    setSelectedId(null);
    navigation.navigate('MemoryEntry', { profile, id, source: entry.source });
  }, [navigation, profile]);

  const openMemoryNode = useCallback((nodeId: string) => {
    if (actionsBlockedNow() || !focusedRef.current) return;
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
    if (actionsBlockedNow() || !focusedRef.current) return;
    const request = ++verifySeqRef.current;
    setActionError(null);
    const check = await verifyMemorySkill(client, profile, name);
    if (!alive.current || !focusedRef.current || request !== verifySeqRef.current) return;
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    if (actionsBlockedNow()) return;
    navigation.navigate('BotSkill', { profile, name });
  }, [client, navigation, profile]);

  const invalidateGraphActions = useCallback(() => {
    graphVersionRef.current++;
    verifySeqRef.current++;
    setMenuTarget(null);
    setConfirmAction(null);
    setListOpen(null);
    setDemoTalk(null);
    setActionError(null);
  }, []);

  const handleImport = useCallback((next: StarmapGraph) => {
    invalidateGraphActions();
    setImported(next);
    setSelectedId(null);
    setShareOpen(false);
  }, [invalidateGraphActions]);

  const resetMap = useCallback(() => {
    invalidateGraphActions();
    setImported(null);
    setSelectedId(null);
  }, [invalidateGraphActions]);

  const canWriteNow = useCallback((proof: MemoryActionProof): boolean => {
    if (!alive.current || !focusedRef.current) return false;
    if (importedRef.current || refreshingRef.current || staleRef.current) return false;
    return verifyMemoryActionProof(proof, {
      graph: liveGraphRef.current,
      graphVersion: graphVersionRef.current,
      imported: importedRef.current !== null,
    }) === 'ok';
  }, []);

  const requestConfirm = useCallback((kind: 'archive' | 'delete', target: StarMapNodeTarget): boolean => {
    if (actionsBlockedNow() || !focusedRef.current) return false;
    // Verify the confirmed action agrees with the id class the server routes on
    // (`memory:` → delete memory, everything else → archive skill) BEFORE opening.
    if (!memoryActionMatches(kind, target.kind, target.id)) {
      setConfirmAction(null);
      setActionError(actionMismatchError(kind));
      return false;
    }
    const graph = liveGraphRef.current;
    const proof = graph
      ? captureMemoryActionProof({ action: kind, target, graph, graphVersion: graphVersionRef.current })
      : null;
    if (!proof) {
      setConfirmAction(null);
      setActionError(STALE_TARGET_ERROR);
      return false;
    }
    setActionError(null);
    setConfirmAction({ kind, target, proof });
    return true;
  }, []);

  const runAction = useCallback(async (
    kind: 'archive' | 'delete', target: StarMapNodeTarget, proof: MemoryActionProof,
  ) => {
    if (busyRef.current) return;
    // Verify the confirmed action agrees with the id class the server routes on
    // (`memory:` → delete memory, everything else → archive skill) BEFORE sending.
    if (!memoryActionMatches(kind, target.kind, target.id)) {
      setConfirmAction(null);
      setActionError(actionMismatchError(kind));
      return;
    }
    if (!canWriteNow(proof)) {
      setConfirmAction(null);
      if (alive.current && focusedRef.current) setActionError(STALE_TARGET_ERROR);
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
      // Final guard right before the write: refresh/import/blur/graph shift while
      // verifying (or a legacy index shift) must never send the stale target.
      if (!canWriteNow(proof)) {
        if (alive.current && focusedRef.current) setActionError(STALE_TARGET_ERROR);
        return;
      }
      await deleteLearningNode(client, profile, target.id);
      if (!alive.current) return;
      setSelectedId(null);
      setMenuTarget(null);
      setListOpen(null);
      setDemoTalk(null);
      await load('after-change');
      if (!alive.current) return;
      showToast(kind === 'archive' ? 'スキルをアーカイブしました' : '記憶を削除しました');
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
  }, [canWriteNow, client, load, profile, showToast]);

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

  const openDraftChat = useCallback((draftId: string) => {
    navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'home', {
      screen: 'BotChat',
      params: { profile, draftId, sessionId: undefined },
    }));
  }, [navigation, profile]);

  const talkAbout = useCallback((input: { kind: MemoryListKind; title: string; text?: string; useCount?: number }) => {
    if (actionsBlockedNow() || !focusedRef.current) return;
    setMenuTarget(null);
    setListOpen(null);
    const text = buildMemoryTalkDraft(input);
    const draftId = newDraftId();
    if (!auth.demo) {
      const conversation = { kind: 'draft' as const, profile, draftId };
      const key = draftKey(
        { origin: auth.origin, username: auth.username, issuer: auth.issuer, subject: auth.subject },
        conversationDraftKey(conversation),
      );
      if (!key) {
        showToast('このアカウントでは下書きを作成できませんでした');
        return;
      }
      const entry = drafts.open(key);
      entry.update({ text });
      if (entry.read()?.text !== text) {
        showToast('下書きを作成できませんでした');
        return;
      }
      openDraftChat(draftId);
      return;
    }
    const account = currentAccount();
    if (!account.demo) {
      showToast('デモモードではないため送信できませんでした');
      return;
    }
    setDemoTalk({
      text,
      draftId,
      owner: { account, epoch: account.epoch, scope: account.scope },
    });
  }, [auth.demo, auth.issuer, auth.origin, auth.subject, auth.username, openDraftChat, profile, showToast]);

  const confirmDemoTalk = useCallback(() => {
    const pending = demoTalk;
    if (!pending) return;
    const owner = currentAccount();
    if (!owner.demo || owner !== pending.owner.account
      || owner.epoch !== pending.owner.epoch || owner.scope !== pending.owner.scope) {
      setDemoTalk(null);
      showToast('アカウントが切り替わったため送信できませんでした');
      return;
    }
    if (actionsBlockedNow() || !focusedRef.current) {
      setDemoTalk(null);
      return;
    }
    setDemoTalk(null);
    queueQuickSend({ kind: 'draft', profile, draftId: pending.draftId }, pending.text, { literal: true });
    openDraftChat(pending.draftId);
  }, [openDraftChat, profile, showToast]);

  const copyShareCode = useCallback(async () => {
    setMoreOpen(false);
    if (!shareCode) {
      showToast('共有コードを作成できませんでした');
      return;
    }
    try {
      await Clipboard.setStringAsync(shareCode);
      hapticSuccess();
      AccessibilityInfo.announceForAccessibility('共有コードをコピーしました');
      showToast('共有コードをコピーしました');
    } catch {
      showToast('共有コードをコピーできませんでした');
    }
  }, [shareCode, showToast]);

  const requestPlay = useCallback(() => {
    setMoreOpen(false);
    setMode('map');
    setPlaySignal((n) => n + 1);
  }, []);

  const requestReset = useCallback(() => {
    setMoreOpen(false);
    setMode('map');
    setResetSignal((n) => n + 1);
  }, []);

  const openListEntry = useCallback((entry: MemoryListEntry) => {
    // Imported rows stay readable (their sheet is read-only); writes are blocked elsewhere.
    if (busyRef.current || refreshingRef.current || staleRef.current || !focusedRef.current) return;
    setActionError(null);
    setListOpen(entry);
  }, []);

  const selectListAction = useCallback((action: 'open' | 'talk' | 'cut') => {
    const entry = listOpen;
    if (!entry || actionsBlockedNow() || !focusedRef.current) return;
    if (action === 'open') {
      setListOpen(null);
      if (entry.kind === 'skill') void openSkill(entry.nodeId ?? entry.title);
      else if (entry.memoryEntry) openEntry(entry.memoryEntry);
      else if (entry.nodeId) openMemoryNode(entry.nodeId);
      return;
    }
    if (action === 'talk') {
      setListOpen(null);
      talkAbout({
        kind: entry.kind,
        title: entry.title,
        text: entry.kind === 'skill' ? (entry.node?.category ?? '') : entry.body,
        useCount: entry.useCount,
      });
      return;
    }
    setListOpen(null);
    if (!entry.nodeId) return;
    const target: StarMapNodeTarget = {
      id: entry.nodeId,
      kind: entry.kind === 'skill' ? 'skill' : 'memory',
      label: entry.title,
    };
    requestConfirm(entry.kind === 'skill' ? 'archive' : 'delete', target);
  }, [listOpen, openEntry, openMemoryNode, openSkill, requestConfirm, talkAbout]);

  const openSelectedNode = useCallback(() => {
    if (!selectedNode) return;
    if (selectedNode.kind === 'skill') void openSkill(selectedNode.id);
    else openMemoryNode(selectedNode.id);
  }, [openMemoryNode, openSkill, selectedNode]);

  const cutSelectedNode = useCallback(() => {
    if (!selectedNode) return;
    const label = selectedEntry?.displayTitle ?? (selectedNode.label.trim() || '無題');
    requestConfirm(selectedNode.kind === 'skill' ? 'archive' : 'delete', {
      id: selectedNode.id, kind: selectedNode.kind, label,
    });
  }, [requestConfirm, selectedEntry, selectedNode]);

  const talkSelectedNode = useCallback(() => {
    if (!selectedNode) return;
    const kind: MemoryListKind = selectedNode.kind === 'skill'
      ? 'skill'
      : selectedNode.memorySource === 'profile' ? 'profile' : 'memory';
    talkAbout({
      kind,
      title: selectedEntry?.displayTitle ?? (selectedNode.label.trim() || '無題'),
      text: selectedNode.kind === 'skill'
        ? (selectedNode.category ?? '')
        : (selectedEntry?.body ?? selectedNode.label),
      useCount: selectedNode.useCount,
    });
  }, [selectedEntry, selectedNode, talkAbout]);

  const handleSelectNode = useCallback((id: string | null) => {
    if (!staleRef.current) {
      verifySeqRef.current++;
      setSelectedId(id);
    }
  }, []);

  const handleLongPressNode = useCallback((node: StarMapNodeTarget) => {
    if (actionsBlockedNow() || !focusedRef.current) return;
    verifySeqRef.current++;
    setSelectedId(node.id);
    setMenuTarget(node);
    setActionError(null);
  }, []);

  const deleteFile = (() => {
    if (!confirmAction) return 'MEMORY.md / USER.md';
    const source = parseMemoryNodeId(confirmAction.target.id)?.source;
    if (source === 'profile') return 'USER.md';
    if (source === 'memory') return 'MEMORY.md';
    return 'MEMORY.md / USER.md';
  })();

  const count = shownList.length;
  const mapNodeCount = renderedMemoryNodeCount(shownGraph);
  const actionsBlocked = busy || refreshing || staleAfterChange;
  let subtitle: string;
  if (state.kind === 'loading') subtitle = '読み込み中';
  else if (state.kind === 'unsupported') subtitle = 'Gateway が未対応です';
  else if (state.kind === 'failed') subtitle = '読み込めませんでした';
  else if (imported) subtitle = mode === 'map' ? '共有コードで読み込んだ地図・読み取り専用' : '共有コードで読み込んだ一覧・読み取り専用';
  else if (mode === 'map') subtitle = mapNodeCount > 0 ? `${mapNodeCount}件の記憶` : '記憶はまだありません';
  else subtitle = count > 0 ? `${count}件の記憶` : '記憶はまだありません';

  const fullWidth = Math.max(0, window.width);
  const fullHeight = Math.max(0, window.height);
  const agentLight = agentFaceColor(bot.meta.color, bot.face);
  const agentTint = agentColor(agentLight, theme.dark);
  const listTopPad = insets.top + 82;

  const windowError = actionError ? (
    <MapNotice tone="warn" icon="circle-alert" text={actionError} />
  ) : null;

  const staleBanner = staleAfterChange ? (
    <MapNotice
      tone="warn"
      icon="circle-alert"
      text="変更は完了しましたが、最新の状態を読み込めませんでした。再取得してから操作してください。"
      actionLabel={busy ? '再取得中' : '再取得'}
      onAction={() => void retryAfterChange()}
      actionDisabled={busy}
      busy={busy}
    />
  ) : null;

  const importedBanner = imported ? (
    <MapNotice
      tone="info"
      icon="info"
      text={mode === 'map' ? '共有コードのマップ（読み取り専用）' : '共有コードの一覧（読み取り専用）'}
      actionLabel={mode === 'map' ? '自分のマップに戻る' : '自分の一覧に戻る'}
      onAction={resetMap}
    />
  ) : null;

  const mapOverlay = mode === 'map' && ready ? (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { zIndex: 20 }]}>
      <View pointerEvents="box-none" style={{
        position: 'absolute', top: insets.top + 76, left: 14, right: 14, gap: 8,
      }}>
        {importedBanner}
        {staleBanner}
        {windowError}
      </View>
      {mapNodeCount === 0 ? (
        <View pointerEvents="none" style={{
          position: 'absolute', left: 28, right: 28, bottom: insets.bottom + 42, alignItems: 'center', gap: 6,
        }}>
          <Text style={{ ...fontStyle('700'), fontSize: 23, lineHeight: 31, color: NIGHT_FG, textAlign: 'center' }}>
            記憶はまだありません
          </Text>
          <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: NIGHT_SOFT, textAlign: 'center' }}>
            会話や繰り返した作業から、少しずつ記憶します。
          </Text>
        </View>
      ) : null}
    </View>
  ) : null;

  const listBody = mode === 'list' && ready ? (
    <View style={[StyleSheet.absoluteFill, { zIndex: 30, backgroundColor: theme.bg }]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{
          paddingTop: listTopPad,
          paddingBottom: insets.bottom + 34,
          paddingHorizontal: 16 + insets.left,
          paddingRight: 16 + insets.right,
          flexGrow: 1,
        }}
      >
        {imported ? (
          <View style={{ marginBottom: 10 }}>
            <PaperBanner
              tone="info"
              icon="info"
              text="共有コードの一覧（読み取り専用）"
              actionLabel="自分の一覧に戻る"
              onAction={resetMap}
            />
          </View>
        ) : null}
        {staleAfterChange ? (
          <View style={{ marginBottom: 10 }}>
            <PaperBanner
              tone="warn"
              icon="circle-alert"
              text="変更は完了しましたが、最新の状態を読み込めませんでした。再取得してから操作してください。"
              actionLabel={busy ? '再取得中' : '再取得'}
              onAction={() => void retryAfterChange()}
              actionDisabled={busy}
              busy={busy}
            />
          </View>
        ) : null}
        {actionError ? (
          <View style={{ marginBottom: 10 }}>
            <PaperBanner tone="warn" icon="circle-alert" text={actionError} />
          </View>
        ) : null}

        <View style={{
          height: 46, paddingHorizontal: 14, borderRadius: 23, backgroundColor: theme.surface,
          boxShadow: theme.elevSoft, flexDirection: 'row', alignItems: 'center', gap: 8,
        }}>
          <AppIcon name="search" size={18} strokeWidth={2.2} color={theme.fg2} />
          <TextInput
            value={listQuery}
            onChangeText={setListQuery}
            placeholder="記憶を検索"
            accessibilityLabel="記憶を検索"
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
            placeholderTextColor={theme.fg2}
            cursorColor={theme.fg}
            selectionColor={theme.badge}
            style={{ flex: 1, height: 44, padding: 0, ...fontStyle('400'), fontSize: 15, color: theme.fg }}
          />
          {listQuery ? (
            <Tap
              accessibilityLabel="検索を消す"
              onPress={() => setListQuery('')}
              style={{ width: 34, height: 44, alignItems: 'center', justifyContent: 'center' }}
            >
              <AppIcon name="x" size={16} strokeWidth={2.3} color={theme.fg2} />
            </Tap>
          ) : null}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={{ marginTop: 10, marginHorizontal: -16 }}
          contentContainerStyle={{ paddingHorizontal: 16, gap: 8, alignItems: 'center' }}
        >
          {MEMORY_LIST_FILTERS.map((filter) => {
            const on = listFilter === filter.value;
            return (
              <Tap
                key={filter.value}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={filter.label}
                onPress={() => setListFilter(filter.value)}
                style={{ height: 44, justifyContent: 'center' }}
              >
                <View style={{
                  height: 34, paddingHorizontal: 14, borderRadius: 17, justifyContent: 'center',
                  backgroundColor: on ? theme.inv : theme.fill,
                }}>
                  <Text style={{ ...fontStyle('700'), fontSize: 13.5, lineHeight: 18, color: on ? theme.invfg : theme.fg }}>
                    {filter.label}
                  </Text>
                </View>
              </Tap>
            );
          })}
        </ScrollView>

        {capacities && !imported ? (
          <View style={{ marginTop: 10, gap: 9 }}>
            <CapacityMeter cap={capacities.memory} tint={agentTint} />
            <CapacityMeter cap={capacities.profile} tint={agentTint} />
          </View>
        ) : imported ? (
          <Text style={{ marginTop: 10, ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
            共有コードには文字数が含まれないため、使用量は表示できません。
          </Text>
        ) : null}

        {filteredList.length ? (
          <View style={{
            marginTop: 10, borderRadius: 26, backgroundColor: theme.surface, boxShadow: theme.elevSoft,
            overflow: 'hidden',
          }}>
            {filteredList.map((entry, index) => (
              <React.Fragment key={entry.key}>
                {index ? <View style={{ height: 1, marginLeft: 58, backgroundColor: theme.line }} /> : null}
                <PressableRow
                  accessibilityLabel={`${entry.title}、${metaForListEntry(entry)}${entry.readOnly ? '、読み取り専用' : ''}`}
                  accessibilityHint={entry.readOnly ? '読み取り専用の詳細を開きます' : '操作メニューを開きます'}
                  accessibilityState={{ disabled: actionsBlocked }}
                  disabled={actionsBlocked}
                  onPress={() => openListEntry(entry)}
                  style={{
                    minHeight: 64, paddingHorizontal: 14, paddingVertical: 10,
                    flexDirection: 'row', alignItems: 'center', gap: 12,
                  }}
                >
                  <KindMark kind={entry.kind} agentTint={agentTint} ink={theme.fg} surface={theme.fill} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text numberOfLines={2} style={{ ...fontStyle('500'), fontSize: 16, lineHeight: 22, color: theme.fg }}>
                      {entry.title}
                    </Text>
                    <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
                      {metaForListEntry(entry)}
                    </Text>
                  </View>
                  {entry.readOnly ? (
                    <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, backgroundColor: theme.fill }}>
                      <Text style={{ ...fontStyle('700'), fontSize: 10.5, lineHeight: 15, color: theme.fg2 }}>読み取り専用</Text>
                    </View>
                  ) : null}
                  <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
                </PressableRow>
              </React.Fragment>
            ))}
          </View>
        ) : (
          <View style={{ alignItems: 'center', paddingVertical: 42, paddingHorizontal: 24, gap: 6 }}>
            <View style={{
              width: 64, height: 64, borderRadius: 22, backgroundColor: theme.fill,
              alignItems: 'center', justifyContent: 'center', marginBottom: 4,
            }}>
              <AppIcon name={shownList.length ? 'search' : 'book-open'} size={28} strokeWidth={1.8} color={theme.fg2} />
            </View>
            <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 18, lineHeight: 26, color: theme.fg, textAlign: 'center' }}>
              {shownList.length ? '見つかりませんでした' : '記憶はまだありません'}
            </Text>
            <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>
              {shownList.length
                ? (listQuery.trim()
                  ? `「${listQuery.trim()}」に一致する項目はありません。`
                  : 'この種類の項目はまだありません。')
                : '会話や繰り返した作業から、少しずつ記憶します。'}
            </Text>
          </View>
        )}

        <View style={{ marginTop: 18 }}>
          <View style={{
            borderRadius: 26, backgroundColor: theme.surface, boxShadow: theme.elevSoft, overflow: 'hidden',
          }}>
            <PressableRow
              accessibilityLabel="共有コードをコピー"
              onPress={() => void copyShareCode()}
              style={{ minHeight: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}
            >
              <AppIcon name="link" size={20} strokeWidth={2} color={theme.fg2} />
              <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>共有コードをコピー</Text>
            </PressableRow>
            <View style={{ height: 1, marginLeft: 48, backgroundColor: theme.line }} />
            <PressableRow
              accessibilityLabel="共有された地図を読み込む"
              onPress={() => setShareOpen(true)}
              style={{ minHeight: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}
            >
              <AppIcon name="arrow-down" size={20} strokeWidth={2} color={theme.fg2} />
              <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>共有された地図を読み込む</Text>
            </PressableRow>
          </View>
          <Text style={{ marginTop: 8, paddingHorizontal: 4, ...fontStyle('400'), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>
            共有コードには、スキル名や記憶の先頭行など実際の内容が含まれます。
          </Text>
        </View>
      </ScrollView>
    </View>
  ) : null;

  const nightBody = !ready ? (
    <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, paddingBottom: insets.bottom }]}>
      {state.kind === 'loading' ? (
        <View accessible accessibilityLabel="読み込んでいます" accessibilityState={{ busy: true }} style={{ alignItems: 'center', gap: 12 }}>
          <Spinner size={24} color={NIGHT_FG} />
          <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: NIGHT_SOFT }}>読み込んでいます</Text>
        </View>
      ) : (
        <View style={{ width: '100%', maxWidth: 420, alignItems: 'center', gap: 6 }}>
          <View style={{
            width: 72, height: 72, borderRadius: 24, backgroundColor: 'rgba(220,223,228,0.1)',
            alignItems: 'center', justifyContent: 'center', marginBottom: 6,
          }}>
            <AppIcon name={state.kind === 'unsupported' ? 'info' : 'circle-alert'} size={32} strokeWidth={1.8} color={NIGHT_FG} />
          </View>
          <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 20, lineHeight: 28, color: NIGHT_FG, textAlign: 'center' }}>
            {state.kind === 'unsupported' ? 'Gateway が未対応です' : '読み込めませんでした'}
          </Text>
          <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: NIGHT_SOFT, textAlign: 'center' }}>
            {state.kind === 'unsupported'
              ? 'Gateway を更新してから\nもう一度お試しください。'
              : state.kind === 'failed' && state.message
                ? state.message
                : '接続を確認して、\nもう一度お試しください。'}
          </Text>
          <View style={{ marginTop: 16 }}>
            <NightButton label="再試行" icon="refresh-cw" onPress={() => void load('retry')} />
          </View>
        </View>
      )}
    </View>
  ) : null;

  const footerCard = selectedNode ? (
    <SelectedMemoryCard
      node={selectedNode}
      entry={selectedEntry}
      imported={imported !== null}
      ageLabel={selectedAgeLabel}
      busy={actionsBlocked}
      onOpen={openSelectedNode}
      onCut={cutSelectedNode}
      onTalk={talkSelectedNode}
    />
  ) : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: NIGHT_BG }}>
      {ready && shownGraph ? (
        <>
          <View
            style={[StyleSheet.absoluteFill, { zIndex: 1 }]}
            pointerEvents={mode === 'map' ? 'auto' : 'none'}
            accessibilityElementsHidden={mode !== 'map'}
            importantForAccessibility={mode === 'map' ? 'auto' : 'no-hide-descendants'}
          >
            <StarMap
              graph={shownGraph}
              width={fullWidth}
              height={fullHeight}
              selectedId={selectedId}
              imported={imported !== null}
              face={{ face: bot.face, color: bot.meta.color, outline: bot.meta.outline }}
              nowSec={nowSec}
              active={mode === 'map'}
              showFooter={mapNodeCount > 0}
              footerTop={mode === 'map' ? footerCard : undefined}
              resetSignal={resetSignal}
              playSignal={playSignal}
              onSelect={handleSelectNode}
              onOpenMemory={openMemoryNode}
              onLongPressNode={handleLongPressNode}
            />
          </View>
          {mapOverlay}
          {listBody}
        </>
      ) : nightBody}

      <MemoryTopBar
        mode={mode}
        title={`${bot.name}の記憶`}
        subtitle={subtitle}
        onBack={() => navigation.goBack()}
        onToggleMode={() => setMode((m) => (m === 'map' ? 'list' : 'map'))}
        onMore={() => setMoreOpen(true)}
        canMore={!!ready}
        moreOpen={moreOpen}
      />

      <BottomSheet visible={!!menuTarget} onClose={() => setMenuTarget(null)} title={menuTarget?.label ?? ''}>
        {menuTarget ? (
          <View style={{ paddingTop: 8 }}>
            <MenuRow
              icon="book-open"
              accessibilityLabel={menuTarget.kind === 'memory' ? '開く' : 'SKILL.md を開く'}
              label={menuTarget.kind === 'memory' ? '開く' : 'SKILL.md を開く'}
              onPress={() => {
                const target = menuTarget;
                setMenuTarget(null);
                if (target.kind === 'memory') openMemoryNode(target.id);
                else void openSkill(target.id);
              }}
            />
            <MenuRow
              icon="message-circle"
              label="これについて話す"
              accessibilityLabel={`${menuTarget.label} について話す`}
              onPress={() => {
                const target = menuTarget;
                const kind: MemoryListKind = target.kind === 'skill'
                  ? 'skill'
                  : (shownGraph?.nodes.find((n) => n.id === target.id)?.memorySource === 'profile' ? 'profile' : 'memory');
                const entry = target.kind === 'memory' ? memoryEntryForNodeId(entries, target.id) : null;
                talkAbout({
                  kind,
                  title: entry?.displayTitle ?? target.label,
                  text: target.kind === 'skill' ? (shownGraph?.nodes.find((n) => n.id === target.id)?.category ?? '') : (entry?.body ?? target.label),
                  useCount: shownGraph?.nodes.find((n) => n.id === target.id)?.useCount,
                });
              }}
            />
            <MenuRow
              danger
              icon={menuTarget.kind === 'skill' ? 'archive' : 'trash-2'}
              accessibilityLabel={menuTarget.kind === 'skill' ? 'スキルをアーカイブ' : '記憶を削除'}
              label={menuTarget.kind === 'skill' ? 'スキルをアーカイブ' : '記憶を削除'}
              onPress={() => {
                const target = menuTarget;
                setMenuTarget(null);
                requestConfirm(target.kind === 'skill' ? 'archive' : 'delete', target);
              }}
            />
          </View>
        ) : null}
      </BottomSheet>

      <BottomSheet visible={!!listOpen} onClose={() => setListOpen(null)} title={listOpen?.title ?? ''}>
        {listOpen ? (
          <View style={{ paddingTop: 8 }}>
            <View style={{ paddingHorizontal: 18, paddingBottom: 10 }}>
              <Text style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
                {metaForListEntry(listOpen)}
              </Text>
              {listOpen.readOnly ? (
                <Text style={{ marginTop: 4, ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
                  共有コードには本文が含まれません。読み取り専用で表示しています。
                </Text>
              ) : null}
            </View>
            {!listOpen.readOnly ? (
              <>
                <MenuRow
                  icon="book-open"
                  label={listOpen.kind === 'skill' ? 'SKILL.md を開く' : '開く・編集'}
                  accessibilityLabel={listOpen.kind === 'skill' ? `${listOpen.title} の SKILL.md を開く` : `${listOpen.title} を開いて編集`}
                  onPress={() => selectListAction('open')}
                />
                <MenuRow
                  icon="message-circle"
                  label="これについて話す"
                  accessibilityLabel={`${listOpen.title} について話す`}
                  onPress={() => selectListAction('talk')}
                />
                {listOpen.nodeId ? (
                  <MenuRow
                    danger
                    icon={listOpen.kind === 'skill' ? 'archive' : 'trash-2'}
                    label={listOpen.kind === 'skill' ? 'スキルをアーカイブ' : '記憶を削除'}
                    accessibilityLabel={listOpen.kind === 'skill' ? `${listOpen.title} をアーカイブ` : `${listOpen.title} を削除`}
                    onPress={() => selectListAction('cut')}
                  />
                ) : null}
              </>
            ) : null}
          </View>
        ) : null}
      </BottomSheet>

      <BottomSheet visible={moreOpen} onClose={() => setMoreOpen(false)} title="記憶の地図">
        <View style={{ paddingTop: 8 }}>
          <MenuRow icon="link" label="共有コードをコピー" onPress={() => void copyShareCode()} />
          <MenuRow icon="arrow-down" label="共有された地図を読み込む" onPress={() => { setMoreOpen(false); setShareOpen(true); }} />
          <MenuRow icon="play" label="記憶の推移を再生" onPress={requestPlay} />
          <MenuRow icon="refresh-cw" label="向きを元に戻す" onPress={requestReset} />
          <Text style={{ paddingHorizontal: 18, paddingTop: 8, paddingBottom: 4, ...fontStyle('400'), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>
            共有コードには、スキル名や記憶の先頭行など実際の内容が含まれます。
          </Text>
        </View>
      </BottomSheet>

      <ShareSheet
        visible={shareOpen}
        onClose={() => setShareOpen(false)}
        shareCode={shareCode}
        onImport={handleImport}
      />

      <BottomSheet visible={!!demoTalk} onClose={() => setDemoTalk(null)} title="デモで送信しますか？">
        {demoTalk ? (
          <View style={{ paddingTop: 8, gap: 12 }}>
            <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
              デモモードでは下書きを保存できません。確認後、次の内容を新しいチャットで送信します。
            </Text>
            <View style={{ paddingHorizontal: 12, paddingVertical: 10, borderRadius: 16, backgroundColor: theme.fill }}>
              <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg }}>{demoTalk.text}</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Tap
                accessibilityLabel="キャンセル"
                onPress={() => setDemoTalk(null)}
                style={{
                  flex: 1, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: theme.fill,
                }}
              >
                <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>キャンセル</Text>
              </Tap>
              <Tap
                accessibilityLabel="デモで送信"
                onPress={confirmDemoTalk}
                style={{
                  flex: 1, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: INK,
                }}
              >
                <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: PAPER }}>デモで送信</Text>
              </Tap>
            </View>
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
          if (confirmAction) void runAction('archive', confirmAction.target, confirmAction.proof);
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
          if (confirmAction) void runAction('delete', confirmAction.target, confirmAction.proof);
        }}
      />

      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 60 }]}>{toastNode}</View>
    </View>
  );
}
