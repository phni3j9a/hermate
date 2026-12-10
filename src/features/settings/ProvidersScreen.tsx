// D-Providers: the AI providers the gateway can use (model.options with the unconfigured ones, ~50), connected first,
// with a search. A row opens a sheet: what is connected (key preview / account, models) with swap / disconnect /
// sign-out, a key to paste (checked, then saved by model.save_key), or the browser sign-in. Under TEST_PROFILE_ONLY the
// key writes go to the test profile only and the HTTP writes (sign-in / sign-out) are held back with a note.
// Typed keys and pasted codes live only in this screen's state and are cleared on submit and close.
import * as Clipboard from 'expo-clipboard';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ConfirmDialog, HeaderBack, KeyValue, PressableRow, ScreenHeader, SecondaryButton, StatusDot, Tap, useHeaderPad,
} from '../../components';
import { matchesQuery } from '../../hermes/connectors/connectors-format';
import { useHermesClient } from '../../hermes/client-context';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import {
  checkKey, disconnectProvider, HTTP_WRITES_GUARDED, providerActions, providerSub, saveProviderKey, secretValueProblem,
  signOutProvider, type ProviderActions, type ProviderEntry,
} from '../../hermes/vault/providers-api';
import { describeError } from '../../hermes/vault/secrets';
import type { RootScreenProps } from '../../navigation/types';
import { useTheme } from '../../theme';
import { Icon, type ConnectorIconName } from '../connectors/icons';
import {
  LetterTile, Loading, MainButton, MONO, Note, Notice, SearchField, Section, spaced, StatusLine, TwoLine, Waiting,
} from '../connectors/parts';
import { openInBrowser } from '../connectors/use-connectors';
import { KeyboardSheet, SecretField, TestModeBanner } from '../vault/parts';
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

/** The sheet's destructive pill (danger: red_t, red mark, fg words); DangerButton only takes AppIcon names. */
export function DangerPill({ label, icon, onPress, disabled }: { label: string; icon: ConnectorIconName; onPress: () => void; disabled?: boolean }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={{ flex: 1, height: 48, borderRadius: 24, backgroundColor: theme.red_t, opacity: disabled ? 0.6 : 1,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
      <Icon name={icon} size={17} strokeWidth={2.2} color={theme.red} />
      <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: '600', color: theme.fg }}>{label}</Text>
    </Tap>
  );
}

