// D-ModelPicker. `app`: the server's default model, the one new chats start with; `bot`: one Bot profile's model.
// Both are written to the server (profiles.configure); a guarded (expensive) model asks first. `session`: the open
// conversation's model, switched through the chat screen (session-model-handoff.ts). Opened from a chat (main or
// side, whose route params carry `chat`), 使う範囲 on top chooses between this conversation and the Agent's default,
// and 高速化 of this conversation sits above the list; 管理's app default and BotDetail / BotEdit carry no chat
// context and never show them. A main chat follows profile config, so only the Agent's default can be chosen there
// and the other choice says why. Changing the default from a side chat switches that chat along with it. Models come
// grouped by AI provider, newest first, the provider in use on top; hidden, unavailable and (for a long list) older
// models wait behind 「他のモデルを表示」 (logic/model-picker.ts), the model in use never does. 思考の深さ shows only
// the levels the effective model takes.
import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as components from '../../components';
import { AppIcon, ConfirmDialog, PillButton, PressableRow, Spinner, Tap, TextField } from '../../components';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import type { ModelOptionProvider, ModelOptionsResult } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import type { ReasoningLevel } from '../../storage/prefs-store';
import { usePrefs } from '../../storage/prefs-store';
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
import { FastRow } from './FastRow';
import { ChatIcon, useSettled } from './parts';
import { takeSessionModelSwitch, takeSessionReasoningSwitch } from './session-model-handoff';
import { InlineNotice } from './thread/ChatBanner';
import { friendlyError } from './thread/format';

