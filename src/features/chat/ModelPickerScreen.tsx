// D-ModelPicker. `app`: the model and 思考の深さ new chats start with (prefs), or the server's own default.
// `bot`: the model of one Bot's profile, written to the server (profiles.configure). Models come grouped by AI
// provider; a provider with many models shows a short list first.
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Card, HeaderBack, PillButton, PressableRow, ScreenHeader, Separator, Spinner, Tap, useHeaderPad,
} from '../../components';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import type { ModelOptionProvider } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { updatePrefs, usePrefs, REASONING_LEVELS, reasoningLevelOf, setDefaultReasoning, type ReasoningLevel } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { useModelOptions } from './hooks/useModelOptions';
import { effortLabels, providerForModel, setBotModel, shortModelName, toHermesEffort } from './logic/api';
import { ChatIcon, joinName, useSettled } from './parts';
import { InlineNotice } from './thread/ChatBanner';
import { Fill } from './thread/Fill';
import { friendlyError } from './thread/format';

const hints: Record<ReasoningLevel, string> = {
  off: '考える時間を取らずに、すぐ答えます。', minimal: 'ごく短く考えてから答えます。',
  low: '少しだけ考えます。かんたんな相談向け。', medium: 'ふつうの相談向け。速さと深さのバランス。',
  high: 'じっくり考えます。返事は遅くなります。', xhigh: 'さらに深く考えます。手間のかかる作業向け。',
  max: 'モデルが使える上限まで考えます。', ultra: 'もっとも深く考えます。時間と利用量がかかります。',
};

/** A provider with more models than this shows its featured ones (or the first ones) until opened. */
const SHORT_LIST = 8;

function viaLabel(p: ModelOptionProvider): string {
  if (p.authenticated === false) return '未設定';
  const t = p.auth_type ?? '';
  if (t === 'api_key') return 'API キー';
  if (t.startsWith('oauth')) return 'サインイン済み';
  if (t === 'local') return 'ローカル';
  if (t === 'aws_sdk' || t === 'vertex') return 'クラウドの認証';
  return p.authenticated ? '接続済み' : '';
}

/** What the provider says about a model; the raw id when it says nothing and the id is not the name shown. */
function modelHint(p: ModelOptionProvider, m: string): string {
  const bits: string[] = [];
  if (p.unavailable_models?.includes(m)) bits.push('いまは使えません');
  if (p.pricing?.[m]?.free) bits.push('無料');
  const c = p.capabilities?.[m];
  if (c?.fast) bits.push('速い');
  if (c?.reasoning) bits.push('思考に対応');
  return bits.length ? bits.join(' · ') : m !== shortModelName(m) ? m : '';
}

type Choice = { model: string; provider: string };
const keyOf = (c: Choice | null) => (c ? `${c.provider}\n${c.model}` : '');

