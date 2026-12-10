// D-Vault: the logins, cards and addresses a vault keeps (metadata only — no secret ever comes back from the server),
// whose vault it is (chat or a Bot; only the test profile under TEST_PROFILE_ONLY), the lock state of the password
// managers it also reads, and the ways to the managers and the API keys. Items open in D-VaultItem; + adds one.
import React, { useEffect, useState } from 'react';
import { Animated, BackHandler, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BotFace, EmptyState, HeaderBack, HeaderCircleButton, PressableRow, ScreenHeader, SegmentedControl, Tap, useHeaderPad, usePresence,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { describeError } from '../../hermes/vault/secrets';
import {
  entrySub, filterEntries, KIND_LABEL, lockSource, vaultProfile, VAULT_KINDS, type VaultSourceRow,
} from '../../hermes/vault/vault-api';
import type { VaultKind } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { useTheme } from '../../theme';
import { Icon, type ConnectorIconName } from '../connectors/icons';
import { IconTile, LayerPress, Loading, MainButton, Note, Notice, RowPill, SearchField, Section, TwoLine } from '../connectors/parts';
import { VaultIcon } from './parts';
import { UnlockSheet } from './UnlockSheet';
import { useVault, useVaultSources } from './use-vault';
import { KindTile, ShieldNote, scopeOf, useVaultScopes, type VaultScope } from './vault-screen-parts';

const TABS = VAULT_KINDS.map((value) => ({ value, label: KIND_LABEL[value] }));
const NOTES: Record<VaultKind, string> = {
  login: 'ログインするときに、ここから直接ページに\n入力します。パスワードは Bot にも\nアプリにも見えません。',
  payment: 'カードを使うときは、毎回あなたに確認します。\n登録したサイトでだけ使われ、\n番号はこのアプリに表示されません。',
  address: '登録したサイトの届け先や申し込みフォームの\n入力に使います。確認はありません。',
};
const LINKS: [ConnectorIconName, string, string, 'Managers' | 'ApiKeys'][] = [
  ['key-round', 'パスワード管理', '1Password や Bitwarden のログインを使う', 'Managers'],
  ['key-square', 'API キー', 'スキルやツールが使うキー', 'ApiKeys'],
];

export function VaultScreen({ navigation, route }: RootScreenProps<'Vault'>) {
  const profile = vaultProfile(route.params?.profile);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(58);
  const client = useHermesClient();
  const vault = useVault(profile);
  const sources = useVaultSources(profile);
  const scopes = useVaultScopes();
  const scope = scopeOf(scopes, profile);
  const [tab, setTab] = useState<VaultKind>('login');
  const [q, setQ] = useState('');
  const [menu, setMenu] = useState(false);
  const [unlocking, setUnlocking] = useState<VaultSourceRow | null>(null);
  const [locking, setLocking] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const reloadAll = () => { void vault.reload(); void sources.reload(); };
  const refreshAll = () => { void vault.refresh(); void sources.refresh(); };
  const toAdd = () => navigation.navigate('VaultItem', { profile, initialKind: tab });
  const lock = (s: VaultSourceRow) => {
    setLocking(s.name);
    setFailure(null);
    lockSource(client, s.name, profile).then(
      () => { setLocking(null); reloadAll(); },
      (e: unknown) => { setLocking(null); setFailure(describeError(e, 'ロックできませんでした')); },
    );
  };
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
      left={<HeaderBack label="コネクタに戻る" onPress={() => navigation.goBack()} />}
      center={
        <Tap accessibilityLabel={`${scope.who}の保管庫。タップで切り替え`} accessibilityState={{ expanded: menu }} onPress={() => setMenu((v) => !v)}
          style={{ flexShrink: 1, height: 44, paddingLeft: 16, paddingRight: 12, borderRadius: 22, backgroundColor: theme.surface,
            boxShadow: theme.elev, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <ScopeMark scope={scope} small />
          <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, fontWeight: '600', color: theme.fg }}>{`${scope.who}の保管庫`}</Text>
          <Icon name="chevron-down" size={16} strokeWidth={2.4} color={theme.fg2} />
        </Tap>
      }
      right={<HeaderCircleButton icon="plus" variant="inv" strokeWidth={2.3} label="追加" onPress={toAdd} />}
    />
  );
  const overlays = (
    <>
      <ScopeMenu visible={menu} scopes={scopes} current={profile} onClose={() => setMenu(false)}
        onPick={(p) => { setMenu(false); if (p !== profile) { setQ(''); navigation.setParams({ profile: p }); } }} />
      <UnlockSheet source={unlocking} profile={profile} onClose={() => setUnlocking(null)}
        onDone={() => { setUnlocking(null); reloadAll(); }} />
    </>
  );
  const links = (
    <>
      <Section title="ほかの鍵" style={{ marginTop: 8 }} />
      {LINKS.map(([icon, title, sub, to]) => (
        <PressableRow key={to} accessibilityLabel={`${title}、${sub}`}
          onPress={() => (to === 'Managers' ? navigation.navigate('Managers', { profile }) : navigation.navigate('ApiKeys'))}
          style={{ height: 68, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconTile icon={icon} />
          <TwoLine title={title}>{sub}</TwoLine>
          <Icon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
        </PressableRow>
      ))}
    </>
  );

  // ---------------------------------------------------------------- nothing yet: loading / offline / failed
  if (!vault.data) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <ScrollView refreshControl={refresh} contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: 24 + insets.bottom }}>
          {!connected ? (
            <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、保管庫の中身を\n表示します。'} />
          ) : vault.error ? (
            <EmptyState icon="circle-alert" title="読み込めませんでした" body={vault.error}>
              <View style={{ marginTop: 16 }}><RowPill label="もう一度試す" icon="refresh-cw" onPress={reloadAll} /></View>
            </EmptyState>
          ) : <Loading style={{ flex: 1 }} />}
          {links}
          {testNote}
        </ScrollView>
        {header}
        {overlays}
      </View>
    );
  }

  const all = filterEntries(vault.data, tab);
  const rows = filterEntries(vault.data, tab, q);
  const kind = KIND_LABEL[tab];
  // the managers this vault reads: locked ones can be unlocked here, unlocked ones locked again
  const managers = (sources.data ?? []).filter((s) => s.external && (s.state === 'locked' || s.state === 'unlocked'));

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView refreshControl={refresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: 24 + insets.bottom }}>
        <View style={{ paddingHorizontal: 16, gap: 8 }}>
          {!connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
          {error ? <Notice tone="error" text={error} action="再試行" onAction={reloadAll} /> : null}
          {failure ? <Notice tone="error" text={failure} action="閉じる" onAction={() => setFailure(null)} /> : null}
          <SegmentedControl label="種類" options={TABS} value={tab} onChange={(t) => { setTab(t); setQ(''); }} stretch />
          {all.length ? <SearchField value={q} onChangeText={setQ} placeholder={`${kind}を検索`} /> : null}
          {managers.map((s) => {
            const locked = s.state === 'locked';
            return (
              <View key={s.name} accessibilityLiveRegion="polite"
                style={{ minHeight: 52, paddingLeft: 14, paddingRight: 6, borderRadius: 16, backgroundColor: theme.fill,
                  flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <VaultIcon name={locked ? 'lock' : 'lock-open'} size={17} strokeWidth={2.2} color={theme.fg2} />
                <Text style={{ flex: 1, paddingVertical: 8, fontSize: 13.5, lineHeight: 20, color: theme.fg }}>
                  {locked ? `${s.displayName} はロック中` : `${s.displayName} · 解除済み`}
                </Text>
                <RowPill onCard label={locked ? '解除' : 'ロック'} busy={locking === s.name} disabled={!connected}
                  accessibilityLabel={locked ? `${s.displayName} のロックを解除` : `${s.displayName} をロック`}
                  onPress={() => (locked ? setUnlocking(s) : lock(s))} />
              </View>
            );
          })}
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
          <Text style={{ marginVertical: 48, paddingHorizontal: 40, textAlign: 'center', fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
            {`「${q.trim()}」に一致する${kind}はありません。`}
          </Text>
        ) : (
          <EmptyState title={`${scope.who}の${kind}はまだありません`}
            body={`保管庫は、チャットと Bot ごとに\n分かれています。\nここに入れたものだけを${scope.who}が使えます。`}
            mark={
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
                style={{ width: 72, height: 72, marginBottom: 10, borderRadius: 24, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="vault" size={32} strokeWidth={1.8} color={theme.fg2} />
              </View>
            }
            style={{ paddingVertical: 40 }}>
            <MainButton label="追加" icon="plus" tone="secondary" height={48} accessibilityLabel={`${kind}を追加`} onPress={toAdd}
              style={{ marginTop: 14, alignSelf: 'center', paddingHorizontal: 22 }} />
          </EmptyState>
        )}

        {links}
        {testNote}
      </ScrollView>
      {header}
      {overlays}
    </View>
  );
}

/** Chat's message-circle, a Bot's face or the test flask (22 dp box in the pill, 28 in the menu). */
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

/** The scope popover (256 wide under the pill); a clear veil behind it closes it, as does the back button. */
function ScopeMenu({ visible, ...rest }: { visible: boolean; scopes: VaultScope[]; current: string; onClose: () => void; onPick: (profile: string) => void }) {
  const { mounted, progress } = usePresence(visible, 140);
  return mounted ? <ScopeList visible={visible} progress={progress} {...rest} /> : null;
}

function ScopeList({ visible, progress, scopes, current, onClose, onPick }: {
  visible: boolean; progress: Animated.Value; scopes: VaultScope[]; current: string; onClose: () => void; onPick: (profile: string) => void;
}) {
  const { theme } = useTheme();
  const top = useHeaderPad(58);
  const { width } = useWindowDimensions();
  const w = Math.min(256, width - 24);
  useEffect(() => {
    if (!visible) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => back.remove();
  }, [visible, onClose]);
  return (
    <Animated.View pointerEvents={visible ? 'box-none' : 'none'} style={[StyleSheet.absoluteFill, { zIndex: 50 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="閉じる" onPress={onClose} style={StyleSheet.absoluteFill} />
      <Animated.View accessibilityViewIsModal accessibilityRole="menu" accessibilityLabel="だれの保管庫か"
        style={{ position: 'absolute', top, left: (width - w) / 2, width: w, maxHeight: 6 * 52 + 12,
          padding: 6, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev2, opacity: progress,
          transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] }}>
        <ScrollView bounces={false}>
          {scopes.map((s) => {
            const on = s.profile === current;
            return (
              <LayerPress key={s.profile} radius={16} accessibilityRole="radio" accessibilityState={{ checked: on }}
                accessibilityLabel={`${s.label}の保管庫`} onPress={() => onPick(s.profile)}
                style={{ height: 52, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <ScopeMark scope={s} />
                <Text numberOfLines={1} style={{ flex: 1, fontSize: 15, fontWeight: '500', lineHeight: 20, color: theme.fg }}>{s.label}</Text>
                {on ? <Icon name="check" size={18} strokeWidth={2.4} /> : null}
              </LayerPress>
            );
          })}
        </ScrollView>
      </Animated.View>
    </Animated.View>
  );
}
