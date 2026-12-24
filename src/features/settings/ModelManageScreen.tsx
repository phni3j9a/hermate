// モデルの表示とお気に入り (from Settings), following design/mock PAGES.models: a paper slab with search, every
// model by AI provider (newest first, provider in use on top) with its ★ and visibility switch, and the star note.
// A provider's switch hides or shows all of its models; turning one model on in a hidden provider shows that model
// alone. Kept on this device (prefs). No decorative faces.
import React, { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppSwitch, HeaderBack, ScreenHeader, useHeaderPad } from '../../components';
import { useAuthState } from '../../hermes/client-context';
import { matchesQuery } from '../../hermes/connectors/connectors-format';
import type { RootScreenProps } from '../../navigation/types';
import {
  isFavoriteModel, isHiddenModel, showOnlyModel, toggleHiddenModel, toggleHiddenProvider, usePrefs,
} from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { useModelOptions } from '../chat/hooks/useModelOptions';
import { shortModelName } from '../chat/logic/api';
import { sortModelsNewestFirst, sortProviders } from '../chat/logic/model-list';
import { StarToggle, useSettled } from '../chat/parts';
import { friendlyError } from '../chat/thread/format';
import { Blank, Loading, Notice, Note, PageHead, PageSection, PageSlab, SearchField } from '../connectors/parts';

export function ModelManageScreen({ navigation }: RootScreenProps<'ModelManage'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(60);
  const snap = useAuthState();
  const prefs = usePrefs();
  const o = useModelOptions();
  const settled = useSettled(o.loading);
  const [q, setQ] = useState('');
  const [pulling, setPulling] = useState(false);
  const listed = o.providers.filter((p) => p.models?.length);
  const groups = sortProviders(listed, o.provider).map((p) => {
    const all = sortModelsNewestFirst(p.models!);
    return { p, all, models: matchesQuery(q, p.name, p.slug) ? all : all.filter((m) => matchesQuery(q, m)) };
  }).filter((g) => g.models.length);
  const offline = snap.state !== 'connected';
  const hasData = listed.length > 0;

  const refresh = () => {
    if (offline) return;
    setPulling(true);
    void o.refresh().finally(() => setPulling(false));
  };

  const empty = (() => {
    if (groups.length) return null;
    if (listed.length) {
      return <Blank title="見つかりませんでした">{q.trim() ? `「${q.trim()}」に一致するモデルはありません。` : undefined}</Blank>;
    }
    if (offline) return <Blank title="サーバーにつながっていません">つながると、モデルの一覧が表示されます。</Blank>;
    if (o.error) {
      return <Notice tone="error" text={`モデルの一覧を読み込めませんでした。\n${friendlyError(o.error)}`} action="再読み込み"
        onAction={() => void o.refresh()} style={{ marginTop: 12 }} />;
    }
    if (!settled) return <Loading />;
    return <Blank title="使えるモデルがありません">サーバーで AI プロバイダーを設定してください。</Blank>;
  })();

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ flexGrow: 1, paddingTop: top }}
        refreshControl={
          <RefreshControl refreshing={pulling} enabled={!offline} onRefresh={refresh} progressViewOffset={top}
            colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
        }>
        <PageHead title="表示とお気に入り" subtitle="会話のメニューに表示するモデルを選びます" />
        <PageSlab style={{ paddingBottom: 28 + insets.bottom }}>
          {offline && hasData ? (
            <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" style={{ marginBottom: 12 }} />
          ) : null}
          {!offline && o.error && hasData ? (
            <Notice tone="error" text={`モデルの一覧を読み込めませんでした。${friendlyError(o.error)}`} action="再読み込み"
              onAction={() => void o.refresh()} style={{ marginBottom: 12 }} />
          ) : null}

          <SearchField flat height={50} value={q} onChangeText={setQ} placeholder="モデルを検索" />

          {empty}
          {groups.map(({ p, all, models }) => {
            const providerOff = prefs.hiddenProviders.includes(p.slug);
            const unavailable = new Set(p.unavailable_models ?? []);
            const shownBy = (m: string) => !providerOff && !isHiddenModel(prefs, { provider: p.slug, model: m });
            const count = all.filter((m) => shownBy(m) && !unavailable.has(m)).length;
            return (
              <View key={p.slug}>
                <PageSection title={p.name} aside={`表示 ${count} / ${all.length}`}
                  action={<AppSwitch label={`${p.name} のモデルをすべて表示`} value={!providerOff}
                    onValueChange={() => void toggleHiddenProvider(p.slug)} />} />
                {models.map((m, i) => {
                  const ref = { provider: p.slug, model: m };
                  const name = shortModelName(m);
                  const on = shownBy(m);
                  const muted = !on || unavailable.has(m);
                  return (
                    <View key={m} style={[{ minHeight: 58, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 8 },
                      i ? { borderTopWidth: 1, borderTopColor: theme.line } : null]}>
                      <StarToggle model={ref} on={isFavoriteModel(prefs, ref)} label={name} />
                      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                        <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: muted ? theme.fg2 : theme.fg }}>{name}</Text>
                        {m !== name ? (
                          <Text numberOfLines={1} style={{ ...fontStyle('400', true), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>{m}</Text>
                        ) : null}
                      </View>
                      <AppSwitch label={`${name} を一覧に表示`} value={on}
                        onValueChange={(next) => {
                          if (!next) { void toggleHiddenModel(ref); return; }
                          if (providerOff) { void showOnlyModel(ref, all); return; }
                          void toggleHiddenModel(ref);
                        }} />
                    </View>
                  );
                })}
              </View>
            );
          })}
          <Note style={{ marginTop: 14 }}>星を付けたモデルは、モデル選択の上部に表示されます。</Note>
        </PageSlab>
      </ScrollView>
      <ScreenHeader left={<HeaderBack onPress={() => navigation.goBack()} />} />
    </View>
  );
}