export function ModelPickerScreen({ navigation, route }: RootScreenProps<'ModelPicker'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const snap = useAuthState();
  const prefs = usePrefs();
  const profiles = useProfiles();
  const params = route.params;
  const bot = params.scope === 'bot' ? params.profile : null;
  const o = useModelOptions(undefined, bot ?? undefined);
  const settled = useSettled(o.loading);
  const profile = bot ? profiles.find((p) => p.name === bot) : undefined;
  const botName = profile?.display_name || profile?.name || bot || '';

  const [failure, setFailure] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  // bot: the model just picked, shown at once; dropped when the profile row agrees, or put back if the write fails
  const [pending, setPending] = useState<(Choice & { saving: boolean }) | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    if (pending && !pending.saving && profile?.model === pending.model) setPending(null);
  }, [pending, profile?.model]);

  const groups = o.providers.filter((p) => p.models?.length);
  const located = (model: string | null | undefined, provider?: string | null): Choice | null => {
    if (!model) return null;
    const own = provider && groups.some((p) => p.slug === provider && p.models!.includes(model)) ? provider : null;
    const slug = own ?? providerForModel(o, model) ?? provider ?? '';
    return { model, provider: slug };
  };
  const chosen = bot ? located(pending?.model ?? profile?.model, pending?.provider ?? profile?.provider) : located(prefs.defaultModel);
  const listed = !!chosen && groups.some((p) => p.slug === chosen.provider && p.models!.includes(chosen.model));

  const pickApp = (model: string | null) => {
    setFailure(null);
    void updatePrefs({ defaultModel: model }).catch((e) => setFailure(friendlyError(String(e))));
  };
  const pickBot = (c: Choice) => {
    if (!bot) return;
    const n = ++seq.current;
    setFailure(null);
    setPending({ ...c, saving: true });
    setBotModel(client, bot, c.model, c.provider)
      .then(() => client.refreshProfiles().catch(() => {}))
      .then(() => n === seq.current && setPending((p) => p && { ...p, saving: false }))
      .catch((e) => {
        if (n !== seq.current) return;
        setPending(null);
        setFailure(friendlyError(String(e)));
      });
  };
  const pick = (c: Choice) => (bot ? pickBot(c) : pickApp(c.model));

  const note = { ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;
  const effort = reasoningLevelOf(prefs);

  const list = (() => {
    if (groups.length) return null;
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
        <View accessibilityRole="radiogroup" accessibilityLabel="モデル">
          {bot ? (
            <Card style={{ marginBottom: 8 }}>
              {/* v0.23.6 profiles.configure cannot clear a profile's model, so this choice is shown but not offered */}
              <RadioRow
                title="アプリの既定に合わせる"
                hint={profile?.model ? 'このサーバーでは解除できません' : 'モデルを選ぶと、このサーバーでは戻せません'}
                checked={!pending && !profile?.model}
                disabled
                minHeight={64}
              />
              {chosen && !listed ? (
                <>
                  <Separator />
                  <RadioRow title={shortModelName(chosen.model)} hint={chosen.model} checked busy={pending?.saving} />
                </>
              ) : null}
            </Card>
          ) : (
            <Card style={{ marginBottom: 8 }}>
              <RadioRow
                title="サーバーの既定"
                hint={o.model ? `いまは ${shortModelName(o.model)}` : 'サーバーで設定したモデルを使います'}
                checked={!prefs.defaultModel}
                onPress={() => pickApp(null)}
                minHeight={64}
              />
              {chosen && !listed && groups.length ? (
                <>
                  <Separator />
                  <RadioRow title={shortModelName(chosen.model)} hint="一覧にないモデル" checked />
                </>
              ) : null}
            </Card>
          )}

          {list}
          {groups.map((p) => {
            const all = p.models!;
            const open = expanded.includes(p.slug) || all.length <= SHORT_LIST + 2;
            const featured = (p.featured_models ?? []).filter((m) => all.includes(m));
            let shown = open ? all : (featured.length ? featured : all).slice(0, SHORT_LIST);
            if (!open && chosen?.provider === p.slug && all.includes(chosen.model) && !shown.includes(chosen.model)) shown = [chosen.model, ...shown];
            const rest = all.length - shown.length;
            const via = viaLabel(p);
            return (
              <View key={p.slug}>
                <View accessible accessibilityRole="header" accessibilityLabel={via ? `${p.name}、${via}` : p.name}
                  style={{ height: 40, paddingTop: 4, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <Text numberOfLines={1} style={{ flexShrink: 1, lineHeight: 20, fontSize: 13, ...fontStyle('600'), color: theme.fg2 }}>{p.name}</Text>
                  {via ? <Text style={{ ...fontStyle(), lineHeight: 20, fontSize: 13, color: theme.fg2 }}>{via}</Text> : null}
                </View>
                <Card>
                  {shown.map((m, i) => {
                    const c = { model: m, provider: p.slug };
                    const on = keyOf(c) === keyOf(chosen);
                    return (
                      <React.Fragment key={m}>
                        {i ? <Separator /> : null}
                        <RadioRow title={shortModelName(m)} hint={modelHint(p, m)} checked={on} busy={on && pending?.saving}
                          onPress={() => !on && pick(c)} />
                      </React.Fragment>
                    );
                  })}
                  {rest > 0 ? (
                    <>
                      <Separator />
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
        <View style={{ marginTop: 10, gap: 8 }}>
          <View style={{ paddingHorizontal: 4 }}>
            <Text accessibilityRole="header" style={{ fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 }}>思考の深さ</Text>
          </View>
          {bot ? (
            <Text style={[note, { paddingHorizontal: 4 }]}>Bot ごとの思考の深さは未対応です。</Text>
          ) : (
            <>
              <View accessibilityRole="radiogroup" accessibilityLabel="思考の深さ" style={{ gap: 8 }}>
                {[REASONING_LEVELS.slice(0, 4), REASONING_LEVELS.slice(4)].map((row) => (
                  <View key={row[0]} style={{ flexDirection: 'row', gap: 8 }}>
                    {row.map((level) => {
                      const on = level === effort;
                      const label = effortLabels[toHermesEffort(level)];
                      return (
                        <Tap key={level} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={label}
                          onPress={() => void setDefaultReasoning(level).catch((err) => setFailure(friendlyError(String(err))))}
                          style={{ flex: 1, height: 44, borderRadius: 14, backgroundColor: theme.surface, boxShadow: on ? undefined : theme.elev,
                            alignItems: 'center', justifyContent: 'center' }}>
                          {on ? <Fill radius={14} color={theme.inv} /> : null}
                          <Text style={{ lineHeight: 20, fontSize: 14, ...fontStyle('600'), color: on ? theme.invfg : theme.fg }}>{label}</Text>
                        </Tap>
                      );
                    })}
                  </View>
                ))}
              </View>
              <Text accessibilityLiveRegion="polite" style={[note, { paddingHorizontal: 4 }]}>
                {hints[effort]}
              </Text>
            </>
          )}
        </View>

        <View style={{ marginTop: 14, paddingHorizontal: 4, flexDirection: 'row', gap: 8 }}>
          <View style={{ height: 20, justifyContent: 'center' }}>
            <ChatIcon name="info" size={15} strokeWidth={2} color={theme.fg2} />
          </View>
          <Text style={[note, { flex: 1 }]}>
            {bot ? joinName(botName, 'の次の返信から使われます。') : '新しいチャットから使われます。途中で変えるには、\n画面上のモデル名をタップします。'}
          </Text>
        </View>
      </ScrollView>

      {failure ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 12 + insets.bottom }}>
          <InlineNotice message={failure} onDismiss={() => setFailure(null)} />
        </View>
      ) : null}

      <ScreenHeader title={bot ? joinName(botName, 'のモデル') : '既定のモデル'} left={<HeaderBack onPress={() => navigation.goBack()} />} />
    </View>
  );
}

function RadioRow({ title, hint, checked, disabled, busy, onPress, minHeight = 60 }: {
  title: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  busy?: boolean;
  onPress?: () => void;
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
      style={{ minHeight, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}
    >
      <View style={{ flex: 1, minWidth: 0, paddingVertical: 9, gap: 2 }}>
        <Text style={{ fontSize: 16, ...fontStyle('500'), lineHeight: 22, color: quiet ? theme.fg2 : theme.fg }}>{title}</Text>
        {hint ? <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{hint}</Text> : null}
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
