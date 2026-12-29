// D-BotDetail (#227): the profile screen from design/mock/js/agent.js — the Bot's face above a rounded paper
// sheet on its pale colour, with its name/role/state, four quick actions, thinking and memory, tasks, and display
// and notification switches, plus the ... menu. Its face is the shared AgentWorld Mate on the profile scene
// (design/mock/js/agent.js selfSc), drawn by the shell layer above the sheet.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, HeaderBack, HeaderCircleButton, Spinner, Tap, useHeaderPad, useKeyboardHeight } from '../../components';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import { displayStatus } from '../../hermes/computer/display-api';
import { listConnectors, listMcpServers } from '../../hermes/connectors/connectors-api';
import { appPhase } from '../../hermes/connectors/connectors-format';
import { folderChoices, notifyOn, setNotify, unreadCount } from '../../hermes/bots/local-state';
import { fetchMemoryGraph } from '../../hermes/bots/memory-api';
import { createKanbanApi } from '../../hermes/kanban/kanban-api';
import { fetchRoutines, routineScope } from '../../hermes/routines/routines-api';
import { listVault } from '../../hermes/vault/vault-api';
import type { RootScreenProps } from '../../navigation/types';
import { homeLink } from '../../navigation/tabs';
import type { ReasoningLevel } from '../../storage/prefs-store';
import { currentAccount } from '../../storage/account-data';
import { pushEnabled } from '../../config/release';
import { agentSurface, fontStyle, useTheme } from '../../theme';
import type { MateState, Region } from '../agent-world';
import { useAgentWorld, useAgentWorldFocus, WorldSceneLayer } from '../agent-world/react';
import { supportsFeature } from '../backend-features';
import { useModelOptions } from '../chat/hooks/useModelOptions';
import { getProfileReasoning, setProfileReasoning } from '../chat/logic/api';
import { botModelLabel, resolveBotModel } from '../chat/logic/bot-model';
import { clampEffortToModel, modelEfforts } from '../chat/logic/effort';
import { syncBotMutes } from '../notifications/use-push';
import { buildMemoryEntries, type MemoryGraph } from '../memory/memory-logic';
import {
  MemoryShareSheet, createMemoryShareSnapshot, encodeMemoryShareCode,
  memoryShareIsCurrent, type MemoryShareSnapshot,
} from '../memory/MemoryShareSheet';
import { ApprovalRow } from './ApprovalRow';
import { BotIcon, type BotIconName } from './bot-icons';
import { CardRow, EffortSlider, NoticeBar, PaperHeading } from './bot-parts';
import { ProfileScene, profileThinkDepth } from './profile-scene';
import { guardMessage, useBotActions } from './bot-actions';
import { canWriteProfile, TEST_MODE_NOTICE } from './guard-message';
import { BotDetailMenu, DeleteBotDialog, FolderSheet, ProfileDeletePendingDialog } from './BotMenuSheet';
import { openTaskCount } from '../kanban/kanban-logic';
import { updateBotsLocal, useBotsLocal, useRosterStatus } from './bots-store';
import { useToast } from './Toast';
import { agentFaceColor } from './avatar-draft';
import { mateStateForBot } from './team-model';
import { liveBotSession, useBot } from './use-bot';

type Flag = 'pinned' | 'hidden';

const STATE_TEXT: Record<MateState, string> = {
  wait: '対応待ち', work: '作業中', news: '新着の返信あり', idle: '待機中', sleep: '休止中',
};

function StatusMark({ state, color }: { state: MateState; color: string }) {
  const { theme } = useTheme();
  if (state === 'sleep') {
    return <View style={{ width: 11, height: 11, borderRadius: 5.5, borderWidth: 2.5, borderColor: theme.fg2 }} />;
  }
  const background = state === 'work' ? color : state === 'idle' ? theme.fg2 : theme.fg;
  return (
    <View style={{
      width: 11, height: 11, borderRadius: 5.5, backgroundColor: background,
      ...(state === 'work' ? { boxShadow: `0 0 0 2px ${theme.fg}` } : null),
    }} />
  );
}

