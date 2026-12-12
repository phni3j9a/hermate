import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Keyboard, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, BottomSheet, PillButton, Spinner, Tap } from '../../../components';
import { useHermesClient } from '../../../hermes/client-context';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../../theme';
import { messagesAround, searchTimeline, type TimelineEntry } from '../logic/api';
import { moveHit, threadHits } from '../logic/thread-search';
import { friendlyError } from './format';
import { buildRows, type Row } from './rows';

export function useThreadSearch(data: Row[], list: React.RefObject<FlatList<Row> | null>, initial?: string) {
  const [query, setQuery] = useState<string | null>(initial ?? null);
  const [selected, select] = useState<{ key: string } | null>(null);
  const hits = useMemo(() => threadHits(data, query ?? ''), [data, query]);
  const active = selected && hits.includes(selected.key) ? selected.key : hits[0];
  const index = active ? data.findIndex((r) => r.key === active) : -1;
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const attempts = useRef(0);
  const jump = () => list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
  useEffect(() => {
    if (index < 0) return;
    attempts.current = 0;
    const frame = requestAnimationFrame(jump);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(retry.current);
    };
  }, [active, index, selected]);
  return {
    query, active, count: hits.length, position: hits.indexOf(active) + 1,
    change: (value: string | null) => { setQuery(value); select(null); },
    go: (key: string) => select({ key }),
    move: (step: 1 | -1) => { if (hits.length) select({ key: moveHit(hits, active, step) }); },
    onFailed: ({ averageItemLength }: { averageItemLength: number }) => {
      // Variable-height rows: first render the estimated neighbourhood, then centre the measured row.
      if (index < 0 || attempts.current++ >= 4) return;
      list.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
      retry.current = setTimeout(jump, 150);
    },
  };
}

type Search = ReturnType<typeof useThreadSearch>;
export function ThreadSearch({ search, data, sessionId, onGlobal, onOlder, older }: {
  search: Search; data: Row[]; sessionId?: string; onGlobal: () => void; onOlder?: () => void; older: boolean;
}) {
  const { theme } = useTheme();
  const top = useSafeAreaInsets().top;
  const query = search.query ?? '';
  const button = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;
  return (
    <View style={{ paddingTop: top + 6, paddingHorizontal: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', backgroundColor: theme.fill, borderRadius: 22, paddingHorizontal: 12 }}>
          <TextInput accessibilityLabel="会話内検索" placeholder="会話内検索" placeholderTextColor={theme.fg2} autoFocus={!query}
            value={query} onChangeText={search.change} returnKeyType="search" autoCapitalize="none" autoCorrect={false}
            style={{ flex: 1, height: 44, ...fontStyle(), fontSize: 16, color: theme.fg }} />
          <Text accessibilityLiveRegion="polite" accessibilityLabel={`読み込み済みの一致 ${search.count}件中${search.position}件目`}
            style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, color: theme.fg2 }}>{search.position} / {search.count}</Text>
        </View>
        {([1, -1] as const).map((step) => (
          <Tap key={step} accessibilityLabel={step === 1 ? '次の一致（古い方）' : '前の一致（新しい方）'} disabled={!search.count}
            onPress={() => { Keyboard.dismiss(); search.move(step); }} style={button}>
            <View style={{ transform: [{ rotate: step === 1 ? '180deg' : '0deg' }] }}>
              <AppIcon name="chevron-down" size={20} color={search.count ? theme.fg : theme.fg2} />
            </View>
          </Tap>
        ))}
        <Tap accessibilityLabel="会話内検索を閉じる" onPress={() => search.change(null)} style={button}><AppIcon name="x" size={20} /></Tap>
      </View>
      <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
        {query.trim() && onOlder ? <PillButton label="さらに前を読み込んで探す" disabled={older} onPress={onOlder}
          leading={older ? <Spinner size={16} /> : undefined} /> : null}
        {query.trim() && sessionId ? <PromptHistory key={sessionId} id={sessionId} query={query} data={data} go={search.go} /> : null}
        <PillButton label="すべての会話から検索" icon="search" onPress={onGlobal} />
      </ScrollView>
      {query.trim() && !search.count ? (
        <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>読み込み済みの本文に一致はありません。</Text>
      ) : null}
    </View>
  );
}

type Results = Awaited<ReturnType<typeof searchTimeline>>;
function PromptHistory({ id, query, data, go }: { id: string; query: string; data: Row[]; go: Search['go'] }) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const [visible, show] = useState(false);
  const [results, setResults] = useState<Results | null>(null);
  const [entry, setEntry] = useState<TimelineEntry | null>(null);
  const [around, setAround] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!visible) return;
    let live = true;
    setError('');
    const read = async () => {
      if (entry) {
        const items = await messagesAround(client, id, entry);
        if (live) setAround(buildRows(items, new Map()).filter((r) => r.kind === 'user' || (r.kind === 'turn' && r.copyText)));
      } else if (!results) {
        const page = await searchTimeline(client, id, query);
        if (live) setResults(page);
      }
    };
    void read().catch((e) => { if (live) setError(friendlyError(String(e))); });
    return () => { live = false; };
  }, [client, id, query, visible, entry, results]);
  const open = (item: TimelineEntry) => {
    const same = data.filter((r) => r.kind === 'user' && r.item.text === item.preview);
    const row = same.find((r) => r.key === `row:${item.row_id}`) ?? same[0];
    if (!row) {
      setAround(null);
      setEntry(item);
      return;
    }
    show(false);
    go(row.key);
  };
  const hint = { ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2, marginVertical: 8 };
  const body = { ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg };
  return (
    <>
      <PillButton label="以前の依頼から探す" onPress={() => {
        Keyboard.dismiss(); setEntry(null); setResults(null); setError(''); show(true);
      }} />
      <BottomSheet visible={visible} title={entry ? '依頼とその後の会話（読み取り専用）' : '以前の依頼から探す'} onClose={() => show(false)}>
        <Text style={hint}>依頼の要約から探します。圧縮前の内容は開けない場合があります。</Text>
        {entry ? <PillButton label="依頼の一覧に戻る" style={{ alignSelf: 'flex-start' }} onPress={() => setEntry(null)} /> : null}
        {error ? <Text accessibilityRole="alert" style={body}>{error}</Text> : entry && around ? (
          <FlatList data={around} keyExtractor={(r) => r.key} ListEmptyComponent={<Text style={hint}>表示できる本文がありません</Text>}
            renderItem={({ item }) => (
              <View style={{ paddingVertical: 8 }}>
                <Text style={hint}>{item.kind === 'user' ? 'あなた' : 'Hermes'}</Text>
                <Text selectable style={body}>{item.kind === 'user' ? item.item.text : item.kind === 'turn' ? item.copyText : ''}</Text>
              </View>
            )} />
        ) : !entry && results ? (
          <FlatList data={results.entries} keyExtractor={(r) => String(r.row_id)}
            ListHeaderComponent={results.truncated ? <Text style={hint}>依頼が多いため、一部だけを検索しました。</Text> : undefined}
            ListEmptyComponent={<Text style={hint}>一致する依頼はありません</Text>}
            renderItem={({ item }) => (
              <Tap accessibilityLabel={item.preview} onPress={() => open(item)} style={{ paddingVertical: 12 }}>
                <Text style={hint}>{new Date(item.timestamp * 1000).toLocaleString('ja-JP')}</Text>
                <Text style={body}>{item.preview}</Text>
              </Tap>
            )} />
        ) : <View accessible accessibilityLabel="読み込み中" style={{ padding: 16 }}><Spinner size={20} /></View>}
      </BottomSheet>
    </>
  );
}
