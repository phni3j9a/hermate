// D-Vault: the logins, cards and addresses a vault keeps (metadata only — no secret ever comes back from the server)
// and whose vault it is (the default Agent or another Agent; only the test profile under TEST_PROFILE_ONLY), picked from a popover under the
// header pill with each vault's item count. Items open in D-VaultItem; + adds one. Password managers and API keys
// live in D-Connectors.
import React, { useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BotFace, EmptyState, FloatingPopover, HeaderBack, HeaderCircleButton, PressableRow, ScreenHeader, SegmentedControl, Tap,
  useHeaderPad, type FloatingPopoverProps,
} from '../../components';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { entrySub, filterEntries, KIND_LABEL, vaultProfile, VAULT_KINDS } from '../../hermes/vault/vault-api';
import type { VaultKind } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Icon } from '../connectors/icons';
import { LayerPress, Loading, Note, Notice, RowPill, SearchField, TwoLine } from '../connectors/parts';
import { VaultIcon } from './parts';
import { useVault, useVaultCounts, useVaultSources } from './use-vault';
import { KindTile, ShieldNote, scopeOf, useVaultScopes, type VaultScope } from './vault-screen-parts';

const TABS = VAULT_KINDS.map((value) => ({ value, label: KIND_LABEL[value] }));
const NOTES: Record<VaultKind, string> = {
  login: 'ログインするときに、ここから直接ページに\n入力します。パスワードは Agent にも\nアプリにも見えません。',
  payment: 'カードを使うときは、毎回あなたに確認します。\n登録したサイトでだけ使われ、\n番号はこのアプリに表示されません。',
  address: '登録したサイトの届け先や申し込みフォームの\n入力に使います。確認はありません。',
};

