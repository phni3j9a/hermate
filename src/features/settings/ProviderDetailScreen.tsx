// D-ProviderDetail: one provider on its own page (MockPage), following design/mock PAGES.provider. It shows the
// connected state / method / models and the destructive actions behind a confirmation, or the real way this provider
// can connect here: a pasted API key (checked, then saved by model.save_key), browser OAuth (device code or PKCE with
// a pasted code) and the server CLI command when the provider is configured there. Unsupported kinds keep their note
// and offer no fake action. Under TEST_PROFILE_ONLY key writes go to the test profile only while HTTP sign-in /
// sign-out stay held back; secret values live only in this screen's state and are cleared on submit and blur/leave.
// Leaving the page or blurring aborts an in-flight OAuth session. Account boundaries are checked around async writes.
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { MockPage, PressableRow, type PageAction } from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import {
  checkKey, deviceCodeForClipboard, disconnectProvider, HTTP_WRITES_GUARDED, providerActions, providerBadge,
  providerCliCommand, settingsProfile, saveProviderKey, secretValueProblem, signOutProvider, type ProviderActions, type ProviderEntry,
} from '../../hermes/vault/providers-api';
import { describeError } from '../../hermes/vault/secrets';
import type { RootScreenProps } from '../../navigation/types';
import { currentAccount } from '../../storage/account-data';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { invalidateRateLimits } from '../rate-limits/useRateLimits';
import { useModelOptions, invalidateModelOptions } from '../chat/hooks/useModelOptions';
import { useStepUp } from '../lock/use-step-up';
import { Icon, type ConnectorIconName } from '../connectors/icons';
import {
  Blank, Loading, MainButton, Note, Notice, PageSection, Waiting, spaced,
} from '../connectors/parts';
import { openInBrowser } from '../connectors/use-connectors';
import { SecretField, SheetConfirm, TestModeBanner } from '../vault/parts';
import { useProviderOauth, useProviders } from '../vault/use-vault';
import { OutcomeLine, type Outcome } from './ProvidersScreen';

const TEST_BODY =
  'hermate-test の設定を表示しています。API キーの保存と接続の解除は hermate-test にだけ書き込みます。ブラウザでのサインインとサインアウトは、本番モードになるまで使えません。';
const REFUSED = 'キーが受け付けられませんでした。確かめてもう一度お試しください';

function SheetRow({ icon, label, onPress, danger, disabled, hairline }: {
  icon: ConnectorIconName; label: string; onPress: () => void; danger?: boolean; disabled?: boolean; hairline?: boolean;
}) {
  const { theme } = useTheme();
  const color = danger ? theme.warn : theme.fg;
  return (
    <PressableRow accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={[{
        minHeight: 56, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: disabled ? 0.5 : 1,
      }, hairline ? { borderTopWidth: 1, borderTopColor: theme.line } : null]}>
      <Icon name={icon} size={21} strokeWidth={2} color={color} />
      <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 16, lineHeight: 22, color }}>{label}</Text>
    </PressableRow>
  );
}

