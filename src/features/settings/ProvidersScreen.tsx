// D-Providers: the AI providers the gateway can use (model.options with the unconfigured ones), connected first,
// with a search and 接続済み / 追加できる sections. A row opens its own page (ProviderDetail). Under TEST_PROFILE_ONLY
// the test-mode banner explains that writes go to the test profile only and HTTP browser sign-in / sign-out is
// held back; the detail page enforces that through providerActions. Following design/mock PAGES.providers.
import React, { useMemo, useState } from 'react';
import { RefreshControl, View } from 'react-native';
import { BrandTile, MockPage, PressableRow } from '../../components';
import { matchesQuery } from '../../hermes/connectors/connectors-format';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { providerSub, type ProviderEntry } from '../../hermes/vault/providers-api';
import type { RootScreenProps } from '../../navigation/types';
import { useTheme } from '../../theme';
import { Icon } from '../connectors/icons';
import { Blank, Loading, Note, Notice, PageSection, SearchField, TwoLine, Waiting } from '../connectors/parts';
import { TestModeBanner } from '../vault/parts';
import { useProviders } from '../vault/use-vault';

const TEST_BODY =
  'hermate-test の設定を表示しています。API キーの保存と接続の解除は hermate-test にだけ書き込みます。ブラウザでのサインインとサインアウトは、本番モードになるまで使えません。';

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

export function ProvidersScreen({ navigation }: RootScreenProps<'Providers'>) {
  const { theme } = useTheme();
  const providers = useProviders();
  const { data, connected } = providers;
  const [q, setQ] = useState('');

  const groups = useMemo(() => {
    const shown = (data?.providers ?? []).filter((p) => matchesQuery(q, p.name, p.slug));
    return [
      { title: '接続済み', rows: shown.filter((p) => p.connected) },
      { title: '追加できる', rows: shown.filter((p) => !p.connected) },
    ].filter((g) => g.rows.length);
  }, [data, q]);

  const rowBase = { minHeight: 64, paddingVertical: 8, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
  const row = (e: ProviderEntry, i: number) => {
    const sub = [providerSub(e), e.models != null ? `モデル ${e.models}件` : null,
      e.current ? '使用中' : null].filter(Boolean).join('・');
    return (
      <PressableRow key={e.slug} onPress={() => navigation.navigate('ProviderDetail', { slug: e.slug })}
        accessibilityLabel={`${e.name}、${e.connected ? '接続済み' : '未接続'}、${sub}`}
        style={[rowBase, i ? { borderTopWidth: 1, borderTopColor: theme.line } : null]}>
        <BrandTile slug={e.slug} name={e.name} />
        <TwoLine title={e.name}>{sub}</TwoLine>
        <Icon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
      </PressableRow>
    );
  };

  const refresh = (
    <RefreshControl refreshing={providers.refreshing} onRefresh={() => void providers.refresh()}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const error = connected ? providers.error : null;

  return (
    <MockPage title="AI プロバイダー" subtitle="モデルの提供元" onBack={() => navigation.goBack()} refreshControl={refresh}>
      <View style={{ gap: 8, marginBottom: 12 }}>
        {TEST_PROFILE_ONLY ? <TestModeBanner title="テストモード: hermate-test">{TEST_BODY}</TestModeBanner> : null}
        {!connected ? <Notice tone="offline" text={data ? 'サーバーにつながっていません。前回の内容を表示しています。' : 'サーバーにつながっていません。つながると表示します。'} /> : null}
        {error ? <Notice tone="error" text={error} action="再試行" onAction={() => void providers.reload()} /> : null}
        {data && !data.httpRead ? <Notice tone="info" text="この接続では、サインインの状態と保存したキーの表示を読み込めませんでした。" /> : null}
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
    </MockPage>
  );
}
