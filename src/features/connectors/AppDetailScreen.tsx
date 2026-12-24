// D-AppDetail: one app — its status, the accounts linked to it (rename, remove, add / re-sign in through the browser),
// which of its operations agents may use (the member layer of connectors.policy; read-only when there is none) and
// disconnecting it. No RPC sets a default account or assigns an app to agents, so the mock's 既定 chip, 利用できる
// エージェント crew and 既定のアカウントにする are left out rather than invented.
import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppSwitch, BottomSheet, ConfirmDialog, FieldNote, HeaderBack, PressableRow, ScreenHeader, Spinner, useHeaderPad,
} from '../../components';
import {
  connectorAccounts, connectorPolicy, connectorProfile, connectorTools, describeError, disabledTools, memberRevision,
  removeAccount, renameAccount, setDisabledTools,
} from '../../hermes/connectors/connectors-api';
import {
  accountName, accountStatusLabel, ALIAS_HINT, appAction, appBadge, facetLabel, liveAccounts, lockedTools, orgLocked,
  policyModeLabel, riskyFacet, toolCountLabel,
} from '../../hermes/connectors/connectors-format';
import { useHermesClient } from '../../hermes/client-context';
import type { ConnectorAccountRow } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { currentAccount } from '../../storage/account-data';
import { fontStyle, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { Icon } from './icons';
import {
  Blank, DangerLink, Field, Loading, Logo, MainButton, MiniAction, Note, Notice, NOUS_NEEDED, PageSection, PageSlab,
  spaced, StatusLine, Waiting,
} from './parts';
import {
  accountNeedsReconnect, appConnectStartOptions, optionalAliasProblem, reconnectAccounts,
  requiredAliasProblem, toggleDisabledTool,
} from './connector-logic';
import { useApps, useConnectFlow, useRemote } from './use-connectors';

/** Tools shown before 「すべて表示」. */
const FIRST_TOOLS = 12;

type ConnectMode = { kind: 'add' } | { kind: 'connect' } | { kind: 'reconnect'; account: ConnectorAccountRow | null };

export function AppDetailScreen({ navigation, route }: RootScreenProps<'AppDetail'>) {
  const { slug, profile } = route.params;
  const p = connectorProfile(profile);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(60);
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
  const appActionNow = item ? appAction(item.phase) : null;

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
  const aliasNext = alias.trim();
  const sheetProblem = acct.row ? optionalAliasProblem(aliasNext, accts, acct.row.connection_id) : null;
  const dirty = !!acct.row && !!aliasNext && aliasNext !== (acct.row.alias ?? '');
  const saveAlias = async () => {
    const row = acct.row;
    if (!row || !aliasNext || aliasNext === (row.alias ?? '') || saving) return;
    if (sheetProblem) return setSheetError(sheetProblem);
    if (!await authorize('コネクタの呼び名を変更する')) return;
    setSaving(true);
    setSheetError(null);
    renameAccount(client, row.connection_id, aliasNext, p).then(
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
  // Adding another account to an existing app needs a distinct alias (the server rejects name collisions).
  const addNext = newAlias.trim();
  const addProblem = connect.mode.kind === 'add' ? requiredAliasProblem(newAlias, accts) : null;
  const go = async () => {
    const m = connect.mode;
    if (m.kind === 'add' && addProblem) return;
    if (!await authorize('コネクタを接続する')) return;
    flow.start(slug, appConnectStartOptions(m.kind === 'add' ? { ...m, alias: addNext } : m));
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
    const next = toggleDisabledTool(latest.current, tool, allow);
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
  const note = { ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 } as const;
  const mode = connect.mode;
  const connectTitle = mode.kind === 'add' ? 'アカウントを追加'
    : mode.kind === 'connect' ? `${spaced(name)}をつなぐ`
      : mode.account ? 'アカウントに再サインイン' : `${spaced(name)}に再サインイン`;
  const connectBody = mode.kind === 'add'
    ? `ブラウザで、追加したい ${spaced(name)}のアカウントに\nサインインします。\n終わるとこの画面に戻ります。`
    : mode.kind === 'connect'
      ? `ブラウザで ${spaced(name)}にサインインします。\n終わるとこの画面に戻ります。`
      : mode.account
        ? `ブラウザで「${accountName(mode.account)}」に\nもう一度サインインします。\n終わるとこの画面に戻ります。`
        : `ブラウザで ${spaced(name)}にもう一度サインインします。\n終わるとこの画面に戻ります。`;
  const row = acct.row;
  const reconnectNeeded = reconnectAccounts(accts);
  const warnText = badge.attention ? badge.label : reconnectNeeded.length ? `${reconnectNeeded.length} 件のアカウントで再サインインが必要です` : null;
  const startReconnect = () => openConnect({ kind: 'reconnect', account: reconnectNeeded[0] ?? null });
  const rowBase = { minHeight: 64, paddingVertical: 8, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
  const hairline = { borderTopWidth: 1, borderTopColor: theme.line };
  const tileStyle = { width: 44, height: 44, borderRadius: 14, backgroundColor: theme.fill, alignItems: 'center' as const, justifyContent: 'center' as const };

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, paddingTop: top }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refreshAll} progressViewOffset={top}
            colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
        }>
        <View style={{ paddingTop: 4, paddingHorizontal: 22, paddingBottom: 22, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Logo slug={slug} url={item?.logoUrl} name={name} />
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text accessibilityRole="header" numberOfLines={2}
              style={{ ...fontStyle('700'), fontSize: 28, lineHeight: 35, letterSpacing: -0.4, color: theme.fg }}>{name}</Text>
            {loaded ? <StatusLine badge={badge} small />
              : apps.connected ? <Waiting label="読み込んでいます" small />
                : <StatusLine badge={{ tone: 'idle', label: 'サーバーにつながっていません', attention: false }} small />}
          </View>
        </View>

        <PageSlab style={{ paddingBottom: 28 + insets.bottom }}>
          {!apps.connected || loadError || failure ? (
            <View style={{ gap: 8, marginBottom: 12 }}>
              {!apps.connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
              {loadError ? <Notice tone="error" text={loadError} action="再試行" onAction={reloadLinks} /> : null}
              {failure ? <Notice tone="error" text={failure} action="閉じる" onAction={() => setFailure(null)} /> : null}
            </View>
          ) : null}

          {warnText ? (
            <Notice tone="warn" text={warnText} action="再サインイン" actionLabel={`${name} のアカウントを再サインイン`}
              onAction={startReconnect} style={{ marginBottom: 12 }} />
          ) : null}

          {!loaded ? (
            apps.connected ? <Loading style={{ minHeight: 180 }} /> : (
              <Blank title="まだ連携していません" style={{ paddingTop: 4 }}>
                つながると、このアプリのアカウントと許可する操作を表示します。
              </Blank>
            )
          ) : (
            <>
              {/* ---------------------------------------------------------------- accounts */}
              {accts.length ? (
                <>
                  <PageSection title="アカウント" style={{ marginTop: 0 }}
                    action={<MiniAction label="追加" icon="plus" accessibilityLabel={`${spaced(name)}にアカウントを追加`}
                      disabled={!apps.connected || item?.phase === 'off'} onPress={() => openConnect({ kind: 'add' })} />} />
                  {accts.map((a, i) => {
                    const label = accountName(a);
                    const ok = a.status === 'active';
                    const warn = accountNeedsReconnect(a.status);
                    return (
                      <PressableRow key={a.connection_id} onPress={() => openAccount(a)}
                        accessibilityLabel={`${label}${label !== a.label ? `、${a.label}` : ''}${ok ? '' : `、${accountStatusLabel(a.status)}`}`}
                        style={[rowBase, i ? hairline : null]}>
                        {ok ? <IconTileUser /> : (
                          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={tileStyle}>
                            <Icon name={warn ? 'triangle-alert' : 'clock'} size={22} strokeWidth={1.9} color={warn ? theme.warn : theme.fg2} />
                          </View>
                        )}
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                          <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{label}</Text>
                          {ok ? (
                            label !== a.label ? <Text numberOfLines={1} style={note}>{a.label}</Text> : null
                          ) : (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                              <Text numberOfLines={1} style={[note, { flexShrink: 1, ...fontStyle('700'), color: warn ? theme.warn : theme.fg2 }]}>
                                {`${accountStatusLabel(a.status)}${label !== a.label ? ` · ${a.label}` : ''}`}
                              </Text>
                            </View>
                          )}
                        </View>
                        <Icon name="ellipsis" size={20} strokeWidth={2.2} color={theme.fg2} />
                      </PressableRow>
                    );
                  })}
                  <Note style={{ marginTop: 10 }}>{'呼び名を付けると、エージェントに頼むときに\nアカウントを名前で指定できます。'}</Note>
                </>
              ) : (
                <View style={{ gap: 10 }}>
                  <MainButton label={appActionNow?.kind === 'reconnect' ? '再接続' : 'つなぐ'}
                    icon={appActionNow?.kind === 'reconnect' ? 'refresh-cw' : 'plus'}
                    disabled={!apps.connected || item?.phase === 'off'}
                    onPress={appActionNow?.kind === 'reconnect' ? startReconnect : () => openConnect({ kind: 'connect' })} />
                  <Note center>{'ブラウザでサインインすると、\nエージェントがこのアプリを使えるようになります。'}</Note>
                </View>
              )}

              {/* ---------------------------------------------------------------- tools */}
              <PageSection title="許可する操作" aside={toolRows.length ? toolCountLabel(toolRows.length, offCount) : undefined}
                style={{ marginTop: 22 }} />
              {ruleError ? <Notice tone="error" text={ruleError} style={{ marginBottom: 8 }} /> : null}
              {!policy.data && policy.error && apps.connected ? (
                <Notice tone="error" text={policy.error} action="再試行" onAction={() => void policy.reload()} style={{ marginBottom: 8 }} />
              ) : null}
              {!tools.data ? (
                tools.error && apps.connected ? (
                  <Notice tone="error" text={tools.error} action="再試行" onAction={() => void tools.reload()} />
                ) : apps.connected ? <Loading style={{ minHeight: 80 }} /> : null
              ) : !toolRows.length ? (
                <View style={{ borderRadius: 18, backgroundColor: theme.fill, padding: 16 }}>
                  <Text style={{ ...note, textAlign: 'center' }}>このアプリの操作は見つかりませんでした。</Text>
                </View>
              ) : (
                <>
                  {shownTools.map((t, i) => {
                    const fixed = appLocked || locked.has(t.slug);
                    const allowed = !fixed && !off.has(t.slug);
                    return (
                      <React.Fragment key={t.slug}>
                        {i ? <View style={{ height: 1, backgroundColor: theme.line }} /> : null}
                        <View style={{ minHeight: 60, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                            <Text numberOfLines={2} style={{ ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{t.name || t.slug}</Text>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                              {riskyFacet(t.facet) ? <Icon name="triangle-alert" size={13} strokeWidth={2.2} color={theme.warn} /> : null}
                              <Text numberOfLines={1} style={{ ...note, fontSize: 13, lineHeight: 20, flexShrink: 1 }}>{facetLabel(t.facet)}</Text>
                            </View>
                          </View>
                          <AppSwitch label={`${t.name || t.slug}、許可`} value={allowed} disabled={fixed || readOnly || !rules || !apps.connected}
                            onValueChange={(on) => void flip(t.slug, on)} />
                        </View>
                      </React.Fragment>
                    );
                  })}
                  {toolRows.length > FIRST_TOOLS ? (
                    <>
                      <View style={{ height: 1, backgroundColor: theme.line }} />
                      <PressableRow onPress={() => setAllTools((v) => !v)} accessibilityState={{ expanded: allTools }}
                        accessibilityLabel={allTools ? '少なく表示' : `すべて表示、${toolRows.length} 件`}
                        style={{ minHeight: 52, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                        <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{allTools ? '少なく表示' : `すべて表示（${toolRows.length}）`}</Text>
                        <View style={{ transform: [{ rotate: allTools ? '180deg' : '0deg' }] }}>
                          <Icon name="chevron-down" size={16} strokeWidth={2.2} color={theme.fg2} />
                        </View>
                      </PressableRow>
                    </>
                  ) : null}
                </>
              )}
              {tools.data && toolRows.length ? (
                <View style={{ marginTop: 10, gap: 4 }}>
                  <Note>{appLocked ? '管理者の設定で、このアプリは使えません。'
                    : readOnly ? 'この接続先では、許可する操作を変えられません。' : 'オフにした操作は、どのエージェントも使えません。\n変更はすぐに反映されます。'}</Note>
                  {!appLocked && locked.size ? <Note>管理者の設定でオフの操作は、ここでは変えられません。</Note> : null}
                  {policy.data ? <Note>{`いまの許可のルール: ${policyModeLabel(policy.data.effective.mode)}`}</Note> : null}
                </View>
              ) : null}

              {accts.length ? (
                <View style={{ marginTop: 24, borderTopWidth: 1, borderTopColor: theme.line }}>
                  <DangerLink row label="接続をすべて解除" icon="unplug" busy={removing} onPress={() => setAsk('all')}
                    style={{ alignSelf: 'stretch' }} />
                </View>
              ) : null}
            </>
          )}
        </PageSlab>
      </ScrollView>

      <ScreenHeader left={<HeaderBack label="連携に戻る" onPress={() => navigation.goBack()} />} />

      {/* ---------------------------------------------------------------- one account */}
      <BottomSheet visible={acct.open} onClose={closeAccount} title={row ? accountName(row) : ''} avoidKeyboard>
        {row ? (
          <>
            <Text style={{ ...note, paddingHorizontal: 4 }}>{`${row.label}・${accountStatusLabel(row.status)}`}</Text>
            <View style={{ marginTop: 12 }}>
              <Field flat label="呼び名" value={alias} onChangeText={setAlias} placeholder="例: work" returnKeyType="done"
                onSubmitEditing={() => void saveAlias()} autoCorrect={false} autoCapitalize="none" maxLength={32}
                error={!!(aliasNext ? sheetProblem : row.alias)}>
                {aliasNext ? (
                  sheetProblem ? <FieldNote alert>{sheetProblem}</FieldNote> : <FieldNote>{ALIAS_HINT}</FieldNote>
                ) : row.alias ? (
                  <FieldNote alert>呼び名は空にできません</FieldNote>
                ) : <FieldNote>{ALIAS_HINT}</FieldNote>}
              </Field>
            </View>
            <Note style={{ marginTop: 8 }}>{'呼び名を付けると、エージェントに頼むときに\nアカウントを名前で指定できます。'}</Note>
            {sheetError ? <Notice tone="error" text={sheetError} style={{ marginTop: 10 }} /> : null}
            <MainButton label="保存" busy={saving} disabled={!dirty || !!sheetProblem} onPress={() => void saveAlias()} style={{ marginTop: 14 }} />
            <View style={{ marginTop: 14, borderTopWidth: 1, borderTopColor: theme.line }}>
              <PressableRow onPress={() => { closeAccount(); openConnect({ kind: 'reconnect', account: row }); }}
                accessibilityLabel={`${accountName(row)} を再サインイン`}
                style={{ minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Icon name="refresh-cw" size={20} strokeWidth={2} color={theme.fg2} />
                <Text style={{ ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>再サインイン</Text>
              </PressableRow>
              <PressableRow onPress={() => { closeAccount(); setAsk('account'); }}
                accessibilityLabel={`${accountName(row)} を外す`}
                style={{ minHeight: 54, borderTopWidth: 1, borderTopColor: theme.line, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Icon name="user-round-minus" size={20} strokeWidth={2} color={theme.warn} />
                <Text style={{ ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.warn }}>このアカウントを外す</Text>
              </PressableRow>
            </View>
          </>
        ) : null}
      </BottomSheet>

      {/* ---------------------------------------------------------------- add / connect / reconnect */}
      <BottomSheet visible={connect.open} onClose={closeConnect} title={connectTitle} avoidKeyboard>
        {flow.step === 'waiting' ? (
          <>
            <View accessibilityRole="progressbar" accessibilityLabel="ブラウザでの許可を待っています"
              style={{ paddingTop: 18, paddingBottom: 8, alignItems: 'center', gap: 12 }}>
              <Spinner size={28} />
              <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg, textAlign: 'center' }}>ブラウザでの許可を待っています</Text>
              <Text style={{ maxWidth: 280, ...note, textAlign: 'center' }}>終わるとこの画面に戻ります。</Text>
            </View>
            <MainButton label="キャンセル" tone="secondary" height={48} onPress={flow.cancel} style={{ marginTop: 12 }} />
          </>
        ) : (
          <>
            <Text style={{ paddingHorizontal: 4, ...note }}>{connectBody}</Text>
            {mode.kind === 'add' ? (
              <View style={{ marginTop: 12 }}>
                <Field flat label="呼び名（必須）" value={newAlias} onChangeText={setNewAlias} placeholder="例: work" autoCorrect={false}
                  autoCapitalize="none" autoComplete="off" maxLength={32} error={!!addProblem && !!addNext}>
                  {addProblem ? (
                    <FieldNote alert={!!addNext}>{addNext ? addProblem : '呼び名は必須です'}</FieldNote>
                  ) : <FieldNote>{ALIAS_HINT}</FieldNote>}
                </Field>
              </View>
            ) : null}
            {flow.step === 'failed' && flow.error ? (
              // the portal needs a Nous sign-in: retrying alone cannot fix it (CatalogScreen shows the same way out)
              <Notice tone="error" text={flow.error} style={{ marginTop: 10 }}
                action={flow.error === NOUS_NEEDED ? '設定を開く' : undefined}
                onAction={() => { closeConnect(); navigation.navigate('Providers'); }} />
            ) : null}
            <MainButton label={flow.step === 'failed' ? 'もう一度試す' : 'ブラウザで続ける'}
              icon={flow.step === 'failed' ? 'refresh-cw' : 'external-link'}
              disabled={!apps.connected || (mode.kind === 'add' && !!addProblem) || item?.phase === 'off'}
              onPress={() => void go()} style={{ marginTop: 14 }} />
          </>
        )}
      </BottomSheet>

      <ConfirmDialog
        visible={ask === 'account'}
        title="このアカウントを外しますか？"
        body={`「${row ? accountName(row) : ''}」を ${spaced(name)}から外します。\nエージェントはこのアカウントを使えなくなります。`}
        confirmLabel="外す"
        confirmIcon="unplug"
        onCancel={() => setAsk(null)}
        onConfirm={() => void removeOne()}
      />
      <ConfirmDialog
        visible={ask === 'all'}
        title={`${spaced(name)}の接続を解除しますか？`}
        body={`すべてのアカウントを外します。\nエージェントやルーティンは、\n${spaced(name)}を扱えなくなります。`}
        confirmLabel="解除する"
        confirmIcon="unplug"
        onCancel={() => setAsk(null)}
        onConfirm={() => void removeAll()}
      />
    </KeyboardAvoidingView>
  );
}

function IconTileUser() {
  const { theme } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name="user-round" size={22} strokeWidth={1.9} />
    </View>
  );
}
