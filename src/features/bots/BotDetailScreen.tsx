// D-BotDetail: a Bot's face and name, what it can do (routines, skills, connectors, notifications) and where it sits
// in the list (favourite, folder, hidden). The mock’s library remains out of scope.
import React, { useCallback, useRef, useState } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Card, EmptyState, HeaderBack, PeekFace, PeekPage, ScreenHeader, Separator, Spinner, Tap, agentPalette, faceOf, useHeaderPad, usePeekSize,
} from '../../components';
import { useHermesClient, useProfiles } from '../../hermes/client-context';
import { displayStatus } from '../../hermes/computer/display-api';
import { listConnectors, listMcpServers } from '../../hermes/connectors/connectors-api';
import { appPhase } from '../../hermes/connectors/connectors-format';
import { folderChoices, notifyOn, setNotify } from '../../hermes/bots/local-state';
import { createKanbanApi } from '../../hermes/kanban/kanban-api';
import { fetchRoutines, routineScope } from '../../hermes/routines/routines-api';
import type { RootScreenProps } from '../../navigation/types';
import { featureLink } from '../../navigation/hub-layout';
import { getPrefs, type ReasoningLevel } from '../../storage/prefs-store';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../theme';
import { useModelOptions } from '../chat/hooks/useModelOptions';
import { getProfileReasoning, setProfileReasoning } from '../chat/logic/api';
import { botModelLabel, resolveBotModel } from '../chat/logic/bot-model';
import { modelEfforts } from '../chat/logic/effort';
import { currentAccount } from '../../storage/account-data';
import { pushEnabled } from '../../config/release';
import { syncBotMutes } from '../notifications/use-push';
import { BotIcon, type BotIconName } from './bot-icons';
import { CardRow, EffortRow } from './bot-parts';
import { guardMessage, useBotActions } from './bot-actions';
import { openTaskCount } from '../kanban/kanban-logic';
import { FolderSheet } from './BotMenuSheet';
import { updateBotsLocal, useBotsLocal } from './bots-store';
import { useToast } from './Toast';
import { liveBotSession, useBot, useBotAvatar } from './use-bot';

type Flag = 'pinned' | 'hidden';

interface TileProps { icon: BotIconName; label: string; count?: number | null; unit?: string; busy?: string; onPress: () => void; width: number }

/** A place this Agent has: its mark, how much is there, and its name. */
function Tile({ icon, label, count, unit = '', busy, onPress, width }: TileProps) {
  const { theme } = useTheme();
  const known = typeof count === 'number';
  return (
    <Tap accessibilityLabel={[label, known ? `${count} ${unit}` : busy].filter(Boolean).join('、')} onPress={onPress}
      style={{ width, minHeight: 88, paddingTop: 14, paddingBottom: 12, paddingHorizontal: 13, borderRadius: 22, backgroundColor: theme.surface,
        boxShadow: theme.elev, justifyContent: 'space-between', gap: 10 }}>
      <View style={{ minHeight: 26, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <BotIcon name={icon} size={22} strokeWidth={2} color={theme.fg} />
        {known ? <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 20, lineHeight: 26, color: count ? theme.fg : theme.fg2 }}>{count}</Text>
          : busy ? <Spinner size={16} /> : null}
      </View>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 20, color: theme.fg }}>{label}</Text>
    </Tap>
  );
}

