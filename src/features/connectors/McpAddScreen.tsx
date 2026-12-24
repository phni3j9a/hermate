// D-McpAdd: add an address (URL) or a command the gateway runs, with no auth / OAuth / API key, then open the
// server's detail for sign-in and testing. Address / command switch and auth radios follow design/mock PAGES.mcpnew.
import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  FieldNote, HeaderCircleButton, PressableRow, ScreenHeader, SegmentedControl, useHeaderPad,
} from '../../components';
import {
  addMcpServer, connectorProfile, describeError, splitCommand, type McpServerDraft,
} from '../../hermes/connectors/connectors-api';
import { validServerName, validServerUrl } from '../../hermes/connectors/connectors-format';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { Field, HeaderAction, Note, Notice, PageHead, PageSlab, Radio } from './parts';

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

export function McpAddScreen({ navigation, route }: RootScreenProps<'McpAdd'>) {
  const profile = route.params?.profile;
  const p = connectorProfile(profile);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(60);
  const client = useHermesClient();
  const connected = useAuthState().state === 'connected';
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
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

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} ref={scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
        <PageHead title="MCP サーバーを追加" />
        <PageSlab style={{ paddingBottom: 24 + insets.bottom }}>
          {!connected || error ? (
            <View style={{ gap: 8, marginBottom: 14 }}>
              {!connected ? <Notice tone="offline" text="サーバーにつながっていません。つながると追加できます。" /> : null}
              {error ? <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} /> : null}
            </View>
          ) : null}

          <Field flat mono label="名前" value={name} onChangeText={setName} placeholder="例: my-tools" autoCapitalize="none" autoCorrect={false}
            autoComplete="off" maxLength={64} error={nameBad}>
            <FieldNote alert={nameBad}>英数字と - _ が使えます（先頭は英数字）</FieldNote>
          </Field>

          <Text accessibilityRole="header" style={label}>接続方法</Text>
          <SegmentedControl label="接続方法" options={HOWS} value={how} onChange={setHow} stretch />

          {how === 'url' ? (
            <>
              <View style={{ marginTop: 16 }}>
                <Field flat mono label="アドレス" value={url} onChangeText={setUrl} placeholder="https://example.com/mcp" keyboardType="url"
                  autoCapitalize="none" autoCorrect={false} autoComplete="off" error={urlBad}>
                  {urlBad ? <FieldNote alert>http:// か https:// で始まるアドレスを入力してください</FieldNote> : null}
                </Field>
              </View>

              <Text accessibilityRole="header" style={label}>認証</Text>
              <View accessibilityRole="radiogroup" accessibilityLabel="認証">
                {AUTHS.map((a, i) => (
                  <PressableRow key={a.value} accessibilityRole="radio" accessibilityState={{ checked: auth === a.value }}
                    accessibilityLabel={`${a.name}、${a.hint}`} onPress={() => setAuth(a.value)}
                    style={{ minHeight: 56, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12,
                      borderTopWidth: i ? 1 : 0, borderTopColor: theme.line }}>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{a.name}</Text>
                      <Text style={hint}>{a.hint}</Text>
                    </View>
                    <Radio on={auth === a.value} />
                  </PressableRow>
                ))}
              </View>

              {auth === 'key' ? (
                <View style={{ marginTop: 16 }}>
                  <Field flat mono label="API キー" value={key} onChangeText={setKey} placeholder="キーを貼り付け" secureTextEntry
                    autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no" textContentType="none">
                    <Note icon="lock">キーはサーバーに保存され、保存したあとは表示されません。</Note>
                  </Field>
                </View>
              ) : null}
            </>
          ) : (
            <>
              <View style={{ marginTop: 16 }}>
                <Field flat mono label="コマンド" value={cmd} onChangeText={setCmd} placeholder="npx -y @example/mcp"
                  autoCapitalize="none" autoCorrect={false} autoComplete="off" />
              </View>
              <Notice tone="info" icon="shield" style={{ marginTop: 12 }}
                text="コマンドは Hermes のサーバー上で実行されます。信頼できるものだけを追加してください。" />
            </>
          )}

          {TEST_PROFILE_ONLY ? (
            <Note icon="flask-conical" center style={{ marginTop: 16 }}>{`テスト中: ${TEST_PROFILE} に追加します`}</Note>
          ) : null}
        </PageSlab>
      </ScrollView>

      <ScreenHeader
        left={<HeaderCircleButton icon="x" label="追加をやめる" onPress={() => navigation.goBack()} />}
        right={<HeaderAction label="追加" disabled={!valid || !connected} busy={saving} onPress={submit} />}
      />
    </KeyboardAvoidingView>
  );
}
