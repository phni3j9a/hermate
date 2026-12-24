// D-Providers: the AI providers the gateway can use (model.options with the unconfigured ones, ~50), connected first,
// with a search; each row shows the brand's mark. A row opens a sheet: what is connected (key preview / account,
// models) with swap / refresh / disconnect / sign-out (confirmed inside the sheet), a key to paste (checked, then
// saved by model.save_key), or the browser sign-in. Under TEST_PROFILE_ONLY the key writes go to the test profile only
// and the HTTP writes (sign-in / sign-out) are held back with a note. Typed keys and pasted codes live only in this
// screen's state and are cleared on submit and close. Following design/mock PAGES.providers and PAGES.provider.
import * as Clipboard from 'expo-clipboard';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BrandTile, HeaderBack, PressableRow, ScreenHeader, useHeaderPad, useKeyboardHeight,
} from '../../components';
import { matchesQuery } from '../../hermes/connectors/connectors-format';
import { useHermesClient } from '../../hermes/client-context';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import {
  checkKey, deviceCodeForClipboard, disconnectProvider, HTTP_WRITES_GUARDED, providerActions, providerBadge,
  providerCliCommand, providerSub, saveProviderKey, secretValueProblem, signOutProvider, type ProviderActions,
  type ProviderEntry,
} from '../../hermes/vault/providers-api';
import { describeError } from '../../hermes/vault/secrets';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { currentAccount } from '../../storage/account-data';
import { invalidateRateLimits } from '../rate-limits/useRateLimits';
import { useStepUp } from '../lock/use-step-up';
import { Icon, type ConnectorIconName } from '../connectors/icons';
import {
  Blank, Loading, MainButton, Note, Notice, PageHead, PageSection, PageSlab, SearchField, Section, TwoLine, Waiting, spaced,
} from '../connectors/parts';
import { openInBrowser } from '../connectors/use-connectors';
import { KeyboardSheet, SecretField, SheetConfirm, TestModeBanner } from '../vault/parts';
import { useProviderOauth, useProviders } from '../vault/use-vault';

const TEST_BODY =
  'hermate-test の設定を表示しています。API キーの保存と接続の解除は hermate-test にだけ書き込みます。ブラウザでのサインインとサインアウトは、本番モードになるまで使えません。';
const REFUSED = 'キーが受け付けられませんでした。確かめてもう一度お試しください';

/** The result line of a write on the page: working (spinner), done (check) or failed (red, dismissable). */
export type Outcome = { tone: 'busy' | 'done' | 'error'; text: string } | null;

export function OutcomeLine({ value, onClose }: { value: Outcome; onClose: () => void }) {
  if (!value) return null;
  return (
    <View accessibilityLiveRegion="polite" style={{ minHeight: 28, justifyContent: 'center' }}>
      {value.tone === 'busy' ? <View style={{ paddingHorizontal: 4 }}><Waiting label={value.text} /></View>
        : value.tone === 'error' ? <Notice tone="error" text={value.text} action="閉じる" onAction={onClose} />
          : <Note icon="check">{value.text}</Note>}
    </View>
  );
}

function SheetRow({ icon, label, onPress, danger, disabled }: {
  icon: ConnectorIconName; label: string; onPress: () => void; danger?: boolean; disabled?: boolean;
}) {
  const { theme } = useTheme();
  const color = danger ? theme.warn : theme.fg;
  return (
    <PressableRow accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={{ minHeight: 56, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: disabled ? 0.5 : 1 }}>
      <Icon name={icon} size={21} strokeWidth={2} color={color} />
      <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 16, lineHeight: 22, color }}>{label}</Text>
    </PressableRow>
  );
}

