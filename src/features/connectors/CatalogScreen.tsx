// D-Catalog: every app the Nous portal can list, by category pills and name, linked ones first. Search and the
// category pills sit at the top of a paper slab; unlinked apps are two-column connect cards that open the browser
// sign-in sheet (ask → wait → done), linked ones open AppDetail. The catalog has no per-app list of abilities or
// ownership, so the sheet shows the app's own description and leaves the per-operation switches to AppDetail.
import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BottomSheet, BrandMark, EmptyState, FieldNote, HeaderBack, PressableRow, ScreenHeader, Spinner, Tap, useHeaderPad,
} from '../../components';
import {
  ALIAS_HINT, ALL_CATEGORIES, appAction, appBadge, catalogCategories, type AppItem,
} from '../../hermes/connectors/connectors-format';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { Icon } from './icons';
import {
  Blank, Chip, Field, Loading, Logo, MainButton, Note, Notice, NOUS_NEEDED, PageHead, PageSection, PageSlab, PillRow,
  SearchField, spaced, StatusLine, TwoLine,
} from './parts';
import { optionalAliasProblem, splitCatalog } from './connector-logic';
import { useApps, useConnectFlow } from './use-connectors';

export function CatalogScreen({ navigation, route }: RootScreenProps<'Catalog'>) {
  const profile = route.params?.profile;
  const category = route.params?.category;
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(60);
  const apps = useApps(profile);
  const flow = useConnectFlow(profile, () => void apps.reload());
  const [q, setQ] = useState('');
  const [cat, setCat] = useState(category ?? ALL_CATEGORIES);
  const [sheet, setSheet] = useState<{ item: AppItem | null; open: boolean }>({ item: null, open: false });
  const [newAlias, setNewAlias] = useState('');
  const [nous, setNous] = useState(false);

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
    if (flow.step === 'waiting') flow.cancel();
    setSheet((s) => ({ ...s, open: false }));
  };
  const toDetail = (slug: string) => navigation.navigate('AppDetail', { slug, profile });
  const toMcpAdd = () => navigation.navigate('McpAdd', { profile });
  const refresh = (
    <RefreshControl refreshing={apps.refreshing} onRefresh={() => { setNous(false); void apps.refresh(); }} progressViewOffset={top}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const testNote = TEST_PROFILE_ONLY
    ? <Note icon="flask-conical" center style={{ marginTop: 16 }}>{`テスト中: ${TEST_PROFILE} の設定を表示しています`}</Note>
    : null;

  const pageHead = <PageHead title="アプリを連携" />;
  const header = <ScreenHeader left={<HeaderBack label="連携に戻る" onPress={() => navigation.goBack()} />} />;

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

  if (!apps.data) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <ScrollView showsVerticalScrollIndicator={false} refreshControl={refresh} contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
          {pageHead}
          <PageSlab style={{ paddingBottom: 24 + insets.bottom }}>
            {needNous ? nousPanel : !apps.connected ? (
              <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、連携できるアプリを\n表示します。'} />
            ) : error ? (
              <EmptyState icon="circle-alert" title="読み込めませんでした" body={error}>
                <View style={{ marginTop: 12 }}><MainButton label="もう一度試す" tone="secondary" height={48} onPress={() => void apps.reload()} /></View>
              </EmptyState>
            ) : <Loading />}
            {testNote}
          </PageSlab>
        </ScrollView>
        {header}
      </View>
    );
  }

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

  const finish = () => {
    const slug = sel?.slug;
    closeSheet();
    if (slug) toDetail(slug);
  };

  const rowBase = { minHeight: 64, paddingVertical: 8, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
  const hairline = { borderTopWidth: 1, borderTopColor: theme.line };
  const chevron = <Icon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} refreshControl={refresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
        {pageHead}
        <PageSlab style={{ paddingBottom: 24 + insets.bottom }}>
          <SearchField flat height={50} value={q} onChangeText={setQ} placeholder="アプリを検索" />
          <PillRow accessibilityLabel="種類" style={{ marginTop: 8 }}>
            {cats.map((c) => (
              <Chip key={c.value} label={c.label} on={cat === c.value} onPress={() => setCat(c.value)} />
            ))}
          </PillRow>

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
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
                style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="server" size={22} strokeWidth={1.9} />
              </View>
              <TwoLine title="MCP サーバーを追加">アドレスやコマンドで追加</TwoLine>
              {chevron}
            </PressableRow>
          </View>

          {testNote}
        </PageSlab>
      </ScrollView>
      {header}

      <BottomSheet visible={sheet.open} onClose={closeSheet} avoidKeyboard
        title={sel ? `${spaced(sel.name)}${again ? 'を再接続' : 'をつなぐ'}` : ''}>
        {!sel ? null : flow.step === 'waiting' ? (
          <>
            <View accessibilityRole="progressbar" accessibilityLabel="ブラウザでの許可を待っています"
              style={{ paddingTop: 18, paddingBottom: 8, alignItems: 'center', gap: 12 }}>
              <Spinner size={28} />
              <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg, textAlign: 'center' }}>ブラウザでの許可を待っています</Text>
              <Text style={{ maxWidth: 280, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>終わると自動でこの画面に戻ります。</Text>
            </View>
            <MainButton label="キャンセル" tone="secondary" height={48} onPress={flow.cancel} style={{ marginTop: 12 }} />
          </>
        ) : flow.step === 'done' ? (
          <>
            <View accessibilityLiveRegion="polite" style={{ paddingTop: 14, paddingBottom: 8, alignItems: 'center', gap: 10 }}>
              <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: theme.green_t, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="check" size={26} strokeWidth={2.4} color={theme.green} />
              </View>
              <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg, textAlign: 'center' }}>
                {`${spaced(sel.name)}${again ? 'を再接続しました' : 'をつなぎました'}`}
              </Text>
              {linkedAccount ? <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>{linkedAccount}</Text> : null}
            </View>
            <Note style={{ marginTop: 6 }}>{'許可する操作は、次の画面で 1 つずつ切り替えられます。'}</Note>
            <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
              <MainButton label="閉じる" tone="secondary" height={48} onPress={closeSheet} style={{ flex: 1 }} />
              <MainButton label="できることを選ぶ" height={48} onPress={finish} style={{ flex: 1.4, paddingHorizontal: 12 }} />
            </View>
          </>
        ) : (
          <>
            <Text style={{ paddingHorizontal: 4, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
              {`ブラウザで ${spaced(sel.name)}にサインインして、エージェントが使えるようにします。終わるとこの画面に戻ります。`}
            </Text>
            {sel.description ? (
              <View style={{ marginTop: 10, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 18, backgroundColor: theme.fill }}>
                <Text style={{ ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{sel.description}</Text>
              </View>
            ) : null}
            {!again ? (
              <View style={{ marginTop: 12 }}>
                <Field flat label="呼び名（任意）" value={newAlias} onChangeText={setNewAlias} placeholder="例: work"
                  autoCorrect={false} autoCapitalize="none" autoComplete="off" maxLength={32} error={!!aliasErr}>
                  {aliasErr ? <FieldNote alert>{aliasErr}</FieldNote> : <FieldNote>{ALIAS_HINT}</FieldNote>}
                </Field>
              </View>
            ) : null}
            <Note style={{ marginTop: 10 }}>{'許可する操作は、つないだあとで 1 つずつ切り替えられます。'}</Note>
            {flow.step === 'failed' && flow.error && flow.error !== NOUS_NEEDED ? (
              <Notice tone="error" text={flow.error} style={{ marginTop: 10 }} />
            ) : null}
            <MainButton label={flow.step === 'failed' ? 'もう一度試す' : 'ブラウザで続ける'}
              icon={flow.step === 'failed' ? 'refresh-cw' : 'external-link'}
              disabled={!canGo} onPress={() => void go()} style={{ marginTop: 14 }} />
          </>
        )}
      </BottomSheet>
    </View>
  );
}
