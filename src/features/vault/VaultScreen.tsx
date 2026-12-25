// D-Vault: the logins, cards and addresses a vault keeps (metadata only — no secret ever comes back from the server)
// and whose vault it is (the default Agent, another Agent or, under TEST_PROFILE_ONLY, the test profile), chosen in the
// explicit owner row. Following design/mock PAGES.vault: the shield notice, owner row (the only place an Agent's face
// is drawn), kind tabs with counts, a flat search when there are items, rows with the item's kind mark and added date,
// the kind's safety note, and the external password manager entry. The + action adds the current kind.
import React, { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BotFace, EmptyState, HeaderBack, HeaderCircleButton, PressableRow, ScreenHeader, SegmentedControl, useHeaderPad,
} from '../../components';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { dateLabel, entrySub, filterEntries, vaultProfile } from '../../hermes/vault/vault-api';
import type { VaultKind } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Icon } from '../connectors/icons';
import {
  Blank, Layer, Loading, MainButton, MiniAction, Note, Notice, PageHead, PageSlab, SearchField, spaced, TwoLine,
} from '../connectors/parts';
import { VaultIcon } from './parts';
import { useVault, useVaultCounts, useVaultSources } from './use-vault';
import { KIND_ICON, ShieldNote, scopeOf, useVaultScopes, type VaultScope } from './vault-screen-parts';
import {
  VAULT_KIND_LABEL, VAULT_KIND_NOTES, vaultKindTabs, vaultSearchVisible,
} from './vault-ui-logic';

export function VaultScreen({ navigation, route }: RootScreenProps<'Vault'>) {
  const profile = vaultProfile(route.params?.profile);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(60);
  const vault = useVault(profile);
  const sources = useVaultSources(profile);
  const scopes = useVaultScopes();
  const scope = scopeOf(scopes, profile);
  const [tab, setTab] = useState<VaultKind>('login');
  const [q, setQ] = useState('');
  const [showCounts, setShowCounts] = useState(false);
  const counts = useVaultCounts(scopes.map(s => s.profile), showCounts);

  const reloadAll = () => { void vault.reload(); void sources.reload(); };
  const refreshAll = () => { void vault.refresh(); void sources.refresh(); };
  const toAdd = () => navigation.navigate('VaultItem', { profile, initialKind: tab });
  const sourceName = (backend: string) => sources.data?.find((s) => s.name === backend)?.displayName ?? backend;

  const connected = vault.connected;
  const error = connected ? vault.error ?? sources.error : null;
  const refresh = (
    <RefreshControl refreshing={vault.refreshing || sources.refreshing} onRefresh={refreshAll} progressViewOffset={top}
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

  const selectOwner = (s: VaultScope) => {
    if (s.profile === profile) return;
    setQ('');
    navigation.setParams({ profile: s.profile });
  };

  const ownerButton = (s: VaultScope) => {
    const on = s.profile === profile;
    const count = on ? vault.data?.length : counts[s.profile];
    const total = showCounts && count != null ? `${count} 件` : null;
    return (
      <PressableRow key={s.profile} accessibilityRole="radio" accessibilityState={{ checked: on }}
        accessibilityLabel={[s.label + 'の保管庫', total].filter(Boolean).join('、')} onPress={() => selectOwner(s)}
        style={{ minWidth: 72, borderRadius: 20, paddingVertical: 5, paddingHorizontal: 8, alignItems: 'center', gap: 2 }}>
        {on ? <Layer radius={20} color={theme.fill} /> : null}
        {on ? (
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderRadius: 20, borderWidth: 2.5, borderColor: theme.fg }} />
        ) : null}
        {s.face ? <BotFace {...s.face} size={44} /> : (
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? theme.surface : theme.fill }}>
            <VaultIcon name={s.icon ?? 'vault'} size={22} strokeWidth={2} color={theme.fg} />
          </View>
        )}
        <Text numberOfLines={1} style={{ textAlign: 'center', ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg }}>{s.label}</Text>
        {total ? <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{total}</Text> : null}
      </PressableRow>
    );
  };

  const rowBase = { minHeight: 58, paddingVertical: 9, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
  const hairline = { borderTopWidth: 1, borderTopColor: theme.line };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView refreshControl={refresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
        <PageHead title="保管庫" subtitle={`${spaced(scope.who)}の保管庫`} />
        <PageSlab style={{ paddingBottom: 24 + insets.bottom }}>
          {vault.data && (!connected || error) ? (
            <View style={{ gap: 8, marginBottom: 12 }}>
              {!connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
              {error ? <Notice tone="error" text={error} action="再試行" onAction={reloadAll} /> : null}
            </View>
          ) : null}

          <Notice tone="info" icon="shield" text="秘密の情報は、接続先のあなたのサーバーに送られて保存されます。信頼できるサーバーでだけ使ってください。"
            style={{ minHeight: 0, paddingVertical: 7, marginBottom: 0 }} />

          <View style={{ marginTop: 2, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>保管庫の所有者</Text>
            {scopes.length > 1 ? <MiniAction label={showCounts ? '件数を隠す' : '件数を表示'} onPress={() => setShowCounts(!showCounts)} /> : null}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" accessibilityLabel="保管庫の所有者"
            style={{ flexGrow: 0, marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 2, gap: 2, alignItems: 'center' }}>
            {scopes.map(ownerButton)}
          </ScrollView>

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
              <View style={{ marginTop: 10 }}>
                <SegmentedControl label="種類" options={kindTabs} value={tab} onChange={(t) => { setTab(t); setQ(''); }} stretch />
              </View>
              <View style={{ height: 8 }} />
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
        </PageSlab>
      </ScrollView>

      <ScreenHeader
        left={<HeaderBack onPress={() => navigation.goBack()} />}
        right={<HeaderCircleButton icon="plus" variant="inv" strokeWidth={2.3} label={`${kind}を追加`} onPress={toAdd} />}
      />
    </View>
  );
}
