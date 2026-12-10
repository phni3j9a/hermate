// モデルの表示とお気に入り (from Settings): every model by AI provider, newest first, with its ★ (the model popover's
// list) and whether the model picker shows it or keeps it behind 「ほかの N 件を表示」. A provider's switch hides or shows
// all of its models; turning one model on in a hidden provider shows that model alone. Kept on this device (prefs).
import React, { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, AppSwitch, Card, HeaderBack, PillButton, ScreenHeader, Separator, Spinner, Tap, hapticSelection, useHeaderPad } from '../../components';
import { useAuthState } from '../../hermes/client-context';
import { matchesQuery } from '../../hermes/connectors/connectors-format';
import type { RootScreenProps } from '../../navigation/types';
import {
  isFavoriteModel, isHiddenModel, showOnlyModel, toggleHiddenModel, toggleHiddenProvider, usePrefs,
} from '../../storage/prefs-store';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useModelOptions } from '../chat/hooks/useModelOptions';
import { shortModelName } from '../chat/logic/api';
import { sortModelsNewestFirst, sortProviders } from '../chat/logic/model-list';
import { StarToggle, useSettled } from '../chat/parts';
import { friendlyError } from '../chat/thread/format';
import { SearchField } from '../connectors/parts';

export function ModelManageScreen({ navigation }: RootScreenProps<'ModelManage'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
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
  const note = { ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;

  const empty = (() => {
    if (groups.length) return null;
    if (listed.length) return <Text style={[note, { paddingVertical: 24, textAlign: 'center' }]}>見つかりませんでした</Text>;
    if (o.error)
      return (
        <View style={{ paddingVertical: 24, alignItems: 'center', gap: 8 }}>
          <Text style={[note, { textAlign: 'center' }]}>{`モデルの一覧を読み込めませんでした。\n${friendlyError(o.error)}`}</Text>
          <PillButton label="再読み込み" icon="refresh-cw" onPress={() => void o.refresh()} />
        </View>
      );
    if (snap.state !== 'connected')
      return <Text style={[note, { paddingVertical: 24, textAlign: 'center' }]}>{'サーバーにつながると、\nモデルの一覧が表示されます。'}</Text>;
    if (!settled)
      return (
        <View accessible accessibilityLabel="モデルの一覧を読み込んでいます" style={{ height: 120, alignItems: 'center', justifyContent: 'center' }}>
          <Spinner size={20} />
        </View>
      );
    return <Text style={[note, { paddingVertical: 24, textAlign: 'center' }]}>{'使えるモデルがありません。\nサーバーで AI プロバイダーを設定してください。'}</Text>;
  })();

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 28 + insets.bottom }}
        refreshControl={
          <RefreshControl refreshing={pulling} enabled={snap.state === 'connected'}
            onRefresh={() => {
              setPulling(true);
              void o.refresh().finally(() => setPulling(false));
            }}
            colors={[theme.blue]} tintColor={theme.blue} progressBackgroundColor={theme.surface} />
        }>
        <SearchField value={q} onChangeText={setQ} placeholder="モデルを検索" style={{ marginTop: 4 }} />
        <Text style={[note, { marginTop: 12, marginBottom: 4, paddingHorizontal: 4 }]}>
          ★ を付けたモデルがチャット上部のメニューに表示されます。非表示にしたモデルは「ほかの◯件を表示」に隠れます。
        </Text>
        {empty}
        {groups.map(({ p, all, models }) => {
          const providerOff = prefs.hiddenProviders.includes(p.slug);
          const unavailable = new Set(p.unavailable_models ?? []);
          const shownBy = (m: string) => !providerOff && !isHiddenModel(prefs, { provider: p.slug, model: m });
          const count = all.filter((m) => shownBy(m) && !unavailable.has(m)).length;
          return (
            <View key={p.slug}>
              <View style={{ minHeight: 52, paddingTop: 8, paddingLeft: 4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View accessible accessibilityRole="header" accessibilityLabel={`${p.name}、表示 ${count} / ${all.length}`}
                  style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                  <Text numberOfLines={1} style={{ flexShrink: 1, lineHeight: 20, fontSize: 13, ...fontStyle('600'), color: theme.fg2 }}>{p.name}</Text>
                  <Text style={{ ...fontStyle(), ...TABULAR_NUMS, lineHeight: 20, fontSize: 13, color: theme.fg2 }}>{`表示 ${count} / ${all.length}`}</Text>
                </View>
                <AppSwitch label={`${p.name} のモデルをすべて表示`} value={!providerOff} onValueChange={() => void toggleHiddenProvider(p.slug)} />
              </View>
              <Card>
                {models.map((m, i) => {
                  const ref = { provider: p.slug, model: m };
                  const name = shortModelName(m);
                  const on = shownBy(m);
                  return (
                    <React.Fragment key={m}>
                      {i ? <Separator /> : null}
                      <View style={{ minHeight: 52, paddingLeft: 16, paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <Text numberOfLines={1} style={{ flex: 1, fontSize: 16, ...fontStyle('500'), lineHeight: 22,
                          color: on && !unavailable.has(m) ? theme.fg : theme.fg2 }}>{name}</Text>
                        <StarToggle model={ref} on={isFavoriteModel(prefs, ref)} label={name} />
                        <Tap accessibilityRole="switch" accessibilityLabel={`${name} を一覧に表示`} accessibilityState={{ checked: on }}
                          onPress={() => {
                            hapticSelection();
                            void (providerOff ? showOnlyModel(ref, all) : toggleHiddenModel(ref));
                          }}
                          style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                          <AppIcon name={on ? 'eye' : 'eye-off'} size={20} strokeWidth={2} color={on ? theme.fg : theme.fg2} />
                        </Tap>
                      </View>
                    </React.Fragment>
                  );
                })}
              </Card>
            </View>
          );
        })}
      </ScrollView>
      <ScreenHeader title="モデルの表示とお気に入り" left={<HeaderBack onPress={() => navigation.goBack()} />} />
    </View>
  );
}
