// Plugins management (#292): one Agent's installed/bundled plugins, summary, search + filters, independent
// enable switches (canonical key addressed), restart-required guidance into ServerSystem, and sheets for
// inspect-confirmed add / update / remove / non-secret settings. Admin → 連携 opens it with a selectable
// Agent; BotDetail passes `{ profile }` so the target is fixed.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import {
  AppSwitch, CrewPicker, EmptyState, HeaderCircleButton, MockPage, PillButton, PillRow, PressableRow,
  Spinner,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { checkPlugins, pluginFailureOf, togglePlugin } from '../../hermes/plugins/plugins-api';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { PluginsManageResult } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { currentAccount } from '../../storage/account-data';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Blank, Loading, MainButton, Note, Notice, SearchField } from '../connectors/parts';
import { failureTone } from './PluginPanels';
import { PluginAddSheet } from './PluginAddSheet';
import { PluginDetailSheet } from './PluginDetailSheet';
import {
  PLUGIN_FILTERS, checkSummary, duplicatePluginNames, filterPluginRows, normalizePluginRow, normalizePluginRows,
  patchRawPluginEnabled, pluginMetaLabel, pluginRowAccessibilityLabel, pluginSummary, removeRawPlugin,
  replaceRawPlugin, restartNoticeFor, updatePluginRestart,
  type PluginFilter, type PluginRestartChange, type PluginRestartMap, type PluginRowView,
} from './plugins-logic';
import { usePlugins } from './use-plugins';

type Banner = { tone: 'info' | 'error' | 'warn' | 'offline'; text: string };

function defaultProfileFor(profiles: readonly { name: string; is_default?: boolean }[], locked: string | null): string {
  if (locked) return locked;
  if (TEST_PROFILE_ONLY) return TEST_PROFILE;
  return profiles.find((row) => row.is_default)?.name ?? profiles[0]?.name ?? 'default';
}