export function ProviderDetailScreen({ navigation, route }: RootScreenProps<'ProviderDetail'>) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const providers = useProviders();
  const models = useModelOptions(undefined, settingsProfile());
  const refreshAll = () => Promise.all([providers.refresh(), models.refresh()]);
  const { data, connected } = providers;
  const slug = route.params.slug;
  const entry = data?.providers.find((p) => p.slug === slug) ?? null;
  const oauth = useProviderOauth(() => void providers.reload());
  const { cancel: cancelOauth } = oauth;
  const [swap, setSwap] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [codeNote, setCodeNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [copyNote, setCopyNote] = useState<Outcome>(null);
  const pendingAction = useRef<object | null>(null);
  // the destructive row asks before a disconnect / sign-out
  const [sure, setSure] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const turningOff = useRef(false);
  const mounted = useRef(true);
  const keyGeneration = useRef(0);
  const slugRef = useRef(slug);
  slugRef.current = slug;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const forget = useCallback(() => {
    keyGeneration.current++;
    setSaving(false);
    setDraft('');
    setCode('');
    setKeyError(null);
    setCodeNote(null);
    pendingAction.current = null;
    setCopyNote(null);
  }, []);

  // A blur or unmount (back, gesture, account change) leaves no OAuth session or typed secret behind.
  useFocusEffect(useCallback(() => () => {
    cancelOauth();
    forget();
    setSure(false);
  }, [cancelOauth, forget]));

  const writable = !HTTP_WRITES_GUARDED && !!data?.httpRead;
  const actions = entry ? providerActions(entry, writable) : null;
  const flow = entry && oauth.state.id === entry.slug ? oauth.state : null;
  const waiting = flow?.step === 'starting' || flow?.step === 'waiting';
  const pkce = flow?.start?.flow === 'pkce';
  const userCode = !pkce ? flow?.start?.userCode?.trim() : null;
  const clipboardCode = userCode && entry ? deviceCodeForClipboard(entry.slug, userCode) : '';
  const cli = entry && (providerCliCommand(entry)
    ?? (entry.kind === 'external' && !entry.connected ? entry.oauth?.cliCommand || 'hermes model' : null));
  const keyAction = cli && !entry?.keySet ? 'キーを設定する' : 'キーを入れ替える';

  // a finished browser sign-in shows its result on this page (useProviderOauth's onSettled reloads the list)
  const signedIn = oauth.state.step === 'done' && oauth.state.id === slug ? oauth.state.id : null;
  useEffect(() => {
    if (!signedIn) return;
    invalidateRateLimits(client);
    void invalidateModelOptions();
    setSwap(false);
    setCode('');
    setOutcome({ tone: 'done', text: 'サインインしました' });
  }, [signedIn, client]);

  useEffect(() => {
    if (!connected || !(actions?.disconnect || actions?.signOut)) setSure(false);
  }, [connected, actions?.disconnect, actions?.signOut]);

  const keyOk = draft.trim().length >= 8 && secretValueProblem(draft) === null;
  const draftProblem = draft.trim() ? secretValueProblem(draft) : null;
  const authorize = useStepUp(entry, draft, code, flow?.start, sure, writable, connected);

  // ---------------------------------------------------------------- key: check, then save (model.save_key)
  const saveKey = async () => {
    if (!entry || !actions?.saveKey || saving || !keyOk || !connected) return;
    const generation = keyGeneration.current;
    if (!await authorize('プロバイダーの API キーを確認・保存する') || generation !== keyGeneration.current) return;
    const { epoch, scope } = currentAccount();
    const value = draft;
    const active = () => {
      const now = currentAccount();
      return generation === keyGeneration.current && navigation.isFocused() && mounted.current
        && slugRef.current === slug && epoch === now.epoch && scope === now.scope;
    };
    setDraft('');
    setSaving(true);
    setKeyError(null);
    try {
      const check = await checkKey(client, entry.keyEnv, value);
      if (!active()) return;
      if (!check.ok) {
        setKeyError(REFUSED);
        return;
      }
      await saveProviderKey(client, entry.slug, value);
      if (!active()) return;
      invalidateRateLimits(client);
      void invalidateModelOptions();
      setSwap(false);
      void providers.reload();
      setOutcome({ tone: 'done', text: check.reachable ? '保存しました' : '保存しました（キーの確認はできませんでした）' });
    } catch (e) {
      if (active()) setKeyError(describeError(e, '保存できませんでした'));
    } finally {
      if (mounted.current && generation === keyGeneration.current) setSaving(false);
    }
  };

  // ---------------------------------------------------------------- disconnect / sign out (confirmed on the page)
  const turnOff = async (e: ProviderEntry, signOut: boolean) => {
    if (turningOff.current || !sure || !connected || !(signOut ? actions?.signOut : actions?.disconnect)) return;
    if (!await authorize('プロバイダーの接続を解除する')) return;
    const { epoch, scope } = currentAccount();
    const active = () => {
      const now = currentAccount();
      return mounted.current && slugRef.current === slug && epoch === now.epoch && scope === now.scope;
    };
    turningOff.current = true;
    setSure(false);
    setOutcome({ tone: 'busy', text: signOut ? 'サインアウトしています…' : '接続を解除しています…' });
    try {
      await (signOut ? signOutProvider(client, e.slug) : disconnectProvider(client, e.slug));
      if (active()) {
        invalidateRateLimits(client);
        void invalidateModelOptions();
        setSwap(false);
        setOutcome({
          tone: 'done',
          text: signOut ? `${spaced(e.name)}からサインアウトしました` : `${spaced(e.name)}の接続を解除しました`,
        });
      }
    } catch (err) {
      if (active()) {
        setOutcome({
          tone: 'error',
          text: describeError(err, signOut ? 'サインアウトできませんでした' : '接続を解除できませんでした'),
        });
      }
    } finally {
      turningOff.current = false;
      if (active()) void providers.reload();
    }
  };

  // ---------------------------------------------------------------- browser sign-in: a pasted code (PKCE), the device code
  const sendCode = async () => {
    const value = code;
    if (!value.trim() || sending) return;
    if (!await authorize('プロバイダーに認証コードを送信する')) return;
    setCode('');
    setSending(true);
    setCodeNote(null);
    try {
      await oauth.submitCode(value);
      if (mounted.current) setCodeNote({ ok: true, text: '受け付けました。サインインを確かめています…' });
    } catch (e) {
      if (mounted.current) setCodeNote({ ok: false, text: describeError(e, '送れませんでした') });
    } finally {
      if (mounted.current) setSending(false);
    }
  };
  const copyOrOpen = async (text: string | null, launch = false) => {
    if (pendingAction.current || !entry || (flow?.start && !flow.isWaiting())) return;
    const action = {};
    pendingAction.current = action;
    const active = () => pendingAction.current === action && mounted.current && (!flow?.start || flow.isWaiting());
    setCopyNote(null);
    let launched = false;
    try {
      if (text !== null) {
        const copied = await Clipboard.setStringAsync(text).catch(() => false);
        if (!active()) return;
        if (!copied) {
          setCopyNote({ tone: 'error', text: 'コピーできませんでした。もう一度試すか、手入力してください。' });
          return;
        }
        setCopyNote({ tone: 'done', text: 'コピーしました' });
      }
      if (launch && flow?.start && active()) {
        launched = true;
        await openInBrowser(flow.start.url).catch(() => {
          if (active()) setCopyNote({ tone: 'error', text: 'ブラウザを開けませんでした。もう一度お試しください。' });
        });
      }
    } finally {
      const release = () => { if (pendingAction.current === action) pendingAction.current = null; };
      // Android's Custom Tabs resolve on launch: hold the lock briefly so a tap during the transition does not open twice
      if (launched) setTimeout(release, 1500); else release();
    }
  };
  const copyFeedback = copyNote ? <OutcomeLine value={copyNote} onClose={() => setCopyNote(null)} /> : null;

  const startOauth = async () => {
    if (!entry || !actions?.signIn || !connected) return;
    if (await authorize('プロバイダーに接続する')) {
      forget();
      oauth.start(entry.slug);
    }
  };
  const leave = () => {
    cancelOauth();
    forget();
    navigation.goBack();
  };

  // ---------------------------------------------------------------- rows / panels
  const mode = !entry || !actions ? null
    : waiting ? 'oauth'
      : entry.connected && !swap ? 'info'
        : actions.saveKey ? 'key'
          : actions.signIn ? 'oauth' : 'note';

  const infoBody = (p: ProviderEntry, act: ProviderActions) => {
    const available = models.providers.find(row => row.slug === p.slug)?.models ?? [];
    const source = cli && p.oauth?.loggedIn ? p.oauth.sourceLabel || p.oauth.source || p.oauth.account : null;
    const id: [string, string, boolean] | null = p.keyPreview ? ['キー', p.keyPreview, true]
      : cli ? null
        : p.oauth?.account ? ['アカウント', p.oauth.account, false]
          : p.kind === 'api_key' ? ['キー', '—', false]
            : p.kind === 'oauth' ? ['アカウント', '—', false] : null;
    const state = p.kind === 'api_key' ? '設定済み' : p.kind === 'oauth' ? 'サインイン済み' : '接続済み';
    const swapKey = act.saveKey && p.connected;
    const off = act.signOut ? 'サインアウト' : '接続を解除';
    const details: { label: string; value: string; mono?: boolean }[] = [
      { label: '状態', value: state },
      { label: '接続方法', value: providerBadge(p) },
      ...(id ? [{ label: id[0], value: id[1], mono: id[2] }] : []),
      ...(source ? [{ label: '認証元', value: source }] : []),
      ...(available.length ? [] : [{ label: '使えるモデル', value: p.models == null ? '—' : `${p.models}件` }]),
    ];
    return (
      <>
        <View style={{ marginTop: 2 }}>
          {details.map((d, i) => (
            <View key={d.label} accessible accessibilityLabel={`${d.label}、${d.value}`}
              style={{ minHeight: 44, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
                borderTopWidth: i ? 1 : 0, borderTopColor: theme.line }}>
              <Text style={{ flexShrink: 0, ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg2 }}>{d.label}</Text>
              <Text numberOfLines={1} style={{ flexShrink: 1, textAlign: 'right', ...fontStyle('400', d.mono), fontSize: d.mono ? 13 : 15, lineHeight: 22, color: theme.fg, ...TABULAR_NUMS }}>{d.value}</Text>
            </View>
          ))}
        </View>
        {available.length ? (
          <>
            <PageSection title={`モデル ${available.length}件`} />
            {available.map(model => (
              <Text key={model} selectable style={{ paddingVertical: 12, ...fontStyle('400'), fontSize: 15,
                lineHeight: 22, color: theme.fg }}>{model}</Text>
            ))}
          </>
        ) : null}
        {models.error && connected ? <Notice tone="error" text="モデルの一覧を取得できませんでした。" /> : null}
        <View style={{ marginTop: 24, borderTopWidth: 1, borderTopColor: theme.line }}>
          <SheetConfirm sure={sure && connected && (act.signOut || act.disconnect)} label={off} icon="unplug" onCancel={() => setSure(false)} onConfirm={() => void turnOff(p, act.signOut)}
            body={cli ? `${spaced(p.name)}のモデルを選べなくなります。API キーのほか、接続中のプロファイルでサーバーに保存したこのプロバイダーの認証情報（OAuth など）も削除される場合があります。`
              : `${spaced(p.name)}のモデルを選べなくなります。\nもう一度つなぐには、\nキーやサインインが必要です。`}>
            {swapKey ? (
              <SheetRow icon="key-round" label={keyAction} disabled={!connected}
                onPress={() => { forget(); setSwap(true); }} />
            ) : null}
            <SheetRow hairline={!!swapKey} icon="refresh-cw" label={providers.refreshing ? '更新しています…' : 'モデルの一覧を更新'}
              disabled={!connected || providers.refreshing} onPress={() => void refreshAll()} />
            {act.disconnect || act.signOut ? (
              <SheetRow hairline danger icon="unplug" label={off} disabled={!connected || turningOff.current} onPress={() => setSure(true)} />
            ) : null}
          </SheetConfirm>
        </View>
        {act.note ? <Note icon="info" style={{ marginTop: 12 }}>{act.note}</Note> : null}
      </>
    );
  };

  const keyForm = (p: ProviderEntry) => (
    <View style={{ marginTop: 8 }}>
      <SecretField flat mono label={swap ? `${spaced(p.name)}の新しいキー` : 'API キー'} value={draft} onChangeText={setDraft}
        placeholder="キーを貼り付け" error={!!keyError} onSubmitEditing={() => void saveKey()} />
      {draftProblem ? <Note style={{ marginTop: 8 }}>{draftProblem}</Note> : null}
      <Note icon="lock" style={{ marginTop: 8 }}>{'保存するとサーバーに書き込まれます。\n保存したあとは、このアプリにも表示されません。'}</Note>
      {keyError ? <Notice tone="error" text={keyError} style={{ marginTop: 10 }} /> : null}
    </View>
  );

  const cliPanel = (p: ProviderEntry, command: string) => (
    <View style={{ marginTop: 16, borderTopWidth: 1, borderTopColor: theme.line, gap: 8 }}>
      <PageSection title="サーバー側の CLI で認証を設定する" />
      <Note>{`${spaced(p.name)}の利用規約に配慮し、アプリから直接サインインする代わりに、接続先サーバーの Hermes CLI で認証を管理します。公式の利用規約をご確認ください。`}</Note>
      <Text selectable style={{ padding: 12, borderRadius: 12, backgroundColor: theme.fill2, ...fontStyle('400', true), fontSize: 14, lineHeight: 22, color: theme.fg }}>
        {command}
      </Text>
      {copyFeedback}
      <Note>{`${command === 'hermes model' ? '' : 'hermes model でも設定できます。'}設定後は「更新する」で接続状態を確認してください。`}</Note>
      {providers.error ? <Notice tone="error" text={providers.error} /> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {actions?.saveKey ? (
          <MainButton label="コピー" accessibilityLabel="コマンドをコピー" icon="copy" tone="secondary" height={48}
            onPress={() => void copyOrOpen(command)} style={{ flex: 1 }} />
        ) : null}
        <MainButton label="更新する" icon="refresh-cw" tone="secondary" height={48} disabled={!connected || saving} busy={providers.refreshing}
          onPress={() => void refreshAll()} style={{ flex: 1 }} />
      </View>
    </View>
  );

  const oauthPanel = (p: ProviderEntry) => (
    waiting ? (
      <View style={{ marginTop: 8, gap: 12 }}>
        <View style={{ paddingHorizontal: 4 }}><Waiting label="サインインを待っています…" /></View>
        {userCode ? (
          <>
            <View style={{ padding: 12, borderRadius: 16, backgroundColor: theme.fill2, gap: 2 }}>
              <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>ブラウザでこのコードを入れます</Text>
              <Text selectable accessibilityLabel={`コード ${userCode.split('').join(' ')}`}
                style={{ ...fontStyle('500', true), fontSize: 24, lineHeight: 32, letterSpacing: 2, color: theme.fg }}>
                {userCode}
              </Text>
            </View>
            <Note>貼り付けで1文字しか入らない場合は、上のコードを1文字ずつ入力してください。戻ってもコードは表示されたままです。</Note>
            <MainButton label="コードをコピーしてブラウザを開く" onPress={() => void copyOrOpen(clipboardCode, true)} style={{ paddingHorizontal: 8 }} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <MainButton label="コピー" tone="secondary" height={48} onPress={() => void copyOrOpen(clipboardCode)} style={{ flex: 1 }} />
              {userCode.includes('-') && userCode !== clipboardCode ? (
                <MainButton label="ハイフン付きでコピー" tone="secondary" height={48} onPress={() => void copyOrOpen(userCode)} />
              ) : null}
            </View>
          </>
        ) : null}
        {pkce ? (
          <>
            <SecretField flat mono label="ブラウザに表示されたアドレスかコードを貼り付け" value={code} onChangeText={setCode}
              onSubmitEditing={() => void sendCode()} />
            {codeNote ? (codeNote.ok ? <Note icon="check">{codeNote.text}</Note> : <Notice tone="error" text={codeNote.text} />) : null}
          </>
        ) : null}
        {copyFeedback}
        {flow?.start ? (
          <MainButton label="ブラウザを開く" icon="external-link" tone="secondary" height={48} onPress={() => void copyOrOpen(null, true)} />
        ) : null}
        {pkce ? (
          <MainButton label="送る" icon="send" height={48} busy={sending} disabled={!code.trim()} onPress={() => void sendCode()} />
        ) : null}
      </View>
    ) : (
      <>
        <Text style={{ marginTop: 6, paddingHorizontal: 4, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          {`ブラウザを開いて ${spaced(p.name)}に\nサインインします。\n終わるとこの画面に戻ります。`}
        </Text>
        {flow?.step === 'failed' && flow.error ? <Notice tone="error" text={flow.error} style={{ marginTop: 10 }} /> : null}
      </>
    )
  );

  let body: React.ReactNode = null;
  if (!data) {
    if (connected && !providers.error) body = <Loading />;
  } else if (!entry || !actions || !mode) {
    body = <Blank title="プロバイダーが見つかりません">一覧に戻って選び直してください。</Blank>;
  } else if (mode === 'info') body = infoBody(entry, actions);
  else if (mode === 'key') body = keyForm(entry);
  else if (mode === 'oauth') body = oauthPanel(entry);
  else body = actions.note ? <Note icon="info" style={{ marginTop: 6 }}>{actions.note}</Note> : null;

  let act: PageAction | null = null;
  let alt: PageAction | null = null;
  if (entry && actions) {
    if (waiting) {
      act = { label: 'ブラウザで待っています…', onPress: () => {}, disabled: true };
      alt = { label: 'キャンセル', onPress: () => { forget(); cancelOauth(); } };
    } else if (mode === 'key') {
      act = {
        label: saving ? '確認しています…' : '保存して確認', onPress: () => void saveKey(),
        disabled: !keyOk || !connected || saving, busy: saving,
      };
      if (swap) alt = { label: 'キャンセル', disabled: saving, onPress: () => { forget(); setSwap(false); } };
    } else if (mode === 'oauth') {
      act = {
        label: 'ブラウザでサインイン', icon: <Icon name="external-link" size={19} strokeWidth={2.2} color={theme.invfg} />,
        onPress: () => void startOauth(), disabled: !connected || !actions.signIn,
      };
    } else if (mode === 'note' && cli && !actions.saveKey) {
      act = {
        label: 'コマンドをコピー', icon: <Icon name="copy" size={19} strokeWidth={2.2} color={theme.invfg} />,
        onPress: () => void copyOrOpen(cli), disabled: !connected,
      };
    }
  }

  const refresh = (
    <RefreshControl refreshing={providers.refreshing} onRefresh={() => void refreshAll()}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const error = connected ? providers.error : null;

  return (
    <MockPage title={entry?.name ?? 'AI プロバイダー'} onBack={leave} act={act} alt={alt} refreshControl={refresh}>
      <View style={{ gap: 8, marginBottom: 12 }}>
        {TEST_PROFILE_ONLY ? <TestModeBanner title="テストモード: hermate-test">{TEST_BODY}</TestModeBanner> : null}
        {!connected ? <Notice tone="offline" text={data ? 'サーバーにつながっていません。前回の内容を表示しています。' : 'サーバーにつながっていません。つながると表示します。'} /> : null}
        {error ? <Notice tone="error" text={error} action="再試行" onAction={() => void providers.reload()} /> : null}
        {data && !data.httpRead ? <Notice tone="info" text="この接続では、サインインの状態と保存したキーの表示を読み込めませんでした。" /> : null}
        <OutcomeLine value={outcome} onClose={() => setOutcome(null)} />
      </View>

      {body}
      {entry && cli && !sure && !waiting && !swap ? cliPanel(entry, cli) : null}
    </MockPage>
  );
}
