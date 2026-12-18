// D-AppDetail: one app — its status, the accounts linked to it (rename, remove, add / reconnect through the browser),
// which of its operations Bots may use (the member layer of connectors.policy; read-only when there is none) and
// disconnecting it. No RPC sets a default account, so the mock's 既定 chip and 「既定のアカウントにする」 are left out.
import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppSwitch, BottomSheet, Card, ConfirmDialog, HeaderBack, PressableRow, ScreenHeader, Separator, useHeaderPad,
} from '../../components';
import {
  connectorAccounts, connectorPolicy, connectorProfile, connectorTools, describeError, disabledTools, memberRevision,
  removeAccount, renameAccount, setDisabledTools,
} from '../../hermes/connectors/connectors-api';
import {
  accountName, accountStatusLabel, aliasProblem, ALIAS_HINT, appBadge, facetLabel, liveAccounts, lockedTools, orgLocked, policyModeLabel, riskyFacet, toolCountLabel,
} from '../../hermes/connectors/connectors-format';
import { useHermesClient } from '../../hermes/client-context';
import type { ConnectorAccountRow } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { currentAccount } from '../../storage/account-data';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { Icon } from './icons';
import {
  DangerLink, LayerPress, Loading, Logo, MainButton, Note, Notice, NOUS_NEEDED, RowPill, Section, Field, spaced, StatusLine, Waiting,
} from './parts';
import { useApps, useConnectFlow, useRemote } from './use-connectors';

/** Tools shown before 「すべて表示」. */
const FIRST_TOOLS = 12;

type ConnectMode = { kind: 'add' } | { kind: 'connect' } | { kind: 'reconnect'; account: ConnectorAccountRow };

