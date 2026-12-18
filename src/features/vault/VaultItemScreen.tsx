// D-VaultItem: add a login, a card or an address to a vault (new), or look at one (view). Secrets are input-only: they
// live in this screen's state, go out once through addVaultItem and are cleared as soon as the call settles. The
// server has no update RPC and never returns a secret, so the view shows metadata only and offers delete (local items).
import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Card, ConfirmDialog, EmptyState, FieldNote, HeaderBack, HeaderCircleButton, KeyValue, ScreenHeader, SegmentedControl, Separator,
  useHeaderPad,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import { describeError } from '../../hermes/vault/secrets';
import {
  addVaultItem, dateLabel, draftProblem, KIND_LABEL, normalizeSite, removeVaultItem, vaultProfile, VAULT_KINDS, type VaultDraft,
  type VaultEntry,
} from '../../hermes/vault/vault-api';
import type { VaultKind } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { DangerLink, Field, HeaderAction, Loading, Note, Notice, RowPill } from '../connectors/parts';
import { SecretField, VaultIcon } from './parts';
import { useVault, useVaultSources } from './use-vault';
import { ShieldNote, scopeOf, useVaultScopes } from './vault-screen-parts';

const TABS = VAULT_KINDS.map((value) => ({ value, label: KIND_LABEL[value] }));

const EMPTY = {
  label: '', site: '', identifier: '', password: '', cardNumber: '', expiry: '', cvc: '', holder: '',
  postalCode: '', region: '', city: '', line1: '', line2: '', country: '日本',
};
type Form = typeof EMPTY;
/** The secret payload (every card and address field is secret on the server): it must not outlive a save attempt. */
const NO_SECRETS = {
  identifier: '', password: '', cardNumber: '', expiry: '', cvc: '', holder: '', postalCode: '', region: '', city: '', line1: '',
  line2: '', country: EMPTY.country,
} satisfies Partial<Form>;

function toDraft(kind: VaultKind, f: Form): VaultDraft {
  if (kind === 'login') return { kind, label: f.label, site: f.site, identifier: f.identifier, password: f.password };
  if (kind === 'payment') return { kind, label: f.label, site: f.site, cardNumber: f.cardNumber, expiry: f.expiry, cvc: f.cvc, holder: f.holder };
  return { kind, label: f.label, site: f.site, postalCode: f.postalCode, region: f.region, city: f.city, line1: f.line1, line2: f.line2, country: f.country };
}

/** `1227` → `12 / 27` (the number pad has no slash). */
const formatExpiry = (v: string) => {
  const d = v.replace(/\D/g, '').slice(0, 6);
  return d.length > 2 ? `${d.slice(0, 2)} / ${d.slice(2)}` : d;
};

export function VaultItemScreen({ navigation, route }: RootScreenProps<'VaultItem'>) {
  const id = route.params?.id;
  const profile = vaultProfile(route.params?.profile);
  return id
    ? <ItemView navigation={navigation} id={id} profile={profile} />
    : <ItemNew navigation={navigation} profile={profile} initialKind={route.params?.initialKind} />;
}

type Nav = RootScreenProps<'VaultItem'>['navigation'];