function QuickAction({ icon, label, onPress }: { icon: BotIconName; label: string; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} onPress={onPress}
      style={{ flex: 1, minHeight: 72, borderRadius: 22, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center', gap: 5 }}>
      <BotIcon name={icon} size={24} strokeWidth={2} color={theme.fg} />
      <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{label}</Text>
    </Tap>
  );
}

export function BotDetailScreen({ navigation, route }: RootScreenProps<'BotDetail'>) {
  const { profile } = route.params;
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(64);
  const client = useHermesClient();
  const auth = useAuthState();
  const kanbanSupported = supportsFeature(auth, 'kanban');
  const displaySupported = supportsFeature(auth, 'display');
  const rows = useProfiles();
  const bot = useBot(profile);
  const local = useBotsLocal();
  const chats = useRosterStatus(rows, local.sessionSeen);
  const { saveMeta, deleteBot } = useBotActions();
  const toast = useToast();
  const canWrite = canWriteProfile(profile);
  const showPush = pushEnabled && !currentAccount().demo;
  const [routines, setRoutines] = useState<number | null>(null);
  const [kanbanCount, setKanbanCount] = useState<number | null>(null);
  const [connectors, setConnectors] = useState<number>();
  const [memoryCount, setMemoryCount] = useState<number | null>(null);
  const [vaultCount, setVaultCount] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [folderOpen, setFolderOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deletePending, setDeletePending] = useState<{ name: string; retryCommand: string | null } | null>(null);
  const [shareTarget, setShareTarget] = useState<MemoryShareSnapshot | null>(null);
  const memoryGraphRef = useRef<MemoryGraph | null>(null);
  const memoryVersionRef = useRef(0);
  const focusedRef = useRef(false);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const graphProfileRef = useRef<string | null>(null);
  const graphEpoch = useRef(-1);
  // switches show the new value at once; it is dropped (back to the server's) when the write settles
  const [pending, setPending] = useState<Partial<Record<Flag, boolean>>>({});
  const options = useModelOptions(undefined, profile);
  const [effort, setEffort] = useState<ReasoningLevel | null>(null);
  const effortSeq = useRef(0); // a pick outranks a read still on its way
  const { width: winW, height: winH } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  const worldActive = useAgentWorldFocus();
  const { world, invalidate } = useAgentWorld();
  const stageRef = useRef<React.ComponentRef<typeof View>>(null);
  const sceneRef = useRef<ProfileScene | null>(null);
  if (!sceneRef.current) sceneRef.current = new ProfileScene(profile);
  const scene = sceneRef.current;
  scene.setTargetId(profile);
  // The face slot keeps the old 132 dp area between the header and the paper sheet.
  const stageH = (top ?? 0) + 132 + 10;
  const fallbackRegion = useMemo<Region>(() => ({ x0: 0, y0: 0, x1: winW, y1: stageH }), [winW, stageH]);
  const [measured, setMeasured] = useState<Region | null>(null);
  const region = measured ?? fallbackRegion;
  const layerActive = worldActive && !!bot.row;
  const extraNames = useMemo(() => [profile], [profile]);
  scene.setSheetTop(region.y1);

  const measureStage = useCallback(() => {
    stageRef.current?.measureInWindow((x, y, width, height) => {
      if (!(width > 0) || !(height > 0)) return;
      const next = { x0: x, y0: y, x1: x + width, y1: y + height };
      setMeasured((prev) => (prev && prev.x0 === next.x0 && prev.y0 === next.y0
        && prev.x1 === next.x1 && prev.y1 === next.y1 ? prev : next));
    });
  }, []);
  useEffect(() => {
    measureStage();
  }, [measureStage, winW, winH, top, keyboard, layerActive]);
  useEffect(() => {
    if (layerActive) invalidate();
  }, [layerActive, region.x0, region.y0, region.x1, region.y1, invalidate]);

  // A tap on the profile face pokes and smiles; moving the finger lets the eyes follow it.
  const touchRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const pointOf = (e: { pageX: number; pageY: number; locationX?: number; locationY?: number }) => ({
    x: Number.isFinite(e.pageX) ? e.pageX : region.x0 + (e.locationX ?? 0),
    y: Number.isFinite(e.pageY) ? e.pageY : region.y0 + (e.locationY ?? 0),
  });
  const onTouchStart = (e: { nativeEvent: { pageX: number; pageY: number; locationX?: number; locationY?: number } }) => {
    if (!layerActive) return;
    const { x, y } = pointOf(e.nativeEvent);
    touchRef.current = { x, y, moved: false };
    world.ptr.x = x; world.ptr.y = y; world.ptr.t = world.t;
    invalidate();
  };
  const onTouchMove = (e: { nativeEvent: { pageX: number; pageY: number; locationX?: number; locationY?: number } }) => {
    if (!layerActive) return;
    const { x, y } = pointOf(e.nativeEvent);
    const touch = touchRef.current;
    if (touch && Math.hypot(x - touch.x, y - touch.y) > 8) touch.moved = true;
    world.ptr.x = x; world.ptr.y = y; world.ptr.t = world.t;
    invalidate();
  };
  const onTouchEnd = (e: { nativeEvent: { pageX: number; pageY: number; locationX?: number; locationY?: number } }, cancelled: boolean) => {
    const touch = touchRef.current;
    touchRef.current = null;
    if (!layerActive || !touch || touch.moved || cancelled) return;
    const { x, y } = pointOf(e.nativeEvent);
    const hit = world.hitTest(x, y);
    if (!hit || hit.id !== profile) return;
    scene.tap(world, x, y);
    invalidate();
  };

  const sceneFocused = useRef(false);
  useFocusEffect(useCallback(() => {
    if (!layerActive) return;
    scene.enter(world);
    if (sceneFocused.current) scene.react(world, 1.2);
    sceneFocused.current = true;
    invalidate();
  }, [layerActive, scene, world, invalidate, profile]));

  useFocusEffect(useCallback(() => {
    let live = true;
    focusedRef.current = true;
    memoryGraphRef.current = null;
    graphProfileRef.current = null;
    graphEpoch.current = currentAccount().epoch;
    memoryVersionRef.current += 1;
    setShareTarget(null);
    setConnectors(undefined);
    setKanbanCount(null);
    setMemoryCount(null);
    setVaultCount(null);
    setRunning(false);
    Promise.all([listConnectors(client, profile), listMcpServers(client, profile)])
      .then(([apps, mcp]) => {
        const active = apps.available ? apps.connectors.filter((r) => appPhase(r) === 'connected').length : 0;
        if (live) setConnectors(active + mcp.servers.filter((s) => s.enabled).length);
      }).catch(() => {});
    const n = effortSeq.current;
    getProfileReasoning(client, profile, liveBotSession.get(profile)).then((v) => { if (live && n === effortSeq.current) setEffort(v); }, () => {});
    if (displaySupported) displayStatus(client, profile).then((s) => { if (live) setRunning(s.running); }).catch(() => {});
    else setRunning(false);
    fetchMemoryGraph(client, profile).then((graph) => {
      if (!live) return;
      memoryGraphRef.current = graph;
      graphProfileRef.current = profile;
      memoryVersionRef.current += 1;
      setMemoryCount(buildMemoryEntries(graph).length);
    }, () => {});
    listVault(client, profile).then((items) => { if (live) setVaultCount(items.filter(item => item.kind === 'login').length); }, () => {});
    // the same list the Routines screen shows (1D); under the test guard it only covers the test profile
    if (routineScope(profile) !== profile) {
      setRoutines(null);
      setKanbanCount(null);
    } else {
      fetchRoutines(client, profile).then((jobs) => { if (live) setRoutines(jobs.length); }, () => { if (live) setRoutines(null); });
      if (kanbanSupported) {
        // The board's `/assignees` counts give this Agent's open (non-archived, non-done) tasks cheaply;
        // unsupported / failed reads just hide the count.
        const kanban = createKanbanApi(client, { board: '' });
        kanban.fetchAssignees().then((list) => {
          if (!live) return;
          const row = list.find((a) => a.name === profile);
          setKanbanCount(row ? openTaskCount(row.counts) : 0);
        }, () => { if (live) setKanbanCount(null); }).finally(() => kanban.dispose());
      } else setKanbanCount(null);
    }
    return () => {
      live = false;
      focusedRef.current = false;
      setShareTarget(null);
    };
  }, [client, profile, displaySupported, kanbanSupported]));

  const flag = (key: Flag) => pending[key] ?? !!bot.meta[key];
  const flip = (key: Flag) => (on: boolean) => {
    if (!canWrite) {
      toast.show(TEST_MODE_NOTICE);
      return;
    }
    setPending((p) => ({ ...p, [key]: on }));
    saveMeta(profile, { [key]: on })
      .then(() => { if (key === 'hidden') toast.show(on ? '一覧で非表示にしました' : '一覧に戻しました'); })
      .catch((e: unknown) => toast.show(guardMessage(e)))
      .finally(() => setPending((p) => {
        if (p[key] !== on) return p; // a later flip is still on its way
        const { [key]: _, ...rest } = p;
        return rest;
      }));
  };
  const setNotification = (on: boolean) => {
    if (!canWrite) {
      toast.show(TEST_MODE_NOTICE);
      return;
    }
    void updateBotsLocal((s) => setNotify(s, profile, on))
      .then(() => { if (showPush) syncBotMutes(client); }, () => toast.show('保存できませんでした'));
  };
  const current = resolveBotModel(options, bot.row);
  const model = current.choice?.model;
  const allowed = modelEfforts(options, model, current.choice?.provider);
  const shownEffort = effort ? clampEffortToModel(effort, allowed, model) : null;
  const depth = profileThinkDepth(shownEffort, allowed);
  const depthRef = useRef(depth);
  depthRef.current = depth;
  useEffect(() => {
    scene.setDepth(depth);
    if (layerActive) invalidate();
  }, [depth, scene, layerActive, invalidate]);
  const previewEffort = useCallback((level: ReasoningLevel | null) => {
    const next = level ? profileThinkDepth(level, allowed) : depthRef.current;
    scene.setDepth(next);
    if (layerActive) invalidate();
  }, [allowed, scene, layerActive, invalidate]);
  const leaveWithReaction = useCallback((go: () => void) => {
    scene.react(world, 1.2);
    if (layerActive) invalidate();
    go();
  }, [scene, world, layerActive, invalidate]);
  const pickEffort = (level: ReasoningLevel) => {
    if (!canWrite) {
      toast.show(TEST_MODE_NOTICE);
      return;
    }
    const n = ++effortSeq.current, before = effort, beforeDepth = depthRef.current;
    const nextDepth = profileThinkDepth(level, allowed);
    depthRef.current = nextDepth;
    scene.setDepth(nextDepth);
    if (layerActive) invalidate();
    setEffort(level);
    // the open BotChat's session takes it at once; config.yaml carries it to the next one
    setProfileReasoning(client, profile, level, liveBotSession.get(profile)).catch((e: unknown) => {
      if (n === effortSeq.current) {
        setEffort(before);
        depthRef.current = beforeDepth;
        scene.setDepth(beforeDepth);
        if (layerActive) invalidate();
      }
      toast.show(guardMessage(e));
    });
  };
  const folder = bot.meta.sectionId
    ? folderChoices({ folders: local.folders ?? [] }, rows).find((f) => f.id === bot.meta.sectionId)?.name ?? bot.meta.sectionName ?? 'なし'
    : 'なし';
  const notifyValue = notifyOn(local, profile);
  const offline = auth.state !== 'connected' && !auth.demo;

  const leaveDeleted = () => navigation.popTo('Main', homeLink({ screen: 'BotsHome', pop: true }));
  const remove = () => {
    setDeleting(false);
    if (!canWrite) {
      toast.show(TEST_MODE_NOTICE);
      return;
    }
    const name = bot.name;
    deleteBot(profile).then(
      (outcome) => {
        if (outcome?.settlementPending) {
          setDeletePending({ name, retryCommand: outcome.retryCommand });
          return;
        }
        leaveDeleted();
      },
      (e: unknown) => toast.show(guardMessage(e)),
    );
  };

  const openShare = () => {
    const liveAuth = client.getSnapshot();
    if (!focusedRef.current) return;
    if (liveAuth.state !== 'connected') {
      toast.show('接続していないため共有コードを表示できません');
      return;
    }
    const graph = memoryGraphRef.current;
    if (graphEpoch.current !== currentAccount().epoch || graphProfileRef.current !== profileRef.current) {
      toast.show('共有コードを作成できませんでした');
      return;
    }
    const code = encodeMemoryShareCode(graph);
    if (!graph || !code) {
      toast.show('共有コードを作成できませんでした');
      return;
    }
    setShareTarget(createMemoryShareSnapshot({
      profile: profileRef.current, code, graph, graphVersion: memoryVersionRef.current, auth: liveAuth, account: currentAccount(),
    }));
  };

  const header = (
    <View pointerEvents="box-none" style={{
      position: 'absolute', zIndex: 3, top: 0, left: 0, right: 0,
      paddingTop: (insets.top ?? 0) + 6, paddingHorizontal: 12,
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    }}>
      <HeaderBack label="戻る" onPress={() => navigation.goBack()} />
      {bot.row ? (
        <HeaderCircleButton icon="ellipsis" label="このエージェントの操作" accessibilityState={{ expanded: menuOpen }}
          onPress={() => setMenuOpen(true)} />
      ) : <View style={{ width: 44, height: 44 }} />}
    </View>
  );

  const shareLiveState = () => ({
    profile: profileRef.current,
    graph: memoryGraphRef.current,
    graphVersion: memoryVersionRef.current,
    auth: client.getSnapshot(),
    account: currentAccount(),
    focused: focusedRef.current,
    blocked: !bot.row || graphProfileRef.current !== profileRef.current,
  });
  const shareAllowed = !!shareTarget && memoryShareIsCurrent(shareTarget, shareLiveState());
  useEffect(() => { if (shareTarget && !shareAllowed) setShareTarget(null); }, [shareTarget, shareAllowed]);

  // A successful roster refresh removes bot.row before deleteBot returns its settlement result.
  if (deletePending) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <ProfileDeletePendingDialog visible name={deletePending.name} retryCommand={deletePending.retryCommand}
          onClose={leaveDeleted} />
      </View>
    );
  }
  if (!bot.row) {
    return (
      <View style={{ flex: 1 }}>
        <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: theme.bg }} />
        {rows.length ? (
          <EmptyState icon="circle-alert" title="エージェントが見つかりません" body={'削除されたか、\n名前が変わった可能性があります。'} style={{ paddingTop: top }} />
        ) : (
          <View accessible accessibilityLabel="読み込んでいます" style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Spinner size={24} /></View>
        )}
        {header}
      </View>
    );
  }

  const { row, meta } = bot;
  const chat = chats[profile];
  const unread = unreadCount({ seen: local.seen ?? {} }, row);
  const state: MateState = mateStateForBot({ attention: !!chat?.attention, running: !!(chat?.running || running), unread, meta });
  const color = agentFaceColor(meta.color, bot.face);
  const pageBg = agentSurface(color, theme);

  return (
    <View style={{ flex: 1 }}>
      <WorldSceneLayer active={layerActive} scene={scene} profiles={rows} extraNames={extraNames}
        clip={region} ground={pageBg} />
      <View ref={stageRef} collapsable={false} onLayout={measureStage}
        accessible={false} importantForAccessibility="no-hide-descendants"
        onStartShouldSetResponder={() => layerActive}
        onMoveShouldSetResponder={() => layerActive}
        onResponderGrant={onTouchStart}
        onResponderMove={onTouchMove}
        onResponderRelease={(e) => onTouchEnd(e, false)}
        onResponderTerminate={(e) => onTouchEnd(e, true)}
        onResponderTerminationRequest={() => false}
        style={{ height: stageH, alignSelf: 'stretch' }} />
      {header}

      <View style={{ flex: 1, borderTopLeftRadius: 34, borderTopRightRadius: 34, backgroundColor: theme.surface, overflow: 'hidden' }}>
        <ScrollView showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 26, paddingBottom: 40 + (insets.bottom ?? 0) }}>
          {!canWrite ? <NoticeBar icon="lock" text={TEST_MODE_NOTICE} style={{ marginBottom: 12 }} /> : null}
          {offline ? (
            <NoticeBar icon="triangle-alert" tone="warn" text="接続していません。前回の内容を表示しています。" action="再接続"
              onAction={() => void client.reconnect().catch(() => {})} style={{ marginBottom: 12 }} />
          ) : null}

          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text accessibilityRole="header" numberOfLines={2}
                style={{ ...fontStyle('700'), fontSize: 27, lineHeight: 35, letterSpacing: -0.5, color: theme.fg }}>{bot.name}</Text>
              {bot.tag ? <Text style={{ marginTop: 2, ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg2 }}>{bot.tag}</Text> : null}
            </View>
            {canWrite ? (
              <Tap accessibilityLabel="名前と説明を編集" onPress={() => leaveWithReaction(() => navigation.navigate('BotEdit', { profile }))}
                style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                <BotIcon name="pencil" size={20} strokeWidth={2.2} color={theme.fg} />
              </Tap>
            ) : null}
          </View>
          <View style={{ marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <StatusMark state={state} color={color} />
            <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{STATE_TEXT[state]}</Text>
          </View>

          <View style={{ marginTop: 16, flexDirection: 'row', gap: 6 }}>
            <QuickAction icon="message-circle" label="会話"
              onPress={() => navigation.popTo('Main', homeLink({ screen: 'BotChat', params: { profile } }))} />
            <QuickAction icon="face" label="外見" onPress={() => navigation.navigate('Avatar', { profile })} />
            <QuickAction icon="star" label="記憶" onPress={() => navigation.navigate('Memory', { profile })} />
            {displaySupported ? <QuickAction icon="monitor" label="画面" onPress={() => navigation.navigate('Computer', { profile })} /> : null}
          </View>

          <PaperHeading>思考と記憶</PaperHeading>
          <EffortSlider model={model} allowed={allowed} value={effort} onChange={pickEffort} onPreview={previewEffort} disabled={!canWrite} />
          <CardRow paper first icon="brain" label="モデル" value={botModelLabel(current)} valueMono note={current.choice?.provider}
            onPress={() => navigation.navigate('ModelPicker', { scope: 'bot', profile })} />
          <CardRow paper icon="heart" label="性格とルール" value="SOUL.md"
            onPress={() => leaveWithReaction(() => navigation.navigate('BotSoul', { profile }))} />
          <CardRow paper icon="list" label="記憶の一覧" value={memoryCount != null ? `${memoryCount}個` : undefined}
            onPress={() => navigation.navigate('Memory', { profile })} />

          <PaperHeading>できること</PaperHeading>
          <CardRow paper first icon="tools" label="スキルとツール" value={typeof row.skill_count === 'number' ? `${row.skill_count}個` : undefined}
            onPress={() => navigation.navigate('Skills', { profile })} />
          <CardRow paper icon="puzzle" label="プラグイン" onPress={() => navigation.navigate('Plugins', { profile })} />
          <CardRow paper icon="link" label="利用できる連携" value={connectors != null ? `${connectors}個` : undefined}
            onPress={() => navigation.navigate('Connectors')} />
          <CardRow paper icon="key-round" label="保管中のログイン" value={vaultCount != null ? `${vaultCount}件` : undefined}
            onPress={() => navigation.navigate('Vault', { profile })} />
          <ApprovalRow profile={profile} agentName={bot.name} connected={!offline} disabled={!canWrite} notify={toast.show} />

          <PaperHeading>タスク</PaperHeading>
          <CardRow paper first icon="calendar-clock" label="ルーティン" value={routines != null ? `${routines}件` : undefined}
            onPress={() => navigation.navigate('Routines', { profile })} />
          {kanbanSupported ? <CardRow paper icon="board" label="担当タスク" value={kanbanCount != null ? `${kanbanCount}件` : undefined}
            onPress={() => navigation.navigate('Kanban', { profile, assignee: profile })} /> : null}

          <PaperHeading>表示と通知</PaperHeading>
          <CardRow paper first icon="bell" label="返信や承認を通知" toggle={{ value: notifyValue, onChange: setNotification }} disabled={!canWrite} />
          <CardRow paper icon="star" label="お気に入り" toggle={{ value: flag('pinned'), onChange: flip('pinned') }} disabled={!canWrite} />
          <CardRow paper icon="folder" label="フォルダ" value={folder} onPress={() => setFolderOpen(true)} disabled={!canWrite} />
          <CardRow paper icon="eye-off" label="一覧に表示しない" toggle={{ value: flag('hidden'), onChange: flip('hidden') }} disabled={!canWrite} />

          <PaperHeading>詳細設定</PaperHeading>
          <CardRow paper first icon="sliders-horizontal" label="Config" hint="モデルや承認など設定ファイルの項目を編集します"
            onPress={() => navigation.navigate('BotConfig', { profile, botName: bot.name })} />
          <CardRow paper icon="terminal" label="ログ" hint="Agent と Gateway のログを表示します"
            onPress={() => navigation.navigate('BotLogs', { profile, botName: bot.name })} />
        </ScrollView>
      </View>

      <BotDetailMenu profile={profile} visible={menuOpen} onClose={() => setMenuOpen(false)} canWrite={canWrite}
        hidden={flag('hidden')} onEdit={() => leaveWithReaction(() => navigation.navigate('BotEdit', { profile }))}
        onToggleHidden={() => flip('hidden')(!flag('hidden'))}
        onShare={openShare}
        onDelete={() => setDeleting(true)} />
      <DeleteBotDialog visible={deleting} name={bot.name} onCancel={() => setDeleting(false)} onConfirm={remove} />
      <FolderSheet profile={profile} visible={folderOpen} onClose={() => setFolderOpen(false)} />
      {shareTarget && shareAllowed ? (
        <MemoryShareSheet
          code={shareTarget.code}
          onClose={() => setShareTarget(null)}
          validate={() => memoryShareIsCurrent(shareTarget, shareLiveState())}
          notify={toast.show}
        />
      ) : null}
      {toast.node}
    </View>
  );
}