export function AppDetailScreen({ navigation, route }: RootScreenProps<'AppDetail'>) {
  const { slug, profile } = route.params;
  const p = connectorProfile(profile);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const apps = useApps(profile);
  const accounts = useRemote(`accounts:${slug}`, p,
    (c, pr) => connectorAccounts(c, pr, slug).then((r) => liveAccounts(r.accounts.filter((a) => a.connector === slug))), 'アカウントを読み込めませんでした');
  const tools = useRemote(`tools:${slug}`, p, (c, pr) => connectorTools(c, slug, pr), '操作の一覧を読み込めませんでした');
  const policy = useRemote('policy', p, (c, pr) => connectorPolicy(c, pr), '許可の設定を読み込めませんでした');
  const reloadLinks = () => { void accounts.reload(); void apps.reload(); };
  const flow = useConnectFlow(profile, reloadLinks);

  const item = apps.data?.items.find((i) => i.slug === slug);
  const name = item?.name ?? slug;
  const accts = accounts.data ?? item?.accounts ?? [];
  const badge = appBadge(item?.phase ?? 'available', accts.length);
  const loaded = !!accounts.data || !!item;

  // ---------------------------------------------------------------- sheets & dialogs
  const [acct, setAcct] = useState<{ row: ConnectorAccountRow | null; open: boolean }>({ row: null, open: false });
  const [alias, setAlias] = useState('');
  const [saving, setSaving] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [connect, setConnect] = useState<{ mode: ConnectMode; open: boolean }>({ mode: { kind: 'add' }, open: false });
  const [newAlias, setNewAlias] = useState('');
  const [ask, setAsk] = useState<'account' | 'all' | null>(null);
  const [removing, setRemoving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [allTools, setAllTools] = useState(false);

  const openAccount = (row: ConnectorAccountRow) => {
    setAlias(row.alias ?? '');
    setSheetError(null);
    setAcct({ row, open: true });
  };
  const closeAccount = () => setAcct((s) => ({ ...s, open: false }));
  const authorize = useStepUp(p, slug, item, accounts.data, acct, alias, connect, newAlias, ask);
  const saveAlias = async () => {
    const row = acct.row;
    const next = alias.trim();
    if (!row || !next || next === (row.alias ?? '') || saving) return;
    const problem = aliasProblem(next, accts, row.connection_id);
    if (problem) return setSheetError(problem);
    if (!await authorize('コネクタの呼び名を変更する')) return;
    setSaving(true);
    setSheetError(null);
    renameAccount(client, row.connection_id, next, p).then(
      (updated) => { setAcct((s) => ({ ...s, row: { ...row, ...updated } })); void accounts.reload(); },
      (e: unknown) => setSheetError(describeError(e, '呼び名を保存できませんでした')),
    ).finally(() => setSaving(false));
  };

  const openConnect = (mode: ConnectMode) => {
    flow.reset();
    setNewAlias('');
    setConnect({ mode, open: true });
  };
  const closeConnect = () => {
    if (flow.step === 'waiting') flow.cancel();
    setConnect((s) => ({ ...s, open: false }));
  };
  // A further account needs its own alias (the gateway's `alias` names the account a connect adds).
  const addProblem = connect.mode.kind === 'add' ? aliasProblem(newAlias.trim(), accts) : null;
  const go = async () => {
    const m = connect.mode;
    if (m.kind === 'add' && addProblem) return;
    if (!await authorize('コネクタを接続する')) return;
    flow.start(slug, m.kind === 'reconnect' ? { reconnect: true, address: { connectionId: m.account.connection_id } }
      : m.kind === 'add' ? { address: { alias: newAlias.trim() } } : {});
  };
  // a linked account closes the sheet (the list shows it)
  useEffect(() => {
    if (flow.step !== 'done') return;
    setConnect((s) => ({ ...s, open: false }));
    flow.reset();
  }, [flow.step, flow.reset]);

  const removeOne = async () => {
    const row = acct.row;
    if (!row || !await authorize('コネクタのアカウントを外す')) return;
    setAsk(null);
    closeAccount();
    setFailure(null);
    removeAccount(client, row.connection_id, p).then(reloadLinks, (e: unknown) => {
      setFailure(describeError(e, 'アカウントを外せませんでした'));
      reloadLinks();
    });
  };
  const removeAll = async () => {
    if (!await authorize('コネクタの接続をすべて解除する')) return;
    const { epoch } = currentAccount();
    setAsk(null);
    setRemoving(true);
    setFailure(null);
    try {
      for (const a of accts) {
        if (epoch !== currentAccount().epoch) return;
        await removeAccount(client, a.connection_id, p);
      }
      reloadLinks();
      navigation.goBack();
    } catch (e) {
      setFailure(describeError(e, '接続を解除できませんでした'));
      reloadLinks();
    } finally {
      setRemoving(false);
    }
  };

  // ---------------------------------------------------------------- tool rules (the member layer)
  const [rules, setRules] = useState<{ disabled: string[]; revision: string | null } | null>(null);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const confirmed = useRef<{ disabled: string[]; revision: string | null } | null>(null);
  const latest = useRef<string[]>([]);
  const pending = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (!policy.data || pending.current) return;
    const v = { disabled: disabledTools(policy.data, slug), revision: memberRevision(policy.data) };
    confirmed.current = v;
    latest.current = v.disabled;
    setRules(v);
  }, [policy.data, slug]);

  const flip = async (tool: string, allow: boolean) => {
    if (!rules || rules.revision == null) return;
    if (!await authorize('コネクタの操作権限を変更する')) return;
    const { epoch } = currentAccount();
    const next = allow ? latest.current.filter((t) => t !== tool) : [...new Set([...latest.current, tool])];
    latest.current = next;
    setRules((r) => (r ? { ...r, disabled: next } : r));
    setRuleError(null);
    pending.current++;
    // one write at a time, each with the whole list and the revision the last one returned
    queue.current = queue.current.then(async () => {
      const want = latest.current;
      const base = confirmed.current;
      try {
        if (epoch !== currentAccount().epoch) return;
        if (!base?.revision) throw Error('read-only');
        const r = await setDisabledTools(client, slug, want, base.revision, p);
        confirmed.current = { disabled: want, revision: r.revision };
        setRules((cur) => (cur ? { ...cur, revision: r.revision } : cur));
      } catch (e) {
        const back = confirmed.current ?? { disabled: [], revision: null };
        latest.current = back.disabled;
        setRules(back);
        setRuleError(describeError(e, '変更できませんでした'));
        void policy.reload();
      } finally {
        pending.current--;
      }
    });
  };

  const toolRows = tools.data?.tools ?? [];
  const known = new Set(toolRows.map((t) => t.slug));
  // org / role layers can turn the app or single tools off; the member's switches cannot override them
  const appLocked = orgLocked(policy.data, slug);
  const locked = lockedTools(policy.data, slug, toolRows);
  const off = new Set([...(rules?.disabled ?? []), ...locked].filter((t) => known.has(t)));
  const offCount = appLocked ? toolRows.length : off.size;
  const readOnly = !!policy.data && rules?.revision == null;
  const shownTools = allTools ? toolRows : toolRows.slice(0, FIRST_TOOLS);

  const refreshing = accounts.refreshing || tools.refreshing || policy.refreshing || apps.refreshing;
  const refreshAll = () => { void accounts.refresh(); void tools.refresh(); void policy.refresh(); void apps.refresh(); };
  const loadError = apps.connected ? accounts.error ?? apps.error : null;
  const note = { ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;
  const mode = connect.mode;
  const connectTitle = mode.kind === 'add' ? 'アカウントを追加' : mode.kind === 'connect' ? `${spaced(name)}をつなぐ` : 'アカウントを再接続';
  const connectBody = mode.kind === 'add'
    ? `ブラウザで、追加したい ${spaced(name)}のアカウントに\nサインインします。\n終わるとこの画面に戻ります。`
    : mode.kind === 'connect'
      ? `ブラウザで ${spaced(name)}にサインインします。\n終わるとこの画面に戻ります。`
      : `ブラウザで「${accountName(mode.account)}」に\nもう一度サインインします。\n終わるとこの画面に戻ります。`;
  const row = acct.row;
  const dirty = !!row && !!alias.trim() && alias.trim() !== (row.alias ?? '');

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 24 + insets.bottom }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refreshAll} progressViewOffset={top}
            colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
        }>
        {!apps.connected || loadError || failure ? (
          <View style={{ marginBottom: 12, gap: 8 }}>
            {!apps.connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
            {loadError ? <Notice tone="error" text={loadError} action="再試行" onAction={reloadLinks} /> : null}
            {failure ? <Notice tone="error" text={failure} action="閉じる" onAction={() => setFailure(null)} /> : null}
          </View>
        ) : null}

        <Card>
          <View accessible accessibilityLabel={`${name}、${badge.label}`}
            style={{ minHeight: 72, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Logo slug={slug} url={item?.logoUrl} name={name} onCard />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text numberOfLines={1} style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{name}</Text>
              {loaded ? <StatusLine badge={badge} small />
                : apps.connected ? <Waiting label="読み込んでいます" small />
                  : <StatusLine badge={{ tone: 'idle', label: 'サーバーにつながっていません', attention: false }} small />}
            </View>
          </View>
        </Card>

        {/* ---------------------------------------------------------------- accounts */}
        {!loaded ? null : accts.length ? (
          <>
            <Section title="アカウント" inset={4} style={{ marginTop: 8 }} />
            <Card>
              {accts.map((a) => {
                const label = accountName(a);
                const ok = a.status === 'active';
                return (
                  <React.Fragment key={a.connection_id}>
                    <PressableRow onPress={() => openAccount(a)}
                      accessibilityLabel={`${label}${label !== a.label ? `、${a.label}` : ''}${ok ? '' : `、${accountStatusLabel(a.status)}`}`}
                      style={{ minHeight: 64, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
                        <Icon name="user-round" size={19} strokeWidth={2} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0, paddingVertical: 10, gap: 2 }}>
                        <Text numberOfLines={1} style={{ fontSize: 16, ...fontStyle('500'), lineHeight: 22, color: theme.fg }}>{label}</Text>
                        {ok ? (
                          label !== a.label ? <Text numberOfLines={1} style={note}>{a.label}</Text> : null
                        ) : (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                            <Icon name="triangle-alert" size={13} strokeWidth={2.2} color={theme.yellow} />
                            <Text numberOfLines={1} style={[note, { flexShrink: 1 }]}>{`${accountStatusLabel(a.status)}${label !== a.label ? ` · ${a.label}` : ''}`}</Text>
                          </View>
                        )}
                      </View>
                      <Icon name="ellipsis" size={20} strokeWidth={2.2} color={theme.fg2} />
                    </PressableRow>
                    <Separator />
                  </React.Fragment>
                );
              })}
              <PressableRow onPress={() => openConnect({ kind: 'add' })} accessibilityLabel="アカウントを追加"
                style={{ minHeight: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="plus" size={20} strokeWidth={2.2} />
                </View>
                <Text style={{ flex: 1, fontSize: 16, ...fontStyle('500'), lineHeight: 22, color: theme.fg }}>アカウントを追加</Text>
              </PressableRow>
            </Card>
            <Note style={{ marginTop: 8 }}>{'呼び名を付けると、Agent に頼むときに\nアカウントを名前で指定できます。'}</Note>
          </>
        ) : (
          <View style={{ marginTop: 16, gap: 8 }}>
            <MainButton label="つなぐ" icon="plus" disabled={!apps.connected || item?.phase === 'off'}
              onPress={() => openConnect({ kind: 'connect' })} />
            <Note center>{'ブラウザでサインインすると、\nAgent がこのアプリを使えるようになります。'}</Note>
          </View>
        )}

        {/* ---------------------------------------------------------------- tools */}
        <Section title="Agent に許可する操作" aside={toolRows.length ? toolCountLabel(toolRows.length, offCount) : undefined}
          inset={4} style={{ marginTop: 8 }} />
        {ruleError ? <Notice tone="error" text={ruleError} style={{ marginBottom: 8 }} /> : null}
        {!policy.data && policy.error && apps.connected ? (
          <Notice tone="error" text={policy.error} action="再試行" onAction={() => void policy.reload()} style={{ marginBottom: 8 }} />
        ) : null}
        {!tools.data ? (
          tools.error && apps.connected ? (
            <Notice tone="error" text={tools.error} action="再試行" onAction={() => void tools.reload()} />
          ) : apps.connected ? <Loading /> : null
        ) : !toolRows.length ? (
          <View style={{ borderRadius: 22, backgroundColor: theme.fill, padding: 16 }}>
            <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>このアプリの操作は見つかりませんでした。</Text>
          </View>
        ) : (
          <Card>
            {shownTools.map((t, i) => {
              const fixed = appLocked || locked.has(t.slug);
              const allowed = !fixed && !off.has(t.slug);
              return (
                <React.Fragment key={t.slug}>
                  {i ? <Separator /> : null}
                  <View style={{ minHeight: 60, paddingLeft: 16, paddingRight: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View style={{ flex: 1, minWidth: 0, paddingVertical: 9, gap: 2 }}>
                      <Text numberOfLines={2} style={{ fontSize: 16, ...fontStyle('500'), lineHeight: 22, color: theme.fg }}>{t.name || t.slug}</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        {riskyFacet(t.facet) ? <Icon name="triangle-alert" size={13} strokeWidth={2.2} color={theme.yellow} /> : null}
                        <Text numberOfLines={1} style={[note, { flexShrink: 1 }]}>{facetLabel(t.facet)}</Text>
                      </View>
                    </View>
                    <AppSwitch label={`${t.name || t.slug}、許可`} value={allowed} disabled={fixed || readOnly || !rules || !apps.connected}
                      onValueChange={(on) => flip(t.slug, on)} />
                  </View>
                </React.Fragment>
              );
            })}
            {toolRows.length > FIRST_TOOLS ? (
              <>
                <Separator />
                <PressableRow onPress={() => setAllTools((v) => !v)} accessibilityState={{ expanded: allTools }}
                  style={{ minHeight: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                  <Text style={{ ...TABULAR_NUMS, fontSize: 15, ...fontStyle('600'), color: theme.fg }}>{allTools ? '少なく表示' : `すべて表示（${toolRows.length}）`}</Text>
                  <View style={{ transform: [{ rotate: allTools ? '180deg' : '0deg' }] }}>
                    <Icon name="chevron-down" size={16} strokeWidth={2.2} color={theme.fg2} />
                  </View>
                </PressableRow>
              </>
            ) : null}
          </Card>
        )}
        {tools.data && toolRows.length ? (
          <View style={{ marginTop: 8, gap: 4 }}>
            <Note>{appLocked ? '管理者の設定で、このアプリは使えません。'
              : readOnly ? 'この接続先では、許可する操作を変えられません。' : 'オフにした操作は、どの Agent も使えません。\n変更はすぐに反映されます。'}</Note>
            {!appLocked && locked.size ? <Note>管理者の設定でオフの操作は、ここでは変えられません。</Note> : null}
            {policy.data ? <Note>{`いまの許可のルール: ${policyModeLabel(policy.data.effective.mode)}`}</Note> : null}
          </View>
        ) : null}

        {accts.length ? (
          <DangerLink label={`${spaced(name)}の接続を解除`} icon="unplug" busy={removing} onPress={() => setAsk('all')} style={{ marginTop: 8 }} />
        ) : null}
      </ScrollView>

      <ScreenHeader title={name} left={<HeaderBack label="Connectors に戻る" onPress={() => navigation.goBack()} />} />

      {/* ---------------------------------------------------------------- one account */}
      <BottomSheet visible={acct.open} onClose={closeAccount} title={row?.label ?? ''}>
        {row ? (
          <>
            <View style={{ marginTop: 6 }}>
              <Field flat label="呼び名" value={alias} onChangeText={setAlias} placeholder="例: work" returnKeyType="done"
                onSubmitEditing={saveAlias} autoCorrect={false} autoCapitalize="none" maxLength={32}
                right={dirty || saving ? <RowPill label="保存" busy={saving} onPress={saveAlias} accessibilityLabel="呼び名を保存" /> : null} />
            </View>
            <Note style={{ marginTop: 8 }}>{`Agent に「${alias.trim() || 'work'} の ${spaced(name)}で」のように頼むときの名前です。\n${ALIAS_HINT}`}</Note>
            {sheetError ? <Notice tone="error" text={sheetError} style={{ marginTop: 8 }} /> : null}
            <View style={{ marginTop: 12 }}>
              {row.status !== 'active' ? (
                <LayerPress radius={16} onPress={() => { closeAccount(); openConnect({ kind: 'reconnect', account: row }); }}
                  style={{ height: 52, paddingHorizontal: 8, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                  <Icon name="refresh-cw" size={20} strokeWidth={2} color={theme.fg2} />
                  <Text style={{ ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>再接続する</Text>
                </LayerPress>
              ) : null}
              <LayerPress radius={16} onPress={() => setAsk('account')}
                style={{ height: 52, paddingHorizontal: 8, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                <Icon name="user-round-minus" size={20} strokeWidth={2} color={theme.red} />
                <Text style={{ ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>このアカウントを外す</Text>
              </LayerPress>
            </View>
          </>
        ) : null}
      </BottomSheet>

      {/* ---------------------------------------------------------------- add / connect / reconnect */}
      <BottomSheet visible={connect.open} onClose={closeConnect} title={connectTitle}>
        <Text style={{ marginTop: 4, paddingHorizontal: 4, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{connectBody}</Text>
        {mode.kind === 'add' ? (
          <View style={{ marginTop: 12 }}>
            <Field flat label="呼び名" value={newAlias} onChangeText={setNewAlias} placeholder="例: work" autoCorrect={false}
              autoCapitalize="none" maxLength={32} editable={flow.step !== 'waiting'} error={!!newAlias.trim() && !!addProblem} />
            <Note style={{ marginTop: 8 }}>{newAlias.trim() && addProblem ? addProblem : ALIAS_HINT}</Note>
          </View>
        ) : null}
        {flow.step === 'failed' && flow.error ? (
          // the portal needs a Nous sign-in: retrying alone cannot fix it (CatalogScreen shows the same way out)
          <Notice tone="error" text={flow.error} style={{ marginTop: 10 }}
            action={flow.error === NOUS_NEEDED ? '設定を開く' : undefined} onAction={() => { closeConnect(); navigation.navigate('Providers'); }} />
        ) : null}
        <MainButton busy={flow.step === 'waiting'} disabled={!apps.connected || !!addProblem}
          label={flow.step === 'waiting' ? 'ブラウザで待っています…' : flow.step === 'failed' ? 'もう一度試す' : 'ブラウザで続ける'}
          icon={flow.step === 'failed' ? 'refresh-cw' : 'external-link'} onPress={go} style={{ marginTop: 14 }} />
        {flow.step === 'waiting' ? <MainButton label="やめる" tone="secondary" height={48} onPress={flow.cancel} style={{ marginTop: 8 }} /> : null}
      </BottomSheet>

      <ConfirmDialog
        visible={ask === 'account'}
        title="このアカウントを外しますか？"
        body={`「${row ? accountName(row) : ''}」を ${spaced(name)}から外します。\nAgent はこのアカウントを使えなくなります。`}
        confirmLabel="外す"
        confirmIcon="unplug"
        onCancel={() => setAsk(null)}
        onConfirm={removeOne}
      />
      <ConfirmDialog
        visible={ask === 'all'}
        title={`${spaced(name)}の接続を解除しますか？`}
        body={`すべてのアカウントを外します。\nAgent やルーティンは、\n${spaced(name)}を扱えなくなります。`}
        confirmLabel="解除する"
        confirmIcon="unplug"
        onCancel={() => setAsk(null)}
        onConfirm={() => void removeAll()}
      />
    </KeyboardAvoidingView>
  );
}