// The page and pill row are read off the namespace so the unit test that stubs components by name still loads.
const MockPage = components.MockPage;
const PillRow = components.PillRow;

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
  const client = useHermesClient();
  const snap = useAuthState();
  const profiles = useProfiles();
  const params = route.params;
  const chatContext = pickerChatContext(params);
  /** 使う範囲: a side chat's picker may write that conversation or its Agent's default. */
  const [scope, setScope] = useState<PickerScope>(params.scope);
  const bot = scope === 'bot' ? (params.scope === 'bot' ? params.profile : chatContext?.profile ?? null) : null;
  const session = scope === 'session' && params.scope === 'session' ? params : null;
  // Only a conversation's picker may consume its switches; an app/bot picker must never take them.
  const [switchModel] = useState(() => (params.scope === 'session' ? takeSessionModelSwitch() : null));
  const [switchReasoning] = useState(() => (params.scope === 'session' ? takeSessionReasoningSwitch() : null));
  /** The conversation's model: the route's, then what was picked here. */
  const [talk, setTalk] = useState(() => params.scope === 'session'
    ? { model: params.currentModel, provider: params.currentProvider } : { model: null, provider: null });
  const o = useModelOptions(undefined, bot ?? session?.profile ?? chatContext?.profile);
  const prefs = usePrefs();
  const curation = {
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
    : session ? located(talk.model, talk.provider) : located(o.model, o.provider);
  const chosen = pending ?? own;
  // providers keep the order they had once the model in use was known: a pick made here never moves them
  const inUse = useRef<string | null>(null);
  inUse.current ||= own?.provider || null;
  const pickerView = buildPickerView({
    providers: o.providers, prefs: curation, query, expanded, currentProvider: inUse.current, keep: [own, chosen],
  });
  const groups = pickerView.groups;
  const onScreen = !!chosen && groups.some((g) => g.provider.slug === chosen.provider && g.visible.includes(chosen.model));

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
    if (session && !switchModel) return setFailure('会話に戻って、もう一度モデルを選んでください');
    setPending(c);
    try {
      if (session && switchModel) {
        // back to the chat only from here: a screen opened meanwhile (AI プロバイダーを追加) stays
        if (await switchModel(c.model, c.provider)) return void (navigation.isFocused() && navigation.goBack());
        return setFailure('この会話のモデルを変更できませんでした');
      }
      const result = bot ? await setBotModel(client, bot, c.model, c.provider, { confirmExpensive })
        : await saveDefaultModel(client, o, c.model, c.provider, confirmExpensive);
      if (!result.ok) { setConfirm({ choice: c, message: result.confirmMessage }); return; }
      if ('effortFailed' in result && result.effortFailed) setFailure('モデルは変更しました。思考の設定は保存できませんでした');
      if (bot) {
        const reads = await Promise.allSettled([o.refreshAfterBotSave(c), client.refreshProfiles()]);
        if (reads.some(r => r.status === 'rejected')) setFailure('モデルは保存しました。エージェントの情報を再読み込みできませんでした');
        // The conversation this was opened from moves with the default; other side chats keep their own model.
        if (switchModel) {
          if (await switchModel(c.model, c.provider).catch(() => false)) setTalk(c);
          else if (alive.current) setFailure(`${agentName}の既定は変更しました。この会話のモデルは変更できませんでした`);
        }
      } else await client.refreshProfiles().catch(() => {});
    } catch (e) { setFailure(friendlyError(String(e))); }
    finally { setPending(null); }
  };

  const pickReasoning = async (level: ReasoningLevel) => {
    if (busy || effortState.kind !== 'ready' || effortState.selected === level) return;
    setFailure(null);
    if (scope === 'session') {
      if (!switchReasoning) return setFailure('会話に戻って、もう一度試してください');
      setReasoningPending(true);
      ++reasoningSeq.current;
      try {
        const ok = await switchReasoning(level);
        if (!alive.current) return;
        if (ok) {
          setReasoning(level);
          setReasoningStatus('ready');
        } else setFailure('この会話の思考の深さを変更できませんでした');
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
      if (!switchModel) return '会話に戻って、もう一度試してください';
      if (!o.ready) return o.error || !connected ? 'エージェントの既定を確認できません' : 'エージェントの既定を確認しています';
      if (sessionReset?.kind === 'blocked') return sessionReset.message;
      return agentDefault ? shortModelName(agentDefault.model) : '';
    }
    if (current?.state === 'unset') return 'アプリの既定を使用中';
    if (current?.state === 'error' || !connected) return '現在のモデルを確認できません';
    if (current?.state === 'loading' || !current) return '現在のモデルを確認しています';
    return `${agentName}だけのモデル設定をやめます`;
  })();
  const resetDisabled = scope === 'session'
    ? busy || !switchModel || !connected || sessionReset?.kind !== 'ready'
    : busy || !connected || !current || current.state !== 'selected';
  const resetChecked = scope === 'session'
    ? !own || (!!agentDefault && sameModelChoice(own, agentDefault))
    : !pending && current?.state === 'unset';

  const flatLabel = { ...fontStyle('700'), fontSize: 14, lineHeight: 21, color: theme.fg } as const;
  const flatLink = { flex: 1, lineHeight: 23, fontSize: 16, ...fontStyle('700'), color: theme.fg } as const;

  // ---- 使う範囲 (only from a conversation) ----
  const changeScope = (next: PickerScope) => {
    if (busy || next === scope) return;
    ++reasoningSeq.current;
    setReasoning(null);
    setReasoningStatus('idle');
    setFailure(null);
    setConfirm(null);
    inUse.current = null;
    setScope(next);
  };
  const base = located(o.model, o.provider);
  const talkModel = located(talk.model, talk.provider);
  const isSide = params.scope === 'session';
  const talkHint = !isSide ? `メインチャットは、いつも${agentName}の既定を使います`
    : talkModel && !sameModelChoice(talkModel, base) ? shortModelName(talkModel.model)
    : base ? `${shortModelName(base.model)}・${agentName}の既定と同じ` : undefined;
  const baseHint = [base && shortModelName(base.model), isSide ? 'メインチャット、この会話、これから作る会話に使います' : 'メインチャットと、これから作る会話に使います']
    .filter(Boolean).join('・');
  const showFast = !!chatContext && (scope === 'session' || !isSide);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <MockPage title={scopeCopy.title} subtitle={scopeCopy.subtitle} onBack={() => navigation.goBack()} backLabel="戻る">
        {chatContext ? (
          <View accessibilityRole="radiogroup" accessibilityLabel="使う範囲">
            <Text style={[flatLabel, { paddingHorizontal: 4 }]}>使う範囲</Text>
            <RadioRow first wrap title="この会話だけ" hint={talkHint} checked={scope === 'session'} disabled={!isSide || busy}
              onPress={() => changeScope('session')} />
            <RadioRow wrap title={`${agentName}の既定を変える`} hint={baseHint} checked={scope === 'bot'} disabled={busy}
              onPress={() => changeScope('bot')} />
          </View>
        ) : null}

        {effortState.kind !== 'hidden' ? (
          <View style={{ marginTop: chatContext ? 18 : 0 }}>
            <Text style={[flatLabel, { paddingHorizontal: 4, marginBottom: 6 }]}>思考の深さ</Text>
            {effortState.kind === 'ready' ? (
              <PillRow label="思考の深さ"
                options={effortState.options.map((opt) => ({ value: opt.level, label: opt.label }))}
                value={effortState.selected ?? ''} disabled={!effortWritable}
                onChange={(v) => void pickReasoning(v as ReasoningLevel)} />
            ) : (
              <View style={{ paddingHorizontal: 4, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ flex: 1, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{effortState.message}</Text>
                {effortState.reason === 'error' && !effortOptionsError ? (
                  <PillButton label="再読み込み" icon="refresh-cw" onPress={() => setReasoningReload((n) => n + 1)} />
                ) : null}
              </View>
            )}
          </View>
        ) : null}

        {chatContext && showFast ? (
          <FastRow key={`${chatContext.profile}\n${chatContext.sessionId ?? ''}\n${chatContext.draft ? 'draft' : ''}`}
            chat={chatContext} connected={connected} modelKey={own ? `${own.provider}\n${own.model}` : ''} />
        ) : null}

        <View style={{ marginTop: effortState.kind !== 'hidden' ? 14 : 0 }}>
          <TextField label="モデルを検索" placeholder="モデルを検索" value={query} onChangeText={setQuery}
            returnKeyType="search" autoCorrect={false} autoCapitalize="none"
            right={query ? (
              <Tap accessibilityLabel="入力を消す" onPress={() => setQuery('')}
                style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <ChatIcon name="circle-x" size={18} strokeWidth={2} color={theme.fg2} />
              </Tap>
            ) : undefined} />
        </View>

        <View style={{ marginTop: 8 }}>
          {chosen && !onScreen ? (
            <View accessibilityRole="radiogroup" accessibilityLabel="使用中">
              <GroupHeader title="使用中" via={bot ? chosen.provider : undefined} first />
              <RadioRow first title={shortModelName(chosen.model)} subtitle={chosen.provider || undefined} checked busy={pending != null} />
            </View>
          ) : null}
          {list}
          {groups.map((g) => {
            const { provider: p } = g;
            const via = viaLabel(p);
            return (
              <View key={p.slug} accessibilityRole="radiogroup" accessibilityLabel={p.name}>
                <GroupHeader title={p.name} via={via} />
                {g.visible.map((m, i) => {
                  const c = { model: m, provider: p.slug };
                  const on = choiceKey(c) === choiceKey(chosen);
                  return (
                    <RadioRow key={m} first={i === 0} title={shortModelName(m)} checked={on} disabled={busy}
                      busy={on && pending != null}
                      onPress={() => !on && pick(c)} />
                  );
                })}
                {g.rest > 0 ? (
                  <PressableRow accessibilityLabel={`${p.name} の他のモデルを表示（${g.rest}件）`} onPress={() => setExpanded((x) => [...x, p.slug])}
                    style={{ minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12,
                      borderTopWidth: 1, borderTopColor: theme.line }}>
                    <Text style={flatLink}>{`他のモデルを表示（${g.rest}件）`}</Text>
                    <ChatIcon name="chevron-down" size={16} strokeWidth={2.2} color={theme.fg2} />
                  </PressableRow>
                ) : null}
              </View>
            );
          })}
          {pickerView.emptySearch ? (
            <Text style={[noteStyle, { paddingVertical: 26, textAlign: 'center' }]}>見つかりませんでした</Text>
          ) : null}
        </View>

        <View style={{ marginTop: 20 }}>
          <PressableRow accessibilityRole="button" accessibilityLabel="表示するモデル" onPress={() => navigation.navigate('ModelManage')}
            style={{ minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <AppIcon name="eye" size={20} strokeWidth={2} color={theme.fg2} />
            <Text style={flatLink}>表示するモデル</Text>
            <ChatIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
          </PressableRow>
          <PressableRow accessibilityRole="button" accessibilityLabel="AI プロバイダーを追加" onPress={() => navigation.navigate('Providers')}
            style={{ minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12,
              borderTopWidth: 1, borderTopColor: theme.line }}>
            <ChatIcon name="plus" size={20} strokeWidth={2.2} color={theme.fg2} />
            <Text style={flatLink}>AI プロバイダーを追加</Text>
            <ChatIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
          </PressableRow>
        </View>

        {scopeCopy.reset ? (
          <ResetRow title={scopeCopy.reset.label} hint={resetHint} checked={resetChecked}
            disabled={resetDisabled} busy={resetPending}
            onPress={() => { if (scopeCopy.reset?.kind === 'session-default') resetSession(); else void resetBot(); }} />
        ) : null}

        <View style={{ marginTop: 16, paddingHorizontal: 4, flexDirection: 'row', gap: 8 }}>
          <View style={{ height: 20, justifyContent: 'center' }}>
            <ChatIcon name="info" size={15} strokeWidth={2} color={theme.fg2} />
          </View>
          <Text style={[noteStyle, { flex: 1 }]}>{scopeCopy.note}</Text>
        </View>
        {failure ? <View style={{ height: 68 }} /> : null}
      </MockPage>

      {failure ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 12 + insets.bottom }}>
          <InlineNotice message={failure} onDismiss={() => setFailure(null)} />
        </View>
      ) : null}

      <ConfirmDialog visible={!!confirm} title="モデルを変更しますか？" body={confirm?.message ?? ''} confirmLabel="変更" confirmIcon="check"
        onCancel={() => setConfirm(null)} onConfirm={() => confirm && void pick(confirm.choice, true)} />
    </View>
  );
}