export function BotDetailScreen({ navigation, route }: RootScreenProps<'BotDetail'>) {
  const { profile } = route.params;
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(40);
  const client = useHermesClient();
  const showPush = pushEnabled && !currentAccount().demo;
  const rows = useProfiles();
  const bot = useBot(profile);
  const uri = useBotAvatar(bot.row, bot.meta), face = faceOf(bot.face);
  const focused = useIsFocused();
  const { width, fontScale } = useWindowDimensions();
  const size = usePeekSize(0.84), edge = Math.round(insets.top + 58 + size * 0.57);
  const local = useBotsLocal();
  const { saveMeta } = useBotActions();
  const toast = useToast();
  const [routines, setRoutines] = useState<number | null>(null);
  const [kanbanCount, setKanbanCount] = useState<number | null>(null);
  const [connectors, setConnectors] = useState<number>();
  const [running, setRunning] = useState(false);
  const [folderOpen, setFolderOpen] = useState(false);
  // switches show the new value at once; it is dropped (back to the server's) when the write settles
  const [pending, setPending] = useState<Partial<Record<Flag, boolean>>>({});
  const options = useModelOptions(undefined, profile);
  const [effort, setEffort] = useState<ReasoningLevel | null>(null);
  const effortSeq = useRef(0); // a pick outranks a read still on its way

  useFocusEffect(useCallback(() => {
    let live = true;
    setConnectors(undefined);
    setKanbanCount(null);
    setRunning(false);
    Promise.all([listConnectors(client, profile), listMcpServers(client, profile)])
      .then(([apps, mcp]) => {
        const active = apps.available ? apps.connectors.filter((r) => appPhase(r) === 'connected').length : 0;
        if (live) setConnectors(active + mcp.servers.filter((s) => s.enabled).length);
      }).catch(() => {});
    const n = effortSeq.current;
    getProfileReasoning(client, profile, liveBotSession.get(profile)).then((v) => { if (live && n === effortSeq.current) setEffort(v); }, () => {});
    displayStatus(client, profile).then((s) => { if (live) setRunning(s.running); }).catch(() => {});
    // the same list the Routines screen shows (1D); under the test guard it only covers the test profile
    if (routineScope(profile) !== profile) {
      setRoutines(null);
      setKanbanCount(null);
    } else {
      fetchRoutines(client, profile).then((jobs) => { if (live) setRoutines(jobs.length); }, () => { if (live) setRoutines(null); });
      // The board's `/assignees` counts give this Agent's open (non-archived, non-done) tasks cheaply;
      // unsupported / failed reads just hide the count.
      const kanban = createKanbanApi(client, { board: '' });
      kanban.fetchAssignees().then((list) => {
        if (!live) return;
        const row = list.find((a) => a.name === profile);
        setKanbanCount(row ? openTaskCount(row.counts) : 0);
      }, () => { if (live) setKanbanCount(null); }).finally(() => kanban.dispose());
    }
    return () => { live = false; };
  }, [client, profile]));

  const back = <HeaderBack label="会話に戻る" onPress={() => navigation.goBack()} />;
  if (!bot.row) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        {rows.length ? (
          <EmptyState icon="circle-alert" title="Agent が見つかりません" body={'削除されたか、\n名前が変わった可能性があります。'} style={{ paddingTop: top }} />
        ) : (
          <View accessible accessibilityLabel="読み込んでいます" style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Spinner size={24} /></View>
        )}
        <ScreenHeader left={back} />
      </View>
    );
  }

  const { row, meta } = bot;
  const flag = (key: Flag) => pending[key] ?? !!meta[key];
  const flip = (key: Flag) => (on: boolean) => {
    setPending((p) => ({ ...p, [key]: on }));
    saveMeta(profile, { [key]: on })
      .catch((e: unknown) => toast.show(guardMessage(e)))
      .finally(() => setPending((p) => {
        if (p[key] !== on) return p; // a later flip is still on its way
        const { [key]: _, ...rest } = p;
        return rest;
      }));
  };
  const current = resolveBotModel(options, row);
  const model = current.choice?.model;
  const allowed = modelEfforts(options, model, current.choice?.provider);
  const pickEffort = (level: ReasoningLevel) => {
    const n = ++effortSeq.current, before = effort;
    setEffort(level);
    // the open BotChat's session takes it at once; config.yaml carries it to the next one
    setProfileReasoning(client, profile, level, liveBotSession.get(profile)).catch((e: unknown) => {
      if (n === effortSeq.current) setEffort(before);
      toast.show(guardMessage(e));
    });
  };
  const folder = meta.sectionId
    ? folderChoices(local, rows).find((f) => f.id === meta.sectionId)?.name ?? meta.sectionName ?? 'なし'
    : 'なし';

  // three to a row, two where the words would not fit
  const columns = width / fontScale >= 340 ? 3 : 2;
  const tileWidth = Math.floor((width - 32 - 10 * (columns - 1)) / columns);
  const tiles: Omit<TileProps, 'width'>[] = [
    { icon: 'calendar-clock', label: 'ルーティン', count: routines, unit: '件', onPress: () => navigation.navigate('Routines', { profile }) },
    { icon: 'clipboard-list', label: 'Kanban', count: kanbanCount, unit: '件', onPress: () => navigation.navigate('Kanban', { profile, assignee: profile }) },
    { icon: 'puzzle', label: 'スキル', count: row.skill_count, unit: '個', onPress: () => navigation.navigate('Skills', { profile }) },
    { icon: 'plug', label: 'Connectors', count: connectors, unit: '個', onPress: () => navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'connectors')) },
    { icon: 'notebook-text', label: 'メモリー', onPress: () => navigation.navigate('Memory', { profile }) },
    { icon: 'monitor', label: 'コンピューター', busy: running ? '操作中' : undefined, onPress: () => navigation.navigate('Computer', { profile }) },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <PeekPage edge={edge} field={agentPalette(face, theme).field} style={{ paddingHorizontal: 16, paddingBottom: 28 + insets.bottom }}
        stage={(scroll) => <PeekFace name={face} uri={uri} size={size} edge={edge} scroll={scroll} live={focused} mood={running ? 'thinking' : 'idle'} />}
        header={(reveal) => (
          <ScreenHeader reveal={reveal} title={bot.name} left={back} right={
            <Tap accessibilityLabel="編集" onPress={() => navigation.navigate('BotEdit', { profile })}
              style={{ height: 44, paddingLeft: 14, paddingRight: 16, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev,
                flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <BotIcon name="pencil" size={17} strokeWidth={2.2} />
              <Text style={{ fontSize: 15, ...fontStyle('600'), color: theme.fg }}>編集</Text>
            </Tap>
          } />
        )}>
        <View style={{ paddingTop: 20, paddingHorizontal: 8 }}>
          <Text accessibilityRole="header" style={{ fontSize: 30, ...fontStyle('700'), lineHeight: 38, letterSpacing: -0.4, color: theme.fg }}>{bot.name}</Text>
          {bot.tag ? <Text style={{ marginTop: 2, ...fontStyle(), fontSize: 15, lineHeight: 24, color: theme.fg2 }}>{bot.tag}</Text> : null}
        </View>

        <View style={{ marginTop: 20, flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {tiles.map((t) => <Tile key={t.label} {...t} width={tileWidth} />)}
        </View>

        <Card style={{ marginTop: 16 }}>
          <CardRow icon="cpu" label="モデル" value={botModelLabel(current)} note={current.choice?.provider}
            onPress={() => navigation.navigate('ModelPicker', { scope: 'bot', profile })} />
          <Separator left={48} />
          <EffortRow model={model} allowed={allowed} value={effort} onChange={pickEffort} />
          <Separator left={48} />
          <CardRow icon="book-open" label="SOUL.md" onPress={() => navigation.navigate('BotSoul', { profile })} />
          {showPush && <>
            <Separator left={48} />
            <CardRow icon="bell" label="通知" toggle={{ value: notifyOn(local, profile),
              onChange: (on) => void updateBotsLocal((s) => setNotify(s, profile, on))
                .then(() => syncBotMutes(client), () => toast.show('保存できませんでした')) }} />
          </>}
        </Card>
        {showPush && <Text style={{ marginTop: 8, paddingHorizontal: 4, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          オフにすると、この Agent の返信とルーティンの結果をこの端末に表示しません。承認と質問の通知は届きます。
        </Text>}

        <Card style={{ marginTop: 16 }}>
          <CardRow icon="star" label="お気に入り" toggle={{ value: flag('pinned'), onChange: flip('pinned') }} />
          <Separator left={48} />
          <CardRow icon="folder" label="フォルダ" value={folder} onPress={() => setFolderOpen(true)} />
          <Separator left={48} />
          <CardRow icon="eye-off" label="一覧に表示しない" toggle={{ value: flag('hidden'), onChange: flip('hidden') }} />
        </Card>
      </PeekPage>
      <FolderSheet profile={profile} visible={folderOpen} onClose={() => setFolderOpen(false)} />
      {toast.node}
    </View>
  );
}
