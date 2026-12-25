// D-VaultItem / D-VaultAdd: add a login, a card or an address to one or several vaults (new), or look at one (view).
// Secrets are input-only: they live in this screen's state, go out once through addVaultItem / the billing-postal
// wrapper and are cleared as soon as the call starts. The server has no update RPC and never returns a secret, so
// the view shows metadata only (never made-up digits or dates). A local item can be replaced by reusing the add form:
// the new item is saved first, then the user explicitly confirms and verifies identity before the old id is removed
// (never automatically). In the cross-agent view, local copies with the same public metadata share a 保管先 list
// (faces, names, added dates); 別のエージェントにも追加 copies only public metadata and asks for secrets again,
// 入れ替える selects one owning vault when there are several, and 削除 can target one or all copies sequentially.
import { usePreventRemove } from '@react-navigation/native';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BackHandler, Platform, RefreshControl, ScrollView, Text, ToastAndroid, View } from 'react-native';
import {
  BottomSheet, ConfirmDialog, CrewPicker, DangerButton, EmptyState, FieldNote, MockPage, PressableRow, SecondaryButton,
  SegmentedControl, Tap,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { displayName } from '../../hermes/bots/bot-meta';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { describeError } from '../../hermes/vault/secrets';
import {
  dateLabel, draftProblem, listVault, normalizeSite, removeVaultItem, vaultProfile, VAULT_KINDS, type VaultDraft,
  type VaultEntry,
} from '../../hermes/vault/vault-api';
import type { VaultKind } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { currentAccount } from '../../storage/account-data';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { BotAvatar } from '../bots/BotAvatar';
import {
  Blank, DangerLink, Field, Loading, MainButton, Note, Notice, spaced,
} from '../connectors/parts';
import { covered } from '../lock/lock-logic';
import { getLock } from '../lock/lock-store';
import { useStepUp } from '../lock/use-step-up';
import { SecretField, VaultIcon } from './parts';
import { invalidateVaultCache, useAllVaults, useVaultSources } from './use-vault';
import { ShieldNote, useVaultProfiles } from './vault-screen-parts';
import {
  addReplacementVaultItem, removeOldVaultItem, VAULT_REPLACE_BOTH_REMAIN, VAULT_REPLACE_KEEP_OLD, vaultReplaceBlock,
  vaultReplaceGuard, vaultReplaceGuardMessage, vaultReplaceSeed,
} from './vault-replace';
import {
  VAULT_BILLING_POSTAL_LABEL, VAULT_KIND_LABEL, VAULT_KIND_NOTES, VAULT_REPLACE_PAYMENT_REENTER, vaultItemFields,
  vaultItemNote, vaultReplaceLabel, type VaultDetailField,
} from './vault-ui-logic';
import { addVaultItemWithBillingPostalCode } from './vault-payment';
import {
  VAULT_ADD_TO_OTHERS_LABEL, VAULT_COPY_UNOWNED_NOTE, vaultCopyInfo, vaultCopyNote, vaultCopySeed, vaultGroupCopies,
  vaultProfileNames, type VaultOwnerEntry,
} from './vault-groups';
import {
  runVaultBatchAdd, VAULT_BATCH_COPY_NOTE, VAULT_BATCH_ERROR_FALLBACK, VAULT_BATCH_STOP_TEXT, VAULT_BATCH_UNKNOWN,
  VAULT_CLEAR_ALL_LABEL, VAULT_SELECT_ALL_LABEL, vaultBatchBlockReason, vaultBatchSaveLabel, vaultBatchToggle,
  vaultSelectedCountLabel, type VaultBatchGuardSnapshot, type VaultBatchRunResult,
} from './vault-batch-add';
import {
  runVaultBatchDelete, VAULT_BATCH_DELETE_FALLBACK, VAULT_BATCH_DELETE_UNKNOWN, type VaultBatchDeleteResult,
  type VaultBatchDeleteTarget,
} from './vault-batch-delete';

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

type Nav = RootScreenProps<'VaultItem'>['navigation'];

// A blur is terminal for this operation, even if the screen regains focus before the RPC settles.
// Lock snapshots are immutable, so a lock/unlock cycle also invalidates the original grant.
function useVaultWriteGuard(navigation: Nav) {
  const client = useHermesClient();
  const account = currentAccount();
  const connectedAt = client.getSnapshot().lastConnectedAt;
  const alive = useRef(false);
  const blur = useRef(0);
  useLayoutEffect(() => {
    alive.current = true;
    const off = navigation.addListener('blur', () => { blur.current++; });
    return () => { alive.current = false; blur.current++; off(); };
  }, [navigation]);

  const begin = () => {
    const generation = blur.current;
    const lock = getLock();
    return (): VaultBatchGuardSnapshot => {
      const live = client.getSnapshot();
      return {
        accountMatches: currentAccount() === account && !account.demo && !live.demo,
        connected: live.state === 'connected' && live.lastConnectedAt === connectedAt,
        focused: alive.current && generation === blur.current && navigation.isFocused(),
        unlocked: lock === getLock() && !covered(lock) && !lock.celebrating,
        profiles: vaultProfileNames(live.profiles),
      };
    };
  };
  return { alive, begin, cancel: () => { blur.current++; } };
}

export function VaultItemScreen({ navigation, route }: RootScreenProps<'VaultItem'>) {
  const id = route.params?.id;
  const profile = TEST_PROFILE_ONLY ? TEST_PROFILE : vaultProfile(route.params?.profile);
  const { demo } = useAuthState();
  const key = JSON.stringify([currentAccount().epoch, demo, profile, id]);
  return id
    ? <ItemView key={key} navigation={navigation} id={id} profile={profile} />
    : <ItemNew key={key} navigation={navigation} profile={profile} initialKind={route.params?.initialKind} all={route.params?.all} />;
}

// ---------------------------------------------------------------- add / replace / copy form
function ItemNew({ navigation, profile, initialKind, all, replace, copyFrom, copyTargets, onReplaced, onCancelReplace, onCancelCopy }: {
  navigation: Nav; profile: string; initialKind?: VaultKind; all?: boolean;
  /** When set, this form replaces a local item: kind is fixed and only its public metadata initializes the fields. */
  replace?: VaultEntry;
  /** When set, this form adds a copy to the unowned profiles in `copyTargets`. */
  copyFrom?: VaultEntry;
  copyTargets?: readonly string[];
  onReplaced?: (newId: string) => void;
  onCancelReplace?: () => void;
  onCancelCopy?: () => void;
}) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const auth = useAuthState();
  const connected = auth.state === 'connected';
  const profileRows = useVaultProfiles();
  const { alive, begin, cancel: abort } = useVaultWriteGuard(navigation);
  const replaceMode = !!replace;
  const copyMode = !!copyFrom;
  const account = currentAccount();
  const demo = auth.demo || account.demo;
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const seed = replace ? vaultReplaceSeed(replace) : copyFrom ? vaultCopySeed(copyFrom) : null;
  const replaceBlock = replace ? vaultReplaceBlock(replace, { testMode: TEST_PROFILE_ONLY, demo }) : null;
  const demoBlock = !replaceMode && demo ? 'デモモードでは保存できません' : null;
  const [kind, setKind] = useState<VaultKind>(() => seed?.kind ?? initialKind ?? 'login');
  const [form, setForm] = useState<Form>(() => seed ? { ...EMPTY, label: seed.label, site: seed.site, identifier: seed.identifier } : EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [batchResult, setBatchResult] = useState<VaultBatchRunResult | null>(null);
  const set = (key: keyof Form) => (value: string) => {
    if (!saving) setForm((f) => ({ ...f, [key]: value }));
  };

  const isTest = TEST_PROFILE_ONLY;
  const [retryTargets, setRetryTargets] = useState<string[] | null>(null);
  const availableRows = profileRows.filter(({ name }) =>
    (!replaceMode || name === profile) && (!copyMode || copyTargets?.includes(name)) && (!retryTargets || retryTargets.includes(name)));
  const availableNames = availableRows.map((row) => row.name);
  const [selected, setSelected] = useState<string[] | null>(null);
  // Seed only once; a newly discovered agent must never silently become a destination.
  if (!selected && availableNames.length) {
    setSelected(copyMode || all ? availableNames : [profile]);
  }
  const targets = availableNames.filter((name) => selected?.includes(name));

  const toggleTarget = (name: string) => {
    if (replaceMode || isTest || saving) return;
    setSelected((prev) => vaultBatchToggle(prev ?? [], name, availableNames));
  };
  const selectAllTargets = () => {
    if (replaceMode || isTest || saving) return;
    setSelected([...availableNames]);
  };
  const clearTargets = () => {
    if (replaceMode || isTest || saving) return;
    setSelected([]);
  };

  const draft = toDraft(kind, form);
  const billingPostalCode = kind === 'payment' ? form.billingPostalCode : '';
  const problem = draftProblem(draft);
  const siteBad = !!form.site.trim() && !normalizeSite(form.site);
  const selectedKey = JSON.stringify(targets);
  const authorize = useStepUp(
    account, auth.lastConnectedAt, connected, profile, kind, form, selectedKey, replace?.id ?? copyFrom?.id ?? '', replaceMode ? 'replace' : copyMode ? 'copy' : all ? 'all' : 'add',
  );
  const busyRef = useRef(false);
  const nameOf = (name: string) => {
    const row = profileRows.find((candidate) => candidate.name === name);
    return row ? displayName(row) : name;
  };
  const namesOf = (list: readonly string[]) => [...new Set(list)].map(nameOf).join('、');

  const cancel = () => {
    abort();
    if (replaceMode) {
      setForm((f) => ({ ...f, ...NO_SECRETS }));
      onCancelReplace?.();
    } else if (copyMode) {
      setForm((f) => ({ ...f, ...NO_SECRETS }));
      onCancelCopy?.();
    } else navigation.goBack();
  };
  const cancelRef = useRef<() => void>(() => {});
  cancelRef.current = cancel;
  useEffect(() => {
    if (!replaceMode && !copyMode) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { cancelRef.current(); return true; });
    return () => sub.remove();
  }, [replaceMode, copyMode]);
  usePreventRemove(replaceMode, () => { cancelRef.current(); });

  const save = async () => {
    if (busyRef.current || saving || !connected || problem || demo || replaceBlock || !targets.length) return;
    busyRef.current = true;
    try {
      if (!await authorize(replace ? '保管庫の項目を入れ替える' : '保管庫に項目を保存する')) return;
      const snapshot = begin();
      const blocked = vaultBatchBlockReason(snapshot(), targets[0]);
      if (blocked) {
        setError(VAULT_BATCH_STOP_TEXT[blocked]);
        scroll.current?.scrollTo({ y: 0, animated: true });
        return;
      }
      setForm((f) => ({ ...f, ...NO_SECRETS }));
      setSaving(true);
      setError(null);
      setBatchResult(null);
      if (replace) {
        const result = await addReplacementVaultItem(
          () => addVaultItemWithBillingPostalCode(client, draft, billingPostalCode, profile), replace.id,
        );
        if (currentAccount() !== account) return;
        invalidateVaultCache([profile]);
        if (!alive.current) return;
        setSaving(false);
        if (result.status === 'saved' && !vaultBatchBlockReason(snapshot(), profile)) {
          onReplaced?.(result.newId);
          return;
        }
        const reason = result.status === 'same-id' ? 'サーバーから元と同じ ID が返りました。'
          : result.status === 'failed' ? describeError(result.error, '保存できませんでした') : '入れ替えを完了できませんでした。';
        setError(`${reason}\n${VAULT_REPLACE_KEEP_OLD}`);
      } else {
        const result = await runVaultBatchAdd({ client, profiles: targets, draft, billingPostalCode, snapshot, copyFrom });
        if (currentAccount() !== account) return;
        invalidateVaultCache(result.invalidated);
        if (!alive.current) return;
        const { focused, unlocked } = snapshot();
        if (result.allSaved && focused && unlocked) {
          if (Platform.OS === 'android') ToastAndroid.show(`${targets.length}人の保管庫に保存しました`, ToastAndroid.SHORT);
          navigation.goBack();
          return;
        }
        setSaving(false);
        setBatchResult(result);
        setRetryTargets(result.failed);
        setSelected(result.failed);
      }
      scroll.current?.scrollTo({ y: 0, animated: true });
    } finally {
      busyRef.current = false;
    }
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

  const actionState = vaultBatchSaveLabel(targets.length);
  const actionLabel = replaceMode ? '保存' : actionState.label;
  const actionDisabled = !connected || !!problem || saving || !!replaceBlock || !!demoBlock || actionState.disabled;
  const who = targets.length === 1 ? availableRows.find((row) => row.name === targets[0]) : undefined;
  const title = replaceMode ? '入れ替える' : copyMode ? VAULT_ADD_TO_OTHERS_LABEL : '保管庫に追加';
  const subtitle = replaceMode
    ? `${VAULT_KIND_LABEL[kind]}・元の項目は保存後に確認して削除します`
    : copyMode
      ? `${VAULT_KIND_LABEL[kind]}・名前やサイトを引き継ぎます`
      : undefined;

  return (
    <MockPage
      title={title}
      subtitle={subtitle}
      who={who}
      close
      backLabel={replaceMode ? '入れ替えをやめる' : '追加をやめる'}
      onBack={cancel}
      act={{
        label: actionLabel, onPress: () => { void save(); },
        disabled: actionDisabled, busy: saving,
        icon: <VaultIcon name="lock" size={20} strokeWidth={2.2} color={theme.invfg} />,
      }}
      scrollRef={scroll}
    >
      {!connected || error || replaceBlock || demoBlock || batchResult ? (
        <View style={{ gap: 8, marginBottom: 14 }}>
          {!connected ? <Notice tone="offline" text="サーバーにつながっていません。つながると保存できます。" /> : null}
          {demoBlock ? <Notice tone="error" text={demoBlock} /> : null}
          {replaceBlock ? <Notice tone="error" text={replaceBlock} /> : null}
          {error ? <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} /> : null}
          {batchResult ? (
            <>
              {batchResult.saved.length ? (
                <Notice tone="info" text={`${namesOf(batchResult.saved)}の保管庫に保存しました。`} />
              ) : null}
              {batchResult.outcomes.filter((outcome) => outcome.status === 'failed').map((outcome, i) => (
                <Notice key={`failed:${outcome.profile}:${i}`} tone="error"
                  text={`${nameOf(outcome.profile)} の保管庫に保存できませんでした${
                    outcome.message && outcome.message !== VAULT_BATCH_ERROR_FALLBACK ? `（${outcome.message}）` : ''}`} />
              ))}
              {batchResult.outcomes.filter((outcome) => outcome.status === 'unknown').map((outcome, i) => (
                <Notice key={`unknown:${outcome.profile}:${i}`} tone="error"
                  text={`${nameOf(outcome.profile)}: ${outcome.message || VAULT_BATCH_UNKNOWN}`} />
              ))}
              {batchResult.outcomes.filter((outcome) => outcome.status === 'not-sent').map((outcome, i) => (
                <Notice key={`not-sent:${outcome.profile}:${i}`} tone="info"
                  text={`${nameOf(outcome.profile)}: 保存していません（${VAULT_BATCH_STOP_TEXT[outcome.reason]}）`} />
              ))}
            </>
          ) : null}
        </View>
      ) : null}

      {replaceMode ? (
        <Note icon="info" style={{ marginBottom: 14 }}>
          {`元の項目は残したまま、新しい内容を保存します。\n保存後、確認してから元の項目を削除します。\n${
            kind === 'payment' ? `${VAULT_REPLACE_PAYMENT_REENTER}\n` : ''}${VAULT_REPLACE_BOTH_REMAIN}`}
        </Note>
      ) : null}

      {copyFrom ? (
        <Note icon="info" style={{ marginBottom: 14 }}>{vaultCopyNote(copyFrom)}</Note>
      ) : null}

      {!replaceMode ? (
        <View style={{ marginBottom: 14 }}>
          <Text style={{ marginBottom: 6, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>保存先</Text>
          {isTest ? (
            <>
              <CrewPicker profiles={availableRows} value={TEST_PROFILE} label="保存先" disabled />
              <Note icon="flask-conical" style={{ marginTop: 6 }}>{`テスト中: ${TEST_PROFILE} のみに保存します`}</Note>
            </>
          ) : (
            <>
              <CrewPicker profiles={availableRows} values={targets} onToggle={toggleTarget} label="保存先" disabled={saving} />
              {copyMode ? <Note style={{ marginTop: 6 }}>{VAULT_COPY_UNOWNED_NOTE}</Note> : null}
            </>
          )}
          <View style={{ marginTop: 8, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <Text accessibilityLiveRegion="polite"
              style={{ ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
              {vaultSelectedCountLabel(targets.length)}
            </Text>
            {!isTest ? (
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <Tap accessibilityRole="button" accessibilityLabel={VAULT_SELECT_ALL_LABEL} disabled={saving || !availableNames.length}
                  onPress={selectAllTargets}
                  style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8, opacity: saving || !availableNames.length ? 0.45 : 1 }}>
                  <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{VAULT_SELECT_ALL_LABEL}</Text>
                </Tap>
                <Tap accessibilityRole="button" accessibilityLabel={VAULT_CLEAR_ALL_LABEL} disabled={saving || !targets.length}
                  onPress={clearTargets}
                  style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8, opacity: saving || !targets.length ? 0.45 : 1 }}>
                  <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{VAULT_CLEAR_ALL_LABEL}</Text>
                </Tap>
              </View>
            ) : null}
          </View>
          {!isTest ? <Note icon="info" style={{ marginTop: 8 }}>{VAULT_BATCH_COPY_NOTE}</Note> : null}
          {retryTargets && !batchResult?.allSaved ? (
            <Note icon="info" style={{ marginTop: 6 }}>
              {retryTargets.length
                ? '保存できなかった保存先だけを残しています。秘密の情報をもう一度入力して再試行してください。'
                : '再試行できる保存先はありません。保管庫を確認してから、もう一度追加してください。'}
            </Note>
          ) : null}
        </View>
      ) : null}

      {replaceMode || copyMode ? null : (
        <SegmentedControl label="種類" options={tabs} value={kind}
          onChange={(k) => { if (saving || k === kind) return; setKind(k); setError(null); setBatchResult(null); setForm((f) => ({ ...f, ...NO_SECRETS })); }} stretch />
      )}

      <View style={{ marginTop: 14, gap: 16 }}>
        <Field flat label="名前" value={form.label} onChangeText={set('label')} maxLength={80}
          placeholder={kind === 'login' ? '例: レストラン予約' : kind === 'payment' ? '例: メインのカード' : '例: 自宅'} />
        {fields}
      </View>

      <ShieldNote style={{ marginTop: 16 }}>{VAULT_KIND_NOTES[kind]}</ShieldNote>
    </MockPage>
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
  const client = useHermesClient();
  const profileRows = useVaultProfiles();
  const realNames = profileRows.map((row) => row.name);
  const requestNames = realNames.length ? realNames : [profile];
  const vaults = useAllVaults(requestNames);
  const sources = useVaultSources(profile);
  const owner = profileRows.find((row) => row.name === profile);
  const auth = useAuthState();
  const { alive, begin } = useVaultWriteGuard(navigation);
  const [replacing, setReplacing] = useState<ReplaceStart | null>(null);
  const [replacePickOpen, setReplacePickOpen] = useState(false);
  const [pending, setPending] = useState<PendingReplace | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [replaceBusy, setReplaceBusy] = useState(false);
  const [replaceOutcome, setReplaceOutcome] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [copying, setCopying] = useState<{ entry: VaultEntry; targets: string[] } | null>(null);
  const [deletePickOpen, setDeletePickOpen] = useState(false);
  const [deleteSelection, setDeleteSelection] = useState<string[]>([]);
  const [deleteTargets, setDeleteTargets] = useState<VaultBatchDeleteTarget[]>([]);
  const [deleteAskOpen, setDeleteAskOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteOutcome, setDeleteOutcome] = useState<VaultBatchDeleteResult | null>(null);

  const account = currentAccount();
  const demo = auth.demo || account.demo;
  // account epoch + account identity + target profile: any change discards a replace draft and blocks old deletion
  const ownerNow = [profile, demo ? 'demo' : 'account', account.scope ?? '', account.epoch,
    auth.origin ?? '', auth.username ?? '', auth.subject ?? ''].join('\n');
  const currentState = vaults.states.find((state) => state.profile === profile);
  const entry: VaultEntry | undefined = currentState?.data?.find((item) => item.id === id);
  const dataLoaded = currentState
    ? currentState.data !== null
    : vaults.states.length > 0 && vaults.states.some((state) => state.data !== null || !!state.error);
  const activeReplace = replacing && replacing.owner === ownerNow ? replacing : null;
  const activePending = pending && pending.owner === ownerNow ? pending : null;
  const ownerNowRef = useRef(ownerNow);
  ownerNowRef.current = ownerNow;
  const confirming = useRef(false);

  useEffect(() => {
    setReplacing(null);
    setReplacePickOpen(false);
    setPending(null);
    setConfirmOpen(false);
    setReplaceBusy(false);
    setReplaceOutcome(null);
    setCopying(null);
    setDeletePickOpen(false);
    setDeleteSelection([]);
    setDeleteTargets([]);
    setDeleteAskOpen(false);
    setDeleting(false);
    setDeleteOutcome(null);
  }, [profile, id, ownerNow]);

  const items: VaultOwnerEntry[] = vaults.states.flatMap((state) => (state.data ?? []).map((item) => ({ profile: state.profile, entry: item })));
  const current: VaultOwnerEntry | undefined = entry ? { profile, entry } : undefined;
  const storageCopies = current ? vaultGroupCopies(items, current, requestNames) : [];
  const copyInfo = entry ? vaultCopyInfo(profileRows, vaults.states, entry, { testMode: TEST_PROFILE_ONLY }) : null;
  const copySeed = entry ? vaultCopySeed(entry) : null;
  const actionable = storageCopies.filter((copy) => vaults.states.some((state) => state.profile === copy.profile && state.fresh));
  const allDeleteTargets: VaultBatchDeleteTarget[] = actionable.map((copy) => ({ profile: copy.profile, id: copy.entry.id }));
  const targetKey = (target: VaultBatchDeleteTarget) => JSON.stringify([target.profile, target.id]);
  const selectedDeleteTargets = allDeleteTargets.filter((target) => deleteSelection.includes(targetKey(target)));
  const busy = deleting || replaceBusy || !!activeReplace || !!copying;
  const ready = vaults.connected && !demo && !busy && !!currentState?.fresh;
  const canCopy = ready && !!copyInfo?.eligible && !!copySeed;
  const canReplace = ready && !!entry && vaultReplaceBlock(entry, { testMode: TEST_PROFILE_ONLY, demo }) === null;
  const canDelete = ready && !!entry?.local;
  const validTargets = canDelete && deleteTargets.length > 0 && deleteTargets.every((target) =>
    allDeleteTargets.some((item) => targetKey(item) === targetKey(target)));
  const authorizeReplace = useStepUp(activePending, confirmOpen, ownerNow, auth.lastConnectedAt);
  const authorizeDelete = useStepUp(ownerNow, entry, deleteTargets, deleteAskOpen, validTargets, auth.lastConnectedAt);

  const nameOf = (name: string) => {
    const row = profileRows.find((candidate) => candidate.name === name);
    return row ? displayName(row) : name;
  };
  const namesOf = (list: readonly string[]) => [...new Set(list)].map(nameOf).join('、');

  const reloadAllVaults = () => { void vaults.reload(); };
  const refresh = (
    <RefreshControl refreshing={vaults.refreshing} onRefresh={() => void vaults.refresh()}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );

  const deleteOutcomeNotices = deleteOutcome ? (
    <>
      {deleteOutcome.removed.length ? (
        <Notice tone="info" text={`${namesOf(deleteOutcome.removed.map((target) => target.profile))} の保管庫から削除しました。`} />
      ) : null}
      {deleteOutcome.outcomes.filter((outcome) => outcome.status === 'failed').map((outcome, i) => (
        <Notice key={`delete-failed:${outcome.profile}:${outcome.id}:${i}`} tone="error"
          text={`${nameOf(outcome.profile)} の保管庫から削除できませんでした${
            outcome.message && outcome.message !== VAULT_BATCH_DELETE_FALLBACK ? `（${outcome.message}）` : ''}`} />
      ))}
      {deleteOutcome.outcomes.filter((outcome) => outcome.status === 'unknown').map((outcome, i) => (
        <Notice key={`delete-unknown:${outcome.profile}:${outcome.id}:${i}`} tone="error"
          text={`${nameOf(outcome.profile)}: ${outcome.message || VAULT_BATCH_DELETE_UNKNOWN}`} />
      ))}
      {deleteOutcome.outcomes.filter((outcome) => outcome.status === 'not-sent').map((outcome, i) => (
        <Notice key={`delete-not-sent:${outcome.profile}:${outcome.id}:${i}`} tone="info"
          text={`${nameOf(outcome.profile)} は削除していません（${VAULT_BATCH_STOP_TEXT[outcome.reason]}）`} />
      ))}
    </>
  ) : null;

  if (activeReplace) {
    return (
      <ItemNew navigation={navigation} profile={activeReplace.profile} replace={activeReplace.entry}
        onReplaced={(newId) => {
          if (!activeReplace) return;
          setReplacing(null);
          setPending({ old: activeReplace.entry, newId, profile: activeReplace.profile, owner: activeReplace.owner });
          setConfirmOpen(true);
          setReplaceOutcome(null);
        }}
        onCancelReplace={() => { setReplacing(null); setReplacePickOpen(false); }} />
    );
  }

  if (copying) {
    return (
      <ItemNew navigation={navigation} profile={profile} copyFrom={copying.entry} copyTargets={copying.targets}
        onCancelCopy={() => setCopying(null)} />
    );
  }

  if (!entry) {
    return (
      <MockPage title="保管庫" who={owner} onBack={() => navigation.goBack()} refreshControl={refresh}>
        {replaceOutcome || activePending || deleteOutcome || deleting ? (
          <View style={{ marginBottom: 12, gap: 8 }}>
            {replaceOutcome ? (
              <Notice tone={replaceOutcome.tone} text={replaceOutcome.text} action="閉じる" onAction={() => setReplaceOutcome(null)} />
            ) : null}
            {activePending && dataLoaded ? <Notice tone="info" text="新しい項目を保存しました。元の項目は見つかりません。" /> : null}
            {deleting ? <Notice tone="info" text="削除しています…" /> : null}
            {deleteOutcomeNotices}
          </View>
        ) : null}
        {dataLoaded ? (
          <Blank title="この項目は見つかりません"
            action={<MainButton label="保管庫に戻る" tone="secondary" height={48} onPress={() => navigation.goBack()} style={{ marginTop: 12 }} />}>
            削除されたか、ほかの保管庫の項目です。
          </Blank>
        ) : !vaults.connected ? (
          <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、この項目を表示します。'} />
        ) : currentState?.error ? (
          <EmptyState icon="circle-alert" title="読み込めませんでした" body={currentState.error}>
            <View style={{ marginTop: 12 }}><MainButton label="もう一度試す" tone="secondary" height={48} onPress={reloadAllVaults} /></View>
          </EmptyState>
        ) : <Loading />}
      </MockPage>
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
  const storage = manager ?? `${spaced(owner ? displayName(owner) : profile)}の保管庫`;
  const info: VaultDetailField[] = [
    { label: '保管先', value: storage },
    { label: 'エージェント', value: nameOf(profile) },
    ...(added ? [{ label: '追加した日', value: added }] : []),
  ];

  const startReplace = (copy: VaultOwnerEntry) => {
    setReplacePickOpen(false);
    setReplaceOutcome(null);
    setReplacing({ entry: copy.entry, profile: copy.profile, owner: ownerNow });
  };
  const startReplaceFlow = () => {
    if (!canReplace) return;
    const copy = actionable[0] ?? { profile, entry };
    if (actionable.length <= 1) startReplace(copy);
    else setReplacePickOpen(true);
  };
  const startDeleteFlow = () => {
    if (!canDelete) return;
    setDeleteOutcome(null);
    if (actionable.length <= 1) {
      const copy = actionable[0] ?? { profile, entry };
      setDeleteTargets([{ profile: copy.profile, id: copy.entry.id }]);
      setDeleteAskOpen(true);
      return;
    }
    setDeleteSelection([targetKey({ profile, id: entry.id })]);
    setDeletePickOpen(true);
  };
  const toggleDeleteSelection = (target: VaultBatchDeleteTarget) => {
    const key = targetKey(target);
    setDeleteSelection((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]));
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
    if (!p || !confirmOpen || confirming.current || replaceBusy || demo) return;
    confirming.current = true;
    try {
      if (!await authorizeReplace('元の項目を削除して入れ替えを完了する')) return;
      const snapshot = begin();
      setConfirmOpen(false);
      setReplaceBusy(true);
      setReplaceOutcome(null);
      let entries: VaultEntry[] | null = null;
      try { entries = await listVault(client, p.profile); } catch { /* Unverified: never remove. */ }
      if (!alive.current || currentAccount() !== account) return;
      const guard = vaultBatchBlockReason(snapshot(), p.profile) ? 'unverified'
        : vaultReplaceGuard(p.old, p.newId, p.profile, p.owner, { profile: p.profile, owner: ownerNowRef.current, entries });
      const result = await removeOldVaultItem((oldId) => removeVaultItem(client, oldId, p.profile), guard, p.old.id);
      if (currentAccount() !== account) return;
      invalidateVaultCache([p.profile]);
      if (!alive.current) return;
      setReplaceBusy(false);
      setPending(null);
      if (result.status === 'removed') {
        if (snapshot().focused) navigation.goBack();
        return;
      }
      if (result.status === 'blocked') setReplaceOutcome({ tone: 'error', text: vaultReplaceGuardMessage(result.reason) });
      else setReplaceOutcome({ tone: 'error', text: `元の項目を削除できませんでした。\n${VAULT_REPLACE_BOTH_REMAIN}\n保管庫で確認してください。` });
    } finally {
      confirming.current = false;
    }
  };
  const confirmDelete = async () => {
    if (!deleteAskOpen || !validTargets || confirming.current) return;
    confirming.current = true;
    try {
      if (!await authorizeDelete('保管庫の項目を削除する')) return;
      const snapshot = begin();
      setDeleteAskOpen(false);
      setDeleting(true);
      setDeleteOutcome(null);
      setDeleteTargets([]);
      const result = await runVaultBatchDelete({ client, targets: deleteTargets, snapshot });
      if (currentAccount() !== account) return;
      invalidateVaultCache(result.invalidated);
      if (!alive.current) return;
      setDeleting(false);
      setDeleteSelection([]);
      const currentDeleted = result.removed.some((target) => target.profile === profile && target.id === id);
      if (result.allRemoved && currentDeleted && snapshot().focused) {
        navigation.goBack();
        return;
      }
      setDeleteOutcome(result);
    } finally {
      confirming.current = false;
    }
  };

  const hasTopNotice = !vaults.connected || !!replaceOutcome || replaceBusy || deleting || !!deleteOutcome;
  const storageSection = entry.local ? (
    <View style={{ marginTop: 12, gap: 7 }}>
      <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 24, color: theme.fg2 }}>保管先</Text>
      {storageCopies.map((copy) => {
        const row = profileRows.find((candidate) => candidate.name === copy.profile);
        const name = row ? displayName(row) : copy.profile;
        const copyAdded = dateLabel(copy.entry.createdAt);
        return (
          <View key={`${copy.profile}:${copy.entry.id}`} accessible
            accessibilityLabel={`${name}、${copyAdded ? `追加 ${copyAdded}` : '保管先'}`}
            style={{ minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {row ? <BotAvatar row={row} size={32} /> : null}
            <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{name}</Text>
            {copyAdded ? (
              <Text numberOfLines={1}
                style={{ flexShrink: 0, ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{copyAdded}</Text>
            ) : null}
          </View>
        );
      })}
      {storageCopies.length > 1 ? (
        <Note>名前やサイトなどが一致する項目です。保管先ごとに内容が異なる場合があります。</Note>
      ) : null}
      {!vaults.connected || vaults.states.some((state) => !!state.error) ? (
        <Note style={{ marginTop: 2 }}>一部の保管庫を確認できないため、この保管先がすべてではありません。</Note>
      ) : null}
    </View>
  ) : <DetailList fields={info} />;

  return (
    <>
      <MockPage title={entry.label} who={owner} onBack={() => navigation.goBack()} refreshControl={refresh}>
        {hasTopNotice ? (
          <View style={{ marginBottom: 12, gap: 8 }}>
            {!vaults.connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
            {replaceOutcome ? (
              <Notice tone={replaceOutcome.tone} text={replaceOutcome.text} action="閉じる" onAction={() => setReplaceOutcome(null)} />
            ) : null}
            {replaceBusy ? <Notice tone="info" text="元の項目を削除しています…" /> : null}
            {deleting ? <Notice tone="info" text="削除しています…" /> : null}
            {deleteOutcomeNotices}
          </View>
        ) : null}

        <DetailList fields={fields} first />
        <Notice tone="info" icon="eye-off" text={kindNote} style={{ marginTop: 14 }} />
        {storageSection}
        <Note style={{ marginTop: 12 }}>{note}</Note>

        <View style={{ marginTop: 24, borderTopWidth: 1, borderTopColor: theme.line }}>
          {canCopy ? (
            <PressableRow accessibilityLabel={VAULT_ADD_TO_OTHERS_LABEL}
              onPress={() => { if (copyInfo && copySeed) setCopying({ entry, targets: copyInfo.unowned }); }}
              style={{ minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <VaultIcon name="user-round" size={21} strokeWidth={2} color={theme.fg} />
              <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{VAULT_ADD_TO_OTHERS_LABEL}</Text>
              <VaultIcon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
            </PressableRow>
          ) : null}
          <PressableRow accessibilityLabel={replaceLabel} accessibilityState={{ disabled: !canReplace }}
            disabled={!canReplace} onPress={startReplaceFlow}
            style={{ minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12,
              borderTopWidth: canCopy ? 1 : 0, borderTopColor: theme.line, opacity: canReplace ? 1 : 0.45 }}>
            <VaultIcon name="pencil" size={21} strokeWidth={2} color={theme.fg} />
            <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{replaceLabel}</Text>
          </PressableRow>
          {entry.local && !demo && (canDelete || deleting || replaceBusy) ? (
            <View style={{ borderTopWidth: 1, borderTopColor: theme.line }}>
              <DangerLink row label={`この${kindLabel}を削除`} icon="trash-2" busy={deleting || replaceBusy}
                onPress={() => { if (canDelete) startDeleteFlow(); }} style={{ alignSelf: 'stretch' }} />
            </View>
          ) : null}
        </View>
        {replaceBlock ? <Note style={{ marginTop: 8 }}>{replaceBlock}</Note> : null}
        {!TEST_PROFILE_ONLY && entry.local && copyInfo && !canCopy && !busy
          && (!vaults.connected || copyInfo.unknown.some((name) => vaults.states.find((state) => state.profile === name)?.error)) ? (
          <Note style={{ marginTop: 8 }}>全員の保管庫を確認できないため、別のエージェントへの追加はできません。</Note>
        ) : null}
      </MockPage>

      <BottomSheet visible={replacePickOpen && !activeReplace} onClose={() => setReplacePickOpen(false)} title="入れ替える保管先を選ぶ">
        <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 8, paddingVertical: 8 }}>
          <Note>{'入れ替える保管先を1つ選んでください。元の項目は新しい項目を保存して確認した後に削除します。'}</Note>
          {actionable.map((copy, i) => {
            const row = profileRows.find((candidate) => candidate.name === copy.profile);
            const name = row ? displayName(row) : copy.profile;
            const copyAdded = dateLabel(copy.entry.createdAt);
            return (
              <PressableRow key={`${copy.profile}:${copy.entry.id}`}
                accessibilityLabel={`${name}、${copyAdded ? `追加 ${copyAdded}` : '保管庫'}`}
                onPress={() => startReplace(copy)}
                style={{ minHeight: 58, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12,
                  borderTopWidth: i ? 1 : 0, borderTopColor: theme.line }}>
                {row ? <BotAvatar row={row} size={34} /> : null}
                <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{name}</Text>
                {copyAdded ? (
                  <Text numberOfLines={1} style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{copyAdded}</Text>
                ) : null}
                <VaultIcon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
              </PressableRow>
            );
          })}
        </ScrollView>
      </BottomSheet>

      <BottomSheet visible={deletePickOpen} onClose={() => setDeletePickOpen(false)} title="削除する保管先を選ぶ">
        <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 8, paddingVertical: 8 }}>
          <Note>{'削除する保管先を選んでください。全員を選ぶこともできます。'}</Note>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <Text accessibilityLiveRegion="polite" style={{ ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
              {`${selectedDeleteTargets.length}件選択中`}
            </Text>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <Tap accessibilityRole="button" accessibilityLabel={VAULT_SELECT_ALL_LABEL}
                onPress={() => setDeleteSelection(allDeleteTargets.map(targetKey))}
                style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}>
                <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{VAULT_SELECT_ALL_LABEL}</Text>
              </Tap>
              <Tap accessibilityRole="button" accessibilityLabel={VAULT_CLEAR_ALL_LABEL}
                onPress={() => setDeleteSelection([])}
                style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}>
                <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{VAULT_CLEAR_ALL_LABEL}</Text>
              </Tap>
            </View>
          </View>
          {actionable.map((copy, i) => {
            const row = profileRows.find((candidate) => candidate.name === copy.profile);
            const name = row ? displayName(row) : copy.profile;
            const copyAdded = dateLabel(copy.entry.createdAt);
            const target = { profile: copy.profile, id: copy.entry.id };
            const on = deleteSelection.includes(targetKey(target));
            return (
              <PressableRow key={`${copy.profile}:${copy.entry.id}`} accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${name}、${copyAdded ? `追加 ${copyAdded}` : '保管庫'}`}
                onPress={() => toggleDeleteSelection(target)}
                style={{ minHeight: 56, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10,
                  borderTopWidth: i ? 1 : 0, borderTopColor: theme.line }}>
                <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: on ? theme.inv : theme.fg2,
                  backgroundColor: on ? theme.inv : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                  {on ? <VaultIcon name="check" size={14} strokeWidth={3} color={theme.invfg} /> : null}
                </View>
                {row ? <BotAvatar row={row} size={32} /> : null}
                <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{name}</Text>
                {copyAdded ? (
                  <Text numberOfLines={1} style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{copyAdded}</Text>
                ) : null}
              </PressableRow>
            );
          })}
        </ScrollView>
        <View style={{ marginTop: 6, flexDirection: 'row', gap: 8 }}>
          <SecondaryButton label="キャンセル" onPress={() => setDeletePickOpen(false)} />
          <DangerButton label="削除の確認へ" icon="trash-2" disabled={!selectedDeleteTargets.length || !canDelete}
            onPress={() => {
              if (!selectedDeleteTargets.length || !canDelete) return;
              setDeleteTargets(selectedDeleteTargets);
              setDeletePickOpen(false);
              setDeleteAskOpen(true);
            }} />
        </View>
      </BottomSheet>

      <ConfirmDialog
        visible={deleteAskOpen && validTargets}
        title={deleteTargets.length > 1
          ? `「${entry.label}」を${deleteTargets.length}人の保管庫から削除しますか？`
          : `「${entry.label}」を削除しますか？`}
        body={`${namesOf(deleteTargets.map((target) => target.profile))} の保管庫から消します。\n${kind ? GONE[kind] : 'エージェントは使えなくなります。'}\n元に戻せません。`}
        confirmLabel="削除する"
        confirmIcon="trash-2"
        onCancel={() => { setDeleteAskOpen(false); setDeleteTargets([]); }}
        onConfirm={() => { void confirmDelete(); }}
      />

      <ConfirmDialog
        visible={confirmOpen && !!activePending}
        title="入れ替えを完了しますか？"
        body={activePending
          ? `${nameOf(activePending.profile)} の保管庫に新しい項目を保存しました。\n同じ保管庫から元の項目「${activePending.old.label}」を削除します。\n${VAULT_REPLACE_BOTH_REMAIN}\n元に戻せません。`
          : ''}
        confirmLabel="元の項目を削除"
        confirmIcon="trash-2"
        onCancel={cancelReplacePending}
        onConfirm={() => void confirmReplace()}
      />
    </>
  );
}