// ---------------------------------------------------------------- new
function ItemNew({ navigation, profile, initialKind }: { navigation: Nav; profile: string; initialKind?: VaultKind }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [kind, setKind] = useState<VaultKind>(initialKind ?? 'login');
  const [form, setForm] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof Form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const draft = toDraft(kind, form);
  const problem = draftProblem(draft);
  const siteBad = !!form.site.trim() && !normalizeSite(form.site);
  const authorize = useStepUp(profile, kind, form);
  const save = async () => {
    if (problem || saving) return;
    if (!await authorize('保管庫に項目を保存する')) return;
    // the draft is taken; the fields empty as the request leaves
    setForm((f) => ({ ...f, ...NO_SECRETS }));
    setSaving(true);
    setError(null);
    addVaultItem(client, draft, profile).then(
      () => navigation.goBack(),
      (e: unknown) => {
        setSaving(false);
        setError(describeError(e, '保存できませんでした'));
        scroll.current?.scrollTo({ y: 0, animated: true });
      },
    );
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 24 + insets.bottom, gap: 16 }}>
        {/* a secret typed for another kind is not kept around */}
        <SegmentedControl label="種類" options={TABS} value={kind} onChange={(k) => { if (k === kind) return; setKind(k); setForm((f) => ({ ...f, ...NO_SECRETS })); }} stretch />
        {error ? <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} /> : null}

        <Field label="名前" value={form.label} onChangeText={set('label')} maxLength={80}
          placeholder={kind === 'login' ? '例: レストラン予約' : kind === 'payment' ? '例: メインのカード' : '例: 自宅'} />
        <Field label="使うサイト" mono left={<VaultIcon name="globe" size={18} color={theme.fg2} />} value={form.site} onChangeText={set('site')}
          placeholder="https://example.com" keyboardType="url" autoCapitalize="none" autoCorrect={false} autoComplete="off" error={siteBad}>
          {siteBad ? <FieldNote alert>サイトのアドレスを確かめてください</FieldNote>
            : <Note>このサイトでだけ使われます。ほかには入力されません。</Note>}
        </Field>

        {kind === 'login' ? (
          <>
            <Field label="ユーザー名" value={form.identifier} onChangeText={set('identifier')} placeholder="メールアドレスや ID"
              autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no" />
            <SecretField label="パスワード" placeholder="パスワード" value={form.password} onChangeText={set('password')}>
              <Note>保存すると、Agent にもこのアプリにも見えなくなります。</Note>
            </SecretField>
          </>
        ) : kind === 'payment' ? (
          <>
            <SecretField label="カード番号" mono numeric left={<VaultIcon name="credit-card" size={18} color={theme.fg2} />} placeholder="0000 0000 0000 0000" value={form.cardNumber} onChangeText={set('cardNumber')} />
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Field label="有効期限" value={form.expiry} onChangeText={(v) => set('expiry')(formatExpiry(v))} placeholder="月 / 年"
                  keyboardType="number-pad" autoComplete="off" importantForAutofill="no" maxLength={9} />
              </View>
              <View style={{ flex: 1 }}>
                <SecretField label="セキュリティコード" numeric placeholder="3 桁" value={form.cvc} onChangeText={set('cvc')} />
              </View>
            </View>
            <Field label="名義（任意）" value={form.holder} onChangeText={set('holder')} placeholder="TARO YAMADA"
              autoCapitalize="characters" autoCorrect={false} autoComplete="off" importantForAutofill="no" />
            <ShieldNote>{'カードを使うときは、毎回あなたに確認します。\nルーティンなど確認できない\n場面では使いません。'}</ShieldNote>
          </>
        ) : (
          <>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Field label="郵便番号" value={form.postalCode} onChangeText={set('postalCode')} placeholder="123-4567" autoComplete="off" />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="都道府県" value={form.region} onChangeText={set('region')} placeholder="例: 東京都" autoComplete="off" />
              </View>
            </View>
            <Field label="市区町村" value={form.city} onChangeText={set('city')} placeholder="例: 千代田区" autoComplete="off" />
            <Field label="番地" value={form.line1} onChangeText={set('line1')} placeholder="例: 丸の内 1-2-3" autoComplete="off" />
            <Field label="建物名（任意）" value={form.line2} onChangeText={set('line2')} placeholder="建物名と部屋番号" autoComplete="off" />
            <Field label="国" value={form.country} onChangeText={set('country')} autoComplete="off" />
          </>
        )}
      </ScrollView>

      <ScreenHeader
        title="保管庫に追加"
        left={<HeaderCircleButton icon="x" label="追加をやめる" onPress={() => navigation.goBack()} />}
        right={<HeaderAction label="保存" disabled={problem !== null} busy={saving} onPress={save} />}
      />
    </KeyboardAvoidingView>
  );
}

// ---------------------------------------------------------------- view
const SECRET_NOUN: Record<VaultKind, string> = { login: 'パスワード', payment: 'カード情報', address: '住所' };
const GONE: Record<VaultKind, string> = {
  login: 'Agent はこのサイトに\nログインできなくなります。',
  payment: 'Agent はこのカードを\n使えなくなります。',
  address: 'Agent はこの住所を\n入力できなくなります。',
};

