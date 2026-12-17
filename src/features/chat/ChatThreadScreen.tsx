// D-Chat / D-ChatRich / D-ChatError: one conversation. The history drawer, the model pill and a new chat in the
// floating header; the turns in an inverted list that stays on the newest line unless scrolled up; approval and
// question cards at its foot; the input bar over the keyboard. All behaviour comes from useChatThread. Until its
// first send a new chat can still pick its project (the greeting); after that the project is a quiet line on top.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Text, View, type ListRenderItem } from 'react-native';
import { StackActions } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, BottomSheet, HeaderCircleButton, PressableRow, ScreenHeader, Spinner, TAB_ROW, Tap, useDockFoot } from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { ChatStackScreenProps } from '../../navigation/types';
import { composerText, FOLLOW_LATEST } from '../../storage/drafts-logic';
import { useDraft, useReading } from '../../storage/use-drafts';
import { reasoningLevelOf, usePrefs, type ReasoningLevel } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { ArtifactHost } from '../artifacts/Artifacts';
import { HistoryDrawer } from './HistoryDrawer';
import { ModelMenu, ModelPill, useModelMenu } from './ModelMenu';
import { ProjectGreeting, ProjectLabel, ProjectSheet, choiceTag } from './ProjectPicker';
import { useChatThread, type SlashUi } from './hooks/useChatThread';
import { useSlashCompletions } from './hooks/useSlashCompletions';
import { useProjects } from './hooks/useProjects';
import { setSessionModelSwitch } from './session-model-handoff';
import { useModelOptions } from './hooks/useModelOptions';
import { clampEffortToModel, modelEfforts } from './logic/effort';
import { chatProfile, modelOptions, shortModelName, type ApprovalChoice } from './logic/api';
import { branchError, type BranchTarget } from './logic/branch';
import { takeHandoff } from './logic/attachments';
import { baseName, sessionProject, type ProjectChoice } from './logic/projects';
import { findModel, routeSlash } from './logic/slash';
import { canStop, type PendingPrompt, type ToolPart } from './logic/thread';
import { BANNER_ROOM, ChatBanner, InlineNotice, type BannerKind } from './thread/ChatBanner';
import { DictationStatus } from './thread/DictateBar';
import { AttachMenu } from './thread/Attachments';
import { useBrowserPreview } from '../browser/PreviewMiniBar';
import { BusyQueue } from './thread/BusyQueue';
import { isQuotaError } from '../rate-limits/logic';
import { useRateLimits } from '../rate-limits/useRateLimits';
import { Composer } from './thread/Composer';
import { friendlyError } from './thread/format';
import { useCopy, useKeyboardHeight } from './thread/hooks';
import { Icon } from './thread/Icon';
import { useComposerDraft, useFlash } from './thread/InputBar';
import { CommandRow, SystemLine, Turn, UserBubble } from './thread/Messages';
import { ApprovalCard, ClarifyCard } from './thread/PromptCards';
import { buildRows, makeAnchor, type NoteAnchor, type Row, type UserItem } from './thread/rows';
import { SlashCompletions } from './thread/SlashCompletions';
import { ThreadSearch, useThreadSearch } from './thread/ThreadSearch';
import { ToolDetailSheet } from './thread/ToolDetailSheet';
import { useRestoredContext } from './hooks/useRestoredContext';
import { ContextIndicator } from './thread/ContextIndicator';
import { ContextSheet } from './thread/ContextSheet';
import { WaitingRow } from './thread/TurnParts';

/** The mock's room between the status bar and the first message (padding-top 72 under a 28 px status bar). */
const TOP_ROOM = 72;

type Selection = { item: UserItem; generation: number | null; session: string | null; target?: BranchTarget; reason?: string };

