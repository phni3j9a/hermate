// D-VaultItem / D-VaultAdd: add a login, a card or an address to a vault (new), or look at one (view). Secrets are
// input-only: they live in this screen's state, go out once through addVaultItem (or the billing-postal wrapper) and are cleared as soon as the call
// settles. The server has no update RPC and never returns a secret, so the view shows metadata only (never made-up
// digits or dates). A local item can be replaced by reusing the add form in this screen: the new item is saved first,
// then the user explicitly confirms and verifies identity before the old id is removed (never automatically).
// Layout follows design/mock PAGES.vaultadd / PAGES.vaultitem.
import { usePreventRemove } from '@react-navigation/native';
import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ConfirmDialog, EmptyState, FieldNote, HeaderBack, HeaderCircleButton, PressableRow, ScreenHeader, SegmentedControl, useHeaderPad,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { describeError } from '../../hermes/vault/secrets';
import {
  dateLabel, draftProblem, listVault, normalizeSite, removeVaultItem, vaultProfile, VAULT_KINDS, type VaultDraft,
  type VaultEntry,
} from '../../hermes/vault/vault-api';
import type { VaultKind } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { currentAccount } from '../../storage/account-data';
import { fontStyle, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import {
  Blank, DangerLink, Field, HeaderAction, Loading, MainButton, Note, Notice, PageHead, PageSlab, spaced,
} from '../connectors/parts';
import { SecretField, VaultIcon } from './parts';
import { useVault, useVaultSources } from './use-vault';
import { ShieldNote, scopeOf, useVaultScopes } from './vault-screen-parts';
import {
  addReplacementVaultItem, removeOldVaultItem, VAULT_REPLACE_BOTH_REMAIN, VAULT_REPLACE_KEEP_OLD, vaultReplaceBlock,
  vaultReplaceGuard, vaultReplaceGuardMessage, vaultReplaceSeed,
} from './vault-replace';
import {
  VAULT_BILLING_POSTAL_LABEL, VAULT_KIND_LABEL, VAULT_KIND_NOTES, VAULT_REPLACE_PAYMENT_REENTER, vaultItemFields,
  vaultItemNote, vaultReplaceLabel, type VaultDetailField,
} from './vault-ui-logic';
import { addVaultItemWithBillingPostalCode } from './vault-payment';

const EMPTY = {
  label: '', site: '', identifier: '', password: '', cardNumber: '', expiry: '', cvc: '', holder: '', billingPostalCode: '',
  postalCode: '', region: '', city: '', line1: '', line2: '', country: '日本',
};
type Form = typeof EMPTY;
/** The secret payload (every card and address field is secret on the server): it must not outlive a save attempt. */
const NO_SECRETS = {
  identifier: '', password: '', cardNumber: '', expiry: '', cvc: '', holder: '', billingPostalCode: '', postalCode: '', region: '',
  city: '', line1: '', line2: '', country: EMPTY.country,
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

// ---------------------------------------------------------------- add / replace form
function ItemNew({ navigation, profile, initialKind, replace, onReplaced, onCancelReplace, onReload }: {
  navigation: Nav; profile: string; initialKind?: VaultKind;
  /** When set, this form replaces a local item: kind is fixed and only its public metadata initializes the fields. */
  replace?: VaultEntry;
  onReplaced?: (newId: string) => void;
  onCancelReplace?: () => void;
  onReload?: () => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(60);
  const client = useHermesClient();
  const auth = useAuthState();
  const connected = auth.state === 'connected';
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const seed = replace ? vaultReplaceSeed(replace) : null;
  const replaceBlock = replace ? vaultReplaceBlock(replace, { testMode: TEST_PROFILE_ONLY, demo: auth.demo || currentAccount().demo }) : null;
  const [kind, setKind] = useState<VaultKind>(() => seed?.kind ?? initialKind ?? 'login');
  const [form, setForm] = useState<Form>(() => seed ? { ...EMPTY, label: seed.label, site: seed.site, identifier: seed.identifier } : EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof Form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  // a replace run that settles after this form closed leaves the parent alone
  const run = useRef(0);
  useEffect(() => () => { run.current += 1; }, []);
  const cancelRef = useRef<() => void>(() => {});
  const cancel = () => {
    if (replace) {
      setForm((f) => ({ ...f, ...NO_SECRETS }));
      onCancelReplace?.();
    } else navigation.goBack();
  };
  cancelRef.current = cancel;
  useEffect(() => {
    if (!replace) return;
    // device back discards the replacement draft and returns to the item detail (not out of the screen)
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { cancelRef.current(); return true; });
    return () => sub.remove();
  }, [replace]);
  usePreventRemove(!!replace, () => { cancelRef.current(); });

  const draft = toDraft(kind, form);
  const billingPostalCode = kind === 'payment' ? form.billingPostalCode : '';
  const problem = draftProblem(draft);
  const siteBad = !!form.site.trim() && !normalizeSite(form.site);
  const authorize = useStepUp(profile, kind, form, replace?.id);
  const save = async () => {
    if (!connected || problem || saving || (replace && replaceBlock)) return;
    if (replace) {
      const old = replace;
      if (!await authorize('保管庫の項目を入れ替える')) return;
      const n = ++run.current;
      // the draft is taken; the fields empty as the request leaves
      setForm((f) => ({ ...f, ...NO_SECRETS }));
      setSaving(true);
      setError(null);
      const result = await addReplacementVaultItem(
        () => addVaultItemWithBillingPostalCode(client, draft, billingPostalCode, profile), old.id,
      );
      if (n !== run.current) return;
      if (result.status === 'saved') {
        onReplaced?.(result.newId);
        return;
      }
      setSaving(false);
      onReload?.();
      setError(result.status === 'same-id'
        ? `サーバーから元と同じ ID が返ったため、入れ替えを完了できませんでした。\n${VAULT_REPLACE_KEEP_OLD}`
        : result.status === 'unknown'
          ? `保存できたか確認できませんでした。入れ替えを完了できませんでした。\n${VAULT_REPLACE_KEEP_OLD}`
          : `${describeError(result.error, '保存できませんでした')}\n${VAULT_REPLACE_KEEP_OLD}`);
      scroll.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    if (!await authorize('保管庫に項目を保存する')) return;
    // the draft is taken; the fields empty as the request leaves
    setForm((f) => ({ ...f, ...NO_SECRETS }));
    setSaving(true);
    setError(null);
    addVaultItemWithBillingPostalCode(client, draft, billingPostalCode, profile).then(
      () => navigation.goBack(),
      (e: unknown) => {
        setSaving(false);
        setError(describeError(e, '保存できませんでした'));
        scroll.current?.scrollTo({ y: 0, animated: true });
      },
    );
  };

  const tabs = VAULT_KINDS.map((value) => ({ value, label: VAULT_KIND_LABEL[value] }));
  const siteField = (
    <Field flat mono label="使うサイト" value={form.site} onChangeText={set('site')} placeholder="example.com" keyboardType="url"
      autoCapitalize="none" autoCorrect={false} autoComplete="off" error={siteBad}>
      {siteBad ? <FieldNote alert>サイトのアドレスを確かめてください</FieldNote>
        : <Note>このサイトでだけ使われます。ほかのサイトには入力されません。</Note>}
    </Field>
  );

  const fields = kind === 'login' ? (
    <>
      {siteField}
      <Field flat label="ユーザー名" value={form.identifier} onChangeText={set('identifier')} placeholder="メールアドレスや ID"
        autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no" />
      <SecretField flat mono label="パスワード" placeholder="パスワード" value={form.password} onChangeText={set('password')}
        onSubmitEditing={() => void save()}>
        <Note>保存すると、エージェントにもこのアプリにも見えなくなります。</Note>
      </SecretField>
    </>
  ) : kind === 'payment' ? (
    <>
      <SecretField flat mono numeric label="カード番号" placeholder="0000 0000 0000 0000" value={form.cardNumber}
        onChangeText={set('cardNumber')} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Field flat label="有効期限" value={form.expiry} onChangeText={(v) => set('expiry')(formatExpiry(v))} placeholder="月 / 年"
            keyboardType="number-pad" autoComplete="off" importantForAutofill="no" maxLength={9} />
        </View>
        <View style={{ flex: 1 }}>
          <SecretField flat mono numeric label="セキュリティコード" placeholder="3 桁" value={form.cvc} onChangeText={set('cvc')} />
        </View>
      </View>
      <Field flat label="名義（任意）" value={form.holder} onChangeText={set('holder')} placeholder="TARO YAMADA"
        autoCapitalize="characters" autoCorrect={false} autoComplete="off" importantForAutofill="no" />
      <Field flat label={VAULT_BILLING_POSTAL_LABEL} value={form.billingPostalCode} onChangeText={set('billingPostalCode')}
        placeholder="100-0001" autoComplete="off" autoCorrect={false} autoCapitalize="none" importantForAutofill="no" />
      {siteField}
    </>
  ) : (
    <>
      <Field flat label="郵便番号" value={form.postalCode} onChangeText={set('postalCode')} placeholder="100-0001" autoComplete="off" />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Field flat label="都道府県" value={form.region} onChangeText={set('region')} placeholder="例: 東京都" autoComplete="off" />
        </View>
        <View style={{ flex: 1 }}>
          <Field flat label="市区町村" value={form.city} onChangeText={set('city')} placeholder="例: 千代田区" autoComplete="off" />
        </View>
      </View>
      <Field flat label="番地" value={form.line1} onChangeText={set('line1')} placeholder="例: 丸の内 1-2-3" autoComplete="off" />
      <Field flat label="建物名（任意）" value={form.line2} onChangeText={set('line2')} placeholder="建物名と部屋番号" autoComplete="off" />
      <Field flat label="国" value={form.country} onChangeText={set('country')} autoComplete="off" />
      {siteField}
    </>
  );

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
        <PageHead title={replace ? '入れ替える' : '保管庫に追加'}
          subtitle={replace ? `${VAULT_KIND_LABEL[kind]}・元の項目は保存後に確認して削除します` : undefined} />
        <PageSlab style={{ paddingBottom: 24 + insets.bottom }}>
          {!connected || error || replaceBlock ? (
            <View style={{ gap: 8, marginBottom: 14 }}>
              {!connected ? <Notice tone="offline" text="サーバーにつながっていません。つながると保存できます。" /> : null}
              {replaceBlock ? <Notice tone="error" text={replaceBlock} /> : null}
              {error ? <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} /> : null}
            </View>
          ) : null}

          {replace ? (
            <Note icon="info" style={{ marginBottom: 14 }}>
              {`元の項目は残したまま、新しい内容を保存します。\n保存後、確認してから元の項目を削除します。\n${
                kind === 'payment' ? `${VAULT_REPLACE_PAYMENT_REENTER}\n` : ''}${VAULT_REPLACE_BOTH_REMAIN}`}
            </Note>
          ) : null}

          {replace ? null : (
            <SegmentedControl label="種類" options={tabs} value={kind}
              onChange={(k) => { if (k === kind) return; setKind(k); setError(null); setForm((f) => ({ ...f, ...NO_SECRETS })); }} stretch />
          )}

          <View style={{ marginTop: 14, gap: 16 }}>
            <Field flat label="名前" value={form.label} onChangeText={set('label')} maxLength={80}
              placeholder={kind === 'login' ? '例: レストラン予約' : kind === 'payment' ? '例: メインのカード' : '例: 自宅'} />
            {fields}
          </View>

          <ShieldNote style={{ marginTop: 16 }}>{VAULT_KIND_NOTES[kind]}</ShieldNote>
        </PageSlab>
      </ScrollView>

      <ScreenHeader
        left={<HeaderCircleButton icon="x" label={replace ? '入れ替えをやめる' : '追加をやめる'} onPress={cancel} />}
        right={<HeaderAction label="保存" disabled={!connected || problem !== null || saving || !!replaceBlock} busy={saving} onPress={save} />}
      />
    </KeyboardAvoidingView>
  );
}

// ---------------------------------------------------------------- view
const GONE: Record<VaultKind, string> = {
  login: 'エージェントはこのサイトに\nログインできなくなります。',
  payment: 'エージェントはこのカードを\n使えなくなります。',
  address: 'エージェントはこの住所を\n入力できなくなります。',
};

function DetailList({ fields, first }: { fields: VaultDetailField[]; first?: boolean }) {
  const { theme } = useTheme();
  return (
    <View style={{ marginTop: first ? 0 : 12, gap: 7 }}>
      {fields.map((f, i) => (
        <View key={`${f.label}:${i}`} accessible accessibilityLabel={`${f.label}、${f.value}`}
          style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
          <Text style={{ width: 124, flexShrink: 0, ...fontStyle('700'), fontSize: 15, lineHeight: 24, color: theme.fg2 }}>{f.label}</Text>
          <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {f.locked ? (
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <VaultIcon name="lock" size={15} strokeWidth={2} color={theme.fg2} />
              </View>
            ) : null}
            <Text selectable={!f.locked}
              style={{ flexShrink: 1, ...fontStyle('400', f.mono), fontSize: 15, lineHeight: 24, color: f.locked ? theme.fg2 : theme.fg }}>{f.value}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

interface ReplaceStart {
  entry: VaultEntry;
  profile: string;
  owner: string;
}

interface PendingReplace {
  old: VaultEntry;
  newId: string;
  profile: string;
  owner: string;
}

function ItemView({ navigation, id, profile }: { navigation: Nav; id: string; profile: string }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(60);
  const client = useHermesClient();
  const vault = useVault(profile);
  const sources = useVaultSources(profile);
  const scope = scopeOf(useVaultScopes(), profile);
  const auth = useAuthState();
  const [ask, setAsk] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<ReplaceStart | null>(null);
  const [pending, setPending] = useState<PendingReplace | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [replaceBusy, setReplaceBusy] = useState(false);
  const [replaceOutcome, setReplaceOutcome] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const alive = useRef(true);
  const live = useRef({ profile, id, owner: '' });
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const account = currentAccount();
  const demo = auth.demo || account.demo;
  // account epoch + account identity + target profile: any change discards a replace draft and blocks old deletion
  const ownerNow = [profile, demo ? 'demo' : 'account', account.scope ?? '', account.epoch,
    auth.origin ?? '', auth.username ?? '', auth.subject ?? ''].join('\n');
  live.current = { profile, id, owner: ownerNow };
  const entry: VaultEntry | undefined = vault.data?.find((e) => e.id === id);
  const activeReplace = replacing && replacing.profile === profile && replacing.entry.id === id && replacing.owner === ownerNow
    ? replacing : null;
  const activePending = pending && pending.profile === profile && pending.old.id === id && pending.owner === ownerNow
    ? pending : null;

  useEffect(() => {
    setReplacing(null);
    setPending(null);
    setConfirmOpen(false);
    setReplaceBusy(false);
    setReplaceOutcome(null);
  }, [profile, id, ownerNow]);

  const authorize = useStepUp(profile, entry, ask);
  const authorizeReplace = useStepUp(profile, activePending?.old.id, activePending?.newId, activePending?.owner);

  const startReplace = (target: VaultEntry) => {
    setReplaceOutcome(null);
    setReplacing({ entry: target, profile, owner: ownerNow });
  };
  const cancelReplace = () => setReplacing(null);
  const reloadVault = () => { void vault.reload(); };
  const handleReplaced = (newId: string) => {
    if (!activeReplace) return;
    setReplacing(null);
    setPending({ old: activeReplace.entry, newId, profile: activeReplace.profile, owner: activeReplace.owner });
    setConfirmOpen(true);
    setReplaceOutcome(null);
    void vault.reload();
  };

  const back = <HeaderBack onPress={() => navigation.goBack()} />;
  const refresh = (
    <RefreshControl refreshing={vault.refreshing} onRefresh={() => void vault.refresh()} progressViewOffset={top}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );

  if (activeReplace) {
    return (
      <ItemNew navigation={navigation} profile={profile} replace={activeReplace.entry}
        onReplaced={handleReplaced} onCancelReplace={cancelReplace} onReload={reloadVault} />
    );
  }

  if (!entry) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <ScrollView refreshControl={refresh} showsVerticalScrollIndicator={false}
          contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
          <PageHead title="保管庫" />
          <PageSlab style={{ flexGrow: 1, paddingBottom: 24 + insets.bottom }}>
            {replaceOutcome ? (
              <Notice tone={replaceOutcome.tone} text={replaceOutcome.text} action="閉じる" onAction={() => setReplaceOutcome(null)} style={{ marginBottom: 12 }} />
            ) : activePending ? (
              <Notice tone="info" text="新しい項目を保存しました。元の項目は見つかりません。" style={{ marginBottom: 12 }} />
            ) : null}
            {vault.data ? (
              <Blank title="この項目は見つかりません"
                action={<MainButton label="保管庫に戻る" tone="secondary" height={48} onPress={() => navigation.goBack()} style={{ marginTop: 12 }} />}>
                削除されたか、ほかの保管庫の項目です。
              </Blank>
            ) : !vault.connected ? (
              <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、この項目を表示します。'} />
            ) : vault.error ? (
              <EmptyState icon="circle-alert" title="読み込めませんでした" body={vault.error}>
                <View style={{ marginTop: 12 }}><MainButton label="もう一度試す" tone="secondary" height={48} onPress={() => void vault.reload()} /></View>
              </EmptyState>
            ) : <Loading />}
          </PageSlab>
        </ScrollView>
        <ScreenHeader left={back} />
      </View>
    );
  }

  const kind = entry.kind === 'other' ? null : entry.kind;
  const kindLabel = kind ? VAULT_KIND_LABEL[kind] : '項目';
  const kindNote = kind ? VAULT_KIND_NOTES[kind] : '秘密の情報は表示できません。';
  const manager = entry.local ? null : sources.data?.find((s) => s.name === entry.backend)?.displayName ?? entry.backend;
  const added = dateLabel(entry.createdAt);
  const fields = vaultItemFields(entry);
  const note = vaultItemNote(entry, manager);
  const replaceBlock = vaultReplaceBlock(entry, { testMode: TEST_PROFILE_ONLY, demo });
  const replaceLabel = vaultReplaceLabel(entry);
  const canReplace = vault.connected && replaceBlock === null && !replaceBusy && !removing;
  const storage = manager ?? `${spaced(scope.who)}の保管庫`;
  const info: VaultDetailField[] = [
    { label: '保管先', value: storage },
    ...(added ? [{ label: '追加した日', value: added }] : []),
  ];
  const remove = async () => {
    if (replaceBusy || removing) return;
    if (!await authorize('保管庫の項目を削除する')) return;
    setAsk(false);
    setRemoving(true);
    setFailure(null);
    removeVaultItem(client, entry.id, profile).then(
      () => { void vault.reload(); navigation.goBack(); },
      (e: unknown) => { setRemoving(false); setFailure(describeError(e, '削除できませんでした')); },
    );
  };
  const cancelReplacePending = () => {
    const p = activePending;
    setConfirmOpen(false);
    setPending(null);
    setReplaceOutcome({ tone: 'info', text: p
      ? `新しい項目を保存しました。元の項目「${p.old.label}」は残しています。`
      : '新しい項目を保存しました。元の項目は残しています。' });
  };
  const confirmReplace = async () => {
    const p = activePending;
    if (!p || replaceBusy) return;
    if (!await authorizeReplace('元の項目を削除して入れ替えを完了する')) return;
    if (!alive.current) return;
    setConfirmOpen(false);
    setReplaceBusy(true);
    setReplaceOutcome(null);
    let entries: VaultEntry[] | null = null;
    try { entries = await listVault(client, p.profile); } catch { entries = null; }
    if (!alive.current) return;
    if (currentAccount() !== account || live.current.id !== p.old.id || live.current.owner !== p.owner) return;
    const guard = vaultReplaceGuard(p.old, p.newId, p.profile, p.owner, { ...live.current, entries });
    const result = await removeOldVaultItem((oldId) => removeVaultItem(client, oldId, p.profile), guard, p.old.id);
    if (!alive.current) return;
    setReplaceBusy(false);
    setPending(null);
    if (result.status === 'removed') {
      void vault.reload();
      navigation.goBack();
      return;
    }
    void vault.reload();
    if (result.status === 'blocked') setReplaceOutcome({ tone: 'error', text: vaultReplaceGuardMessage(result.reason) });
    else if (result.status === 'not-removed') setReplaceOutcome({ tone: 'error', text: `元の項目を削除できませんでした。\n${VAULT_REPLACE_BOTH_REMAIN}\n保管庫で確認してください。` });
    else setReplaceOutcome({ tone: 'error', text: `${describeError(result.error, '削除できませんでした')}\n${VAULT_REPLACE_BOTH_REMAIN}\n保管庫で確認してください。` });
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView refreshControl={refresh} showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
        <PageHead title={entry.label} />
        <PageSlab style={{ paddingBottom: 24 + insets.bottom }}>
          {!vault.connected || failure || replaceOutcome || replaceBusy ? (
            <View style={{ marginBottom: 12, gap: 8 }}>
              {!vault.connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
              {replaceOutcome ? (
                <Notice tone={replaceOutcome.tone} text={replaceOutcome.text} action="閉じる" onAction={() => setReplaceOutcome(null)} />
              ) : null}
              {replaceBusy ? <Notice tone="info" text="元の項目を削除しています…" /> : null}
              {failure ? <Notice tone="error" text={failure} action="閉じる" onAction={() => setFailure(null)} /> : null}
            </View>
          ) : null}

          <DetailList fields={fields} first />
          <Notice tone="info" icon="eye-off" text={kindNote} style={{ marginTop: 14 }} />
          <DetailList fields={info} />
          <Note style={{ marginTop: 12 }}>{note}</Note>

          <View style={{ marginTop: 24, borderTopWidth: 1, borderTopColor: theme.line }}>
            <PressableRow accessibilityLabel={replaceLabel} accessibilityState={{ disabled: !canReplace }}
              disabled={!canReplace} onPress={() => startReplace(entry)}
              style={{ minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12,
                opacity: canReplace ? 1 : 0.45 }}>
              <VaultIcon name="pencil" size={21} strokeWidth={2} color={theme.fg} />
              <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{replaceLabel}</Text>
            </PressableRow>
            {entry.local ? (
              <View style={{ borderTopWidth: 1, borderTopColor: theme.line }}>
                <DangerLink row label={`この${kindLabel}を削除`} icon="trash-2" busy={removing || replaceBusy} onPress={() => setAsk(true)} style={{ alignSelf: 'stretch' }} />
              </View>
            ) : null}
          </View>
          {replaceBlock ? <Note style={{ marginTop: 8 }}>{replaceBlock}</Note> : null}
        </PageSlab>
      </ScrollView>

      <ScreenHeader left={back} />

      <ConfirmDialog
        visible={ask}
        title={`「${entry.label}」を削除しますか？`}
        body={`保管庫から消します。\n${kind ? GONE[kind] : 'エージェントは使えなくなります。'}\n元に戻せません。`}
        confirmLabel="削除する"
        confirmIcon="trash-2"
        onCancel={() => setAsk(false)}
        onConfirm={remove}
      />

      <ConfirmDialog
        visible={confirmOpen && !!activePending}
        title="入れ替えを完了しますか？"
        body={activePending
          ? `新しい項目を保存しました。\n入れ替えを完了するには、元の項目「${activePending.old.label}」を削除します。\n${VAULT_REPLACE_BOTH_REMAIN}\n元に戻せません。`
          : ''}
        confirmLabel="元の項目を削除"
        confirmIcon="trash-2"
        onCancel={cancelReplacePending}
        onConfirm={() => void confirmReplace()}
      />
    </View>
  );
}
