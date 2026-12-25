// D-Vault: the logins, cards and addresses a vault keeps (metadata only — no secret ever comes back from the server)
// and whose vault it is (every real Agent profile including the default one, chosen in the owner CrewPicker).
// Following design/mock PAGES.vault: the shield notice, the owner picker, kind tabs with non-zero counts, a flat
// search when there are items, rows with the item's kind mark and added date, the kind's shield note, and the
// external password manager entry. With 2+ real profiles in non-test builds the owner picker starts with すべて:
// it loads every profile's vault.list, bundles only identical local public metadata across owners, and shows the
// owners' mini faces (+N). The bottom fixed action adds the current kind for the selected owner(s).
import React, { useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { CrewPicker, EmptyState, MockPage, PressableRow, SegmentedControl } from '../../components';
import { displayName } from '../../hermes/bots/bot-meta';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { dateLabel, entrySub, vaultProfile } from '../../hermes/vault/vault-api';
import type { VaultKind } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Icon } from '../connectors/icons';
import { Blank, Loading, MainButton, Note, Notice, SearchField, spaced, TwoLine } from '../connectors/parts';
import { VaultIcon } from './parts';
import { useAllVaults, useVaultSources } from './use-vault';
import { KIND_ICON, ShieldNote, useVaultProfiles, VaultMiniFaces } from './vault-screen-parts';
import {
  filterVaultRows, groupVaultEntries, resolveVaultOwner, VAULT_ALL_OWNERS, vaultKindTabsFromRows, type VaultOwnerEntry,
} from './vault-groups';
import {
  VAULT_KIND_LABEL, VAULT_KIND_NOTES, vaultKindAddLabel, vaultSearchVisible,
} from './vault-ui-logic';