export function ChatThreadScreen({ navigation, route }: ChatStackScreenProps<'ChatThread'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const storedSessionId = route.params?.storedSessionId;
  const initialPrompt = route.params?.initialPrompt;
  // what Home picked to go with its first prompt (attachments.ts handoff; route params stay plain)
  const edited = route.params?.edited;
  const [initialAttachments] = useState(() => edited ? [] : takeHandoff(initialPrompt));
  // the project the chat starts in (Home's pick, else プロジェクトなし); read when the session is created
  const [project, setProject] = useState<ProjectChoice>(() => {
    const cwd = route.params?.cwd;
    return cwd ? { cwd, name: route.params?.projectName || baseName(cwd) } : null;
  });
  const [projectSheet, setProjectSheet] = useState(false);
  const projects = useProjects();
  // a slash command typed on Home arrives as the initial prompt; what it leaves to this screen comes back here
  const slashUi = useRef<(r: SlashUi) => void>(() => {});
  const chat = useChatThread({ storedSessionId, initialPrompt, edited, initialAttachments, cwd: project?.cwd, onSlash: (r) => slashUi.current(r) });
  const { state } = chat;
  // the hook's functions are new on every render; rows get stable wrappers that call the latest ones
  const live = useRef(chat);
  live.current = chat;
  const snap = useAuthState(),
    client = useHermesClient();
  const connected = snap.state === 'connected';
  const prefs = usePrefs();
  const options = useModelOptions(state.sessionId ?? undefined);
  const keyboard = useKeyboardHeight();

  const dockFoot = useDockFoot();
  const bottom = keyboard || TAB_ROW + dockFoot;

  const [drawer, setDrawer] = useState(false);
  const menu = useModelMenu();
  const [picked, setPicked] = useState<{ model: string; provider: string } | null>(null);
  const [effort, setEffort] = useState<ReasoningLevel>(reasoningLevelOf(prefs));
  const savedId = state.storedSessionId || storedSessionId;
  const { text: normal, setText, entry } = useDraft(savedId ? `chat:${savedId}` : 'new', initialPrompt);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [edit, setEdit] = useState<(Selection & { text: string }) | null>(null);
  const text = composerText(normal, undefined, edit?.text);
  const [branching, setBranching] = useState(false);
  const branchLock = useRef(false);
  const { copy } = useCopy();
  const [dock, setDock] = useState(66);
  const [older, setOlder] = useState(false);
  const [toolKey, setToolKey] = useState<string | null>(null);
  const [contextOpen, setContextOpen] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [back, setBack] = useState(false);
  const { note: flash, flash: showFlash } = useFlash();
  const draft = useComposerDraft(showFlash);
  const anchors = useRef(new Map<string, NoteAnchor>()).current;
  const list = useRef<FlatList<Row>>(null);

  // anchors are written before an answer goes out, so they are in place when its note item arrives
  const rows = useMemo(() => buildRows(state.items, anchors), [state.items, anchors]);
  const data = useMemo(() => [...rows].reverse(), [rows]);
  const search = useThreadSearch(data, list);
  const searchQuery = route.params?.searchQuery;
  const { change: changeSearch } = search;
  useEffect(() => {
    if (searchQuery === undefined) return;
    changeSearch(searchQuery);
    navigation.setParams({ searchQuery: undefined });
  }, [searchQuery, changeSearch, navigation]);
  const searching = search.query !== null;
  const reading = useReading(entry, list, data, !chat.resuming, searching || searchQuery !== undefined || !!edit);

  const tool = useMemo<ToolPart | null>(() => {
    if (!toolKey) return null;
    for (const r of rows) {
      if (r.kind !== 'turn') continue;
      const hit = r.parts.find((p) => p.key === toolKey);
      if (hit?.part.type === 'tool') return hit.part;
    }
    return null;
  }, [rows, toolKey]);

  // --- what is going on ---
  const { sending, queue } = chat;
  const lastRow = rows.at(-1);
  const streamingRow = lastRow?.kind === 'turn' && lastRow.status === 'streaming' ? lastRow : null;
  const shown = !!streamingRow?.parts.some(({ part }) => part.type !== 'note' && (part.type !== 'text' || part.text.trim() !== ''));
  const tail = streamingRow?.parts.at(-1)?.part;
  const quiet = !state.prompts.length;
  const clarify = useMemo(() => state.prompts.filter((p) => p.kind !== 'approval'), [state.prompts]);
  const waiting = state.running && !state.banner && quiet && !shown;
  // a running tool has its own spinner and live thinking its own label; the dot covers the rest
  const toolRunning = !!streamingRow?.parts.some(({ part }) => part.type === 'tool' && part.status === 'running');
  const pulse = shown && quiet && !toolRunning && !(tail?.type === 'thinking' && !tail.done);
  const away = state.running && !!state.banner;
  const canAct = connected && !state.banner && !state.running && !sending && !branching;
  const canRetry = connected && !state.banner && !sending && !branching && !edit;
  const blocked = !connected || state.banner ? '接続していません' : !canAct || chat.compacting ? '実行中' : null;
  // regenerate re-sends the last prompt: not one whose attachments are only on the server (no local copy to stage)
  const lastUser = state.items.findLast((i) => i.type === 'user');
  const regenOk = !(lastUser?.type === 'user' && lastUser.attachments?.some((a) => !/^file:/.test(a.uri)));
  const typed = text.trim();
  // a `/command` runs instead of being sent: also during a reply (/stop, /status), and it leaves the attachments be
  const slashLine = !edit && routeSlash(text.trimStart()) ? typed : null;
  const slash = useSlashCompletions(edit ? '' : text, state.sessionId);
  const canSend = edit ? !blocked && !!typed : slashLine
    ? canRetry
    : canRetry && !chat.compacting && (typed !== '' || draft.items.length > 0) && !draft.preparing;

  // "再接続しました" for a moment after an outage ends
  const lost = useRef(false);
  useEffect(() => {
    if (state.banner) {
      if (state.banner.kind === 'offline') lost.current = true;
      setBack(false);
      return;
    }
    if (!lost.current) return;
    lost.current = false;
    setBack(true);
    const t = setTimeout(() => setBack(false), 2200);
    return () => clearTimeout(t);
  }, [state.banner]);
  const bannerKind: BannerKind | null = state.banner?.kind ?? (back ? 'back' : null);

  const model = picked?.model ?? options.model ?? prefs.defaultModel ?? null;
  const provider = picked ? picked.provider : model === options.model ? options.provider ?? null : null;
  const profile = chatProfile();
  const limits = useRateLimits({ profile, provider });
  const { displayUsage, breakdown, loading: contextLoading } = useRestoredContext({
    sessionId: state.sessionId, profile, connected: connected && !chat.resuming && !state.banner,
    running: state.running, compacting: chat.compacting, contextEpoch: state.contextEpoch,
    liveUsage: state.usage, visible: contextOpen,
  });
  useEffect(() => {
    if (!chat.error) setDismissed(null);
    else if (isQuotaError(chat.error)) limits.refreshOnQuota();
  }, [chat.error, limits.refreshOnQuota]);
  const notice = chat.error && chat.error !== dismissed ? friendlyError(chat.error) : null;
  const modelName = model ? shortModelName(model) : '既定のモデル';
  const loading = !!storedSessionId && state.sessionId === null && !chat.error;
  const empty = !rows.length && !initialPrompt && !initialAttachments.length && !storedSessionId;
  const [searchHeight, setSearchHeight] = useState(0);
  const browser = useBrowserPreview(state.sessionId, searching, searching
    ? Math.max(searchHeight, insets.top + (bannerKind ? 172 : 104)) + 8
    : insets.top + (bannerKind ? 112 : 64));
  const topRoom = (searching ? 12 : insets.top + TOP_ROOM) + (bannerKind ? BANNER_ROOM : 0);
  // where it runs: the session's project, else the project or folder its cwd is in, else (sent, no answer yet) the pick
  const where = empty ? null
    : state.project?.name ? { key: 'p:' + state.project.id, name: state.project.name }
    : state.cwd ? sessionProject({ cwd: state.cwd }, projects.projects)
    : project ? sessionProject({ cwd: project.cwd }, projects.projects) ?? choiceTag(project) : null;

  // --- actions ---
  const toBottom = useCallback(() => {
    entry.update({ reading: undefined });
    list.current?.scrollToOffset({ offset: 0, animated: true });
  }, [entry]);
  const onSlashUi = async (r: SlashUi) => {
    if (r.prefill !== undefined) setText((t) => t || r.prefill!); // never over something typed meanwhile
    if (r.ui === 'new') newChat();
    else if (r.ui === 'model') {
      if (!r.arg) return menu.openMenu();
      // from Home the list may not be loaded yet
      const list = options.providers.length ? options : await modelOptions(client, state.sessionId ?? undefined).catch(() => options);
      const hit = findModel(list, r.arg, provider);
      if (!hit) return showFlash(`モデル「${r.arg}」が見つかりません`);
      if (await pickRef.current(hit.model, hit.provider)) showFlash(`モデルを ${shortModelName(hit.model)} に切り替えました`);
    }
  };
  slashUi.current = (r) => void onSlashUi(r);
  const onLongPress = useCallback((item: UserItem) => {
    const { generation, sessionId } = live.current.state;
    const selected = { item, generation, session: sessionId };
    setSelection(selected);
    void live.current.targetFor(item).then((result) => {
      setSelection((s) => s === selected ? { ...selected, ...result } : s);
    }, (e) => setSelection((s) => s === selected ? { ...selected, reason: branchError(e) } : s));
  }, []);
  const disabled = blocked || (edit ? '入力を修正中' : selection?.reason || (!selection?.target ? '履歴を確認中…' : null));
  const fork = async (selected: Selection, initialPrompt?: string) => {
    if (blocked || branchLock.current || !selected.target) return;
    const { target, generation, session } = selected;
    setSelection(null);
    if (!session || session !== state.sessionId || generation !== state.generation || !state.items.some((i) => i.id === selected.item.id))
      return showFlash(branchError('stale_generation'));
    branchLock.current = true;
    const through = initialPrompt ? target.editThrough : target.branchThrough;
    if (through == null) {
      navigation.replace('ChatThread', { initialPrompt, edited: true, cwd: state.cwd || project?.cwd, projectName: where?.name });
      return;
    }
    setBranching(true);
    const child = await chat.branch(through, target.generation);
    if (child) {
      // Another route may have been pushed while the branch was in flight.
      navigation.dispatch({
        ...StackActions.replace('ChatThread', { storedSessionId: child, ...(initialPrompt && { initialPrompt, edited: true }) }),
        source: route.key, target: navigation.getState().key,
      });
      return;
    }
    branchLock.current = false;
    setBranching(false);
  };
  const submit = () => {
    if (!canSend) return;
    setText('');
    draft.clear();
    void chat.send(typed, undefined, draft.items);
    toBottom();
  };
  const onSend = () => {
    if (!canSend) return;
    if (edit) return void fork(edit, typed);
    if (slashLine) {
      setText('');
      void chat.runSlash(slashLine).then((r) => slashUi.current(r));
      toBottom();
      return;
    }
    if (state.running) return queue.choose();
    submit();
  };
  const onDelete = useCallback((id: string) => live.current.discard(id), []);
  const onRetry = useCallback((id: string) => void live.current.retry(id), []);
  const onRegenerate = useCallback(() => {
    void live.current.regenerate();
    toBottom();
  }, [toBottom]);
  const onOpenTool = useCallback((key: string) => setToolKey(key), []);
  const authorize = useStepUp(state.sessionId, state.generation, connected);
  const onApproval = useCallback(
    async (p: PendingPrompt, choice: ApprovalChoice) => {
      if (choice === 'always' && !await authorize('ツールの実行を常に許可する', () =>
        live.current.state.prompts.includes(p))) return;
      const a = makeAnchor(live.current.state.items, p, choice);
      if (a) anchors.set(p.prompt_id, a);
      await live.current.answerApproval(p, choice);
    },
    [anchors, authorize],
  );
  const onClarify = useCallback(
    async (p: PendingPrompt, answer: string) => {
      const a = makeAnchor(live.current.state.items, p, answer);
      if (a) anchors.set(p.prompt_id, a);
      return live.current.answerClarify(p, answer);
    },
    [anchors],
  );
  const onOlder = () => {
    if (!state.hasOlder || older) return;
    setOlder(true);
    void live.current.loadOlder().finally(() => setOlder(false));
  };
  const pickModel = async (m: string, p: string) => {
    if (!await live.current.setModel(m, p)) return false;
    setPicked({ model: m, provider: p });
    const next = clampEffortToModel(effort, modelEfforts(options, m, p), m);
    if (next !== effort) { setEffort(next); await live.current.setReasoning(next); }
    return true;
  };
  const pickRef = useRef(pickModel);
  pickRef.current = pickModel;
  const newChat = () => {
    if (!storedSessionId && !initialPrompt && !state.items.length) return setProject(null); // already fresh: only the project resets
    navigation.replace('ChatThread');
  };

  const renderItem: ListRenderItem<Row> = ({ item }) => (
    <View style={[
      item.kind === 'system' ? { paddingTop: 12, marginBottom: -8 } : item.kind === 'command' ? { paddingTop: 16 } : { paddingTop: 20 },
      item.key === search.active && { backgroundColor: theme.blue_t, borderRadius: 16 },
    ]}>
      {item.kind === 'user' ? (
        <UserBubble item={item.item} onLongPress={onLongPress} canRetry={canRetry} onRetry={onRetry} onDelete={onDelete} />
      ) : item.kind === 'turn' ? (
        <Turn
          row={item}
          profile={chatProfile()}
          sessionId={state.storedSessionId}
          pulse={pulse && item.key === streamingRow?.key}
          canAct={canAct && !edit}
          canRegen={regenOk}
          onOpenTool={onOpenTool}
          onRegenerate={onRegenerate}
          onChangeModel={menu.openMenu}
        />
      ) : item.kind === 'command' ? (
        <CommandRow item={item.item} onDismiss={onDelete} />
      ) : (
        <SystemLine row={item} />
      )}
    </View>
  );

  // the inverted list's header is its visual foot: the waiting line, the cards, then room for the input bar
  const foot = (
    <View>
      {waiting ? (
        <View style={{ paddingTop: 12 }}>
          <WaitingRow />
        </View>
      ) : null}
      {away ? (
        <View style={{ paddingTop: 12, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name="cloud-off" size={14} strokeWidth={2.2} color={theme.fg2} />
          <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>応答の続きは、サーバーで進んでいます</Text>
        </View>
      ) : null}
      {state.prompts.map((p) =>
        p.kind === 'approval' ? (
          <View key={p.prompt_id} style={{ paddingTop: 20 }}>
            <ApprovalCard prompt={p} disabled={!connected} onAnswer={onApproval} />
          </View>
        ) : null,
      )}
      {/* the questions of one turn step through a single card (1 / N, 戻る / 次へ, 確定して続行) */}
      {clarify.length ? (
        <View style={{ paddingTop: 20 }}>
          <ClarifyCard prompts={clarify} disabled={!connected} onAnswer={onClarify} />
        </View>
      ) : null}
      <View style={{ height: (searching ? 0 : bottom + dock) + 8 + (draft.dictation ? 48 : 0) }} />
    </View>
  );
  const head = (
    <View style={{ paddingTop: topRoom + (browser.reservePillSpace ? (where ? 44 : 28) : 0), alignItems: 'center' }}>
      {where ? (
        <View style={{ marginTop: -6, marginBottom: -4 }}>
          <ProjectLabel tag={where} />
        </View>
      ) : null}
      {older ? (
        <View accessible accessibilityLabel="前のメッセージを読み込んでいます" style={{ height: 44, justifyContent: 'center' }}>
          <Spinner size={18} />
        </View>
      ) : null}
    </View>
  );

  return (
    <ArtifactHost><View style={{ flex: 1, backgroundColor: theme.bg }}>
      {searching ? (
        <View onLayout={e => setSearchHeight(e.nativeEvent.layout.height)}>
          <ThreadSearch key={`${snap.origin}|${snap.username}`} search={search}
            sessionId={connected && !snap.devAttach ? savedId : undefined}
            onGlobal={() => navigation.navigate('ChatSearch')} onOlder={state.olderCursor ? onOlder : undefined} older={older} />
        </View>
      ) : null}
      <FlatList
        ref={list}
        style={searching ? { flex: 1, marginBottom: bottom + dock } : undefined}
        {...reading.props}
        onScrollToIndexFailed={(info) => { if (!reading.onFailed(info)) search.onFailed(info); }}
        inverted
        data={data}
        keyExtractor={(r) => r.key}
        renderItem={renderItem}
        ListHeaderComponent={foot}
        ListFooterComponent={head}
        // a short conversation starts under the header, as the mock's column does
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end', paddingHorizontal: 16 }}
        // keep the newest line in view while it grows; leave the reader alone once scrolled up
        maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: FOLLOW_LATEST }}
        onEndReached={onOlder}
        onEndReachedThreshold={0.4}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        initialNumToRender={12}
        windowSize={11}
      />

      {empty ? (
        <View pointerEvents="box-none"
          style={{ position: 'absolute', top: topRoom, left: 32, right: 32, bottom: dock + bottom, alignItems: 'center', justifyContent: 'center' }}>
          {draft.dictation ? <DictationStatus phase={draft.dictation} /> : <ProjectGreeting project={project} onPick={() => setProjectSheet(true)} />}
        </View>
      ) : null}
      {loading && !rows.length ? (
        <View accessible accessibilityLabel="会話を読み込んでいます" pointerEvents="none"
          style={{ position: 'absolute', top: topRoom, left: 0, right: 0, bottom: dock + bottom, alignItems: 'center', justifyContent: 'center' }}>
          <Spinner size={20} />
        </View>
      ) : null}

      {!empty && draft.dictation ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: bottom + dock + 4, alignItems: 'center' }}>
          <DictationStatus phase={draft.dictation} />
        </View>
      ) : null}
      <Composer
        draft={draft}
        profile={chatProfile()}
        flash={branching ? '会話を分岐しています…' : flash}
        textOnly={!!edit}
        locked={branching}
        value={text}
        onChangeText={edit ? (value) => setEdit({ ...edit, text: value }) : setText}
        onSend={onSend}
        onStop={() => void chat.stop()}
        canSend={canSend}
        running={state.running && !slashLine}
        busySend={!edit}
        canStop={canStop(state)}
        offline={!connected || !!state.banner}
        bottom={bottom}
        onHeight={setDock}
        notice={<>
          {notice ? <InlineNotice message={notice} onDismiss={() => setDismissed(chat.error)} /> : null}
          <BusyQueue queue={queue} text={typed} hasAttachments={!!draft.items.length} canSend={canSend}
            onReserve={submit} onSteered={() => { setText(''); showFlash('実行中の依頼に補足しました'); }} />
          {edit ? (
            <View style={{ marginHorizontal: 18, flexDirection: 'row', alignItems: 'center' }}>
              <Text style={{ flex: 1, ...fontStyle(), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>
                元の会話は残したまま、新しい会話として送信します。添付は引き継ぎません。
              </Text>
              <Tap accessibilityLabel="入力の修正をキャンセル" disabled={branching} onPress={() => { draft.endDictation(); setEdit(null); }}
                style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="x" size={16} color={theme.fg2} />
              </Tap>
            </View>
          ) : null}
        </>}
      />

      {/* over the input bar, outside the composer: Android takes no touch past a parent's bounds */}
      {slash.items.length ? (
        <SlashCompletions items={slash.items} bottom={bottom + dock} onPick={(item) => setText(slash.accept(item))} />
      ) : null}

      {bannerKind ? (
        <ChatBanner
          kind={bannerKind}
          message={state.banner?.message}
          top={insets.top + (searching ? 128 : 60)}
          onReconnect={() => void chat.reconnect()}
          onDetails={() => navigation.navigate('Offline', { reason: 'down' })}
        />
      ) : null}

      {browser.overlay}
      {!searching ? <ScreenHeader
        left={<HeaderCircleButton icon="menu-2" label="チャット履歴を開く" onPress={() => setDrawer(true)} />}
        center={
          // the ring only once a reading names the window (none before the first turn)
          <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginHorizontal: 8 }}>
            <ModelPill model={modelName} menu={menu} />
            <ContextIndicator usage={displayUsage} onPress={() => setContextOpen(true)} />
          </View>
        }
        right={
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <HeaderCircleButton icon="search" label={savedId ? '会話内検索' : 'すべての会話から検索'} iconSize={20}
              onPress={() => savedId ? search.change('') : navigation.navigate('ChatSearch')} />
            <HeaderCircleButton icon="square-pen" label="新しいチャット" iconSize={20} onPress={newChat} />
          </View>
        }
      /> : null}

      <ModelMenu
        visible={menu.visible}
        anchor={menu.anchor}
        onClose={menu.closeMenu}
        value={{ model, provider, reasoning: effort }}
        onPickModel={(m, p) => void pickModel(m, p)}
        onPickReasoning={(e) => {
          setEffort(e);
          void live.current.setReasoning(e);
        }}
        sessionId={state.sessionId ?? undefined}
        onMore={() => {
          // the picker switches this conversation through the latest pickModel, however long it stays open
          setSessionModelSwitch((m, p) => pickRef.current(m, p));
          navigation.navigate('ModelPicker', { scope: 'session', currentModel: model, currentProvider: provider });
        }}
      />

      <HistoryDrawer
        visible={drawer}
        onClose={() => setDrawer(false)}
        onSearch={() => navigation.navigate('ChatSearch')}
        onNewChat={newChat}
        onSettings={() => navigation.navigate('Settings')}
        currentId={state.storedSessionId ?? undefined}
        onOpenSession={(id) => {
          if (id !== state.storedSessionId) navigation.replace('ChatThread', { storedSessionId: id });
        }}
      />

      <BottomSheet visible={!!selection} title="発言の操作" onClose={() => setSelection(null)}>
        {selection && ([
          { title: '入力を修正して別案を試す', icon: 'square-pen',
            reason: disabled || (selection.target?.editText == null ? '本文をテキストで復元できません' : draft.dictating ? '音声入力中' : null),
            run: () => {
              if (selection.target?.editText == null) return;
              setEdit({ ...selection, text: selection.target.editText }); setSelection(null);
            } },
          { title: 'この回答までで分岐', icon: 'message-circle',
            reason: disabled, run: () => void fork(selection) },
          { title: 'コピー', icon: 'copy', reason: !selection.item.text ? '本文がありません' : null,
            run: () => { void copy(selection.item.text); setSelection(null); } },
        ] as const).map(({ title, icon, reason, run }) => (
          <PressableRow key={title} accessibilityLabel={title} accessibilityHint={reason ?? undefined} accessibilityState={{ disabled: !!reason }}
            disabled={!!reason} onPress={run} style={{ minHeight: 56, paddingHorizontal: 18, flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <AppIcon name={icon} size={19} color={reason ? theme.fg2 : theme.fg} />
            <View style={{ flex: 1 }}>
              <Text style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: reason ? theme.fg2 : theme.fg }}>{title}</Text>
              {reason ? <Text style={{ ...fontStyle(), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>{reason}</Text> : null}
            </View>
          </PressableRow>
        ))}
      </BottomSheet>

      <AttachMenu anchor={draft.anchor} visible={!edit && draft.menu} bottom={bottom + dock - 2} onClose={draft.closeMenu} onPick={(src) => void draft.pick(src)} />

      <ToolDetailSheet tool={tool} onClose={() => setToolKey(null)} />

      <ContextSheet limits={limits} visible={contextOpen} onClose={() => setContextOpen(false)} usage={displayUsage}
        breakdown={breakdown} loading={contextLoading} sessionId={state.sessionId}
        running={state.running} offline={!connected || !!state.banner} compacting={chat.compacting} onCompact={() => live.current.compact()} />

      {/* the project is the new chat's until its first send creates the session */}
      <ProjectSheet visible={projectSheet && empty} onClose={() => setProjectSheet(false)} value={project}
        onChange={(c) => empty && setProject(c)} onNotice={showFlash} projects={projects} />
    </View></ArtifactHost>
  );
}