function listedLength(o: ModelOptionsResult) {
  return o.providers.filter((p) => p.models?.length).length;
}

/** A secondary action row (「既定に戻す」): a button with an optional check mark when it already matches. */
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
    <PressableRow
      accessibilityRole="button"
      accessibilityLabel={hint ? `${title}、${hint}` : title}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={{ minHeight: 64, marginTop: 16, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12,
        borderTopWidth: 1, borderTopColor: theme.line, opacity: disabled && !checked ? 0.5 : 1 }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ fontSize: 16, lineHeight: 23, ...fontStyle('700'), color: theme.fg }}>{title}</Text>
        <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{hint}</Text>
      </View>
      {busy ? <Spinner size={18} /> : checked ? (
        <ChatIcon name="check" size={18} strokeWidth={2.4} color={theme.fg} />
      ) : (
        <ChatIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
      )}
    </PressableRow>
  );
}

function GroupHeader({ title, via, first }: { title: string; via?: string; first?: boolean }) {
  const { theme } = useTheme();
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={via ? `${title}、${via}` : title}
      style={{ marginTop: first ? 14 : 20, minHeight: 44, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <Text numberOfLines={1} style={{ flexShrink: 1, lineHeight: 26, fontSize: 18, ...fontStyle('700'), color: theme.fg }}>{title}</Text>
      {via ? <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('700'), lineHeight: 20, fontSize: 14, color: theme.fg2 }}>{via}</Text> : null}
    </View>
  );
}

/** One line: the name, an optional note, then the radio. `hint` explains what a row does or why it cannot be chosen
 *  (`wrap`: over as many lines as it takes). */
function RadioRow({ title, subtitle, hint, checked, disabled, busy, onPress, first, wrap, minHeight = 58 }: {
  title: string;
  subtitle?: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  busy?: boolean;
  onPress?: () => void;
  first?: boolean;
  wrap?: boolean;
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
      style={{ minHeight, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12,
        borderTopWidth: first ? 0 : 1, borderTopColor: theme.line }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={wrap ? undefined : 1} style={{ fontSize: 16, ...fontStyle(wrap ? '700' : '500'), lineHeight: 23, color: quiet ? theme.fg2 : theme.fg }}>{title}</Text>
        {second ? <Text numberOfLines={wrap ? undefined : 1} style={{ ...fontStyle(), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{second}</Text> : null}
      </View>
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