export function VaultScreen({ navigation, route }: RootScreenProps<'Vault'>) {
  const { theme } = useTheme();
  const profileRows = useVaultProfiles();
  const resolution = resolveVaultOwner(profileRows, route.params, { testMode: TEST_PROFILE_ONLY });
  const allMode = resolution.mode === 'all';
  const profile = resolution.profile ?? vaultProfile();
  const requestProfiles = allMode ? resolution.names : [profile];
  const vaults = useAllVaults(requestProfiles);
  const sourceProfile = allMode ? resolution.names[0] ?? vaultProfile() : profile;
  const sources = useVaultSources(sourceProfile);
  const [tab, setTab] = useState<VaultKind>('login');
  const [q, setQ] = useState('');

  const owner = allMode ? undefined : profileRows.find((row) => row.name === profile);
  const ownerByProfile = new Map(profileRows.map((row) => [row.name, row]));
  const reloadAll = () => { void vaults.reload(); void sources.reload(); };
  const refreshAll = () => { void vaults.refresh(); void sources.refresh(); };
  const toAdd = () => navigation.navigate('VaultItem', allMode
    ? { all: true, initialKind: tab }
    : { profile, initialKind: tab });
  const sourceName = (backend: string) => sources.data?.find((s) => s.name === backend)?.displayName ?? backend;

  const connected = vaults.connected;
  const first = vaults.states[0];
  const failedStates = vaults.states.filter((state) => state.error);
  const failedNames = failedStates.map((state) => {
    const row = ownerByProfile.get(state.profile);
    return row ? displayName(row) : state.profile;
  });
  const hasData = vaults.states.some((state) => state.data !== null);
  const individualError = !allMode && connected ? first?.error ?? sources.error : null;
  const topError = allMode
    ? failedStates.length > 0
      ? `一部の保管庫を読み込めませんでした（${failedNames.join('、')}）。表示は未完了で、未所持とは限りません。`
      : null
    : individualError;

  const refresh = (
    <RefreshControl refreshing={vaults.refreshing || sources.refreshing} onRefresh={refreshAll}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const testNote = TEST_PROFILE_ONLY
    ? <Note icon="flask-conical" center style={{ marginTop: 16 }}>{`テスト中: ${TEST_PROFILE} の保管庫を表示しています`}</Note>
    : null;

  const items: VaultOwnerEntry[] = vaults.states.flatMap(({ profile, data }) =>
    (data ?? []).map((entry) => ({ profile, entry })));
  const grouped = groupVaultEntries(items, resolution.names);
  const kindTabs = vaultKindTabsFromRows(grouped);
  const searchVisible = vaultSearchVisible(grouped.length);
  const query = searchVisible ? q : '';
  const rows = filterVaultRows(grouped, tab, query);
  const kind = VAULT_KIND_LABEL[tab];

  const selectOwner = (name: string) => {
    if (TEST_PROFILE_ONLY || name === resolution.owner) return;
    setQ('');
    navigation.setParams({ profile: name === VAULT_ALL_OWNERS ? undefined : name });
  };

  const rowBase = { minHeight: 58, paddingVertical: 9, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
  const hairline = { borderTopWidth: 1, borderTopColor: theme.line };
  const incomplete = allMode && failedStates.length > 0;

  return (
    <MockPage
      title="保管庫"
      subtitle={`${allMode ? 'すべて' : spaced(owner ? displayName(owner) : profile)}の保管庫`}
      who={owner}
      onBack={() => navigation.goBack()}
      act={hasData ? {
        label: vaultKindAddLabel(tab), onPress: toAdd,
        icon: <VaultIcon name="plus" size={20} strokeWidth={2.4} color={theme.invfg} />,
      } : null}
      refreshControl={refresh}
    >
      {hasData && (!connected || topError) ? (
        <View style={{ gap: 8, marginBottom: 12 }}>
          {!connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
          {topError ? <Notice tone="error" text={topError} action="再試行" onAction={reloadAll} /> : null}
        </View>
      ) : null}

      <Notice tone="info" icon="shield" text="秘密の情報は、接続先のあなたのサーバーに送られて保存されます。信頼できるサーバーでだけ使ってください。"
        style={{ minHeight: 0, paddingVertical: 7, marginBottom: 0 }} />

      <Text style={{ marginTop: 18, marginBottom: 6, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>保管庫の所有者</Text>
      <CrewPicker profiles={profileRows} value={resolution.owner} label="保管庫の所有者"
        leading={resolution.canAll ? { value: VAULT_ALL_OWNERS, label: 'すべて',
          icon: <VaultIcon name="user-round" size={23} color={theme.fg2} /> } : undefined}
        onChange={TEST_PROFILE_ONLY ? undefined : selectOwner} />

      {!hasData ? (
        !connected ? (
          <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、保管庫の中身を\n表示します。'} />
        ) : topError ? (
          <EmptyState icon="circle-alert" title="読み込めませんでした" body={topError}>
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
              {rows.map((row, i) => {
                const entry = row.primary.entry;
                const sub = entrySub(entry, sourceName);
                const ownerRows = row.owners.flatMap((name) => {
                  const row = ownerByProfile.get(name);
                  return row ? [row] : [];
                });
                const added = dateLabel(entry.createdAt);
                const trailing = allMode ? ownerRows.map((r) => displayName(r)).join('、') : added;
                return (
                  <PressableRow key={row.key} accessibilityLabel={[entry.label, sub, trailing].filter(Boolean).join('、')}
                    onPress={() => navigation.navigate('VaultItem', { id: entry.id, profile: row.primary.profile })}
                    style={[rowBase, i ? hairline : null]}>
                    <VaultIcon name={KIND_ICON[entry.kind]} size={23} strokeWidth={2} color={theme.fg} />
                    <TwoLine title={entry.label}>{sub || undefined}</TwoLine>
                    {allMode ? <VaultMiniFaces rows={ownerRows} /> : added ? (
                      <Text numberOfLines={1} style={{ flexShrink: 0, ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{added}</Text>
                    ) : null}
                    <Icon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
                  </PressableRow>
                );
              })}
            </View>
          ) : (
            <Blank title={incomplete
              ? (query ? '読み込めた範囲では見つかりませんでした' : '一部の保管庫を表示できません')
              : query ? '見つかりませんでした' : `${kind}はまだありません`}>
              {incomplete
                ? '読み込めなかった保管庫には項目がある可能性があります。再試行して確認してください。'
                : '保管庫は、エージェントごとに独立しています。'}
            </Blank>
          )}

          <ShieldNote style={{ marginTop: 12 }}>{VAULT_KIND_NOTES[tab]}</ShieldNote>

          {allMode ? (
            <Note style={{ marginTop: 14 }}>外部パスワード管理を設定するには、保管庫の所有者を選んでください。</Note>
          ) : (
            <PressableRow onPress={() => navigation.navigate('Managers', { profile })}
              accessibilityLabel="外部パスワード管理、1Password や Bitwarden のログインを使う"
              style={[rowBase, { marginTop: 12 }]}>
              <VaultIcon name="key-round" size={23} strokeWidth={2} color={theme.fg} />
              <TwoLine title="外部パスワード管理">1Password や Bitwarden のログインを使う</TwoLine>
              <Icon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
            </PressableRow>
          )}
        </>
      )}

      {testNote}
    </MockPage>
  );
}
