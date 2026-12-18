// D-Catalog: every app the Nous portal can link, by category and name; the linked ones first. つなぐ / 再接続 opens the
// sheet that signs in through the browser (ask → wait → done). The catalog has no per-app list of abilities, so the
// sheet shows the app's own description where the mock lists what the Bot may do.
import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, SectionList, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheet, Card, HeaderBack, PressableRow, ScreenHeader, Spinner, Tap, useHeaderPad } from '../../components';
import {
  ALL_CATEGORIES, appAction, appBadge, categoryLabel, filterCatalog, linkedApps, type AppItem,
} from '../../hermes/connectors/connectors-format';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { Icon } from './icons';
import { Loading, Logo, MainButton, Note, Notice, NOUS_NEEDED, PlusCircleButton, RowPill, SearchField, Section, spaced, StatusLine, TwoLine } from './parts';
import { useApps, useConnectFlow } from './use-connectors';

export function CatalogScreen({ navigation, route }: RootScreenProps<'Catalog'>) {
  const profile = route.params?.profile;
  const category = route.params?.category;
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(58);
  const apps = useApps(profile);
  const flow = useConnectFlow(profile, () => void apps.reload());
  const [q, setQ] = useState('');
  const [sheet, setSheet] = useState<{ item: AppItem | null; open: boolean }>({ item: null, open: false });
  const [nous, setNous] = useState(false);

  const items = useMemo(() => apps.data?.items ?? [], [apps.data]);
  const sections = useMemo(() => {
    const keep = new Set(filterCatalog(items, q, category ?? ALL_CATEGORIES).map((r) => r.slug));
    const linked = new Set(linkedApps(items).map((i) => i.slug));
    const shown = items.filter((i) => keep.has(i.slug));
    return [
      { title: '接続済み', data: shown.filter((i) => linked.has(i.slug)) },
      { title: 'つなげるアプリ', data: shown.filter((i) => !linked.has(i.slug)) },
    ].filter((s) => s.data.length);
  }, [items, q, category]);

  // the portal needs a Nous sign-in: the warning card replaces the sheet
  useEffect(() => {
    if (flow.error !== NOUS_NEEDED) return;
    setNous(true);
    setSheet((s) => ({ ...s, open: false }));
    flow.reset();
  }, [flow.error, flow.reset]);
  // back from the sign-in settings (or any screen): try again rather than keep the card up
  useFocusEffect(useCallback(() => setNous(false), []));
  const needNous = nous || apps.error === NOUS_NEEDED;
  const unavailable = apps.data?.available === false;
  const blocked = needNous || unavailable || !apps.connected;
  const error = apps.connected && apps.error !== NOUS_NEEDED ? apps.error : null;

  const openSheet = (item: AppItem) => {
    flow.reset();
    setSheet({ item, open: true });
  };
  const closeSheet = () => {
    if (flow.step === 'waiting') flow.cancel();
    setSheet((s) => ({ ...s, open: false }));
  };
  const toDetail = (slug: string) => navigation.navigate('AppDetail', { slug, profile });
  const toMcpAdd = () => navigation.navigate('McpAdd', { profile });

  const row = ({ item }: { item: AppItem }) => {
    const badge = appBadge(item.phase, item.accounts.length);
    const action = appAction(item.phase);
    const stale = action?.kind === 'reconnect';
    const sub = item.description || categoryLabel(item.category);
    return (
      <PressableRow onPress={() => toDetail(item.slug)} accessibilityLabel={`${item.name}、${stale || item.phase !== 'available' ? badge.label : sub}`}
        style={{ height: 68, paddingLeft: 16, paddingRight: action ? 12 : 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Logo muted={needNous} slug={item.slug} url={item.logoUrl} name={item.name} />
        <TwoLine title={item.name} titleStyle={needNous ? { color: theme.fg2 } : undefined}>{stale || item.phase === 'pending' || item.phase === 'off' ? (needNous ? badge.label : <StatusLine badge={badge} />) : sub}</TwoLine>
        {action?.kind === 'connect' ? (
          <PlusCircleButton disabled={blocked} accessibilityLabel={`${spaced(item.name)}をつなぐ`} onPress={() => openSheet(item)} />
        ) : action ? (
          <RowPill label={action.label} disabled={blocked} accessibilityLabel={`${spaced(item.name)}を再接続`}
            onPress={() => openSheet(item)} />
        ) : item.phase === 'connected' ? (
          <View style={{ paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Icon name="check" size={16} strokeWidth={2.6} color={needNous ? theme.fg2 : theme.green} />
            <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>接続済み</Text>
          </View>
        ) : (
          <Icon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
        )}
      </PressableRow>
    );
  };

  const header = (
    <View>
      {needNous ? (
        <Card style={{ marginHorizontal: 16, marginBottom: 12 }}>
          <View style={{ padding: 16, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Icon name="triangle-alert" size={19} strokeWidth={2.2} color={theme.yellow} />
              <Text accessibilityRole="header" style={{ flex: 1, fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>Nous アカウントが必要です</Text>
            </View>
            <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
              {'アプリとの接続は Nous Portal が仲立ちします。\nサインインすると、ここから接続できるようになります。'}
            </Text>
            <MainButton label="サインインの設定を開く" height={48} onPress={() => navigation.navigate('Providers')} />
          </View>
        </Card>
      ) : null}
      {!apps.connected || error || unavailable ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 8 }}>
          {!apps.connected ? <Notice tone="offline" text="サーバーにつながっていません。つながると接続できます。" /> : null}
          {error ? <Notice tone="error" text={error} action="再試行" onAction={() => void apps.reload()} /> : null}
          {unavailable ? <Notice tone="info" text="このサーバーではアプリの接続が使えません。MCP サーバーなら追加できます。" action="追加" onAction={toMcpAdd} /> : null}
        </View>
      ) : null}
      <SearchField value={q} onChangeText={setQ} placeholder="アプリを検索" style={{ marginHorizontal: 16 }} />
    </View>
  );

  const none = items.length > 0 && !sections.length;
  const sel = sheet.item;
  const current = sel ? items.find((i) => i.slug === sel.slug) ?? sel : null;
  const authorize = useStepUp(profile, sheet, apps.data, apps.connected);
  const again = sel ? appAction(sel.phase)?.kind === 'reconnect' : false;
  const linkedAccount = flow.outcome?.target?.connection_id
    ? current?.accounts.find((a) => a.connection_id === flow.outcome?.target?.connection_id)?.label
    : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <SectionList showsVerticalScrollIndicator={false}
        sections={sections}
        keyExtractor={(i) => i.slug}
        renderItem={row}
        renderSectionHeader={({ section }) => <Section title={section.title} style={{ marginTop: 4 }} />}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={header}
        ListEmptyComponent={
          !apps.data ? (apps.error || !apps.connected ? undefined : <Loading style={{ marginTop: 40 }} />) : none ? (
            <View style={{ marginTop: 48, paddingHorizontal: 40, alignItems: 'center', gap: 12 }}>
              <Text style={{ textAlign: 'center', ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
                {`「${q.trim()}」に一致するアプリはありません。\nMCP サーバーなら追加できることがあります。`}
              </Text>
              <Tap accessibilityLabel="MCP サーバーを追加" onPress={toMcpAdd}
                style={{ height: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name="server" size={16} strokeWidth={2.2} />
                <Text style={{ fontSize: 14, ...fontStyle('600'), color: theme.fg }}>MCP サーバーを追加</Text>
              </Tap>
            </View>
          ) : undefined
        }
        ListFooterComponent={<View style={{ height: 28 + insets.bottom }} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={14}
        contentContainerStyle={{ paddingTop: top }}
        refreshControl={
          <RefreshControl refreshing={apps.refreshing} onRefresh={() => { setNous(false); void apps.refresh(); }} progressViewOffset={top}
            colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
        }
      />

      <ScreenHeader title={category ? categoryLabel(category) : 'アプリをつなぐ'} left={<HeaderBack label="Connectors に戻る" onPress={() => navigation.goBack()} />} />

      <BottomSheet visible={sheet.open} onClose={closeSheet}
        title={current ? `${spaced(current.name)}${again ? 'を再接続' : 'をつなぐ'}` : ''}>
        {!current ? null : flow.step === 'waiting' ? (
          <>
            <View accessibilityRole="progressbar" accessibilityLabel="ブラウザでの許可を待っています"
              style={{ marginTop: 14, paddingTop: 18, paddingBottom: 8, alignItems: 'center', gap: 12 }}>
              <Spinner size={28} />
              <Text style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg, textAlign: 'center' }}>ブラウザでの許可を待っています</Text>
              <Text style={{ maxWidth: 280, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>終わると自動でこの画面に戻ります。</Text>
            </View>
            <MainButton label="やめる" tone="secondary" onPress={flow.cancel} style={{ marginTop: 12 }} />
          </>
        ) : flow.step === 'done' ? (
          <>
            <View accessibilityLiveRegion="polite" style={{ marginTop: 14, paddingTop: 14, paddingBottom: 8, alignItems: 'center', gap: 10 }}>
              <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: theme.green_t, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="check" size={26} strokeWidth={2.4} color={theme.green} />
              </View>
              <Text style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg, textAlign: 'center' }}>
                {`${spaced(current.name)}${again ? 'を再接続しました' : 'をつなぎました'}`}
              </Text>
              {linkedAccount ? <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>{linkedAccount}</Text> : null}
            </View>
            <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
              <MainButton label="閉じる" tone="secondary" onPress={closeSheet} style={{ flex: 1 }} />
              <MainButton label="できることを選ぶ" onPress={() => { closeSheet(); toDetail(current.slug); }} style={{ flex: 1.4, paddingHorizontal: 12 }} />
            </View>
          </>
        ) : (
          <>
            <Text style={{ marginTop: 4, paddingHorizontal: 4, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
              {`ブラウザで ${spaced(current.name)}にサインインして、\nAgent が使えるようにします。`}
            </Text>
            {current.description ? (
              <View style={{ marginTop: 10, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 18, backgroundColor: theme.fill2 }}>
                <Text style={{ ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{current.description}</Text>
              </View>
            ) : null}
            <Note style={{ marginTop: 10 }}>{'許可する操作は、つないだあとで\n1 つずつ切り替えられます。'}</Note>
            {flow.step === 'failed' && flow.error ? <Notice tone="error" text={flow.error} style={{ marginTop: 10 }} /> : null}
            <MainButton label={flow.step === 'failed' ? 'もう一度試す' : 'ブラウザで続ける'} icon={flow.step === 'failed' ? 'refresh-cw' : 'external-link'}
              disabled={!apps.connected} onPress={async () => {
                if (await authorize('コネクタを接続する')) flow.start(current.slug, { reconnect: again });
              }} style={{ marginTop: 14 }} />
          </>
        )}
      </BottomSheet>
    </View>
  );
}