export function PluginsScreen({ navigation, route }: RootScreenProps<'Plugins'>) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const snap = useAuthState();
  const profiles = snap.profiles;
  const lockedProfile = route.params?.profile ?? null;
  const [selectedProfile, setSelectedProfile] = useState(() => defaultProfileFor(profiles, lockedProfile));
  const profile = lockedProfile ?? selectedProfile;
  const plugins = usePlugins(profile);
  const scopeRef = useRef(plugins.scope);
  scopeRef.current = plugins.scope;

  const rows = plugins.rows ?? [];
  const summary = useMemo(() => pluginSummary(rows), [rows]);
  const duplicates = useMemo(() => duplicatePluginNames(rows), [rows]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<PluginFilter>('all');
  const filtered = useMemo(() => filterPluginRows(rows, query, filter), [rows, query, filter]);

  const unsupported = plugins.nano || plugins.failure?.kind === 'unsupported';
  const testWritable = !TEST_PROFILE_ONLY || profile === TEST_PROFILE;
  const canWrite = plugins.connected && testWritable && !unsupported && !!plugins.rows && !plugins.failure;
  const writeBlockedText = !plugins.connected
    ? 'サーバーにつながっていません。表示のみです。'
    : !testWritable
      ? `テストモード中は ${TEST_PROFILE} のプラグインのみ変更できます。`
      : unsupported ? 'このサーバーではプラグイン管理は未対応です。' : plugins.failure?.message ?? null;

  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const busyRef = useRef<Set<string>>(new Set());
  const [opNotice, setOpNotice] = useState<Banner | null>(null);
  const [checkNotice, setCheckNotice] = useState<Banner | null>(null);
  const [checking, setChecking] = useState(false);
  const checkRef = useRef<symbol | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [detail, setDetail] = useState<{ id: string; row: PluginRowView; open: boolean } | null>(null);
  const liveDetail = detail ? rows.find((row) => row.id === detail.id) ?? null : null;
  const detailRow = liveDetail ?? detail?.row ?? null;

  const [restarts, setRestarts] = useState<PluginRestartMap>({});
  const restartsRef = useRef<PluginRestartMap>({});
  const restartNotice = restartNoticeFor(restarts);

  const applyRestart = useCallback((change: PluginRestartChange) => {
    const next = updatePluginRestart(restartsRef.current, change);
    restartsRef.current = next;
    setRestarts(next);
  }, []);
  const resetRestarts = useCallback(() => {
    restartsRef.current = {};
    setRestarts({});
  }, []);

  useEffect(() => {
    if (detail?.open && plugins.rows && !liveDetail) {
      setDetail((previous) => (previous ? { ...previous, open: false } : previous));
    }
  }, [detail?.open, liveDetail, plugins.rows]);

  // An account/scope swap from outside (e.g. auth refresh) closes any open sheet and drops old-profile notices.
  useEffect(() => {
    setDetail((previous) => (previous ? { ...previous, open: false } : previous));
    setAddOpen(false);
    setOpNotice(null);
    setCheckNotice(null);
    setBusy({});
    busyRef.current.clear();
    checkRef.current = null;
    setChecking(false);
    resetRestarts();
  }, [plugins.scope, resetRestarts]);

  const chooseProfile = (next: string) => {
    if (lockedProfile || next === profile) return;
    setSelectedProfile(next);
    setQuery('');
    setFilter('all');
    setDetail(null);
  };

  const openDetail = (row: PluginRowView) => {
    setOpNotice(null);
    setDetail({ id: row.id, row, open: true });
  };
  const closeDetail = () => {
    setDetail((previous) => (previous ? { ...previous, open: false } : previous));
  };

  const toggleRow = async (row: PluginRowView, enable: boolean) => {
    if (!row.key || !canWrite || checkRef.current) return;
    const key = row.key;
    const scope = plugins.scope;
    const epoch = currentAccount().epoch;
    const op = `${scope}\n${key}`;
    if (busyRef.current.has(op)) return;
    busyRef.current.add(op);
    setBusy((previous) => ({ ...previous, [op]: true }));
    setOpNotice(null);
    const alive = () => scope === scopeRef.current && epoch === currentAccount().epoch;
    // Switch state updates optimistically; restart_required is tracked separately from it.
    plugins.patch(scope, (raw) => patchRawPluginEnabled(raw, key, enable));
    try {
      const result = await togglePlugin(client, profile, key, enable);
      if (!alive()) return;
      if (result.ok !== true) throw new Error(result.error || '有効・無効を切り替えられませんでした。');
      applyRestart({ key, name: row.name, restartRequired: result.restart_required === true, clearWhenNotRequired: true });
      const fresh = result.plugin ? normalizePluginRow(result.plugin) : null;
      if (fresh && fresh.key === key) {
        plugins.patch(scope, (raw) => replaceRawPlugin(raw, key, result.plugin!));
      } else {
        void plugins.reload();
      }
    } catch (error) {
      if (!alive()) return;
      plugins.patch(scope, (raw) => replaceRawPlugin(raw, key, row.raw));
      const failure = pluginFailureOf(error, '有効・無効を切り替えられませんでした。');
      setOpNotice({ tone: failureTone(failure), text: failure.message });
      if (failure.kind === 'temporary') void plugins.reload();
    } finally {
      busyRef.current.delete(op);
      setBusy((previous) => {
        if (!(op in previous)) return previous;
        const next = { ...previous };
        delete next[op];
        return next;
      });
    }
  };

  const runCheck = async () => {
    if (checkRef.current || busyRef.current.size || !canWrite) return;
    const scope = plugins.scope;
    const epoch = currentAccount().epoch;
    const op = Symbol('check');
    checkRef.current = op;
    setChecking(true);
    setCheckNotice(null);
    setOpNotice(null);
    const alive = () => scope === scopeRef.current && epoch === currentAccount().epoch;
    try {
      const result = await checkPlugins(client, profile);
      if (!alive()) return;
      if (result.plugins) {
        plugins.patch(scope, () => result);
        const freshRows = normalizePluginRows(result);
        setCheckNotice({ tone: 'info', text: checkSummary(freshRows, result.check_results).text });
      } else {
        const fresh = await plugins.reload();
        if (!alive()) return;
        setCheckNotice({ tone: 'info', text: checkSummary(fresh ? normalizePluginRows(fresh) : [], result.check_results).text });
      }
    } catch (error) {
      if (!alive()) return;
      const failure = pluginFailureOf(error, '更新を確認できませんでした。');
      setCheckNotice(failure.kind === 'unsupported'
        ? { tone: 'warn', text: 'このサーバーでは更新確認に対応していません。' }
        : { tone: failureTone(failure), text: failure.message });
    } finally {
      if (checkRef.current === op) {
        checkRef.current = null;
        setChecking(false);
      }
    }
  };

  const handleInstalled = (result: PluginsManageResult, displayName: string) => {
    setAddOpen(false);
    if (result.restart_required === true) {
      const key = result.activation?.key?.trim() || result.plugin_name?.trim() || displayName;
      applyRestart({ key, name: displayName, restartRequired: true, clearWhenNotRequired: false });
    }
    const missingEnv = (result.missing_env ?? []).filter((item): item is string => typeof item === 'string' && !!item.trim());
    const warnings = (result.warnings ?? []).filter((item): item is string => typeof item === 'string' && !!item.trim());
    const text = [
      `「${displayName}」を追加しました。`,
      result.enabled === false ? '追加しましたが、有効にはなっていません。' : null,
      missingEnv.length ? `環境変数の設定が必要です: ${missingEnv.join('、')}` : null,
      warnings.length ? `警告: ${warnings.join(' / ')}` : null,
    ].filter(Boolean).join(' ');
    setOpNotice({ tone: warnings.length || missingEnv.length || result.enabled === false ? 'warn' : 'info', text });
    void plugins.reload();
  };

  const handleRemoved = (row: PluginRowView, result: PluginsManageResult) => {
    const scope = plugins.scope;
    if (row.key) {
      applyRestart({ key: row.key, name: row.name, restartRequired: false, removed: true });
      plugins.patch(scope, (raw) => removeRawPlugin(raw, row.key!));
    }
    closeDetail();
    const text = [
      `「${row.name}」を削除しました。`,
      result.cleared_memory_provider === true ? 'memory.provider の設定はリセットされました。' : null,
    ].filter(Boolean).join(' ');
    setOpNotice({ tone: 'info', text });
  };

  const openSystem = () => {
    closeDetail();
    setAddOpen(false);
    navigation.navigate('ServerSystem');
  };

  const profileRow = profiles.find((candidate) => candidate.name === profile);
  const profileLabel = profileRow?.display_name?.trim() || profileRow?.name || profile;
  const refresh = (
    <RefreshControl refreshing={plugins.refreshing} onRefresh={() => { void plugins.refresh(); }}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const canAdd = canWrite && !checking && !plugins.loading;
  const checkDisabled = !canAdd || Object.keys(busy).length > 0;
  const headerRight = canAdd ? (
    <HeaderCircleButton icon="plus" label="プラグインを追加" onPress={() => { setOpNotice(null); setAddOpen(true); }} />
  ) : undefined;

  let body: React.ReactNode = null;
  if (unsupported) {
    body = (
      <EmptyState icon="unplug" title="プラグイン管理は未対応です"
        body={plugins.nano
          ? 'nanoHermes ではプラグインの一覧や追加はできません。'
          : 'このサーバーはプラグイン管理に対応していないか、Hermes Agent が古い可能性があります。更新すると利用できる場合があります。'}
        style={{ paddingTop: 26 }} />
    );
  } else if (!plugins.rows) {
    if (!plugins.connected && !plugins.loading) {
      body = (
        <EmptyState icon="cloud-off" title="サーバーにつながっていません"
          body={'つながると、インストール済みのプラグインを\n表示します。'} style={{ paddingTop: 26 }} />
      );
    } else if (plugins.failure && !plugins.loading) {
      const title = plugins.failure.kind === 'auth' || plugins.failure.kind === 'profile' ? '権限を確認できません'
        : plugins.failure.kind === 'temporary' ? 'サーバーと通信できません'
          : plugins.failure.kind === 'not_found' ? 'エージェントが見つかりません'
            : '読み込めませんでした';
      body = (
        <EmptyState icon={plugins.failure.kind === 'temporary' ? 'cloud-off' : 'circle-alert'} title={title}
          body={plugins.failure.message} style={{ paddingTop: 26 }}>
          <View style={{ marginTop: 12, minWidth: 180 }}>
            <MainButton label="再試行" icon="refresh-cw" tone="secondary" height={48}
              onPress={() => { void plugins.reload(); }} />
          </View>
        </EmptyState>
      );
    } else {
      body = <Loading style={{ minHeight: 160 }} />;
    }
  } else {
    const listTitle = rows.length === 0 ? 'プラグインはありません' : '一致するプラグインはありません';
    body = (
      <>
        {(TEST_PROFILE_ONLY && !testWritable) ? (
          <Notice tone="info" text={`テストモード中は ${TEST_PROFILE} のプラグインのみ変更できます。`} style={{ marginBottom: 8 }} />
        ) : null}
        {!plugins.connected ? (
          <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。"
            action="再接続" onAction={() => { void client.reconnect().catch(() => {}); }} style={{ marginBottom: 8 }} />
        ) : null}
        {plugins.failure ? (
          <Notice tone={failureTone(plugins.failure)} text={plugins.failure.message}
            action={plugins.failure.kind === 'auth' || plugins.failure.kind === 'profile' ? undefined : '再試行'}
            onAction={() => { void plugins.reload(); }} style={{ marginBottom: 8 }} />
        ) : null}
        {restartNotice ? (
          <Notice tone="warn" text={restartNotice.text} action={restartNotice.actionLabel}
            onAction={openSystem} style={{ marginBottom: 8 }} />
        ) : null}
        {checkNotice ? <Notice tone={checkNotice.tone} text={checkNotice.text} style={{ marginBottom: 8 }} /> : null}
        {opNotice ? <Notice tone={opNotice.tone} text={opNotice.text} style={{ marginBottom: 8 }} /> : null}

        <View style={{ marginTop: 6, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 18, lineHeight: 25, color: theme.fg }}>
              インストール済み
            </Text>
            <Text style={{ marginTop: 1, ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>
              {`合計 ${summary.total} 件・有効 ${summary.enabled} 件`}
            </Text>
          </View>
          <PillButton label="更新確認" icon="refresh-cw" leading={checking ? <Spinner size={14} /> : undefined}
            disabled={checkDisabled} onPress={() => { void runCheck(); }} accessibilityLabel="更新を確認" />
        </View>

        <SearchField flat height={50} value={query} onChangeText={setQuery} placeholder="プラグインを検索" style={{ marginTop: 12 }} />
        <PillRow label="表示" options={PLUGIN_FILTERS} value={filter}
          onChange={(next) => setFilter(next as PluginFilter)} />

        {!plugins.rows.length ? (
          <EmptyState icon="plug" title={listTitle}
            body={canAdd ? '右上の + から追加できます。' : 'プラグインはまだありません。'} style={{ paddingTop: 24 }} />
        ) : !filtered.length ? (
          <Blank title={listTitle} action={(
            <View style={{ alignSelf: 'flex-start', marginTop: 4 }}>
              <PillButton label="絞り込みを解除" onPress={() => { setQuery(''); setFilter('all'); }} />
            </View>
          )}>
            検索や絞り込みの条件を変えてください。
          </Blank>
        ) : (
          <View style={{ marginTop: 2 }}>
            {filtered.map((row, index) => {
              const op = row.key ? `${plugins.scope}\n${row.key}` : null;
              const rowBusy = !!op && !!busy[op];
              const switchDisabled = !canAdd || !row.key || rowBusy;
              const duplicate = duplicates.has(row.name);
              const suffix = duplicate && row.key ? `（${row.key}）` : '';
              return (
                <View key={row.id} style={{
                  flexDirection: 'row', alignItems: 'center', gap: 6,
                  borderTopWidth: index ? 1 : 0, borderTopColor: theme.line, paddingVertical: 8,
                }}>
                  <PressableRow accessibilityLabel={pluginRowAccessibilityLabel(row)} disabled={rowBusy || checking} onPress={() => openDetail(row)}
                    style={{ flex: 1, minWidth: 0, paddingVertical: 4, paddingHorizontal: 4, marginLeft: -4, borderRadius: 12, gap: 2 }}>
                    <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{row.name}</Text>
                    {row.description ? (
                      <Text numberOfLines={2} style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{row.description}</Text>
                    ) : null}
                    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                      <Text numberOfLines={1} style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>
                        {pluginMetaLabel(row)}{duplicate && row.key ? ` · ${row.key}` : ''}
                      </Text>
                      {row.updateAvailable ? (
                        <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 7, backgroundColor: theme.blue_t }}>
                          <Text style={{ ...fontStyle('700'), fontSize: 11, lineHeight: 16, color: theme.blue }}>更新あり</Text>
                        </View>
                      ) : null}
                      {row.key && Object.hasOwn(restarts, row.key) ? (
                        <Text style={{ ...fontStyle('700'), fontSize: 12, lineHeight: 18, color: theme.warn }}>反映には再起動が必要です</Text>
                      ) : null}
                      {!row.key ? (
                        <Text style={{ ...fontStyle('400'), fontSize: 11, lineHeight: 16, color: theme.fg2 }}>読み取り専用</Text>
                      ) : null}
                    </View>
                  </PressableRow>
                  <AppSwitch label={`${row.name}${suffix}を有効にする`} value={row.enabled} disabled={switchDisabled}
                    onValueChange={(on) => { void toggleRow(row, on); }} />
                </View>
              );
            })}
          </View>
        )}
        {TEST_PROFILE_ONLY && testWritable ? (
          <Note icon="flask-conical" center style={{ marginTop: 16 }}>{`テスト中: ${TEST_PROFILE} のプラグインを表示しています`}</Note>
        ) : null}
      </>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <MockPage
        title="プラグイン"
        subtitle={`${profileLabel} のプラグイン`}
        onBack={() => navigation.goBack()}
        backLabel="戻る"
        right={headerRight}
        refreshControl={refresh}
      >
        <View style={{ marginBottom: 10 }}>
          <Text style={{ marginBottom: 4, paddingHorizontal: 4, ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>
            対象のエージェント{lockedProfile ? '（固定）' : ''}
          </Text>
          <CrewPicker profiles={lockedProfile && profileRow ? [profileRow] : profiles} value={profile} label="プラグインを管理するエージェント"
            disabled={checking || Object.keys(busy).length > 0} onChange={lockedProfile ? undefined : chooseProfile} />
        </View>
        {body}
      </MockPage>

      <PluginAddSheet
        visible={addOpen}
        profile={profile}
        writable={canWrite}
        writeBlockedText={writeBlockedText}
        onClose={() => setAddOpen(false)}
        onInstalled={handleInstalled}
        onReloadAfterUncertain={() => { void plugins.reload(); }}
      />

      <PluginDetailSheet
        visible={detail?.open ?? false}
        row={detailRow}
        profile={profile}
        scope={plugins.scope}
        writable={canWrite}
        writeBlockedText={writeBlockedText}
        restartNotice={restartNotice}
        onClose={closeDetail}
        onOpenSystem={openSystem}
        onPatch={plugins.patch}
        onReload={() => { void plugins.reload(); }}
        onRemoved={handleRemoved}
        onRestartChange={(key, name, restartRequired, clearWhenNotRequired) => {
          applyRestart({ key, name, restartRequired, clearWhenNotRequired });
        }}
      />
    </View>
  );
}
