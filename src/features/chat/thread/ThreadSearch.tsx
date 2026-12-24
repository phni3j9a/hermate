// In-conversation search (#229 design `.find`): the ink find bar, its paper actions, and the read-only past-request
// lookup (server timeline search + messages/around). `useThreadSearch` keeps the loaded-thread hit walking used by
// the normal chat; Bot Chat drives its own FlatList hits and reuses PastRequestsSheet through the exported props.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Keyboard, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { BottomSheet, PillButton, Spinner, Tap } from '../../../components';
import { useHermesClient } from '../../../hermes/client-context';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../../theme';
import { messagesAround, searchTimeline, type TimelineEntry } from '../logic/api';
import { moveHit, threadHits } from '../logic/thread-search';
import { friendlyError } from './format';
import { FindActions, FindBar } from './FindBar';
import { Icon } from './Icon';
import { buildRows, type Row } from './rows';

export function useThreadSearch(data: Row[], list: React.RefObject<FlatList<Row> | null>) {
  const [query, setQuery] = useState<string | null>(null);
  const [selected, select] = useState<{ key?: string }>({});
  const change = useCallback((value: string | null) => {
    setQuery(value);
    select({}); // Re-centre even when the same global search is opened again.
  }, []);
  const hits = useMemo(() => threadHits(data, query ?? ''), [data, query]);
  const active = selected.key && hits.includes(selected.key) ? selected.key : hits[0];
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
    change,
    go: (rowId: number) => {
      const key = `row:${rowId}`;
      if (!hits.includes(key)) return false;
      select({ key });
      return true;
    },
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
export function ThreadSearch({ search, sessionId, onGlobal, onOlder, older, profile }: {
  search: Search; sessionId?: string; onGlobal: () => void; onOlder?: () => void; older: boolean; profile?: string;
}) {
  const { theme } = useTheme();
  const [past, setPast] = useState(false);
  const query = search.query ?? '';
  const active = query.trim() !== '';
  const actions = [
    ...(active && onOlder ? [{ key: 'older' as const, label: 'さらに前を読み込んで検索', icon: 'arrow-up' as const, onPress: onOlder, disabled: older, busy: older }] : []),
    ...(active && sessionId ? [{ key: 'past' as const, label: '以前の依頼を検索', icon: 'clock' as const, onPress: () => { Keyboard.dismiss(); setPast(true); } }] : []),
    { key: 'global' as const, label: 'すべての会話から検索', icon: 'search' as const, onPress: onGlobal },
  ];
  return (
    <View style={{ gap: 8 }}>
      <FindActions actions={actions} />
      <FindBar
        value={query}
        onChangeText={(v) => search.change(v)}
        placeholder="この会話を検索"
        accessibilityLabel="会話内検索"
        countLabel={query.trim() ? (search.count ? `${search.position} / ${search.count}` : '一致なし') : ''}
        countAccessibilityLabel={`読み込み済みの一致 ${search.count}件中${search.position}件目`}
        onPrev={() => { Keyboard.dismiss(); search.move(-1); }}
        onNext={() => { Keyboard.dismiss(); search.move(1); }}
        disabled={!search.count}
        onClose={() => search.change(null)}
      />
      {query.trim() && !search.count ? (
        <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>読み込み済みの本文に一致はありません。</Text>
      ) : null}
      <PastRequestsSheet
        visible={past}
        sessionId={sessionId ?? null}
        profile={profile}
        initialQuery={query}
        onClose={() => setPast(false)}
        onJump={search.go}
      />
    </View>
  );
}

export interface PastRequestsSheetProps {
  visible: boolean;
  /** The open conversation's runtime (or stored) session id; past requests cannot be searched without one. */
  sessionId: string | null;
  profile?: string;
  initialQuery?: string;
  onClose: () => void;
  /** Return true when the request is already in the loaded list and was jumped to; false opens its read-only excerpt. */
  onJump?: (rowId: number) => boolean;
}

type Results = Awaited<ReturnType<typeof searchTimeline>>;

/** 「以前の依頼を検索」: server timeline search in the conversation, with a read-only excerpt around a request. */
export function PastRequestsSheet({ visible, sessionId, profile, initialQuery = '', onClose, onJump }: PastRequestsSheetProps) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const { height } = useWindowDimensions();
  const [q, setQ] = useState(initialQuery);
  const [results, setResults] = useState<Results | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [entry, setEntry] = useState<TimelineEntry | null>(null);
  const [around, setAround] = useState<Row[] | null>(null);
  const [aroundLoading, setAroundLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const autoOpened = useRef(false);

  // reopen on the find query each time; closing clears the read-only excerpt
  useEffect(() => {
    if (!visible) {
      autoOpened.current = false;
      setEntry(null);
      setAround(null);
      setError('');
      return;
    }
    if (!autoOpened.current) {
      autoOpened.current = true;
      setQ(initialQuery);
      setEntry(null);
      setAround(null);
      setResults(null);
      setError('');
    }
  }, [visible, initialQuery, sessionId]);

  useEffect(() => {
    if (!visible || !sessionId) return;
    const query = q.trim();
    if (!query) {
      setResults(null);
      setLoading(false);
      setError('');
      return;
    }
    let live = true;
    setLoading(true);
    setError('');
    const timer = setTimeout(() => {
      void searchTimeline(client, sessionId, query, profile).then(
        (page) => { if (live) setResults(page); },
        (e) => { if (live) { setResults({ entries: [], truncated: false }); setError(friendlyError(String(e))); } },
      ).finally(() => { if (live) setLoading(false); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [client, visible, sessionId, profile, q, attempt]);

  useEffect(() => {
    if (!visible || !sessionId || !entry) {
      setAround(null);
      setAroundLoading(false);
      return;
    }
    let live = true;
    setAround(null);
    setAroundLoading(true);
    setError('');
    void messagesAround(client, sessionId, entry, profile).then(
      (items) => {
        if (!live) return;
        setAround(buildRows(items, new Map()).filter((r) => r.kind === 'user' || (r.kind === 'turn' && r.copyText)));
      },
      (e) => { if (live) setError(friendlyError(String(e))); },
    ).finally(() => { if (live) setAroundLoading(false); });
    return () => { live = false; };
  }, [client, visible, sessionId, profile, entry]);

  const open = (item: TimelineEntry) => {
    if (onJump?.(item.row_id)) {
      onClose();
      return;
    }
    setAround(null);
    setEntry(item);
  };

  const hint = { ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;
  const body = { ...fontStyle(), fontSize: 15, lineHeight: 23, color: theme.fg } as const;
  const meta = { ...fontStyle('700'), ...TABULAR_NUMS, fontSize: 12, lineHeight: 18, color: theme.fg2 } as const;
  const listHeight = Math.max(180, height * 0.46);

  return (
    <BottomSheet
      visible={visible}
      title={entry ? '依頼とその後の会話' : '以前の依頼を検索'}
      onClose={onClose}
      avoidKeyboard
    >
      {entry ? (
        <>
          <Text style={{ marginTop: -6, ...hint }}>読み取り専用</Text>
          {error ? <Text accessibilityRole="alert" style={{ marginTop: 12, ...body }}>{error}</Text>
            : aroundLoading || around === null ? (
              <View accessible accessibilityLabel="読み込み中" style={{ paddingVertical: 18, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Spinner size={18} /><Text style={hint}>依頼とその後の会話を読み込んでいます…</Text>
              </View>
            ) : !around.length ? (
              <Text style={{ marginTop: 12, ...hint }}>表示できる本文がありません</Text>
            ) : (
              <ScrollView style={{ maxHeight: listHeight, marginTop: 10 }} keyboardShouldPersistTaps="handled">
                {around.map((row) => row.kind === 'user' ? (
                  <View key={row.key} style={{ paddingVertical: 8, alignItems: 'flex-end' }}>
                    <Text style={meta}>あなた</Text>
                    <View style={{ marginTop: 2, maxWidth: '92%', paddingVertical: 9, paddingHorizontal: 14, borderRadius: 18, backgroundColor: theme.inv }}>
                      <Text style={{ ...fontStyle(), fontSize: 15, lineHeight: 23, color: theme.invfg }}>{row.item.text}</Text>
                    </View>
                  </View>
                ) : row.kind === 'turn' ? (
                  <View key={row.key} style={{ paddingVertical: 8 }}>
                    <Text style={meta}>エージェント</Text>
                    <Text selectable style={{ marginTop: 2, ...body }}>{row.copyText}</Text>
                  </View>
                ) : null)}
              </ScrollView>
            )}
          <PillButton label="依頼の一覧に戻る" style={{ alignSelf: 'flex-start', marginTop: 10 }} onPress={() => { setEntry(null); setError(''); }} />
        </>
      ) : (
        <>
          <View style={{ marginTop: 6, minHeight: 50, borderRadius: 25, backgroundColor: theme.fill, paddingHorizontal: 15, flexDirection: 'row', alignItems: 'center', gap: 9 }}>
            <Icon name="search" size={19} strokeWidth={2.1} color={theme.fg2} />
            <TextInput
              value={q}
              onChangeText={(v) => { setQ(v); setEntry(null); setError(''); }}
              placeholder="依頼の要約から検索"
              placeholderTextColor={theme.fg2}
              accessibilityLabel="依頼の要約から検索"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              cursorColor={theme.fg}
              selectionColor={theme.badge}
              style={{ flex: 1, minHeight: 50, paddingVertical: 0, ...fontStyle(), fontSize: 16, lineHeight: 22, color: theme.fg }}
            />
          </View>
          <Text style={{ marginTop: 8, ...hint }}>依頼の要約から探します。圧縮前の内容は開けない場合があります。</Text>
          {!sessionId ? (
            <Text style={{ marginTop: 12, ...hint }}>この会話では過去の依頼を検索できません。</Text>
          ) : !q.trim() ? (
            <Text style={{ marginTop: 12, ...hint }}>探したい言葉を入力すると、以前の依頼を検索します。</Text>
          ) : error ? (
            <View style={{ marginTop: 12, gap: 8 }}>
              <Text accessibilityRole="alert" style={body}>{error}</Text>
              <PillButton label="再試行" icon="refresh-cw" style={{ alignSelf: 'flex-start' }} onPress={() => setAttempt((n) => n + 1)} />
            </View>
          ) : loading || results === null ? (
            <View accessible accessibilityLabel="以前の依頼を検索しています" style={{ paddingVertical: 18, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Spinner size={18} /><Text style={hint}>探しています…</Text>
            </View>
          ) : (
            <>
              {results.truncated ? <Text style={{ marginTop: 10, ...hint }}>依頼が多いため、一部だけを検索しました。</Text> : null}
              <ScrollView style={{ maxHeight: listHeight, marginTop: 6 }} keyboardShouldPersistTaps="handled">
                {results.entries.length ? results.entries.map((item) => (
                  <Tap key={item.row_id} accessibilityLabel={item.preview} onPress={() => open(item)}
                    style={{ paddingVertical: 11, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: theme.line }}>
                    <Text style={meta}>{new Date(item.timestamp * 1000).toLocaleString('ja-JP')}</Text>
                    <Text style={{ marginTop: 2, ...body }}>{item.preview}</Text>
                  </Tap>
                )) : <Text style={{ paddingVertical: 14, ...hint }}>一致する依頼はありません</Text>}
              </ScrollView>
            </>
          )}
        </>
      )}
    </BottomSheet>
  );
}