export function VaultScreen({ navigation, route }: RootScreenProps<'Vault'>) {
  const profile = vaultProfile(route.params?.profile);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(58);
  const vault = useVault(profile);
  const sources = useVaultSources(profile);
  const scopes = useVaultScopes();
  const scope = scopeOf(scopes, profile);
  const [tab, setTab] = useState<VaultKind>('login');
  const [q, setQ] = useState('');
  const [menu, setMenu] = useState(false);
  const pill = useRef<React.ComponentRef<typeof View>>(null);
  const [anchor, setAnchor] = useState<FloatingPopoverProps['anchor']>();
  const counts = useVaultCounts(scopes.map((s) => s.profile), menu);

  const openMenu = () => pill.current?.measureInWindow((x, y, width, height) => {
    setAnchor({ x, y, width, height });
    setMenu(true);
  });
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
    ? <Note icon="flask-conical" center style={{ marginTop: 16, paddingHorizontal: 20 }}>{`テスト中: ${TEST_PROFILE} の保管庫を表示しています`}</Note>
    : null;

  const header = (
    <ScreenHeader
      left={<HeaderBack label="Connectors に戻る" onPress={() => navigation.goBack()} />}
      center={
        <View ref={pill} collapsable={false} style={{ flexShrink: 1 }}>
          <Tap accessibilityLabel={`${scope.who}の保管庫。タップで切り替え`} accessibilityState={{ expanded: menu }} onPress={openMenu}
            style={{ height: 44, paddingLeft: 16, paddingRight: 12, borderRadius: 22, backgroundColor: theme.surface,
              boxShadow: theme.elev, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <ScopeMark scope={scope} small />
            <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('600'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{`${scope.who}の保管庫`}</Text>
            <Icon name="chevron-down" size={16} strokeWidth={2.4} color={theme.fg2} />
          </Tap>
        </View>
      }
      right={<HeaderCircleButton icon="plus" variant="inv" strokeWidth={2.3} label="追加" onPress={toAdd} />}
    />
  );
  const scopeMenu = (
    <FloatingPopover visible={menu} onClose={() => setMenu(false)} anchor={anchor} align="left" width={256} accessibilityLabel="だれの保管庫か">
      <ScrollView bounces={false} showsVerticalScrollIndicator={false} style={{ maxHeight: 6 * 52 + 12 }} contentContainerStyle={{ padding: 6 }}>
        {scopes.map((s) => {
          const on = s.profile === profile;
          const n = counts[s.profile];
          const count = n === undefined ? null : n ? `${n} 件` : '空';
          return (
            <LayerPress key={s.profile} radius={16} accessibilityRole="radio" accessibilityState={{ checked: on }}
              accessibilityLabel={`${s.label}の保管庫${count ? `、${count}` : ''}`}
              onPress={() => { setMenu(false); if (s.profile !== profile) { setQ(''); navigation.setParams({ profile: s.profile }); } }}
              style={{ height: 52, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <ScopeMark scope={s} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 20, color: theme.fg }}>{s.label}</Text>
                {count ? (
                  <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 12, lineHeight: 16, color: theme.fg2, ...TABULAR_NUMS }}>{count}</Text>
                ) : null}
              </View>
              {on ? <Icon name="check" size={18} strokeWidth={2.4} /> : null}
            </LayerPress>
          );
        })}
      </ScrollView>
    </FloatingPopover>
  );

  // ---------------------------------------------------------------- nothing yet: loading / offline / failed
  if (!vault.data) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <ScrollView refreshControl={refresh} showsVerticalScrollIndicator={false}
          contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: 24 + insets.bottom }}>
          {!connected ? (
            <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、保管庫の中身を\n表示します。'} />
          ) : vault.error ? (
            <EmptyState icon="circle-alert" title="読み込めませんでした" body={vault.error}>
              <View style={{ marginTop: 16 }}><RowPill label="もう一度試す" icon="refresh-cw" onPress={reloadAll} /></View>
            </EmptyState>
          ) : <Loading style={{ flex: 1 }} />}
          {testNote}
        </ScrollView>
        {header}
        {scopeMenu}
      </View>
    );
  }

  const all = filterEntries(vault.data, tab);
  const rows = filterEntries(vault.data, tab, q);
  const kind = KIND_LABEL[tab];

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView refreshControl={refresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: 24 + insets.bottom }}>
        <View style={{ paddingHorizontal: 16, gap: 8 }}>
          {!connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
          {error ? <Notice tone="error" text={error} action="再試行" onAction={reloadAll} /> : null}
          <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>保管庫の秘密情報は接続先の Hermes Gateway に送信・保存されます。信頼できる自分のサーバーでのみ使用してください。</Text>
          <SegmentedControl label="種類" options={TABS} value={tab} onChange={(t) => { setTab(t); setQ(''); }} stretch />
          {all.length ? <SearchField value={q} onChangeText={setQ} placeholder={`${kind}を検索`} /> : null}
        </View>
        <View style={{ height: 8 }} />

        {rows.length ? (
          <>
            {rows.map((e) => {
              const sub = entrySub(e, sourceName);
              return (
                <PressableRow key={e.id} accessibilityLabel={sub ? `${e.label}、${sub}` : e.label}
                  onPress={() => navigation.navigate('VaultItem', { id: e.id, profile })}
                  style={{ height: 68, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <KindTile kind={e.kind} />
                  <TwoLine title={e.label}>{sub}</TwoLine>
                  <Icon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
                </PressableRow>
              );
            })}
            <ShieldNote style={{ marginTop: 12, marginHorizontal: 16 }}>{NOTES[tab]}</ShieldNote>
            <View style={{ height: 20 }} />
          </>
        ) : all.length ? (
          <Text style={{ marginVertical: 48, paddingHorizontal: 40, textAlign: 'center', ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
            {`「${q.trim()}」に一致する${kind}はありません。`}
          </Text>
        ) : (
          <EmptyState title={`${scope.who}の${kind}はまだありません`}
            body={`保管庫は、Agent ごとに\n分かれています。\nここに入れたものだけを${scope.who}が使えます。`}
            mark={
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
                style={{ width: 72, height: 72, marginBottom: 10, borderRadius: 24, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="vault" size={32} strokeWidth={1.8} color={theme.fg2} />
              </View>
            }
            style={{ paddingBottom: 80 }}>
            {/* mock: a fill pill on the page (MainButton's secondary is fill2, a card colour) */}
            <Tap accessibilityLabel={`${kind}を追加`} onPress={toAdd}
              style={{ marginTop: 14, height: 48, paddingHorizontal: 22, borderRadius: 24, backgroundColor: theme.fill,
                flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="plus" size={18} strokeWidth={2.4} />
              <Text style={{ ...fontStyle('600'), fontSize: 15, lineHeight: 20, color: theme.fg }}>追加</Text>
            </Tap>
          </EmptyState>
        )}

        {testNote}
      </ScrollView>
      {header}
      {scopeMenu}
    </View>
  );
}

/** The default Agent's message-circle, an Agent's face or the test flask (22 dp box in the pill, 28 in the menu). */
function ScopeMark({ scope, small }: { scope: VaultScope; small?: boolean }) {
  const box = small ? 22 : 28;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: box, height: box, alignItems: 'center', justifyContent: 'center' }}>
      {scope.face ? <BotFace name={scope.face} size={small ? 30 : 36} />
        : <VaultIcon name={scope.icon ?? 'vault'} size={small ? 18 : 20} strokeWidth={small ? 2.2 : 2} />}
    </View>
  );
}
