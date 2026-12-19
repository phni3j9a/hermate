// D-ModelPicker. `app`: the server's default model, the one new chats start with; `bot`: one Bot profile's model. Both
// are written to the server (profiles.configure); a guarded (expensive) model asks first. `session`: the open
// conversation's model, switched through the chat screen (session-model-handoff.ts). Opened from a chat's /model
// (main or side, whose route params carry `chat`), a Fast / Approve card sits above the list (ModelControlsCard);
// Settings' app default and BotDetail / BotEdit carry no chat context and never show it. Models come grouped by AI
// provider, newest first, the provider in use on top; hidden, unavailable and (for a long list) older models wait
// behind 「ほかの N 件を表示」, providers with nothing to show at the foot (logic/model-list.ts). Each row is one line with a
// ★ for the model popover. 思考 lives in the model popover.
import React, { useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Card, ConfirmDialog, HeaderBack, PillButton, PressableRow, ScreenHeader, Separator, Spinner, Tap, useHeaderPad,
} from '../../components';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import type { ModelOptionProvider } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { isFavoriteModel, usePrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { useModelOptions } from './hooks/useModelOptions';
import { saveDefaultModel } from './default-model';
import { setBotModel, shortModelName } from './logic/api';
import { resolveBotModel } from './logic/bot-model';
import { partitionProviderModels, sortProviders } from './logic/model-list';
import { pickerChatContext } from './logic/model-controls';
import { ModelControlsCard } from './ModelControlsCard';
import { ChatIcon, joinName, StarToggle, useSettled } from './parts';
import { takeSessionModelSwitch } from './session-model-handoff';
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

type Choice = { model: string; provider: string };
const keyOf = (c: Choice | null) => (c ? `${c.provider}\n${c.model}` : '');

export function ModelPickerScreen({ navigation, route }: RootScreenProps<'ModelPicker'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const snap = useAuthState();
  const profiles = useProfiles();
  const params = route.params;
  const bot = params.scope === 'bot' ? params.profile : null;
  const session = params.scope === 'session' ? params : null;
  // Only a session-scope picker may consume the conversation switch; an app/bot picker must never take it.
  const [switchModel] = useState(() => (session ? takeSessionModelSwitch() : null));
  const o = useModelOptions(undefined, bot ?? session?.profile);
  const prefs = usePrefs();
  const settled = useSettled(o.loading);
  const profile = bot ? profiles.find((p) => p.name === bot) : undefined;
  const botName = profile?.display_name || profile?.name || bot || '';
  const chatContext = pickerChatContext(params);
  const chatProfile = chatContext ? profiles.find((p) => p.name === chatContext.profile) : undefined;
  const chatAgentName = chatContext ? (chatProfile?.display_name || chatProfile?.name || chatContext.profile) : '';

  const [failure, setFailure] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [pending, setPending] = useState<Choice | null>(null);
  const [confirm, setConfirm] = useState<{ choice: Choice; message: string } | null>(null);
  const listed = o.providers.filter((p) => p.models?.length);
  const located = (model: string | null | undefined, provider?: string | null): Choice | null => {
    if (!model) return null;
    // a known provider stays even when its list lacks the model (the row above shows it), never another's same id
    return { model, provider: provider || (listed.find((p) => p.models!.includes(model))?.slug ?? '') };
  };
  const current = bot ? resolveBotModel(o, profile) : null;
  const own = current ? current.choice
    : session ? located(session.currentModel, session.currentProvider) : located(o.model, o.provider);
  const chosen = pending ?? own;
  // providers keep the order they had once the model in use was known: a pick made here never moves them
  const inUse = useRef<string | null>(null);
  inUse.current ||= own?.provider || null;
  const groups = sortProviders(listed, inUse.current).map((p) => ({ p, ...partitionProviderModels(p, prefs) }));
  groups.sort((a, b) => +a.providerHidden - +b.providerHidden); // stable: providers with nothing to show go last
  const rowsOf = (g: (typeof groups)[number]) => (expanded.includes(g.p.slug) ? [...g.visible, ...g.hidden] : g.visible);
  const onScreen = !!chosen && groups.some((g) => g.p.slug === chosen.provider && rowsOf(g).includes(chosen.model));

  const pick = async (c: Choice, confirmExpensive = false) => {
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

  const note = { ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;

  const list = (() => {
    if (listed.length && !(bot && o.error)) return null;
    if (o.error)
      return (
        <View style={{ paddingVertical: 24, alignItems: 'center', gap: 8 }}>
          <Text style={[note, { textAlign: 'center' }]}>{`モデルの一覧を読み込めませんでした。\n${friendlyError(o.error)}`}</Text>
          <PillButton label="再読み込み" icon="refresh-cw" onPress={() => void o.refresh()} />
        </View>
      );
    if (snap.state !== 'connected')
      return <Text style={[note, { paddingVertical: 24, textAlign: 'center' }]}>{'サーバーにつながると、\nモデルの一覧が表示されます。'}</Text>;
    if (!settled)
      return (
        <View accessible accessibilityLabel="モデルの一覧を読み込んでいます" style={{ height: 120, alignItems: 'center', justifyContent: 'center' }}>
          <Spinner size={20} />
        </View>
      );
    return <Text style={[note, { paddingVertical: 24, textAlign: 'center' }]}>{'使えるモデルがありません。\nサーバーで AI プロバイダーを設定してください。'}</Text>;
  })();

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 28 + insets.bottom + (failure ? 72 : 0) }}>
        {chatContext ? (
          <ModelControlsCard key={`${chatContext.profile}\n${chatContext.sessionId ?? ''}\n${chatContext.draft ? 'draft' : ''}`}
            chat={chatContext} agentName={chatAgentName} connected={snap.state === 'connected'}
            modelKey={own ? `${own.provider}\n${own.model}` : ''} />
        ) : null}
        <View accessibilityRole="radiogroup" accessibilityLabel="モデル">
          {bot ? (
            <Card style={{ marginBottom: 8 }}>
              {/* v0.23.6 profiles.configure cannot clear a profile's model, so this choice is shown but not offered */}
              <RadioRow
                title="アプリの既定に合わせる"
                hint={chosen ? 'このサーバーでは解除できません'
                  : current?.state === 'unset' ? 'モデルを選ぶと、このサーバーでは戻せません'
                  : current?.state === 'error' || snap.state !== 'connected' ? '現在のモデルを確認できません' : '現在のモデルを確認しています'}
                checked={!pending && current?.state === 'unset'}
                disabled
                minHeight={64}
              />
            </Card>
          ) : null}
          {chosen && !onScreen ? (
            <>
              <GroupHeader title="使用中" via={bot ? chosen.provider : undefined} />
              <Card style={{ marginBottom: 8 }}>
                <RadioRow title={shortModelName(chosen.model)} checked busy={!!pending} />
              </Card>
            </>
          ) : null}
          {list}
          {groups.map((g) => {
            const { p } = g;
            const shown = rowsOf(g);
            const rest = shown.length < g.visible.length + g.hidden.length ? g.hidden.length : 0;
            const via = viaLabel(p);
            return (
              <View key={p.slug}>
                <GroupHeader title={p.name} via={via} />
                <Card>
                  {shown.map((m, i) => {
                    const c = { model: m, provider: p.slug };
                    const on = keyOf(c) === keyOf(chosen);
                    return (
                      <React.Fragment key={m}>
                        {i ? <Separator /> : null}
                        <RadioRow title={shortModelName(m)} checked={on} disabled={!!pending} busy={on && !!pending}
                          star={<StarToggle model={c} on={isFavoriteModel(prefs, c)} label={shortModelName(m)} />}
                          onPress={() => !on && pick(c)} />
                      </React.Fragment>
                    );
                  })}
                  {rest > 0 ? (
                    <>
                      {shown.length ? <Separator /> : null}
                      <PressableRow accessibilityLabel={`${p.name} のほかの ${rest} 件を表示`} onPress={() => setExpanded((x) => [...x, p.slug])}
                        style={{ minHeight: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                        <Text style={{ flex: 1, lineHeight: 22, fontSize: 15, ...fontStyle('500'), color: theme.fg }}>{`ほかの ${rest} 件を表示`}</Text>
                        <ChatIcon name="chevron-down" size={16} strokeWidth={2.2} color={theme.fg2} />
                      </PressableRow>
                    </>
                  ) : null}
                </Card>
              </View>
            );
          })}
        </View>

        <Tap accessibilityLabel="AI プロバイダーを追加" onPress={() => navigation.navigate('Providers')}
          style={{ alignSelf: 'flex-start', height: 44, marginTop: 6, paddingHorizontal: 6, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <ChatIcon name="plus" size={17} strokeWidth={2.4} color={theme.fg} />
          <Text style={{ lineHeight: 20, fontSize: 14, ...fontStyle('600'), color: theme.fg }}>AI プロバイダーを追加</Text>
        </Tap>
        <View style={{ marginTop: 14, paddingHorizontal: 4, flexDirection: 'row', gap: 8 }}>
          <View style={{ height: 20, justifyContent: 'center' }}>
            <ChatIcon name="info" size={15} strokeWidth={2} color={theme.fg2} />
          </View>
          <Text style={[note, { flex: 1 }]}>
            {bot ? joinName(botName, 'の次の返信から使われます。') : session ? 'このチャットの次の返信から使われます。'
              : '新しいチャットから使われます。途中で変えるには、\n画面上のモデル名をタップします。'}
          </Text>
        </View>
      </ScrollView>

      {failure ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 12 + insets.bottom }}>
          <InlineNotice message={failure} onDismiss={() => setFailure(null)} />
        </View>
      ) : null}

      <ConfirmDialog visible={!!confirm} title="モデルを変更しますか？" body={confirm?.message ?? ''} confirmLabel="変更" confirmIcon="check"
        onCancel={() => setConfirm(null)} onConfirm={() => confirm && void pick(confirm.choice, true)} />
      <ScreenHeader title={bot ? joinName(botName, 'のモデル') : session ? 'このチャットのモデル' : '既定のモデル'}
        left={<HeaderBack onPress={() => navigation.goBack()} />} />
    </View>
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

/** One line: the name, then (model rows) the ★, then the radio. `hint` only explains a row that cannot be chosen. */
function RadioRow({ title, hint, checked, disabled, busy, onPress, star, minHeight = 52 }: {
  title: string;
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
  return (
    <PressableRow
      accessibilityRole="radio"
      accessibilityState={{ checked, disabled: !!disabled || !onPress, busy: !!busy }}
      accessibilityLabel={hint ? `${title}、${hint}` : title}
      disabled={disabled || !onPress}
      onPress={onPress}
      style={{ minHeight, paddingLeft: 16, paddingRight: 16, flexDirection: 'row', alignItems: 'center', gap: star ? 4 : 12 }}
    >
      <View style={{ flex: 1, minWidth: 0, paddingVertical: 9, gap: 2 }}>
        <Text numberOfLines={1} style={{ fontSize: 16, ...fontStyle('500'), lineHeight: 22, color: quiet ? theme.fg2 : theme.fg }}>{title}</Text>
        {hint ? <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{hint}</Text> : null}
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