function ItemView({ navigation, id, profile }: { navigation: Nav; id: string; profile: string }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const vault = useVault(profile);
  const sources = useVaultSources(profile);
  const scope = scopeOf(useVaultScopes(), profile);
  const [ask, setAsk] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const entry: VaultEntry | undefined = vault.data?.find((e) => e.id === id);
  const authorize = useStepUp(profile, entry, ask);

  const back = <HeaderBack label="保管庫に戻る" onPress={() => navigation.goBack()} />;
  const refresh = (
    <RefreshControl refreshing={vault.refreshing} onRefresh={() => void vault.refresh()} progressViewOffset={top}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );

  if (!entry) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <ScrollView refreshControl={refresh} showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingHorizontal: 16, paddingBottom: 24 + insets.bottom }}>
          {vault.data ? (
            <EmptyState icon="circle-alert" title="この項目は見つかりません" body={'削除されたか、\nほかの保管庫の項目です。'}>
              <View style={{ marginTop: 16 }}><RowPill label="保管庫に戻る" icon="arrow-left" onPress={() => navigation.goBack()} /></View>
            </EmptyState>
          ) : !vault.connected ? (
            <EmptyState icon="cloud-off" title="サーバーにつながっていません" body="つながると、この項目を表示します。" />
          ) : vault.error ? (
            <EmptyState icon="circle-alert" title="読み込めませんでした" body={vault.error}>
              <View style={{ marginTop: 16 }}><RowPill label="もう一度試す" icon="refresh-cw" onPress={() => void vault.reload()} /></View>
            </EmptyState>
          ) : <Loading style={{ flex: 1 }} />}
        </ScrollView>
        <ScreenHeader title="保管庫" left={back} />
      </View>
    );
  }

  const kind = entry.kind === 'other' ? null : entry.kind;
  const kindLabel = kind ? KIND_LABEL[kind] : '項目';
  const manager = entry.local ? null : sources.data?.find((s) => s.name === entry.backend)?.displayName ?? entry.backend;
  const added = dateLabel(entry.createdAt);
  const remove = async () => {
    if (!await authorize('保管庫の項目を削除する')) return;
    setAsk(false);
    setRemoving(true);
    setFailure(null);
    removeVaultItem(client, entry.id, profile).then(
      () => { void vault.reload(); navigation.goBack(); },
      (e: unknown) => { setRemoving(false); setFailure(describeError(e, '削除できませんでした')); },
    );
  };
  const fields: [string, string | null, boolean][] = [
    ['名前', entry.label, false],
    ['使うサイト', entry.origin, true],
    ...(entry.kind === 'login' ? [['ユーザー名', entry.identifier, true] as [string, string | null, boolean]] : []),
  ];

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView refreshControl={refresh} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 24 + insets.bottom }}>
        {!vault.connected || failure ? (
          <View style={{ marginBottom: 12, gap: 8 }}>
            {!vault.connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
            {failure ? <Notice tone="error" text={failure} action="閉じる" onAction={() => setFailure(null)} /> : null}
          </View>
        ) : null}

        <Card>
          {fields.filter(([, value]) => value).map(([label, value, mono]) => (
            <React.Fragment key={label}>
              <View accessible accessibilityLabel={`${label}、${value}`} style={{ minHeight: 64, paddingHorizontal: 16, paddingVertical: 10, justifyContent: 'center', gap: 2 }}>
                <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
                <Text selectable numberOfLines={2}
                  style={{ ...fontStyle('400', mono), fontSize: mono ? 14 : 16, lineHeight: 22, color: theme.fg }}>{value}</Text>
              </View>
              <Separator />
            </React.Fragment>
          ))}
          <View accessible accessibilityLabel={`${kind ? SECRET_NOUN[kind] : '中身'}、保存済み`}
            style={{ minHeight: 64, paddingHorizontal: 16, paddingVertical: 10, justifyContent: 'center', gap: 2 }}>
            <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{kind ? SECRET_NOUN[kind] : '中身'}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <VaultIcon name="lock" size={16} strokeWidth={2} color={theme.fg2} />
              <Text style={{ ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg2 }}>保存済み</Text>
            </View>
          </View>
        </Card>
        <Note style={{ marginTop: 8 }}>
          {manager ? `${manager} の項目です。変えるときは ${manager} で行います。`
            : `保存した${kind ? SECRET_NOUN[kind] : '中身'}は表示できません。\n変えるときは、削除してから追加し直します。`}
        </Note>

        <Card style={{ marginTop: 20 }}>
          <View style={{ paddingVertical: 4, paddingHorizontal: 16 }}>
            <KeyValue label="保管先" first>
              <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{manager ?? `${scope.who}の保管庫`}</Text>
            </KeyValue>
            {added ? (
              <KeyValue label="追加">
                <Text style={{ ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg, ...TABULAR_NUMS }}>{added}</Text>
              </KeyValue>
            ) : null}
            {entry.hasOtp ? (
              <KeyValue label="2 段階認証コード">
                <Text style={{ ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg }}>あり</Text>
              </KeyValue>
            ) : null}
          </View>
        </Card>

        {entry.local ? (
          <DangerLink label={`この${kindLabel}を削除`} icon="trash-2" busy={removing} onPress={() => setAsk(true)} style={{ marginTop: 8 }} />
        ) : null}
      </ScrollView>

      <ScreenHeader title={kindLabel} left={back} />

      <ConfirmDialog
        visible={ask}
        title={`${kindLabel}を削除しますか？`}
        body={`保管庫から消します。\n${kind ? GONE[kind] : 'Agent は使えなくなります。'}\n元に戻せません。`}
        confirmLabel="削除する"
        confirmIcon="trash-2"
        onCancel={() => setAsk(false)}
        onConfirm={remove}
      />
    </View>
  );
}