export function ProvidersScreen({ navigation }: RootScreenProps<'Providers'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(60);
  const { height } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  const client = useHermesClient();
  const providers = useProviders();
  const { data, connected } = providers;
  const oauth = useProviderOauth(() => void providers.reload());
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [swap, setSwap] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [codeNote, setCodeNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [copyNote, setCopyNote] = useState<Outcome>(null);
  const pendingAction = useRef<object | null>(null);
  // the sheet asks before a disconnect / sign-out
  const [sure, setSure] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  // bumped on every open / close: a save that settles later leaves a newer sheet alone
  const sheetGen = useRef(0);

  const groups = useMemo(() => {
    const shown = (data?.providers ?? []).filter((p) => matchesQuery(q, p.name, p.slug));
    return [
      { title: '接続済み', rows: shown.filter((p) => p.connected) },
      { title: '追加できる', rows: shown.filter((p) => !p.connected) },
    ].filter((g) => g.rows.length);
  }, [data, q]);

  const entry = data?.providers.find((p) => p.slug === sel) ?? null;
  const writable = !HTTP_WRITES_GUARDED && !!data?.httpRead;
  const actions = entry ? providerActions(entry, writable) : null;
  const flow = entry && oauth.state.id === entry.slug ? oauth.state : null;
  const waiting = flow?.step === 'starting' || flow?.step === 'waiting';
  const pkce = flow?.start?.flow === 'pkce';
  const userCode = !pkce ? flow?.start?.userCode?.trim() : null;
  const clipboardCode = userCode && entry ? deviceCodeForClipboard(entry.slug, userCode) : '';
  const cli = entry && providerCliCommand(entry);
  const keyAction = cli && !entry?.keySet ? 'キーを設定する' : 'キーを入れ替える';

  // a finished browser sign-in closes its sheet (useProviderOauth's onSettled reloads the list)
  const signedIn = oauth.state.step === 'done' ? oauth.state.id : null;
  useEffect(() => {
    if (!signedIn) return;
    invalidateRateLimits(client);
    setOpen(false);
    setCode('');
    setOutcome({ tone: 'done', text: 'サインインしました' });
  }, [signedIn, client]);

  const forget = () => {
    setDraft('');
    setCode('');
    setKeyError(null);
    setCodeNote(null);
    pendingAction.current = null;
    setCopyNote(null);
  };
  const openSheet = (e: ProviderEntry) => {
    sheetGen.current++;
    forget();
    setSwap(false);
    setSure(false);
    setOutcome(null);
    setSel(e.slug);
    setOpen(true);
  };
  const closeSheet = () => {
    sheetGen.current++;
    forget();
    setOpen(false);
    if (oauth.state.step === 'starting' || oauth.state.step === 'waiting') oauth.cancel();
  };

  // ---------------------------------------------------------------- key: check, then save (model.save_key)
  const keyOk = draft.trim().length >= 8 && secretValueProblem(draft) === null;
  const authorize = useStepUp(open, entry, sure, draft, code, flow?.start, connected);
  const saveKey = async () => {
    if (!entry || saving || !keyOk || !connected) return;
    if (!await authorize('プロバイダーの API キーを確認・保存する')) return;
    const { epoch } = currentAccount();
    const value = draft;
    const gen = sheetGen.current;
    // a failure goes to the sheet it came from, or to the page once that sheet is gone
    const fail = (text: string) => (gen === sheetGen.current ? setKeyError(text) : setOutcome({ tone: 'error', text }));
    setDraft('');
    setSaving(true);
    setKeyError(null);
    try {
      const check = await checkKey(client, entry.keyEnv, value);
      if (!check.ok) {
        fail(REFUSED);
        return;
      }
      if (epoch !== currentAccount().epoch || gen !== sheetGen.current) return;
      await saveProviderKey(client, entry.slug, value);
      invalidateRateLimits(client);
      if (gen === sheetGen.current) closeSheet();
      void providers.reload();
      setOutcome({ tone: 'done', text: check.reachable ? '保存しました' : '保存しました（キーの確認はできませんでした）' });
    } catch (e) {
      fail(describeError(e, '保存できませんでした'));
    } finally {
      setSaving(false);
    }
  };

  // ---------------------------------------------------------------- disconnect / sign out (confirmed in the sheet)
  const turnOff = async (e: ProviderEntry, signOut: boolean) => {
    if (!open) return; // a second press while the sheet fades out
    if (!await authorize('プロバイダーの接続を解除する')) return;
    closeSheet();
    setOutcome({ tone: 'busy', text: signOut ? 'サインアウトしています…' : '接続を解除しています…' });
    try {
      await (signOut ? signOutProvider(client, e.slug) : disconnectProvider(client, e.slug));
      invalidateRateLimits(client);
      setOutcome({ tone: 'done', text: signOut ? `${spaced(e.name)}からサインアウトしました` : `${spaced(e.name)}の接続を解除しました` });
    } catch (err) {
      setOutcome({ tone: 'error', text: describeError(err, signOut ? 'サインアウトできませんでした' : '接続を解除できませんでした') });
    }
    void providers.reload();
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
      setCodeNote({ ok: true, text: '受け付けました。サインインを確かめています…' });
    } catch (e) {
      setCodeNote({ ok: false, text: describeError(e, '送れませんでした') });
    } finally {
      setSending(false);
    }
  };
  const copyOrOpen = async (text: string | null, launch = false) => {
    if (pendingAction.current || !open || (flow?.start && !flow.isWaiting())) return;
    const action = {};
    pendingAction.current = action;
    const active = () => pendingAction.current === action && (!flow?.start || flow.isWaiting());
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

  // ---------------------------------------------------------------- rows
  const rowBase = { minHeight: 64, paddingVertical: 8, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
  const row = (e: ProviderEntry, i: number) => {
    const sub = [providerSub(e), e.models != null ? `モデル ${e.models}件` : null,
      e.current ? '使用中' : null].filter(Boolean).join('・');
    return (
      <PressableRow key={e.slug} onPress={() => openSheet(e)} accessibilityLabel={`${e.name}、${e.connected ? '接続済み' : '未接続'}、${sub}`}
        style={[rowBase, i ? { borderTopWidth: 1, borderTopColor: theme.line } : null]}>
        <BrandTile slug={e.slug} name={e.name} />
        <TwoLine title={e.name}>{sub}</TwoLine>
        <Icon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
      </PressableRow>
    );
  };

  // ---------------------------------------------------------------- sheet
  const mode = !entry || !actions ? null
    : waiting ? 'oauth'
      : entry.connected && !swap ? 'info'
        : actions.saveKey ? 'key'
          : actions.signIn ? 'oauth' : 'note';
  const title = entry?.name ?? '';

  const infoBody = (p: ProviderEntry, act: ProviderActions) => {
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
      { label: '使えるモデル', value: p.models == null ? '—' : `${p.models}件` },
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
        <SheetConfirm sure={sure} label={off} icon="unplug" onCancel={() => setSure(false)} onConfirm={() => void turnOff(p, act.signOut)}
          body={cli ? `${spaced(p.name)}のモデルを選べなくなります。API キーのほか、接続中のプロファイルでサーバーに保存したこのプロバイダーの認証情報（OAuth など）も削除される場合があります。`
            : `${spaced(p.name)}のモデルを選べなくなります。\nもう一度つなぐには、\nキーやサインインが必要です。`}>
          <View style={{ marginTop: 12, borderTopWidth: 1, borderTopColor: theme.line }}>
            {swapKey ? (
              <SheetRow icon="key-round" label={keyAction} disabled={!connected}
                onPress={() => { forget(); setSwap(true); }} />
            ) : null}
            <SheetRow icon="refresh-cw" label={providers.refreshing ? '更新しています…' : 'モデルの一覧を更新'} disabled={!connected || providers.refreshing}
              onPress={() => void providers.refresh()} />
            {act.disconnect || act.signOut ? (
              <SheetRow danger icon="unplug" label={off} disabled={!connected} onPress={() => setSure(true)} />
            ) : null}
          </View>
        </SheetConfirm>
        {act.note ? <Note icon="info" style={{ marginTop: 12 }}>{act.note}</Note> : null}
      </>
    );
  };

  const keyForm = (p: ProviderEntry) => (
    <View style={{ marginTop: 8 }}>
      <SecretField flat mono label={swap ? `${spaced(p.name)}の新しいキー` : 'API キー'} value={draft} onChangeText={setDraft}
        placeholder="キーを貼り付け" error={!!keyError} onSubmitEditing={() => void saveKey()} />
      {draft.trim() && secretValueProblem(draft) ? <Note style={{ marginTop: 8 }}>{secretValueProblem(draft) ?? ''}</Note> : null}
      <Note icon="lock" style={{ marginTop: 8 }}>{'保存するとサーバーに書き込まれます。\n保存したあとは、このアプリにも表示されません。'}</Note>
      {keyError ? <Notice tone="error" text={keyError} style={{ marginTop: 10 }} /> : null}
      <MainButton label={saving ? '確認しています…' : '保存して確認'} busy={saving} disabled={!keyOk || !connected}
        onPress={() => void saveKey()} style={{ marginTop: 14 }} />
    </View>
  );

  const cliPanel = (p: ProviderEntry, command: string) => (
    <View style={{ marginTop: 16, borderTopWidth: 1, borderTopColor: theme.line, gap: 8 }}>
      <Section inset={4} title="サーバー側の CLI で認証を設定する" />
      <Note>{`${spaced(p.name)}の利用規約に配慮し、アプリから直接サインインする代わりに、接続先サーバーの Hermes CLI で認証を管理します。公式の利用規約をご確認ください。`}</Note>
      <Text selectable style={{ padding: 12, borderRadius: 12, backgroundColor: theme.fill2, ...fontStyle('400', true), fontSize: 14, lineHeight: 22, color: theme.fg }}>
        {command}
      </Text>
      {copyFeedback}
      <Note>{`${command === 'hermes model' ? '' : 'hermes model でも設定できます。'}設定後は「更新する」で接続状態を確認してください。`}</Note>
      {providers.error ? <Notice tone="error" text={providers.error} /> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <MainButton label="コピー" accessibilityLabel="コマンドをコピー" icon="copy" tone="secondary" height={48}
          onPress={() => void copyOrOpen(command)} style={{ flex: 1 }} />
        <MainButton label="更新する" icon="refresh-cw" tone="secondary" height={48} disabled={!connected || saving} busy={providers.refreshing}
          onPress={() => void providers.refresh()} style={{ flex: 1 }} />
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
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <MainButton label="キャンセル" tone="secondary" height={48} onPress={() => { forget(); oauth.cancel(); }} style={{ flex: 1 }} />
          {pkce ? (
            <MainButton label="送る" icon="send" height={48} busy={sending} disabled={!code.trim()} onPress={() => void sendCode()} style={{ flex: 1 }} />
          ) : null}
        </View>
      </View>
    ) : (
      <>
        <Text style={{ marginTop: 6, paddingHorizontal: 4, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          {`ブラウザを開いて ${spaced(p.name)}に\nサインインします。\n終わるとこの画面に戻ります。`}
        </Text>
        {flow?.step === 'failed' && flow.error ? <Notice tone="error" text={flow.error} style={{ marginTop: 10 }} /> : null}
        <MainButton label="ブラウザでサインイン" icon="external-link" disabled={!connected} onPress={async () => { if (await authorize('プロバイダーに接続する')) { forget(); oauth.start(p.slug); } }}
          style={{ marginTop: 14 }} />
      </>
    )
  );

  // ---------------------------------------------------------------- page
  const refresh = (
    <RefreshControl refreshing={providers.refreshing} onRefresh={() => void providers.refresh()} progressViewOffset={top}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const error = connected ? providers.error : null;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView refreshControl={refresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
        <PageHead title="AI プロバイダー" subtitle="モデルの提供元" />
        <PageSlab style={{ paddingBottom: 28 + insets.bottom }}>
          <View style={{ gap: 8, marginBottom: 12 }}>
            {TEST_PROFILE_ONLY ? <TestModeBanner title="テストモード: hermate-test">{TEST_BODY}</TestModeBanner> : null}
            {!connected ? <Notice tone="offline" text={data ? 'サーバーにつながっていません。前回の内容を表示しています。' : 'サーバーにつながっていません。つながると表示します。'} /> : null}
            {error ? <Notice tone="error" text={error} action="再試行" onAction={() => void providers.reload()} /> : null}
            {data && !data.httpRead ? <Notice tone="info" text="この接続では、サインインの状態と保存したキーの表示を読み込めませんでした。" /> : null}
            <OutcomeLine value={outcome} onClose={() => setOutcome(null)} />
          </View>
          {data ? <SearchField flat height={50} value={q} onChangeText={setQ} placeholder="プロバイダーを検索" /> : null}

          {!data ? (connected && !error ? <Loading /> : null) : null}
          {groups.map((g) => (
            <React.Fragment key={g.title}>
              <PageSection title={g.title} />
              {g.rows.map((e, i) => row(e, i))}
            </React.Fragment>
          ))}
          {data && !groups.length ? (
            <Blank title="見つかりませんでした">
              {q.trim() ? `「${q.trim()}」に一致するプロバイダーはありません。` : 'プロバイダーが見つかりませんでした。'}
            </Blank>
          ) : null}

          <Note icon="lock" style={{ marginTop: 16 }}>
            {'ここでつないだプロバイダーのモデルを、\nチャットと Agent で選べます。\nキーはサーバーに保存され、端末には残りません。'}
          </Note>
        </PageSlab>
      </ScrollView>

      <ScreenHeader left={<HeaderBack onPress={() => navigation.goBack()} />} />

      <KeyboardSheet visible={open} onClose={closeSheet} title={title}
        icon={entry ? <BrandTile slug={entry.slug} name={entry.name} size={32} onCard /> : null}>
        {/* Leave room for the sheet header and handle above the keyboard. */}
        <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, maxHeight: Math.max(96, height - insets.top - (keyboard || insets.bottom) - 108) }}>
          {!entry || !actions ? null
            : mode === 'info' ? infoBody(entry, actions)
              : mode === 'key' ? keyForm(entry)
                : mode === 'oauth' ? oauthPanel(entry)
                  : actions.note ? <Note icon="info" style={{ marginTop: 6 }}>{actions.note}</Note> : null}
          {entry && cli && !sure && !waiting && !swap ? cliPanel(entry, cli) : null}
        </ScrollView>
      </KeyboardSheet>
    </View>
  );
}
