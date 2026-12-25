// D-McpAdd: add an address (URL) or a command the gateway runs, with no auth / OAuth / API key, then open the
// server's detail for sign-in and testing. The scroll keeps the shared PageHead / PageSlab and a local fixed footer
// holds 追加 (× stays at the upper left); address / command switch and auth radios follow design/mock PAGES.mcpnew.
// No agent-assignment RPC exists, so no crew picker is drawn. Secrets are input-only and cleared once the add succeeds.
import React, { useRef, useState } from 'react';
import * as RN from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as UI from '../../components';
import * as Parts from './parts';
import {
  addMcpServer, connectorProfile, describeError, splitCommand, type McpServerDraft,
} from '../../hermes/connectors/connectors-api';
import { validServerName, validServerUrl } from '../../hermes/connectors/connectors-format';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';

const HOWS = [{ value: 'url', label: 'アドレス' }, { value: 'cmd', label: 'コマンド' }] as const;
const AUTHS = [
  { value: 'none', name: 'なし', hint: '認証が不要なサーバー' },
  { value: 'oauth', name: 'サインイン（OAuth）', hint: '追加のあと、ブラウザでサインインします' },
  { value: 'key', name: 'API キー', hint: 'キーをヘッダーに付けてつなぎます' },
] as const;
type Auth = (typeof AUTHS)[number]['value'];

/** A refused add: the gateway's duplicate (4090) in words, else describeError's. */
function addError(e: unknown): string {
  return (e as { code?: unknown } | null)?.code === 4090 ? '同じ名前のサーバーがあります' : describeError(e, '追加できませんでした');
}

/** The fixed bottom bar: its main action arrives through the right slot, outside the scroll view. */
function Footer({ right }: { right: React.ReactNode }) {
  return <UI.BottomActionBar>{right}</UI.BottomActionBar>;
}