export function ProvidersScreen({ navigation }: RootScreenProps<'Providers'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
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
  const [copied, setCopied] = useState(false);
  // the dialog keeps its last target while it fades out
  const [ask, setAsk] = useState<{ entry: ProviderEntry; signOut: boolean } | null>(null);
  const [asking, setAsking] = useState(false);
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
  const userCode = flow?.start?.userCode ?? null;
  const pkce = flow?.start?.flow === 'pkce';

  // a finished browser sign-in closes its sheet (useProviderOauth's onSettled reloads the list)
  const signedIn = oauth.state.step === 'done' ? oauth.state.id : null;
  useEffect(() => {
    if (!signedIn) return;
    setOpen(false);
    setCode('');
    setOutcome({ tone: 'done', text: 'サインインしました' });
  }, [signedIn]);

  const forget = () => {
    setDraft('');
    setCode('');
    setKeyError(null);
    setCodeNote(null);
    setCopied(false);
  };
  const openSheet = (e: ProviderEntry) => {
    sheetGen.current++;
    forget();
    setSwap(false);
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
  const saveKey = async () => {
    if (!entry || saving || !keyOk || !connected) return;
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
      await saveProviderKey(client, entry.slug, value);
      if (gen === sheetGen.current) closeSheet();
      void providers.reload();
      setOutcome({ tone: 'done', text: check.reachable ? '保存しました' : '保存しました（キーの確認はできませんでした）' });
    } catch (e) {
      fail(describeError(e, '保存できませんでした'));
    } finally {
      setSaving(false);
    }
  };

  // ---------------------------------------------------------------- disconnect / sign out (after the dialog)
  const askOff = (signOut: boolean) => {
    if (!entry) return;
    closeSheet();
    setAsk({ entry, signOut });
    setAsking(true);
  };
  const turnOff = async () => {
    if (!ask || !asking) return;
    const { entry: e, signOut } = ask;
    setAsking(false);
    setOutcome({ tone: 'busy', text: signOut ? 'サインアウトしています…' : '接続を解除しています…' });
    try {
      await (signOut ? signOutProvider(client, e.slug) : disconnectProvider(client, e.slug));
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
  const copyCode = () => {
    if (userCode) Clipboard.setStringAsync(userCode).then(() => setCopied(true), () => {});
  };

  // ---------------------------------------------------------------- rows
  const row = (e: ProviderEntry) => {
    const sub = providerSub(e) + (e.current ? ' · 使用中' : '');
    return (
      <PressableRow key={e.slug} onPress={() => openSheet(e)} accessibilityLabel={`${e.name}、${e.connected ? '接続済み' : '未接続'}、${sub}`}
        style={{ height: 68, paddingLeft: 16, paddingRight: e.connected ? 16 : 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <LetterTile name={e.name} />
        <TwoLine title={e.name}>{e.connected ? <StatusLine badge={{ tone: 'ok', label: sub, attention: false }} /> : sub}</TwoLine>
        {e.connected ? (
          <Icon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
        ) : (
          // visual only: the whole row is the button
          <View style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: theme.fill, justifyContent: 'center' }}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: theme.fg }}>つなぐ</Text>
          </View>
        )}
      </PressableRow>
    );
  };

  // ---------------------------------------------------------------- sheet
  const mode = !entry || !actions ? null
    : entry.connected && !swap ? 'info'
      : actions.saveKey ? 'key'
        : actions.signIn ? 'oauth' : 'note';
  const title = !entry ? '' : mode === 'info' ? entry.name : swap ? 'キーを入れ替える' : `${spaced(entry.name)}をつなぐ`;

  const infoBody = (p: ProviderEntry, act: ProviderActions) => {
    const id: [string, string, boolean] | null = p.keyPreview ? ['キー', p.keyPreview, true]
      : p.oauth?.account ? ['アカウント', p.oauth.account, false]
        : p.kind === 'api_key' ? ['キー', '—', false]
          : p.kind === 'oauth' ? ['アカウント', '—', false] : null;
    const state = p.kind === 'api_key' ? '設定済み' : p.kind === 'oauth' ? 'サインイン済み' : '接続済み';
    const swapKey = act.saveKey && p.connected;
    return (
      <>
        <View style={{ marginTop: 6, paddingHorizontal: 4 }}>
          <KeyValue label="状態" first>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <StatusDot tone="ok" />
              <Text style={{ fontSize: 15, lineHeight: 22, color: theme.fg }}>{state}</Text>
            </View>
          </KeyValue>
          {id ? (
            <KeyValue label={id[0]}>
              <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: id[2] ? 13 : 15, lineHeight: 22, fontFamily: id[2] ? MONO : undefined, color: theme.fg }}>{id[1]}</Text>
            </KeyValue>
          ) : null}
          <KeyValue label="使えるモデル">
            <Text style={{ fontSize: 15, lineHeight: 22, color: theme.fg }}>{p.models == null ? '—' : String(p.models)}</Text>
          </KeyValue>
        </View>
        {swapKey || act.disconnect || act.signOut ? (
          <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
            {swapKey ? (
              <SecondaryButton label="キーを入れ替える" icon="refresh-cw" disabled={!connected}
                onPress={() => { forget(); setSwap(true); }} />
            ) : null}
            {act.disconnect ? <DangerPill label="接続を解除" icon="unplug" disabled={!connected} onPress={() => askOff(false)} /> : null}
            {act.signOut ? <DangerPill label="サインアウト" icon="unplug" disabled={!connected} onPress={() => askOff(true)} /> : null}
          </View>
        ) : null}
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

  const oauthPanel = (p: ProviderEntry) => (
    waiting ? (
      <View style={{ marginTop: 8, gap: 12 }}>
        <View style={{ paddingHorizontal: 4 }}><Waiting label="ブラウザで待っています…" /></View>
        {userCode ? (
          <View style={{ paddingVertical: 12, paddingLeft: 16, paddingRight: 4, borderRadius: 16, backgroundColor: theme.fill2,
            flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontSize: 13, lineHeight: 20, color: theme.fg2 }}>ブラウザでこのコードを入れます</Text>
              <Text selectable accessibilityLabel={`コード ${userCode.split('').join(' ')}`}
                style={{ fontSize: 24, fontWeight: '600', lineHeight: 32, letterSpacing: 2, fontFamily: MONO, color: theme.fg }}>
                {userCode}
              </Text>
            </View>
            <Tap accessibilityLabel={copied ? 'コードをコピーしました' : 'コードをコピー'} onPress={copyCode}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={copied ? 'check' : 'copy'} size={20} strokeWidth={2} color={copied ? theme.green : theme.fg2} />
            </Tap>
          </View>
        ) : null}
        {pkce ? (
          <>
            <SecretField flat mono label="ブラウザに表示されたアドレスかコードを貼り付け" value={code} onChangeText={setCode}
              onSubmitEditing={() => void sendCode()} />
            {codeNote ? (codeNote.ok ? <Note icon="check">{codeNote.text}</Note> : <Notice tone="error" text={codeNote.text} />) : null}
          </>
        ) : null}
        {flow?.start ? (
          // the page can be opened again (e.g. after closing it to note the code)
          <MainButton label="ブラウザを開く" icon="external-link" tone="secondary" height={48}
            onPress={() => { if (flow.start) void openInBrowser(flow.start.url).catch(() => {}); }} />
        ) : null}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <MainButton label="やめる" tone="secondary" height={48} onPress={() => { forget(); oauth.cancel(); }} style={{ flex: 1 }} />
          {pkce ? (
            <MainButton label="送る" icon="send" height={48} busy={sending} disabled={!code.trim()} onPress={() => void sendCode()} style={{ flex: 1 }} />
          ) : null}
        </View>
      </View>
    ) : (
      <>
        <Text style={{ marginTop: 6, paddingHorizontal: 4, fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          {`ブラウザを開いて ${spaced(p.name)}に\nサインインします。\n終わるとこの画面に戻ります。`}
        </Text>
        {flow?.step === 'failed' && flow.error ? <Notice tone="error" text={flow.error} style={{ marginTop: 10 }} /> : null}
        <MainButton label="ブラウザでサインイン" icon="external-link" disabled={!connected} onPress={() => oauth.start(p.slug)}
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
      <ScrollView refreshControl={refresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: 28 + insets.bottom }}>
        <View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>
          {TEST_PROFILE_ONLY ? <TestModeBanner title="テストモード: hermate-test">{TEST_BODY}</TestModeBanner> : null}
          {!connected ? <Notice tone="offline" text={data ? 'サーバーにつながっていません。前回の内容を表示しています。' : 'サーバーにつながっていません。つながると表示します。'} /> : null}
          {error ? <Notice tone="error" text={error} action="再試行" onAction={() => void providers.reload()} /> : null}
          {data && !data.httpRead ? (
            <Notice tone="info" text="この接続では、サインインの状態と保存したキーの表示を読み込めませんでした。" />
          ) : null}
          <OutcomeLine value={outcome} onClose={() => setOutcome(null)} />
          {data ? <SearchField value={q} onChangeText={setQ} placeholder="プロバイダーを検索" style={{ marginTop: 4 }} /> : null}
        </View>

        {!data ? (connected && !error ? <Loading style={{ flex: 1 }} /> : null) : null}
        {groups.map((g) => (
          <React.Fragment key={g.title}>
            <Section title={g.title} />
            {g.rows.map(row)}
          </React.Fragment>
        ))}
        {data && !groups.length ? (
          <Text style={{ marginTop: 40, paddingHorizontal: 40, textAlign: 'center', fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
            {q.trim() ? `「${q.trim()}」に一致するプロバイダーはありません。` : 'プロバイダーが見つかりませんでした。'}
          </Text>
        ) : null}

        <Note icon="info" style={{ marginTop: 10, paddingHorizontal: 20 }}>
          {'ここでつないだプロバイダーのモデルを、\nチャットと Bot で選べます。\nキーはサーバーに保存され、端末には残りません。'}
        </Note>
      </ScrollView>

      <ScreenHeader title="AI プロバイダー" left={<HeaderBack label="設定に戻る" onPress={() => navigation.goBack()} />} />

      <KeyboardSheet visible={open} onClose={closeSheet} title={title}>
        {!entry || !actions ? null
          : mode === 'info' ? infoBody(entry, actions)
            : mode === 'key' ? keyForm(entry)
              : mode === 'oauth' ? oauthPanel(entry)
                : actions.note ? <Note icon="info" style={{ marginTop: 6 }}>{actions.note}</Note> : null}
      </KeyboardSheet>

      <ConfirmDialog
        visible={asking}
        title={ask ? `${spaced(ask.entry.name)}の接続を解除しますか？` : ''}
        body={ask ? `${spaced(ask.entry.name)}のモデルを選べなくなります。\nもう一度つなぐには、\nキーやサインインが必要です。` : ''}
        confirmLabel={ask?.signOut ? 'サインアウト' : '接続を解除'}
        confirmIcon={ask?.signOut ? 'log-out' : 'x'}
        onCancel={() => setAsking(false)}
        onConfirm={() => void turnOff()}
      />
    </View>
  );
}
