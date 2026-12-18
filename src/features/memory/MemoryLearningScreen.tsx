import React, { useCallback, useMemo, useState } from 'react';
import { FlatList, Keyboard, KeyboardAvoidingView, RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, HeaderBack, PrimaryButton, ScreenHeader, SectionLabel, Tap, TextButton, useHeaderPad } from '../../components';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Loading, Notice, SearchField } from '../connectors/parts';
import { Constellation, MemorySummary } from './Constellation';
import { filterMemoryItems, MEMORY_FILTERS, MEMORY_UNAVAILABLE_MESSAGE, memoryFilterCounts } from './logic';
import { KINDS, MemoryCard } from './memory-parts';
import { MemoryDetailSheet } from './MemoryDetailSheet';
import type { MemoryFilter, MemoryFilterCounts, MemoryGraph, MemoryItem } from './types';
import { useMemoryLearning, type UseMemoryLearningResult } from './useMemoryLearning';

function Filters({ counts, value, onChange }: {
  counts: MemoryFilterCounts; value: MemoryFilter; onChange: (filter: MemoryFilter) => void;
}) {
  const { theme } = useTheme();
  const { fontScale, width } = useWindowDimensions();
  const twoColumns = width - 32 < (290 + 24 * (String(counts.all).length - 1)) * fontScale;
  return <View accessibilityRole="radiogroup" accessibilityLabel="項目の種類"
    style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, marginVertical: 8 }}>
    {MEMORY_FILTERS.filter(key => counts[key] > 0).map(key => {
      const checked = value === key;
      const label = key === 'all' ? 'すべて' : KINDS[key].label;
      return <Tap key={key} accessibilityRole="radio" accessibilityState={{ checked }} accessibilityLabel={`${label}、${counts[key]} 件`}
        haptic={checked ? undefined : 'selection'} onPress={() => { Keyboard.dismiss(); onChange(key); }}
        style={{ flexGrow: 1, flexBasis: twoColumns ? '45%' : 'auto', minHeight: 44, justifyContent: 'center', paddingVertical: 3 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 6,
          paddingHorizontal: 8, paddingVertical: 7, borderRadius: 18, backgroundColor: checked ? theme.inv : theme.fill }}>
          <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: checked ? theme.invfg : theme.fg }}>{label}</Text>
          <Text style={{ ...fontStyle('500'), ...TABULAR_NUMS, fontSize: 13, color: checked ? theme.invfg2 : theme.fg2 }}>{counts[key]}</Text>
        </View>
      </Tap>;
    })}
  </View>;
}

const empty = { flex: 0, flexGrow: 1, paddingHorizontal: 20, paddingVertical: 20 };

function MemoryList({ graph, learning }: { graph: MemoryGraph; learning: UseMemoryLearningResult }) {
  const { theme } = useTheme();
  const { fontScale } = useWindowDimensions();
  const bottom = useSafeAreaInsets().bottom;
  const { refresh, refreshing, error, loadDetail, edit, remove } = learning;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<MemoryFilter>('all');
  const [detail, setDetail] = useState<{ item: MemoryItem; open: boolean }>();
  const open = useCallback((item: MemoryItem) => { Keyboard.dismiss(); setDetail({ item, open: true }); }, []);
  const counts = useMemo(() => memoryFilterCounts(graph.items), [graph.items]);
  const active = counts[filter] ? filter : 'all';
  const shown = useMemo(() => filterMemoryItems(graph.items, query, active), [graph.items, query, active]);
  const filtering = !!query.trim() || active !== 'all';
  return <>
    <FlatList data={shown} keyExtractor={item => item.id} showsVerticalScrollIndicator={false}
      keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ flexGrow: 1, width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 4, paddingBottom: bottom + 20 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.fg2}
        colors={[theme.fg]} progressBackgroundColor={theme.surface} />}
      ListHeaderComponent={<>
        {error && <Notice tone="error" text={`${error}。前回の内容を表示しています。`} action="再試行" onAction={refresh} style={{ marginBottom: 12 }} />}
        {!!counts.all && <>
          <SearchField value={query} onChangeText={setQuery} placeholder="記憶やスキルを検索" height={Math.max(44, Math.ceil(26 * fontScale))} />
          <Filters counts={counts} value={active} onChange={setFilter} />
          {!filtering && (graph.edges.length ? <Constellation graph={graph} onOpen={open} /> : <MemorySummary counts={counts} />)}
          {!!shown.length && <SectionLabel inset={4} style={{ height: 'auto', minHeight: 40, paddingVertical: 10 }}>
            {query.trim() ? `検索結果 · ${shown.length} 件` : '保存した項目'}
          </SectionLabel>}
        </>}
      </>}
      ListEmptyComponent={counts.all ? <EmptyState icon="search" title="一致する項目はありません" style={empty}>
        <TextButton label="すべて表示" style={{ height: 'auto', minHeight: 48 }} onPress={() => { Keyboard.dismiss(); setQuery(''); setFilter('all'); }} />
      </EmptyState> : <EmptyState icon="book-open" title="保存した項目はありません" style={empty}
        body="Agent が会話で覚えたことや、学習したスキルがここに表示されます。" />}
      renderItem={({ item }) => <MemoryCard item={item} onOpen={open} />} />
    {detail && <MemoryDetailSheet key={detail.item.id} item={detail.item} visible={detail.open}
      loadDetail={loadDetail} edit={edit} remove={remove} onClose={() => setDetail({ ...detail, open: false })} />}
  </>;
}

export function MemoryLearningScreen({ navigation, route }: RootScreenProps<'MemoryLearning'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const learning = useMemoryLearning(route.params.profile);
  const { graph, status, error, refresh } = learning;
  const unavailable = status === 'unavailable';
  return <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg, paddingTop: top,
    paddingLeft: insets.left, paddingRight: insets.right }}>
    {graph ? <MemoryList graph={graph} learning={learning} /> : status === 'loading' ? <Loading style={{ flex: 1 }} /> : (
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingBottom: insets.bottom + 20 }}>
        <EmptyState icon={unavailable ? 'info' : 'circle-alert'} style={empty}
          title={unavailable ? MEMORY_UNAVAILABLE_MESSAGE : '読み込めませんでした'}
          body={unavailable ? 'Hermes を対応バージョンに更新してから、もう一度お試しください。' : error ?? undefined}>
          <PrimaryButton label="再試行" icon="refresh-cw" onPress={refresh} style={{ height: 'auto', minHeight: 52, marginTop: 16, paddingHorizontal: 24 }} />
        </EmptyState>
      </ScrollView>
    )}
    <ScreenHeader title="メモリと学習" left={<HeaderBack label="Agent の詳細に戻る" onPress={() => navigation.goBack()} />} />
  </KeyboardAvoidingView>;
}
