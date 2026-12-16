// D-Home: the history drawer, the model pill (its popover sets the app's default model and 思考), a greeting and the
// input bar over the tab bar, with attachments (D-ChatRich) and dictation (D-ChatDictate). Sending opens the
// conversation screen with the words and what was picked (attachments.ts handoff); nothing is staged here. The
// greeting picks the project the chat starts in (#53); it goes with the words and is プロジェクトなし again after.
import React, { useContext, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, ConfirmDialog, HeaderBack, HeaderCircleButton, ScreenHeader, Spinner, StatusDot, TAB_ROW, Tap, useDockFoot, useDockPad,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { BACK_TO_HUB, InHub } from '../../navigation/hub-mode';
import type { ChatStackScreenProps } from '../../navigation/types';
import { useDraft } from '../../storage/use-drafts';
import { reasoningLevelOf, type ReasoningLevel, usePrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { HistoryDrawer } from './HistoryDrawer';
import { ModelMenu, ModelPill, useModelMenu } from './ModelMenu';
import { ProjectGreeting, ProjectSheet } from './ProjectPicker';
import { saveDefaultModel, saveDefaultReasoning } from './default-model';
import { useModelOptions } from './hooks/useModelOptions';
import { useProjects } from './hooks/useProjects';
import { useSlashCompletions } from './hooks/useSlashCompletions';
import { chatProfile, shortModelName } from './logic/api';
import { setHandoff } from './logic/attachments';
import type { ProjectChoice } from './logic/projects';
import { routeSlash } from './logic/slash';
import { DictationStatus } from './thread/DictateBar';
import { AttachMenu } from './thread/Attachments';
import { useKeyboardHeight } from './thread/hooks';
import { FlashNote, InputBar, useComposerDraft, useFlash } from './thread/InputBar';
import { SlashCompletions } from './thread/SlashCompletions';

export function HomeScreen({ navigation, route }: ChatStackScreenProps<'ChatHome'>) {
  const { theme } = useTheme();
  const top = useSafeAreaInsets().top;
  const dockPad = useDockPad('dock');
  const inHub = useContext(InHub);
  const foot = useDockFoot();
  const keyboard = useKeyboardHeight();
  const snap = useAuthState();
  const prefs = usePrefs();
  const options = useModelOptions();
  const [drawer, setDrawer] = useState(false);
  const menu = useModelMenu();
  const { text, setText } = useDraft('new');
  const [bar, setBar] = useState(60);
  const { note, flash } = useFlash();
  const draft = useComposerDraft(flash);
  const projects = useProjects();
  const [project, setProject] = useState<ProjectChoice>(null);
  const [projectSheet, setProjectSheet] = useState(false);

  useEffect(() => {
    if (!route.params?.openHistory) return;
    setDrawer(true);
    navigation.setParams({ openHistory: undefined });
  }, [route.params?.openHistory, navigation]);

  const client = useHermesClient();
  const [pending, setPending] = useState<{ model: string; provider: string } | null>(null);
  const [confirm, setConfirm] = useState<{ model: string; provider: string; message: string } | null>(null);
  const pickReasoning = (level: ReasoningLevel) =>
    void saveDefaultReasoning(client, level, snap.state === 'connected').catch(() => flash('思考の設定を保存できませんでした'));
  const pickModel = async (model: string, provider: string, confirmExpensive = false) => {
    if (pending && !confirmExpensive) return;
    setPending({ model, provider }); // the pill shows the pick until the server's own default arrives
    setConfirm(null);
    try {
      const result = await saveDefaultModel(client, options, model, provider, confirmExpensive);
      if (!result.ok) return setConfirm({ model, provider, message: result.confirmMessage });
      if (result.effortFailed) flash('思考の設定を保存できませんでした');
    } catch { flash('モデルの設定を保存できませんでした'); }
    setPending(null);
  };
  // the server's default first; the stored copy only until the options load (offline, starting up)
  const current = pending?.model ?? options.model ?? prefs.defaultModel ?? null;
  const model = current ? shortModelName(current) : '既定のモデル';
  const typed = text.trim() !== '';
  // a `/command` runs in the new chat (useChatThread); the attachments stay here for a message
  const slashLine = !!routeSlash(text.trimStart());
  const slash = useSlashCompletions(text);
  const ready = slashLine || ((typed || draft.items.length > 0) && !draft.preparing);
  const busy = snap.state === 'connecting' || snap.state === 'reconnecting';
  const barBottom = keyboard || TAB_ROW + foot;

  const send = () => {
    if (!ready || pending) return;
    setHandoff(text.trim(), slashLine ? [] : draft.items);
    navigation.navigate('ChatThread', { initialPrompt: text.trim(), ...(project && { cwd: project.cwd, projectName: project.name }) });
    setText('');
    setProject(null);
    if (!slashLine) draft.clear();
  };

  const history = <HeaderCircleButton icon="menu-2" label="チャット履歴を開く" onPress={() => setDrawer(true)} />;
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={{ flex: 1, paddingTop: top + 64, paddingHorizontal: 32, paddingBottom: keyboard ? keyboard + bar : dockPad, alignItems: 'center', justifyContent: 'center' }}>
        {draft.dictation ? <DictationStatus phase={draft.dictation} /> : <ProjectGreeting project={project} onPick={() => setProjectSheet(true)} />}
      </View>

      <View pointerEvents="box-none" style={{ position: 'absolute', top: top + 70, left: 16, right: 16, alignItems: 'center', gap: 6 }}>
        {TEST_PROFILE_ONLY ? (
          <View accessible accessibilityLabel={`テストモード。${TEST_PROFILE} のプロファイルだけを使います`}
            style={{ height: 26, paddingHorizontal: 10, borderRadius: 13, backgroundColor: theme.warnbg, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <AppIcon name="flask-conical" size={14} strokeWidth={2.2} color={theme.warnfg} />
            <Text style={{ fontSize: 13, ...fontStyle('500'), lineHeight: 20, color: theme.warnfg }}>{`テストモード: ${TEST_PROFILE}`}</Text>
          </View>
        ) : null}
        {busy || snap.state === 'offline' ? (
          <Tap
            accessibilityRole={snap.state === 'offline' ? 'button' : 'text'}
            accessibilityLiveRegion="polite"
            disabled={snap.state !== 'offline'}
            onPress={() => navigation.navigate('Offline', { reason: 'down' })}
            style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 }}
          >
            {busy ? <Spinner size={12} /> : <StatusDot tone="idle" />}
            <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
              {snap.state === 'connecting' ? '接続しています…' : snap.state === 'reconnecting' ? '再接続しています…' : 'つながっていません'}
            </Text>
          </Tap>
        ) : null}
      </View>

      {/* solid backing under the open tab bar (behind the input bar so the pill's drop shadow is never clipped) */}
      {!keyboard ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: barBottom + 2, backgroundColor: theme.bg }} />
      ) : null}
      {/* the input bar; the open tab bar (FloatingTabBar, docked) carries on below it */}
      <View
        pointerEvents="box-none"
        onLayout={(e) => setBar(e.nativeEvent.layout.height)}
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: barBottom,
          backgroundImage: `linear-gradient(${theme.bg0} 0px, ${theme.bg} 34px)`,
        }}
      >
        <FlashNote note={note} />
        <InputBar draft={draft} profile={chatProfile()} value={text} onChangeText={setText} placeholder="メッセージを入力"
          onSend={send} canSend={ready && !pending} />
      </View>

      {slash.items.length ? (
        <SlashCompletions items={slash.items} bottom={barBottom + bar} onPick={(item) => setText(slash.accept(item))} />
      ) : null}

      <ScreenHeader
        left={inHub ? <HeaderBack label="ハブに戻る" onPress={() => navigation.dispatch(BACK_TO_HUB)} /> : history}
        right={inHub ? history : null}
        center={<ModelPill model={model} menu={menu} />}
      />

      <ModelMenu
        visible={menu.visible}
        anchor={menu.anchor}
        onClose={menu.closeMenu}
        value={{ model: current, provider: pending?.provider, reasoning: reasoningLevelOf(prefs) }}
        onPickModel={pickModel}
        onPickReasoning={pickReasoning}
        onMore={() => navigation.navigate('ModelPicker', { scope: 'app' })}
      />

      <ConfirmDialog visible={!!confirm} title="モデルを変更しますか？" body={confirm?.message ?? ''} confirmLabel="変更" confirmIcon="check"
        onCancel={() => { setConfirm(null); setPending(null); }} onConfirm={() => confirm && void pickModel(confirm.model, confirm.provider, true)} />

      <AttachMenu anchor={draft.anchor} visible={draft.menu} bottom={barBottom + bar - 2} onClose={draft.closeMenu} onPick={(src) => void draft.pick(src)} />

      <ProjectSheet visible={projectSheet} onClose={() => setProjectSheet(false)} value={project} onChange={setProject} onNotice={flash}
        projects={projects} />

      <HistoryDrawer
        visible={drawer}
        onClose={() => setDrawer(false)}
        onSearch={() => navigation.navigate('ChatSearch')}
        onNewChat={() => navigation.navigate('ChatThread')}
        onSettings={() => navigation.navigate('Settings')}
        onOpenSession={(id) => navigation.navigate('ChatThread', { storedSessionId: id })}
      />
    </View>
  );
}
