// D-McpAdd: add an MCP server to the gateway — from the catalog Hermes vetted (おすすめ), or by hand (自分で設定: a URL
// with no auth / OAuth / an API key, or a command the gateway runs). Either way the screen gives way to the server's
// detail, where sign-in, keys and the test happen.
import React, { useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Card, FieldNote, HeaderCircleButton, PressableRow, ScreenHeader, SegmentedControl, Separator, useHeaderPad,
} from '../../components';
import {
  addMcpServer, connectorProfile, describeError, mcpCatalog, splitCommand, type McpServerDraft,
} from '../../hermes/connectors/connectors-api';
import { filterMcpCatalog, validServerName, validServerUrl } from '../../hermes/connectors/connectors-format';
import { useHermesClient } from '../../hermes/client-context';
import type { McpCatalogEntry } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { useTheme } from '../../theme';
import { Icon } from './icons';
import { Field, HeaderAction, Layer, LetterTile, Loading, Note, Notice, Radio, RowPill, SearchField } from './parts';
import { useRemote } from './use-connectors';

const TABS = [{ value: 'preset', label: 'おすすめ' }, { value: 'custom', label: '自分で設定' }] as const;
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
  const templateId = route.params?.templateId;
  const p = connectorProfile(profile);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(58);
  const client = useHermesClient();
  const catalog = useRemote('mcpCatalog', p, (c, pr) => mcpCatalog(c, pr).then((r) => r.servers), 'サーバーの一覧を読み込めませんでした');
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [tab, setTab] = useState<'preset' | 'custom'>('preset');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 自分で設定
  const [name, setName] = useState('');
  const [how, setHow] = useState<'url' | 'cmd'>('url');
  const [url, setUrl] = useState('');
  const [auth, setAuth] = useState<Auth>('none');
  const [key, setKey] = useState('');
  const [cmd, setCmd] = useState('');
  const [saving, setSaving] = useState(false);

  const done = (added: string) => navigation.replace('McpDetail', { name: added, profile });
  const fail = (e: unknown) => {
    setError(addError(e));
    scroll.current?.scrollTo({ y: 0, animated: true });
  };

  // ---------------------------------------------------------------- おすすめ
  const rows = useMemo(() => {
    const all = filterMcpCatalog(catalog.data ?? [], q);
    const featured = templateId ? all.find((e) => e.name === templateId) : undefined;
    return featured ? [featured, ...all.filter((e) => e !== featured)] : all;
  }, [catalog.data, q, templateId]);
  const addPreset = (entry: McpCatalogEntry) => {
    if (adding) return;
    setAdding(entry.name);
    setError(null);
    addMcpServer(client, { name: entry.name, preset: entry.name }, p).then(
      (r) => done(r.name || entry.name),
      (e: unknown) => { setAdding(null); fail(e); },
    );
  };

  // ---------------------------------------------------------------- 自分で設定
  const parsed = splitCommand(cmd);
  const nameBad = !!name.trim() && !validServerName(name);
  const urlBad = !!url.trim() && !validServerUrl(url);
  const valid = validServerName(name) && (how === 'url' ? validServerUrl(url) && (auth !== 'key' || !!key.trim()) : !!parsed.command);
  const submit = () => {
    if (!valid || saving) return;
    const draft: McpServerDraft = how === 'url'
      ? { name, url, auth: auth === 'oauth' ? 'oauth' : undefined, apiKey: auth === 'key' ? key : undefined }
      : { name, command: parsed.command, args: parsed.args };
    setSaving(true);
    setError(null);
    addMcpServer(client, draft, p).then(
      (r) => { setKey(''); done(r.name || name.trim()); },
      (e: unknown) => { setSaving(false); fail(e); },
    );
  };

  const note = { fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;
  const preset = tab === 'preset';

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingTop: top, paddingBottom: 28 + insets.bottom }}
        refreshControl={preset ? (
          <RefreshControl refreshing={catalog.refreshing} onRefresh={() => void catalog.refresh()} progressViewOffset={top}
            colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
        ) : undefined}>
        <View style={{ paddingHorizontal: 16 }}>
          <SegmentedControl label="追加のしかた" options={TABS} value={tab} onChange={(t) => { setTab(t); setError(null); }} stretch />
        </View>
        {!catalog.connected || error ? (
          <View style={{ marginTop: 12, paddingHorizontal: 16, gap: 8 }}>
            {!catalog.connected ? <Notice tone="offline" text="サーバーにつながっていません。つながると追加できます。" /> : null}
            {error ? <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} /> : null}
          </View>
        ) : null}

        {preset ? (
          <>
            <SearchField value={q} onChangeText={setQ} placeholder="サーバーを検索" style={{ marginTop: 12, marginHorizontal: 16 }} />
            <View style={{ height: 6 }} />
            {!catalog.data ? (
              catalog.error && catalog.connected ? (
                <Notice tone="error" text={catalog.error} action="再試行" onAction={() => void catalog.reload()} style={{ marginHorizontal: 16, marginTop: 6 }} />
              ) : catalog.connected ? <Loading /> : null
            ) : rows.length ? (
              rows.map((entry) => {
                const busy = adding === entry.name;
                const highlight = entry.name === templateId;
                const needsKey = entry.requires.length > 0;
                return (
                  <View key={entry.name}
                    style={{ height: 68, paddingLeft: 16, paddingRight: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    {/* the template the person came for: a selection tint behind its row */}
                    {highlight ? <View pointerEvents="none" style={{ position: 'absolute', top: 2, bottom: 2, left: 8, right: 8 }}><Layer radius={18} color={theme.badge} /></View> : null}
                    <LetterTile name={entry.name} />
                    <View accessible accessibilityLabel={`${entry.name}、${entry.description}${needsKey ? '、API キーが必要' : ''}${entry.installed ? '、追加済み' : ''}`}
                      style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '600', lineHeight: 22, color: theme.fg }}>{entry.name}</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                        {needsKey ? <Icon name="key-round" size={13} strokeWidth={2.2} color={theme.fg2} /> : null}
                        <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{entry.description}</Text>
                      </View>
                    </View>
                    {entry.installed ? (
                      <View style={{ paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                        <Icon name="check" size={16} strokeWidth={2.6} color={theme.green} />
                        <Text style={{ fontSize: 14, lineHeight: 20, color: theme.fg2 }}>追加済み</Text>
                      </View>
                    ) : (
                      <RowPill label="追加" busy={busy} disabled={(!!adding && !busy) || !catalog.connected}
                        accessibilityLabel={`${entry.name} を追加`} onPress={() => addPreset(entry)} />
                    )}
                  </View>
                );
              })
            ) : (
              <Text style={{ marginTop: 40, paddingHorizontal: 40, textAlign: 'center', fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
                {`「${q.trim()}」は一覧にありません。\n「自分で設定」から URL で追加できます。`}
              </Text>
            )}
            <Note icon="info" style={{ marginTop: 10, paddingHorizontal: 20 }}>
              {'Hermes が確認したサーバーの一覧です。\nサインインが要るものは、追加のあとで案内します。'}
            </Note>
          </>
        ) : (
          <View style={{ paddingTop: 16, paddingHorizontal: 16 }}>
            <Field label="名前" mono value={name} onChangeText={setName} placeholder="例: my-tools" autoCapitalize="none" autoCorrect={false}
              autoComplete="off" maxLength={64} error={nameBad}>
              {nameBad ? <FieldNote alert>英数字と - _ が使えます（先頭は英数字）</FieldNote> : null}
            </Field>

            <Text accessibilityRole="header" style={{ marginTop: 18, paddingHorizontal: 4, fontSize: 13, fontWeight: '600', lineHeight: 20, color: theme.fg2 }}>つなぎ方</Text>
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

                <Text accessibilityRole="header" style={{ marginTop: 18, paddingHorizontal: 4, fontSize: 13, fontWeight: '600', lineHeight: 20, color: theme.fg2 }}>認証</Text>
                <Card style={{ marginTop: 6 }}>
                  <View accessibilityRole="radiogroup" accessibilityLabel="認証">
                    {AUTHS.map((a, i) => (
                      <React.Fragment key={a.value}>
                        {i ? <Separator /> : null}
                        <PressableRow accessibilityRole="radio" accessibilityState={{ checked: auth === a.value }} accessibilityLabel={`${a.name}、${a.hint}`}
                          onPress={() => setAuth(a.value)}
                          style={{ minHeight: 56, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                          <View style={{ flex: 1, minWidth: 0, paddingVertical: 8 }}>
                            <Text style={{ fontSize: 16, fontWeight: '500', lineHeight: 22, color: theme.fg }}>{a.name}</Text>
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
                  <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, color: theme.warnfg }}>
                    {'コマンドは Hermes のサーバー上で実行されます。\n信頼できるものだけを追加してください。'}
                  </Text>
                </View>
              </>
            )}
          </View>
        )}
      </ScrollView>

      <ScreenHeader
        title="MCP サーバーを追加"
        left={<HeaderCircleButton icon="x" label="追加をやめる" onPress={() => navigation.goBack()} />}
        right={preset ? undefined : <HeaderAction label="追加" disabled={!valid || !catalog.connected} busy={saving} onPress={submit} />}
      />
    </KeyboardAvoidingView>
  );
}