export function McpAddScreen({ navigation, route }: RootScreenProps<'McpAdd'>) {
  const profile = route.params?.profile;
  const p = connectorProfile(profile);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = insets.top ?? 0;
  const left = insets.left ?? 0;
  const rightInset = insets.right ?? 0;
  const client = useHermesClient();
  const connected = useAuthState().state === 'connected';
  const scroll = useRef<React.ComponentRef<typeof RN.ScrollView>>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [how, setHow] = useState<'url' | 'cmd'>('url');
  const [url, setUrl] = useState('');
  const [auth, setAuth] = useState<Auth>('none');
  const [key, setKey] = useState('');
  const [cmd, setCmd] = useState('');
  const [saving, setSaving] = useState(false);
  const authorize = useStepUp(p, name, how, url, auth, key, cmd, connected);

  const parsed = splitCommand(cmd);
  const nameBad = !!name.trim() && !validServerName(name);
  const urlBad = how === 'url' && !!url.trim() && !validServerUrl(url);
  const valid = validServerName(name) && (how === 'url' ? validServerUrl(url) && (auth !== 'key' || !!key.trim()) : !!parsed.command);
  const submit = async () => {
    if (!valid || !connected || saving || !await authorize('MCP サーバーを追加する')) return;
    const draft: McpServerDraft = how === 'url'
      ? { name: name.trim(), url: url.trim(), auth: auth === 'oauth' ? 'oauth' : undefined, apiKey: auth === 'key' ? key : undefined }
      : { name: name.trim(), command: parsed.command, args: parsed.args };
    setSaving(true);
    setError(null);
    try {
      const result = await addMcpServer(client, draft, p);
      const added = result.name || name.trim();
      setKey('');
      navigation.replace('McpDetail', { name: added, profile });
    } catch (e) {
      setSaving(false);
      setError(addError(e));
      scroll.current?.scrollTo({ y: 0, animated: true });
    }
  };

  const label = { marginTop: 20, marginBottom: 6, paddingHorizontal: 4, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 } as const;
  const hint = { ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;
  const rowBase = { minHeight: 58, paddingVertical: 9, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };

  return (
    <RN.KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <RN.ScrollView
        ref={scroll}
        style={{ flex: 1, marginLeft: left, marginRight: rightInset }}
        contentContainerStyle={{ flexGrow: 1 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <Parts.PageHead title="MCP サーバーを追加" style={{
          paddingTop: top + 60, paddingBottom: 20, alignItems: 'flex-start', minHeight: top + 122,
        }} />
        <Parts.PageSlab style={{ paddingTop: 26, paddingBottom: 44 }}>
          {!connected || error ? (
            <RN.View style={{ gap: 8, marginBottom: 14 }}>
              {!connected ? <Parts.Notice tone="offline" text="サーバーにつながっていません。つながると追加できます。" /> : null}
              {error ? <Parts.Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} /> : null}
            </RN.View>
          ) : null}

          <Parts.Field flat mono label="名前" value={name} onChangeText={setName} placeholder="例: my-tools" autoCapitalize="none" autoCorrect={false}
            autoComplete="off" maxLength={64} error={nameBad}>
            <UI.FieldNote alert={nameBad}>英数字と - _ が使えます（先頭は英数字）</UI.FieldNote>
          </Parts.Field>

          <RN.Text accessibilityRole="header" style={label}>接続方法</RN.Text>
          <UI.SegmentedControl label="接続方法" options={HOWS} value={how} onChange={setHow} stretch />

          {how === 'url' ? (
            <>
              <RN.View style={{ marginTop: 16 }}>
                <Parts.Field flat mono label="アドレス" value={url} onChangeText={setUrl} placeholder="https://example.com/mcp" keyboardType="url"
                  autoCapitalize="none" autoCorrect={false} autoComplete="off" error={urlBad}>
                  {urlBad ? <UI.FieldNote alert>http:// か https:// で始まるアドレスを入力してください</UI.FieldNote> : null}
                </Parts.Field>
              </RN.View>

              <RN.Text accessibilityRole="header" style={label}>認証</RN.Text>
              <RN.View accessibilityRole="radiogroup" accessibilityLabel="認証">
                {AUTHS.map((a, i) => (
                  <UI.PressableRow key={a.value} accessibilityRole="radio" accessibilityState={{ checked: auth === a.value }}
                    accessibilityLabel={`${a.name}、${a.hint}`} onPress={() => setAuth(a.value)}
                    style={[rowBase, i ? { borderTopWidth: 1, borderTopColor: theme.line } : null]}>
                    <RN.View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <RN.Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{a.name}</RN.Text>
                      <RN.Text style={hint}>{a.hint}</RN.Text>
                    </RN.View>
                    <Parts.Radio on={auth === a.value} />
                  </UI.PressableRow>
                ))}
              </RN.View>

              {auth === 'key' ? (
                <RN.View style={{ marginTop: 16 }}>
                  <Parts.Field flat mono label="API キー" value={key} onChangeText={setKey} placeholder="キーを貼り付け" secureTextEntry
                    autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no" textContentType="none">
                    <Parts.Note icon="lock">キーはサーバーに保存され、保存したあとは表示されません。</Parts.Note>
                  </Parts.Field>
                </RN.View>
              ) : null}
            </>
          ) : (
            <>
              <RN.View style={{ marginTop: 16 }}>
                <Parts.Field flat mono label="コマンド" value={cmd} onChangeText={setCmd} placeholder="npx -y @example/mcp"
                  autoCapitalize="none" autoCorrect={false} autoComplete="off" />
              </RN.View>
              <Parts.Notice tone="info" icon="shield" style={{ marginTop: 12 }}
                text="コマンドは Hermes のサーバー上で実行されます。信頼できるものだけを追加してください。" />
            </>
          )}

          {TEST_PROFILE_ONLY ? (
            <Parts.Note icon="flask-conical" center style={{ marginTop: 16 }}>{`テスト中: ${TEST_PROFILE} に追加します`}</Parts.Note>
          ) : null}
        </Parts.PageSlab>
      </RN.ScrollView>

      <Footer right={(
        <UI.PrimaryButton
          label="追加"
          onPress={submit}
          disabled={!valid || !connected}
          busy={saving}
          style={{ height: 56, borderRadius: 28 }}
        />
      )} />

      <RN.View
        pointerEvents="box-none"
        style={{
          position: 'absolute', zIndex: 4, top: 0, left, right: rightInset,
          height: top + 56, paddingTop: top + 4, paddingHorizontal: 8,
          flexDirection: 'row', alignItems: 'center',
        }}
      >
        <UI.Tap accessibilityRole="button" accessibilityLabel="追加をやめる" onPress={() => navigation.goBack()}
          style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' }}>
          <UI.AppIcon name="x" size={26} strokeWidth={2.2} color={theme.fg} />
        </UI.Tap>
      </RN.View>
    </RN.KeyboardAvoidingView>
  );
}
