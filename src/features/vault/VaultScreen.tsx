// D-Vault: the logins, cards and addresses a vault keeps (metadata only — no secret ever comes back from the server)
// and whose vault it is (every real Agent profile including the default one, chosen in the owner CrewPicker).
// Following design/mock PAGES.vault: the shield notice, the owner picker, kind tabs with non-zero counts, a flat
// search when there are items, rows with the item's kind mark and added date, the kind's shield note, and the
// external password manager entry. The bottom fixed action adds the current kind.
import React, { useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { CrewPicker, EmptyState, MockPage, PressableRow, SegmentedControl } from '../../components';
import { displayName } from '../../hermes/bots/bot-meta';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { dateLabel, entrySub, filterEntries, vaultProfile } from '../../hermes/vault/vault-api';
import type { VaultKind } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Icon } from '../connectors/icons';
import { Blank, Loading, MainButton, Note, Notice, SearchField, spaced, TwoLine } from '../connectors/parts';
import { VaultIcon } from './parts';
import { useVault, useVaultSources } from './use-vault';
import { KIND_ICON, ShieldNote, useVaultProfiles } from './vault-screen-parts';
import {
  VAULT_KIND_LABEL, VAULT_KIND_NOTES, vaultKindAddLabel, vaultKindTabs, vaultSearchVisible,
} from './vault-ui-logic';

export function VaultScreen({ navigation, route }: RootScreenProps<'Vault'>) {
  const profile = vaultProfile(route.params?.profile);
  const { theme } = useTheme();
  const vault = useVault(profile);
  const sources = useVaultSources(profile);
  const profileRows = useVaultProfiles();
  const owner = profileRows.find((row) => row.name === profile);
  const [tab, setTab] = useState<VaultKind>('login');
  const [q, setQ] = useState('');

  const reloadAll = () => { void vault.reload(); void sources.reload(); };
  const refreshAll = () => { void vault.refresh(); void sources.refresh(); };
  const toAdd = () => navigation.navigate('VaultItem', { profile, initialKind: tab });
  const sourceName = (backend: string) => sources.data?.find((s) => s.name === backend)?.displayName ?? backend;

  const connected = vault.connected;
  const error = connected ? vault.error ?? sources.error : null;
  const refresh = (
    <RefreshControl refreshing={vault.refreshing || sources.refreshing} onRefresh={refreshAll}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const testNote = TEST_PROFILE_ONLY
    ? <Note icon="flask-conical" center style={{ marginTop: 16 }}>{`テスト中: ${TEST_PROFILE} の保管庫を表示しています`}</Note>
    : null;

  const entries = vault.data ?? [];
  const kindTabs = vaultKindTabs(entries);
  const searchVisible = vaultSearchVisible(entries.length);
  const query = searchVisible ? q : '';
  const rows = vault.data ? filterEntries(vault.data, tab, query) : [];
  const kind = VAULT_KIND_LABEL[tab];

  const selectOwner = (name: string) => {
    if (!name || name === profile) return;
    setQ('');
    navigation.setParams({ profile: name });
  };

  const rowBase = { minHeight: 58, paddingVertical: 9, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
  const hairline = { borderTopWidth: 1, borderTopColor: theme.line };

  return (
    <MockPage
      title="保管庫"
      subtitle={`${spaced(owner ? displayName(owner) : profile)}の保管庫`}
      who={owner}
      onBack={() => navigation.goBack()}
      act={vault.data ? {
        label: vaultKindAddLabel(tab), onPress: toAdd,
        icon: <VaultIcon name="plus" size={20} strokeWidth={2.4} color={theme.invfg} />,
      } : null}
      refreshControl={refresh}
    >
      {vault.data && (!connected || error) ? (
        <View style={{ gap: 8, marginBottom: 12 }}>
          {!connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
          {error ? <Notice tone="error" text={error} action="再試行" onAction={reloadAll} /> : null}
        </View>
      ) : null}

      <Notice tone="info" icon="shield" text="秘密の情報は、接続先のあなたのサーバーに送られて保存されます。信頼できるサーバーでだけ使ってください。"
        style={{ minHeight: 0, paddingVertical: 7, marginBottom: 0 }} />

      <Text style={{ marginTop: 18, marginBottom: 6, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>保管庫の所有者</Text>
      <CrewPicker profiles={profileRows} value={profile} label="保管庫の所有者"
        onChange={TEST_PROFILE_ONLY ? undefined : selectOwner} />

      {!vault.data ? (
        !connected ? (
          <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、保管庫の中身を\n表示します。'} />
        ) : vault.error ? (
          <EmptyState icon="circle-alert" title="読み込めませんでした" body={vault.error}>
            <View style={{ marginTop: 12 }}><MainButton label="もう一度試す" tone="secondary" height={48} onPress={reloadAll} /></View>
          </EmptyState>
        ) : <Loading />
      ) : (
        <>
          <View style={{ marginTop: 12 }}>
            <SegmentedControl label="種類" options={kindTabs} value={tab} onChange={(t) => { setTab(t); setQ(''); }} stretch />
          </View>
          <View style={{ height: 12 }} />
          {searchVisible ? (
            <SearchField flat height={50} value={q} onChangeText={setQ} placeholder={`${kind}を検索`} />
          ) : null}

          {rows.length ? (
            <View>
              {rows.map((e, i) => {
                const sub = entrySub(e, sourceName);
                const added = dateLabel(e.createdAt);
                return (
                  <PressableRow key={e.id} accessibilityLabel={[e.label, sub, added].filter(Boolean).join('、')}
                    onPress={() => navigation.navigate('VaultItem', { id: e.id, profile })}
                    style={[rowBase, i ? hairline : null]}>
                    <VaultIcon name={KIND_ICON[e.kind]} size={23} strokeWidth={2} color={theme.fg} />
                    <TwoLine title={e.label}>{sub || undefined}</TwoLine>
                    {added ? (
                      <Text numberOfLines={1} style={{ flexShrink: 0, ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{added}</Text>
                    ) : null}
                    <Icon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
                  </PressableRow>
                );
              })}
            </View>
          ) : (
            <Blank title={query ? '見つかりませんでした' : `${kind}はまだありません`}>
              保管庫は、エージェントごとに独立しています。
            </Blank>
          )}

          <ShieldNote style={{ marginTop: 12 }}>{VAULT_KIND_NOTES[tab]}</ShieldNote>

          <PressableRow onPress={() => navigation.navigate('Managers', { profile })}
            accessibilityLabel="外部パスワード管理、1Password や Bitwarden のログインを使う"
            style={[rowBase, { marginTop: 12 }]}>
            <VaultIcon name="key-round" size={23} strokeWidth={2} color={theme.fg} />
            <TwoLine title="外部パスワード管理">1Password や Bitwarden のログインを使う</TwoLine>
            <Icon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
          </PressableRow>
        </>
      )}

      {testNote}
    </MockPage>
  );
}
