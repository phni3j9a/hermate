// D-McpAdd: add a URL or a command the gateway runs, then open the server's detail for sign-in and testing.
import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Card, FieldNote, HeaderCircleButton, PressableRow, ScreenHeader, SegmentedControl, Separator, useHeaderPad,
} from '../../components';
import {
  addMcpServer, connectorProfile, describeError, splitCommand, type McpServerDraft,
} from '../../hermes/connectors/connectors-api';
import { validServerName, validServerUrl } from '../../hermes/connectors/connectors-format';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { Icon } from './icons';
import { Field, HeaderAction, Note, Notice, Radio } from './parts';

const HOWS = [{ value: 'url', label: 'URL' }, { value: 'cmd', label: 'コマンド' }] as const;
const AUTHS = [
  { value: 'none', name: 'なし', hint: 'だれでも使えるサーバー' },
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
  const top = useHeaderPad();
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
  const urlBad = !!url.trim() && !validServerUrl(url);
  const valid = validServerName(name) && (how === 'url' ? validServerUrl(url) && (auth !== 'key' || !!key.trim()) : !!parsed.command);
  const submit = async () => {
    if (!valid || !connected || saving || !await authorize('MCP サーバーを追加する')) return;
    const draft: McpServerDraft = how === 'url'
      ? { name, url, auth: auth === 'oauth' ? 'oauth' : undefined, apiKey: auth === 'key' ? key : undefined }
      : { name, command: parsed.command, args: parsed.args };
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

  const note = { ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} ref={scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 24 + insets.bottom }}>
        {!connected || error ? (
          <View style={{ marginBottom: 16, gap: 8 }}>
            {!connected ? <Notice tone="offline" text="サーバーにつながっていません。つながると追加できます。" /> : null}
            {error ? <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} /> : null}
          </View>
        ) : null}
        <Field label="名前" mono value={name} onChangeText={setName} placeholder="例: my-tools" autoCapitalize="none" autoCorrect={false}
          autoComplete="off" maxLength={64} error={nameBad}>
          {nameBad ? <FieldNote alert>英数字と - _ が使えます（先頭は英数字）</FieldNote> : null}
        </Field>

        <Text accessibilityRole="header" style={{ marginTop: 18, paddingHorizontal: 4, fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 }}>つなぎ方</Text>
        <View style={{ marginTop: 6 }}>
          <SegmentedControl label="つなぎ方" options={HOWS} value={how} onChange={setHow} stretch />
        </View>

        {how === 'url' ? (
          <>
            <View style={{ marginTop: 18 }}>
              <Field label="URL" mono value={url} onChangeText={setUrl} placeholder="https://mcp.example.com/mcp" keyboardType="url"
                autoCapitalize="none" autoCorrect={false} autoComplete="off" error={urlBad}>
                {urlBad ? <FieldNote alert>http:// か https:// で始まるアドレスを入力してください</FieldNote> : null}
              </Field>
            </View>

            <Text accessibilityRole="header" style={{ marginTop: 18, paddingHorizontal: 4, fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 }}>認証</Text>
            <Card style={{ marginTop: 6 }}>
              <View accessibilityRole="radiogroup" accessibilityLabel="認証">
                {AUTHS.map((a, i) => (
                  <React.Fragment key={a.value}>
                    {i ? <Separator /> : null}
                    <PressableRow accessibilityRole="radio" accessibilityState={{ checked: auth === a.value }} accessibilityLabel={`${a.name}、${a.hint}`}
                      onPress={() => setAuth(a.value)}
                      style={{ minHeight: 56, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <View style={{ flex: 1, minWidth: 0, paddingVertical: 8 }}>
                        <Text style={{ fontSize: 16, ...fontStyle('500'), lineHeight: 22, color: theme.fg }}>{a.name}</Text>
                        <Text style={note}>{a.hint}</Text>
                      </View>
                      <Radio on={auth === a.value} />
                    </PressableRow>
                  </React.Fragment>
                ))}
              </View>
            </Card>

            {auth === 'key' ? (
              <View style={{ marginTop: 18 }}>
                <Field label="API キー" mono value={key} onChangeText={setKey} placeholder="キーを貼り付け" secureTextEntry
                  autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no" textContentType="none">
                  <Note icon="lock" style={{ marginTop: 2 }}>キーはサーバーに保存され、保存したあとは表示されません。</Note>
                </Field>
              </View>
            ) : null}
          </>
        ) : (
          <>
            <View style={{ marginTop: 18 }}>
              <Field label="コマンド" mono value={cmd} onChangeText={setCmd} placeholder="npx -y @example/mcp-server"
                autoCapitalize="none" autoCorrect={false} autoComplete="off" />
            </View>
            <View style={{ marginTop: 10, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 16, backgroundColor: theme.warnbg,
              flexDirection: 'row', gap: 10 }}>
              <View style={{ height: 20, justifyContent: 'center' }}>
                <Icon name="terminal" size={16} strokeWidth={2.2} color={theme.warnfg} />
              </View>
              <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.warnfg }}>
                {'コマンドは Hermes のサーバー上で実行されます。\n信頼できるものだけを追加してください。'}
              </Text>
            </View>
          </>
        )}
      </ScrollView>

      <ScreenHeader
        title="MCP サーバーを追加"
        left={<HeaderCircleButton icon="x" label="追加をやめる" onPress={() => navigation.goBack()} />}
        right={<HeaderAction label="追加" disabled={!valid || !connected} busy={saving} onPress={submit} />}
      />
    </KeyboardAvoidingView>
  );
}
