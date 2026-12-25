// D-Catalog: every app the Nous portal can list, by category pills and name, on the shared MockPage. Search and the
// category pills sit at the top of the paper slab; unlinked apps are two-column connect cards that open the browser
// sign-in sheet (ask → wait → done), linked ones open AppDetail. After a new OAuth connect the same sheet shows the
// app's real, configurable operations (connectors.tools / policy member layer) instead of a made-up agent picker.
import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import {
  BottomSheet, BrandMark, EmptyState, FieldNote, MockPage, PillRow, PressableRow, Spinner, SwitchRow, Tap,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import {
  connectorPolicy, connectorProfile, connectorTools, describeError, disabledTools, memberRevision, setDisabledTools,
} from '../../hermes/connectors/connectors-api';
import {
  ALIAS_HINT, ALL_CATEGORIES, appAction, appBadge, catalogCategories, facetLabel, lockedTools, orgLocked,
  toolCountLabel, type AppItem,
} from '../../hermes/connectors/connectors-format';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { RootScreenProps } from '../../navigation/types';
import { currentAccount } from '../../storage/account-data';
import { fontStyle, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { Icon } from './icons';
import {
  Blank, Field, IconTile, Loading, Logo, MainButton, Note, Notice, NOUS_NEEDED, PageSection, SearchField, spaced,
  StatusLine, TwoLine,
} from './parts';
import { optionalAliasProblem, splitCatalog, toggleDisabledTool } from './connector-logic';
import { useApps, useConnectFlow, useRemote } from './use-connectors';

type PermissionSave = 'idle' | 'saving' | { error: string };

export function CatalogScreen({ navigation, route }: RootScreenProps<'Catalog'>) {
  const profile = route.params?.profile;
  const category = route.params?.category;
  const { theme } = useTheme();
  const apps = useApps(profile);
  const flow = useConnectFlow(profile, () => void apps.reload());
  const [q, setQ] = useState('');
  const [cat, setCat] = useState(category ?? ALL_CATEGORIES);
  const [sheet, setSheet] = useState<{ item: AppItem | null; open: boolean }>({ item: null, open: false });
  const [newAlias, setNewAlias] = useState('');
  const [nous, setNous] = useState(false);
  const [permissionSave, setPermissionSave] = useState<PermissionSave>('idle');
  const writing = useRef(false);
  const onSaving = (value: PermissionSave) => {
    writing.current = value !== 'idle';
    setPermissionSave(value);
  };

  useEffect(() => { if (category) setCat(category); }, [category]);

  const items = useMemo(() => apps.data?.items ?? [], [apps.data]);
  const cats = useMemo(() => catalogCategories(items), [items]);
  useEffect(() => {
    if (items.length && !cats.some((c) => c.value === cat)) setCat(ALL_CATEGORIES);
  }, [items.length, cats, cat]);
  const split = useMemo(() => splitCatalog(items, q, cat), [items, q, cat]);

  // the portal needs a Nous sign-in: the notice replaces the sheet
  useEffect(() => {
    if (flow.error !== NOUS_NEEDED) return;
    setNous(true);
    setSheet((s) => ({ ...s, open: false }));
    flow.reset();
  }, [flow.error, flow.reset]);
  // back from the sign-in settings (or any screen): try again rather than keep the notice up
  useFocusEffect(useCallback(() => setNous(false), []));

  const needNous = nous || apps.error === NOUS_NEEDED;
  const unavailable = apps.data?.available === false;
  const blocked = needNous || unavailable || !apps.connected;
  const error = apps.connected && apps.error !== NOUS_NEEDED ? apps.error : null;
  const authorize = useStepUp(profile, sheet, newAlias, apps.data, apps.connected);

  const openSheet = (item: AppItem) => {
    if (blocked || item.phase !== 'available') return;
    flow.reset();
    setNewAlias('');
    setSheet({ item, open: true });
  };
  const closeSheet = () => {
    if (writing.current) return;
    if (flow.step === 'waiting') flow.cancel();
    setSheet((s) => ({ ...s, open: false }));
  };
  const toDetail = (slug: string) => navigation.navigate('AppDetail', { slug, profile });
  const toMcpAdd = () => navigation.navigate('McpAdd', { profile });
  const refresh = (
    <RefreshControl refreshing={apps.refreshing} onRefresh={() => { setNous(false); void apps.refresh(); }}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const testNote = TEST_PROFILE_ONLY
    ? <Note icon="flask-conical" center style={{ marginTop: 16 }}>{`テスト中: ${TEST_PROFILE} の設定を表示しています`}</Note>
    : null;

  const nousPanel = (
    <View style={{ borderRadius: 20, backgroundColor: theme.fill, padding: 16, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Icon name="triangle-alert" size={19} strokeWidth={2.2} color={theme.warn} />
        <Text accessibilityRole="header" style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>Nous アカウントが必要です</Text>
      </View>
      <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
        {'アプリとの接続は Nous Portal が仲立ちします。\nサインインすると、ここから接続できるようになります。'}
      </Text>
      <MainButton label="サインインの設定を開く" height={48} onPress={() => navigation.navigate('Providers')} />
    </View>
  );

  let body: React.ReactNode;
  if (!apps.data) {
    body = needNous ? nousPanel : !apps.connected ? (
      <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、連携できるアプリを\n表示します。'} />
    ) : error ? (
      <EmptyState icon="circle-alert" title="読み込めませんでした" body={error}>
        <View style={{ marginTop: 12 }}><MainButton label="もう一度試す" tone="secondary" height={48} onPress={() => void apps.reload()} /></View>
      </EmptyState>
    ) : <Loading />;
  } else {
    const sel = sheet.item;
    const fresh = sel ? items.find((i) => i.slug === sel.slug) ?? sel : null;
    const aliasNext = newAlias.trim();
    const aliasErr = optionalAliasProblem(newAlias, fresh?.accounts ?? []);
    const again = sel ? appAction(sel.phase)?.kind === 'reconnect' : false;
    const linkedAccount = flow.outcome?.target?.connection_id
      ? fresh?.accounts.find((a) => a.connection_id === flow.outcome?.target?.connection_id)?.label
      : undefined;
    const canGo = !!apps.connected && !aliasErr && !!sel && (sel.phase === 'available' || again);
    const go = async () => {
      if (!sel || !canGo) return;
      if (!await authorize('コネクタを接続する')) return;
      flow.start(sel.slug, {
        reconnect: again,
        ...(!again && aliasNext ? { address: { alias: aliasNext } } : {}),
      });
    };
    const finish = () => closeSheet();
    const selectedName = fresh?.name ?? sel?.name ?? '';

    const rowBase = { minHeight: 58, paddingVertical: 9, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
    const hairline = { borderTopWidth: 1, borderTopColor: theme.line };
    const chevron = <Icon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />;

    body = (
      <>
        <SearchField flat height={50} value={q} onChangeText={setQ} placeholder="アプリを検索" />
        <PillRow label="種類" options={cats} value={cat} onChange={setCat} />

        {!apps.connected || error || unavailable || needNous ? (
          <View style={{ gap: 8, marginTop: 12 }}>
            {!apps.connected ? <Notice tone="offline" text="サーバーにつながっていません。つながると接続できます。" /> : null}
            {error ? <Notice tone="error" text={error} action="再試行" onAction={() => void apps.reload()} /> : null}
            {unavailable ? <Notice tone="info" text="このサーバーではアプリの接続が使えません。MCP サーバーなら追加できます。" action="追加" onAction={toMcpAdd} /> : null}
            {needNous ? nousPanel : null}
          </View>
        ) : null}

        {split.connectable.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: 12 }}>
            {split.connectable.map((item) => {
              const disabled = blocked || item.phase !== 'available';
              const sub = item.phase === 'available'
                ? item.description || item.category
                : appBadge(item.phase).label;
              return (
                <View key={item.slug} style={{ width: '50%', paddingHorizontal: 4, paddingBottom: 8 }}>
                  <Tap accessibilityRole="button" accessibilityState={{ disabled }}
                    accessibilityLabel={[item.name, sub, item.phase === 'available' && !blocked ? 'つなぐ' : ''].filter(Boolean).join('、')}
                    disabled={disabled} onPress={() => openSheet(item)}
                    style={{ minHeight: 116, borderRadius: 22, paddingHorizontal: 14, paddingTop: 13, paddingBottom: 11,
                      backgroundColor: theme.fill, gap: 8, opacity: disabled ? 0.55 : 1 }}>
                    <View style={{ height: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <BrandMark slug={item.slug} name={item.name} size={26} />
                      {item.phase === 'available' && !blocked ? <Icon name="plus" size={20} strokeWidth={2.2} color={theme.fg2} /> : null}
                    </View>
                    <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 19, color: theme.fg }}>{item.name}</Text>
                    <Text numberOfLines={2} style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{sub}</Text>
                  </Tap>
                </View>
              );
            })}
          </View>
        ) : null}

        {split.linked.length ? (
          <>
            <PageSection title="接続済み" />
            {split.linked.map((item, i) => {
              const badge = appBadge(item.phase, item.accounts.length);
              return (
                <PressableRow key={item.slug} onPress={() => toDetail(item.slug)} accessibilityLabel={`${item.name}、${badge.label}`}
                  style={[rowBase, i ? hairline : null]}>
                  <Logo slug={item.slug} url={item.logoUrl} name={item.name} />
                  <TwoLine title={item.name}>
                    {badge.attention ? <StatusLine small badge={badge} /> : undefined}
                  </TwoLine>
                  {chevron}
                </PressableRow>
              );
            })}
          </>
        ) : null}

        {split.empty && !needNous && !unavailable ? (
          <Blank title="一致するアプリはありません" style={{ paddingTop: 22 }}>
            MCP サーバーなら追加できる場合があります。
          </Blank>
        ) : null}

        <View style={{ marginTop: 16, borderTopWidth: 1, borderTopColor: theme.line }}>
          <PressableRow onPress={toMcpAdd} accessibilityLabel="MCP サーバーを追加。アドレスやコマンドで追加" style={rowBase}>
            <IconTile icon="server" />
            <TwoLine title="MCP サーバーを追加" />
            {chevron}
          </PressableRow>
        </View>

        {testNote}
      </>
    );

    return (
      <View style={{ flex: 1 }}>
        <MockPage
          title="アプリを連携"
          onBack={() => navigation.goBack()}
          backLabel="連携に戻る"
          refreshControl={refresh}
        >
          {body}
        </MockPage>

        <BottomSheet visible={sheet.open} onClose={closeSheet} avoidKeyboard
          title={sel ? `${spaced(selectedName)}${again ? 'を再接続' : 'を接続'}` : ''}>
          {!sel ? null : flow.step === 'waiting' ? (
            <>
              <View accessibilityRole="progressbar" accessibilityLabel="ブラウザでの許可を待っています"
                style={{ paddingTop: 18, paddingBottom: 8, alignItems: 'center', gap: 12 }}>
                <Spinner size={28} />
                <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg, textAlign: 'center' }}>ブラウザでの許可を待っています</Text>
                <Text style={{ maxWidth: 280, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>終わると自動でこの画面に戻ります。</Text>
              </View>
              <MainButton label="キャンセル" tone="secondary" height={50} onPress={closeSheet} style={{ marginTop: 12 }} />
            </>
          ) : flow.step === 'done' ? (
            <>
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 4 }}>
                <View accessibilityLiveRegion="polite" style={{ paddingTop: 6, paddingBottom: 2, alignItems: 'center', gap: 6 }}>
                  <Text style={{ ...fontStyle('700'), fontSize: 18, lineHeight: 25, color: theme.fg, textAlign: 'center' }}>
                    {again ? `${spaced(selectedName)}を再接続しました` : '連携しました。'}
                  </Text>
                  {linkedAccount && !again ? <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>{linkedAccount}</Text> : null}
                </View>
                {!again ? (
                  <ConnectPermissions key={sel.slug} slug={sel.slug} profile={profile} connected={apps.connected}
                    saving={permissionSave !== 'idle'} onSaving={onSaving}
                    onOpenDetail={() => { if (!writing.current) { closeSheet(); toDetail(sel.slug); } }} />
                ) : null}
                <MainButton label={again ? '閉じる' : '完了'} height={50} disabled={permissionSave !== 'idle'} busy={permissionSave === 'saving'}
                  onPress={finish} style={{ marginTop: 14 }} />
              </ScrollView>
              {typeof permissionSave === 'object' ? (
                <Notice tone="error" text={permissionSave.error} action="確認" onAction={() => onSaving('idle')} style={{ marginTop: 8 }} />
              ) : null}
            </>
          ) : flow.step === 'failed' ? (
            <>
              <Notice tone="error" text={flow.error ?? '接続できませんでした'} style={{ marginTop: 12 }} />
              <View style={{ marginTop: 14, flexDirection: 'row', gap: 8 }}>
                <MainButton label="キャンセル" tone="secondary" height={50} onPress={closeSheet} style={{ flex: 1 }} />
                <MainButton label="再試行" icon="refresh-cw" height={50} disabled={!canGo} onPress={() => void go()} style={{ flex: 1.4 }} />
              </View>
            </>
          ) : (
            <>
              <Text style={{ paddingHorizontal: 4, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
                {`ブラウザで ${spaced(selectedName)}にサインインして、エージェントが使えるようにします。終わるとこの画面に戻ります。`}
              </Text>
              {!again ? (
                <View style={{ marginTop: 12 }}>
                  <Field flat label="呼び名（任意）" value={newAlias} onChangeText={setNewAlias} placeholder="例: work"
                    autoCorrect={false} autoCapitalize="none" autoComplete="off" maxLength={32} error={!!aliasErr}>
                    {aliasErr ? <FieldNote alert>{aliasErr}</FieldNote> : <FieldNote>{ALIAS_HINT}</FieldNote>}
                  </Field>
                </View>
              ) : null}
              <View style={{ marginTop: 14, flexDirection: 'row', gap: 8 }}>
                <MainButton label="キャンセル" tone="secondary" height={50} onPress={closeSheet} style={{ flex: 1 }} />
                <MainButton label="ブラウザで続ける" icon="external-link" height={50} disabled={!canGo}
                  onPress={() => void go()} style={{ flex: 1.6 }} />
              </View>
            </>
          )}
        </BottomSheet>
      </View>
    );
  }

  return (
    <MockPage
      title="アプリを連携"
      onBack={() => navigation.goBack()}
      backLabel="連携に戻る"
      refreshControl={refresh}
    >
      {body}
      {testNote}
    </MockPage>
  );
}

// ---------------------------------------------------------------- real permissions after a new connect
/** The app's actual configurable operations (connectors.tools + the member policy layer), in the connect flow. */
export function ConnectPermissions({ slug, profile, connected, saving, onSaving, onOpenDetail }: {
  slug: string; profile: string | undefined; connected: boolean; onOpenDetail: () => void;
  saving: boolean; onSaving: (value: PermissionSave) => void;
}) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const p = connectorProfile(profile);
  const tools = useRemote(`tools:${slug}`, p, (c, pr) => connectorTools(c, slug, pr), '操作の一覧を読み込めませんでした');
  const policy = useRemote('policy', p, (c, pr) => connectorPolicy(c, pr), '許可の設定を読み込めませんでした');
  const authorize = useStepUp(p, slug, tools.data, policy.data, connected);

  const [rules, setRules] = useState<{ disabled: string[]; revision: string | null } | null>(null);
  const pending = useRef(false);
  useEffect(() => {
    if (!policy.data || pending.current) return;
    setRules({ disabled: disabledTools(policy.data, slug), revision: memberRevision(policy.data) });
  }, [policy.data, slug]);

  const flip = async (tool: string, allow: boolean) => {
    if (!connected || !rules?.revision || pending.current || saving) return;
    const { epoch } = currentAccount();
    pending.current = true;
    onSaving('saving');
    let result: PermissionSave = 'idle';
    try {
      if (!await authorize('コネクタの操作権限を変更する') || epoch !== currentAccount().epoch) return;
      const disabled = toggleDisabledTool(rules.disabled, tool, allow);
      setRules({ ...rules, disabled });
      const r = await setDisabledTools(client, slug, disabled, rules.revision, p);
      setRules({ disabled, revision: r.revision });
    } catch (e) {
      setRules(rules);
      result = { error: describeError(e, '許可する操作を変更できませんでした') };
      void policy.reload();
    } finally {
      pending.current = false;
      onSaving(result);
    }
  };

  const toolRows = tools.data?.tools ?? [];
  const known = new Set(toolRows.map((t) => t.slug));
  const appLocked = orgLocked(policy.data, slug);
  const locked = lockedTools(policy.data, slug, toolRows);
  const off = new Set([...(rules?.disabled ?? []), ...locked].filter((t) => known.has(t)));
  const offCount = appLocked ? toolRows.length : off.size;
  const readOnly = !!policy.data && rules?.revision == null;

  if (!tools.data || !policy.data) {
    const loadError = tools.error ?? policy.error;
    return (
      <View style={{ marginTop: 14 }}>
        <PageSection title="許可する操作" style={{ marginTop: 0 }} />
        {loadError ? (
          <Notice tone="error" text={loadError} action="再試行"
            onAction={() => { void tools.reload(); void policy.reload(); }} />
        ) : <Loading style={{ minHeight: 80 }} />}
      </View>
    );
  }

  return (
    <View style={{ marginTop: 6 }}>
      <PageSection title="許可する操作" aside={toolRows.length ? toolCountLabel(toolRows.length, offCount) : undefined} style={{ marginTop: 10 }} />
      {tools.error || policy.error ? (
        <Notice tone="error" text={tools.error ?? policy.error ?? ''} action="再試行" style={{ marginBottom: 8 }}
          onAction={() => { void tools.reload(); void policy.reload(); }} />
      ) : null}
      {!toolRows.length ? (
        <View style={{ borderRadius: 18, backgroundColor: theme.fill, padding: 14 }}>
          <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>
            このアプリの操作は見つかりませんでした。
          </Text>
        </View>
      ) : (
        <View style={{ paddingBottom: 2 }}>
          {toolRows.map((t, i) => {
            const fixed = appLocked || locked.has(t.slug);
            const allowed = !fixed && !off.has(t.slug);
            return (
              <React.Fragment key={t.slug}>
                {i ? <View style={{ height: 1, backgroundColor: theme.line }} /> : null}
                <SwitchRow label={t.name || t.slug} description={facetLabel(t.facet)}
                  value={allowed} disabled={fixed || readOnly || !rules || !connected || saving}
                  onValueChange={(on) => void flip(t.slug, on)} />
              </React.Fragment>
            );
          })}
        </View>
      )}
      <View style={{ marginTop: 10, gap: 4 }}>
        <Note>{appLocked ? '管理者の設定で、このアプリは使えません。'
          : readOnly ? 'この接続先では、許可する操作を変えられません。'
            : 'オフにした操作は、どのエージェントも使えません。\n変更はすぐに反映されます。'}</Note>
        {!appLocked && locked.size ? <Note>管理者の設定でオフの操作は、ここでは変えられません。</Note> : null}
      </View>
      <PressableRow disabled={saving} onPress={onOpenDetail} accessibilityLabel="アプリの詳細を開く"
        style={{ minHeight: 58, paddingVertical: 9, marginTop: 10, borderTopWidth: 1, borderTopColor: theme.line,
          flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>アプリの詳細を開く</Text>
        <Icon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
      </PressableRow>
    </View>
  );
}
