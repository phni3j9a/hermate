// D-ModelPicker. `app`: the server's default model, the one new chats start with; `bot`: one Bot profile's model.
// Both are written to the server (profiles.configure); a guarded (expensive) model asks first. `session`: the open
// conversation's model, switched through the chat screen (session-model-handoff.ts). Opened from a chat's /model
// (main or side, whose route params carry `chat`), the Fast / コマンドの承認 card sits above the list
// (ModelControlsCard); Settings' app default and BotDetail / BotEdit carry no chat context and never show it.
// A main chat follows profile config: its picker is the Agent default (`bot`), never a per-conversation override,
// and the scope copy says so. Models come grouped by AI provider, newest first, the provider in use on top, with ★
// favourites at the top; hidden, unavailable and (for a long list) older models wait behind 「ほかの N 件を表示」
// (logic/model-picker.ts). 思考の深さ shows only the levels the effective model takes.
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Card, ConfirmDialog, HeaderBack, PillButton, PressableRow, ScreenHeader, Separator, Spinner, Tap, TextField, useHeaderPad,
} from '../../components';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import type { ModelOptionProvider, ModelOptionsResult } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import type { ReasoningLevel } from '../../storage/prefs-store';
import { isFavoriteModel, usePrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { liveBotSession } from '../bots/use-bot';
import { useModelOptions } from './hooks/useModelOptions';
import { saveDefaultModel } from './default-model';
import {
  getProfileReasoning, modelOptions, setBotModel, setProfileReasoning, shortModelName,
} from './logic/api';
import { resolveBotModel } from './logic/bot-model';
import { modelEfforts } from './logic/effort';
import {
  buildPickerView, checkResetTarget, locateModelChoice, pickerScopeCopy, resolveEffortState,
  sameModelChoice, type ModelChoice, type PickerScope,
} from './logic/model-picker';
import { pickerChatContext } from './logic/model-controls';
import { ModelControlsCard } from './ModelControlsCard';
import { ChatIcon, StarToggle, useSettled } from './parts';
import { takeSessionModelSwitch, takeSessionReasoningSwitch } from './session-model-handoff';
import { InlineNotice } from './thread/ChatBanner';
import { friendlyError } from './thread/format';

function viaLabel(p: ModelOptionProvider): string {
  if (p.authenticated === false) return '未設定';
  const t = p.auth_type ?? '';
  if (t === 'api_key') return 'API キー';
  if (t.startsWith('oauth')) return 'サインイン済み';
  if (t === 'local') return 'ローカル';
  if (t === 'aws_sdk' || t === 'vertex') return 'クラウドの認証';
  return p.authenticated ? '接続済み' : '';
}

const choiceKey = (c: ModelChoice | null) => (c ? `${c.provider}\n${c.model}` : '');

export function ModelPickerScreen({ navigation, route }: RootScreenProps<'ModelPicker'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const snap = useAuthState();
  const profiles = useProfiles();
  const params = route.params;
  const scope: PickerScope = params.scope;
  const bot = params.scope === 'bot' ? params.profile : null;
  const session = params.scope === 'session' ? params : null;
  // Only a session-scope picker may consume the conversation switches; an app/bot picker must never take them.
  const [switchModel] = useState(() => (session ? takeSessionModelSwitch() : null));
  const [switchReasoning] = useState(() => (session ? takeSessionReasoningSwitch() : null));
  const chatContext = pickerChatContext(params);
  const o = useModelOptions(undefined, bot ?? session?.profile ?? chatContext?.profile);
  const prefs = usePrefs();
  const curation = {
    favoriteModels: prefs.favoriteModels ?? [],
    hiddenModels: prefs.hiddenModels ?? [],
    hiddenProviders: prefs.hiddenProviders ?? [],
  };
  const settled = useSettled(o.loading);
  const profile = bot ? profiles.find((p) => p.name === bot) : undefined;
  const botName = profile?.display_name || profile?.name || bot || '';
  const chatProfile = chatContext ? profiles.find((p) => p.name === chatContext.profile) : undefined;
  const chatAgentName = chatContext ? (chatProfile?.display_name || chatProfile?.name || chatContext.profile) : '';
  const targetProfile = bot ?? session?.profile ?? chatContext?.profile ?? '';
  const agentName = bot ? (botName || chatAgentName || bot) : (chatAgentName || targetProfile);
  const scopeCopy = pickerScopeCopy(scope, { agentName, hasChatContext: !!chatContext });
  const connected = snap.state === 'connected';

  const [failure, setFailure] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState<ModelChoice | null>(null);
  const [confirm, setConfirm] = useState<{ choice: ModelChoice; message: string } | null>(null);
  const [resetPending, setResetPending] = useState(false);
  const [reasoning, setReasoning] = useState<ReasoningLevel | null>(null);
  const [reasoningStatus, setReasoningStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [reasoningPending, setReasoningPending] = useState(false);
  const [reasoningReload, setReasoningReload] = useState(0);
  const reasoningSeq = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      ++reasoningSeq.current;
    };
  }, []);

  // 思考の深さ: bot scope reads/writes the Agent default (the live main chat follows it), while session scope reads
  // this conversation's value and writes it through session.mutate reasoning (never the profile-wide config).
  const sessionId = chatContext && !chatContext.draft ? chatContext.sessionId : undefined;
  const hasSession = scope === 'session' && !!sessionId;
  const reasoningProfile = scope === 'bot'
    ? targetProfile
    : (session?.profile ?? chatContext?.profile ?? '');
  const canLoadReasoning = scope !== 'app' && connected && !!reasoningProfile && (scope === 'bot' || hasSession);
  useEffect(() => {
    if (!canLoadReasoning) {
      ++reasoningSeq.current;
      setReasoning(null);
      setReasoningStatus('idle');
      return;
    }
    const seq = ++reasoningSeq.current;
    setReasoningStatus('loading');
    const request = scope === 'session'
      ? getProfileReasoning(client, reasoningProfile, sessionId)
      : getProfileReasoning(client, reasoningProfile);
    request.then((level) => {
      if (!alive.current || seq !== reasoningSeq.current) return;
      if (level) {
        setReasoning(level);
        setReasoningStatus('ready');
      } else {
        setReasoning(null);
        setReasoningStatus('error');
      }
    }, () => {
      if (!alive.current || seq !== reasoningSeq.current) return;
      setReasoning(null);
      setReasoningStatus('error');
    });
  }, [canLoadReasoning, client, reasoningProfile, scope, sessionId, reasoningReload]);

  const located = (model: string | null | undefined, provider?: string | null): ModelChoice | null =>
    locateModelChoice(o.providers, model, provider);
  const current = bot ? resolveBotModel(o, profile) : null;
  const own = current ? current.choice
    : session ? located(session.currentModel, session.currentProvider) : located(o.model, o.provider);
  const chosen = pending ?? own;
  // providers keep the order they had once the model in use was known: a pick made here never moves them
  const inUse = useRef<string | null>(null);
  inUse.current ||= own?.provider || null;
  const pickerView = buildPickerView({
    providers: o.providers, prefs: curation, query, expanded, currentProvider: inUse.current,
  });
  const groups = pickerView.groups;
  const inFavorites = !!chosen && pickerView.favorites.some((i) => i.provider === chosen.provider && i.model === chosen.model);
  const onScreen = !!chosen && (inFavorites || groups.some((g) => g.provider.slug === chosen.provider && g.visible.includes(chosen.model)));

  // Supported thinking levels for the effective model (the pending pick once one is in flight). Nothing is offered
  // until the model is known, so a loading/error list never falls back to another model's levels.
  const effortModel = chosen?.model ?? o.model ?? null;
  const effortProvider = chosen ? chosen.provider : o.provider;
  const allowedEfforts = effortModel ? modelEfforts(o, effortModel, effortProvider) : [];
  const effortOptionsLoading = scope !== 'app' && connected && !effortModel && !o.error;
  const effortOptionsError = scope !== 'app' && connected && !effortModel && !!o.error;
  const effortState = resolveEffortState({
    scope,
    connected,
    hasSession,
    loading: reasoningStatus === 'loading' || (reasoningStatus === 'idle' && canLoadReasoning) || effortOptionsLoading,
    error: reasoningStatus === 'error' || effortOptionsError ? true : null,
    current: reasoningStatus === 'ready' ? reasoning : null,
    allowed: allowedEfforts,
    model: effortModel,
  });
  const busy = pending != null || reasoningPending || resetPending;
  const effortWritable = effortState.kind === 'ready' && !busy && connected
    && (scope === 'bot' || (scope === 'session' && !!switchReasoning));

  const pick = async (c: ModelChoice, confirmExpensive = false) => {
    if (pending || reasoningPending) return;
    setFailure(null);
    setConfirm(null);
    if (session && !switchModel) return setFailure('チャットに戻って、もう一度モデルを選んでください');
    setPending(c);
    try {
      if (switchModel) {
        // back to the chat only from here: a screen opened meanwhile (AI プロバイダーを追加) stays
        if (await switchModel(c.model, c.provider)) return void (navigation.isFocused() && navigation.goBack());
        return setFailure('このチャットのモデルを変更できませんでした');
      }
      const result = bot ? await setBotModel(client, bot, c.model, c.provider, { confirmExpensive })
        : await saveDefaultModel(client, o, c.model, c.provider, confirmExpensive);
      if (!result.ok) { setConfirm({ choice: c, message: result.confirmMessage }); return; }
      if ('effortFailed' in result && result.effortFailed) setFailure('モデルは変更しました。思考の設定は保存できませんでした');
      if (bot) {
        const reads = await Promise.allSettled([o.refreshAfterBotSave(c), client.refreshProfiles()]);
        if (reads.some(r => r.status === 'rejected')) setFailure('モデルは保存しました。Agent の情報を再読み込みできませんでした');
      } else await client.refreshProfiles().catch(() => {});
    } catch (e) { setFailure(friendlyError(String(e))); }
    finally { setPending(null); }
  };

  const pickReasoning = async (level: ReasoningLevel) => {
    if (busy || effortState.kind !== 'ready' || effortState.selected === level) return;
    setFailure(null);
    if (scope === 'session') {
      if (!switchReasoning) return setFailure('チャットに戻って、もう一度試してください');
      setReasoningPending(true);
      ++reasoningSeq.current;
      try {
        const ok = await switchReasoning(level);
        if (!alive.current) return;
        if (ok) {
          setReasoning(level);
          setReasoningStatus('ready');
        } else setFailure('このチャットの思考の深さを変更できませんでした');
      } catch (e) {
        if (alive.current) setFailure(friendlyError(String(e)));
      } finally {
        if (alive.current) setReasoningPending(false);
      }
      return;
    }
    if (!reasoningProfile) return;
    const before = reasoning;
    setReasoningPending(true);
    ++reasoningSeq.current;
    setReasoning(level);
    try {
      // The open main chat takes it at once; config.yaml carries it to the next chats.
      await setProfileReasoning(client, reasoningProfile, level, liveBotSession.get(reasoningProfile));
      if (!alive.current) return;
      setReasoningStatus('ready');
    } catch (e) {
      if (!alive.current) return;
      setReasoning(before);
      setFailure(friendlyError(String(e)));
    } finally {
      if (alive.current) setReasoningPending(false);
    }
  };

  // Only a fresh completed read proves the Agent's current default; a cached value being re-fetched (or a read
  // that failed) must not be sent as the reset target.
  const agentDefault = scope === 'session' && o.ready ? located(o.model, o.provider) : null;
  const sessionReset = scope === 'session' ? checkResetTarget('session-default', own, agentDefault) : null;

  const resetSession = () => {
    if (sessionReset?.kind === 'ready' && !busy) void pick(sessionReset.target);
  };

  const resetBot = async () => {
    if (busy || !bot || !connected) return;
    setFailure(null);
    setResetPending(true);
    try {
      // The app default is the default profile's model; read it when asked so opening the picker stays one read.
      const app = await modelOptions(client);
      if (!alive.current) return;
      const target = locateModelChoice(app.providers ?? [], app.model, app.provider);
      const check = checkResetTarget('app-default', own, target);
      if (check.kind === 'blocked') { setFailure(check.message); return; }
      await pick(check.target);
    } catch (e) {
      if (alive.current) setFailure(friendlyError(String(e)));
    } finally {
      if (alive.current) setResetPending(false);
    }
  };

  const noteStyle = { ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;

  const list = (() => {
    if (listedLength(o) && !(bot && o.error)) return null;
    if (o.error)
      return (
        <View style={{ paddingVertical: 24, alignItems: 'center', gap: 8 }}>
          <Text style={[noteStyle, { textAlign: 'center' }]}>{`モデルの一覧を読み込めませんでした。\n${friendlyError(o.error)}`}</Text>
          <PillButton label="再読み込み" icon="refresh-cw" onPress={() => void o.refresh()} />
        </View>
      );
    if (!connected)
      return <Text style={[noteStyle, { paddingVertical: 24, textAlign: 'center' }]}>{'サーバーにつながると、\nモデルの一覧が表示されます。'}</Text>;
    if (!settled)
      return (
        <View accessible accessibilityLabel="モデルの一覧を読み込んでいます" style={{ height: 120, alignItems: 'center', justifyContent: 'center' }}>
          <Spinner size={20} />
        </View>
      );
    return <Text style={[noteStyle, { paddingVertical: 24, textAlign: 'center' }]}>{'使えるモデルがありません。\nサーバーで AI プロバイダーを設定してください。'}</Text>;
  })();

  const resetHint = (() => {
    if (scope === 'session') {
      if (!own) return 'エージェントの既定を使用中';
      if (!switchModel) return 'チャットに戻って、もう一度試してください';
      if (!o.ready) return o.error || !connected ? 'エージェントの既定を確認できません' : 'エージェントの既定を確認しています';
      if (sessionReset?.kind === 'blocked') return sessionReset.message;
      return `${agentName}の現在の既定に合わせます`;
    }
    if (current?.state === 'unset') return 'アプリの既定を使用中';
    if (current?.state === 'error' || !connected) return '現在のモデルを確認できません';
    if (current?.state === 'loading' || !current) return '現在のモデルを確認しています';
    return `${agentName}のモデルを、アプリの既定に合わせます`;
  })();
  const resetDisabled = scope === 'session'
    ? busy || !switchModel || !connected || sessionReset?.kind !== 'ready'
    : busy || !connected || !current || current.state !== 'selected';
  const resetChecked = scope === 'session'
    ? !own || (!!agentDefault && sameModelChoice(own, agentDefault))
    : !pending && current?.state === 'unset';

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 28 + insets.bottom + (failure ? 72 : 0) }}>
        <Text style={{ paddingHorizontal: 4, marginTop: 2, marginBottom: 10, ...fontStyle('600'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>
          {scopeCopy.subtitle}
        </Text>
        {chatContext ? (
          <ModelControlsCard key={`${chatContext.profile}\n${chatContext.sessionId ?? ''}\n${chatContext.draft ? 'draft' : ''}`}
            chat={chatContext} agentName={chatAgentName} connected={connected}
            modelKey={own ? `${own.provider}\n${own.model}` : ''} />
        ) : null}

        {effortState.kind !== 'hidden' ? (
          <View style={{ marginBottom: 14 }}>
            <Text style={{ paddingHorizontal: 4, marginBottom: 6, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
              思考の深さ
            </Text>
            {effortState.kind === 'ready' ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" accessibilityLabel="思考の深さ"
                contentContainerStyle={{ gap: 6, paddingHorizontal: 4, paddingVertical: 2 }}>
                {effortState.options.map((opt) => {
                  const on = effortState.selected === opt.level;
                  const disabled = !effortWritable;
                  return (
                    <Tap key={opt.level} accessibilityRole="radio" accessibilityLabel={opt.label}
                      accessibilityState={{ checked: on, disabled }} disabled={disabled}
                      onPress={() => void pickReasoning(opt.level)}
                      style={{ minHeight: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: on ? theme.inv : theme.fill,
                        alignItems: 'center', justifyContent: 'center', opacity: disabled && !on ? 0.5 : 1 }}>
                      <Text style={{ fontSize: 14, ...fontStyle('700'), lineHeight: 20, color: on ? theme.invfg : theme.fg }}>{opt.label}</Text>
                    </Tap>
                  );
                })}
              </ScrollView>
            ) : (
              <View style={{ paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ flex: 1, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{effortState.message}</Text>
                {effortState.reason === 'error' && !effortOptionsError ? (
                  <PillButton label="再読み込み" icon="refresh-cw" onPress={() => setReasoningReload((n) => n + 1)} />
                ) : null}
              </View>
            )}
          </View>
        ) : null}

        <TextField label="モデルを検索" placeholder="モデルを検索" value={query} onChangeText={setQuery}
          returnKeyType="search" autoCorrect={false} autoCapitalize="none"
          right={query ? (
            <Tap accessibilityLabel="入力を消す" onPress={() => setQuery('')}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <ChatIcon name="circle-x" size={18} strokeWidth={2} color={theme.fg2} />
            </Tap>
          ) : undefined} />

        <View style={{ marginTop: 8 }}>
          {!query && pickerView.favorites.length > 0 ? (
            <View accessibilityRole="radiogroup" accessibilityLabel="お気に入り">
              <GroupHeader title="お気に入り" />
              <Card style={{ marginBottom: 8 }}>
                {pickerView.favorites.map((item, i) => {
                  const c = { model: item.model, provider: item.provider };
                  const on = choiceKey(c) === choiceKey(chosen);
                  return (
                    <React.Fragment key={`fav\n${item.provider}\n${item.model}`}>
                      {i ? <Separator /> : null}
                      <RadioRow title={shortModelName(item.model)} hint={item.providerName} checked={on} disabled={busy}
                        busy={on && pending != null}
                        star={<StarToggle model={c} on={isFavoriteModel(curation, c)} label={shortModelName(item.model)} />}
                        onPress={() => !on && pick(c)} />
                    </React.Fragment>
                  );
                })}
              </Card>
            </View>
          ) : null}

          {chosen && !onScreen ? (
            <View accessibilityRole="radiogroup" accessibilityLabel="使用中">
              <GroupHeader title="使用中" via={bot ? chosen.provider : undefined} />
              <Card style={{ marginBottom: 8 }}>
                <RadioRow title={shortModelName(chosen.model)} subtitle={chosen.provider || undefined} checked busy={pending != null} />
              </Card>
            </View>
          ) : null}
          {list}
          {groups.map((g) => {
            const { provider: p } = g;
            const via = viaLabel(p);
            return (
              <View key={p.slug} accessibilityRole="radiogroup" accessibilityLabel={p.name}>
                <GroupHeader title={p.name} via={via} />
                <Card>
                  {g.visible.map((m, i) => {
                    const c = { model: m, provider: p.slug };
                    const on = choiceKey(c) === choiceKey(chosen);
                    return (
                      <React.Fragment key={m}>
                        {i ? <Separator /> : null}
                        <RadioRow title={shortModelName(m)} checked={on} disabled={busy} busy={on && pending != null}
                          star={<StarToggle model={c} on={isFavoriteModel(curation, c)} label={shortModelName(m)} />}
                          onPress={() => !on && pick(c)} />
                      </React.Fragment>
                    );
                  })}
                  {g.rest > 0 ? (
                    <>
                      {g.visible.length ? <Separator /> : null}
                      <PressableRow accessibilityLabel={`${p.name} のほかの ${g.rest} 件を表示`} onPress={() => setExpanded((x) => [...x, p.slug])}
                        style={{ minHeight: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                        <Text style={{ flex: 1, lineHeight: 22, fontSize: 15, ...fontStyle('500'), color: theme.fg }}>{`ほかの ${g.rest} 件を表示`}</Text>
                        <ChatIcon name="chevron-down" size={16} strokeWidth={2.2} color={theme.fg2} />
                      </PressableRow>
                    </>
                  ) : null}
                </Card>
              </View>
            );
          })}
          {pickerView.emptySearch ? (
            <Text style={[noteStyle, { paddingVertical: 26, textAlign: 'center' }]}>見つかりませんでした</Text>
          ) : null}
        </View>

        <Card style={{ marginTop: 14 }}>
          <PressableRow accessibilityRole="button" accessibilityLabel="表示とお気に入り" onPress={() => navigation.navigate('ModelManage')}
            style={{ minHeight: 56, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <ChatIcon name="star" size={20} strokeWidth={2} color={theme.fg2} />
            <Text style={{ flex: 1, lineHeight: 22, fontSize: 16, ...fontStyle('500'), color: theme.fg }}>表示とお気に入り</Text>
            <ChatIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
          </PressableRow>
          <Separator left={48} />
          <PressableRow accessibilityRole="button" accessibilityLabel="AI プロバイダーを追加" onPress={() => navigation.navigate('Providers')}
            style={{ minHeight: 56, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <ChatIcon name="plus" size={20} strokeWidth={2.2} color={theme.fg2} />
            <Text style={{ flex: 1, lineHeight: 22, fontSize: 16, ...fontStyle('500'), color: theme.fg }}>AI プロバイダーを追加</Text>
            <ChatIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
          </PressableRow>
        </Card>

        {scopeCopy.reset ? (
          <ResetRow title={scopeCopy.reset.label} hint={resetHint} checked={resetChecked}
            disabled={resetDisabled} busy={resetPending}
            onPress={() => { if (scopeCopy.reset?.kind === 'session-default') resetSession(); else void resetBot(); }} />
        ) : null}

        <View style={{ marginTop: 14, paddingHorizontal: 4, flexDirection: 'row', gap: 8 }}>
          <View style={{ height: 20, justifyContent: 'center' }}>
            <ChatIcon name="info" size={15} strokeWidth={2} color={theme.fg2} />
          </View>
          <Text style={[noteStyle, { flex: 1 }]}>{scopeCopy.note}</Text>
        </View>
      </ScrollView>

      {failure ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 12 + insets.bottom }}>
          <InlineNotice message={failure} onDismiss={() => setFailure(null)} />
        </View>
      ) : null}

      <ConfirmDialog visible={!!confirm} title="モデルを変更しますか？" body={confirm?.message ?? ''} confirmLabel="変更" confirmIcon="check"
        onCancel={() => setConfirm(null)} onConfirm={() => confirm && void pick(confirm.choice, true)} />
      <ScreenHeader title={scopeCopy.title}
        left={<HeaderBack onPress={() => navigation.goBack()} />} />
    </View>
  );
}

function listedLength(o: ModelOptionsResult) {
  return o.providers.filter((p) => p.models?.length).length;
}

/** A secondary action row (「既定に合わせる」): a button with an optional check mark when it already matches. */
function ResetRow({ title, hint, checked, disabled, busy, onPress }: {
  title: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Card style={{ marginTop: 12 }}>
      <PressableRow
        accessibilityRole="button"
        accessibilityLabel={hint ? `${title}、${hint}` : title}
        accessibilityState={{ disabled: disabled || busy, busy }}
        disabled={disabled || busy}
        onPress={onPress}
        style={{ minHeight: 64, paddingHorizontal: 16, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12,
          opacity: disabled && !checked ? 0.5 : 1 }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ fontSize: 16, lineHeight: 22, ...fontStyle('500'), color: theme.fg }}>{title}</Text>
          <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{hint}</Text>
        </View>
        {busy ? <Spinner size={18} /> : checked ? (
          <ChatIcon name="check" size={18} strokeWidth={2.4} color={theme.fg} />
        ) : (
          <ChatIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
        )}
      </PressableRow>
    </Card>
  );
}

function GroupHeader({ title, via }: { title: string; via?: string }) {
  const { theme } = useTheme();
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={via ? `${title}、${via}` : title}
      style={{ height: 40, paddingTop: 4, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <Text numberOfLines={1} style={{ flexShrink: 1, lineHeight: 20, fontSize: 13, ...fontStyle('600'), color: theme.fg2 }}>{title}</Text>
      {via ? <Text style={{ ...fontStyle(), lineHeight: 20, fontSize: 13, color: theme.fg2 }}>{via}</Text> : null}
    </View>
  );
}

/** One line: the name, an optional note (a favourite's provider), then (model rows) the ★, then the radio.
 *  `hint` explains a row that cannot be chosen. */
function RadioRow({ title, subtitle, hint, checked, disabled, busy, onPress, star, minHeight = 52 }: {
  title: string;
  subtitle?: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  busy?: boolean;
  onPress?: () => void;
  star?: React.ReactNode;
  minHeight?: number;
}) {
  const { theme } = useTheme();
  const quiet = disabled && !checked;
  const second = hint ?? subtitle;
  return (
    <PressableRow
      accessibilityRole="radio"
      accessibilityState={{ checked, disabled: !!disabled || !onPress, busy: !!busy }}
      accessibilityLabel={second ? `${title}、${second}` : title}
      disabled={disabled || !onPress}
      onPress={onPress}
      style={{ minHeight, paddingLeft: 16, paddingRight: 16, flexDirection: 'row', alignItems: 'center', gap: star ? 4 : 12 }}
    >
      <View style={{ flex: 1, minWidth: 0, paddingVertical: 9, gap: 2 }}>
        <Text numberOfLines={1} style={{ fontSize: 16, ...fontStyle('500'), lineHeight: 22, color: quiet ? theme.fg2 : theme.fg }}>{title}</Text>
        {second ? <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{second}</Text> : null}
      </View>
      {star}
      {busy ? (
        <View style={{ width: 22, height: 22, alignItems: 'center', justifyContent: 'center' }}>
          <Spinner size={18} />
        </View>
      ) : (
        <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: checked ? theme.inv : theme.fg2,
          alignItems: 'center', justifyContent: 'center' }}>
          {checked ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: theme.inv }} /> : null}
        </View>
      )}
    </PressableRow>
  );
}
