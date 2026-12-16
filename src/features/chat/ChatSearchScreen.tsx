// D-ChatSearch: a search field in the header. With nothing typed, the recent searches (tap to search again, long
// press to forget one, 消去 for all) and what is searched; with words, the chats that match, the match marked in
// the title and in the line of the conversation it was found in.
import React, { useRef } from 'react';
import { AccessibilityInfo, FlatList, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, HeaderBack, PillButton, PressableRow, ScreenHeader, Spinner, Tap, useHeaderPad } from '../../components';
import { getPrefs } from '../../storage/prefs-store';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../theme';
import { SEARCH_LIMIT } from './logic/api';
import { useChatSearch } from './hooks/useChatSearch';
import { highlight, dayLabel, sessionTitle, type SessionSummary } from './logic/history';
import { ChatIcon, NoteCard } from './parts';
import { friendlyError } from './thread/format';

type Part = { text: string; hit: boolean };

/**
 * The line a chat was found in. Hermes' full-text snippet marks its hits with >>> <<< and cuts with "..."; those
 * marks are used as they are. Other lines (a title or id match) are marked here and start a little before the hit.
 */
function snippetParts(raw: string, query: string): Part[] {
  const text = raw.replace(/\s+/g, ' ').trim().replace(/^\.\.\./, '…').replace(/\.\.\.$/, '…');
  if (text.includes('>>>')) {
    const parts: Part[] = [];
    let i = 0;
    for (const m of text.matchAll(/>>>([\s\S]*?)<<</g)) {
      if (m.index > i) parts.push({ text: text.slice(i, m.index), hit: false });
      if (m[1]) parts.push({ text: m[1], hit: true });
      i = m.index + m[0].length;
    }
    if (i < text.length) parts.push({ text: text.slice(i), hit: false });
    return parts;
  }
  const at = text.toLowerCase().indexOf(query.trim().toLowerCase());
  const from = at > 16 ? at - 12 : 0;
  return highlight((from ? '…' : '') + text.slice(from), query);
}

export function ChatSearchScreen({ navigation }: RootScreenProps<'ChatSearch'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const search = useChatSearch();
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const q = search.query.trim();
  const hits = search.results;

  const open = (r: SessionSummary) => {
    void search.addRecent(search.query);
    navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'chat', { screen: 'ChatThread', params: { storedSessionId: r.id, searchQuery: q } }));
  };
  const forget = (t: string) => {
    void search.removeRecent(t);
    AccessibilityInfo.announceForAccessibility(`「${t}」を最近の検索から消しました`);
  };

  const field = (
    <View style={{ flex: 1, minWidth: 0, height: 44, marginLeft: 8, paddingLeft: 14, borderRadius: 22, backgroundColor: theme.surface,
      boxShadow: theme.elev, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <ChatIcon name="search" size={18} strokeWidth={2.2} color={theme.fg2} />
      <TextInput
        ref={input}
        value={search.query}
        onChangeText={search.setQuery}
        autoFocus
        returnKeyType="search"
        onSubmitEditing={() => q && void search.addRecent(q)}
        placeholder="チャットを検索"
        placeholderTextColor={theme.fg2}
        accessibilityLabel="チャットを検索"
        cursorColor={theme.fg}
        selectionColor={theme.badge}
        style={{ flex: 1, height: 44, padding: 0, ...fontStyle(), lineHeight: 22, fontSize: 16, color: theme.fg }}
      />
      {search.query ? (
        <Tap accessibilityLabel="入力を消す" onPress={() => {
          search.setQuery('');
          input.current?.focus();
        }} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <ChatIcon name="x" size={18} strokeWidth={2.2} color={theme.fg2} />
        </Tap>
      ) : (
        <View style={{ width: 14 }} />
      )}
    </View>
  );

  const recent = (
    <View>
      <View style={{ height: 44, paddingLeft: 16, paddingRight: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text accessibilityRole="header" style={{ lineHeight: 20, fontSize: 13, ...fontStyle('600'), color: theme.fg2 }}>最近の検索</Text>
        {search.recent.length ? (
          <Tap accessibilityLabel="最近の検索を消去" onPress={() => void search.clearRecent()}
            style={{ height: 44, paddingHorizontal: 10, justifyContent: 'center' }}>
            <Text style={{ lineHeight: 20, fontSize: 13, ...fontStyle('600'), color: theme.fg2 }}>消去</Text>
          </Tap>
        ) : null}
      </View>
      {search.recent.map((t) => (
        <PressableRow
          key={t}
          accessibilityLabel={`「${t}」で検索`}
          accessibilityHint="長押しで最近の検索から消します"
          accessibilityActions={[{ name: 'delete', label: '最近の検索から消す' }]}
          onAccessibilityAction={(e) => e.nativeEvent.actionName === 'delete' && forget(t)}
          onPress={() => search.setQuery(t)}
          onLongPress={() => forget(t)}
          style={{ height: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}
        >
          <ChatIcon name="history" size={19} strokeWidth={2} color={theme.fg2} />
          <Text numberOfLines={1} style={{ flex: 1, ...fontStyle(), fontSize: 16, lineHeight: 22, color: theme.fg }}>{t}</Text>
          <ChatIcon name="arrow-up-left" size={17} strokeWidth={2.2} color={theme.fg2} />
        </PressableRow>
      ))}
      {!search.recent.length ? (
        <Text style={{ paddingTop: 4, paddingHorizontal: 16, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>最近の検索はありません。</Text>
      ) : null}
      <NoteCard icon="text-search" style={{ marginTop: 14, marginHorizontal: 16 }}>チャットの名前と、やりとりの本文から探します。</NoteCard>
    </View>
  );

  const state = !q ? undefined : !search.connected || search.error ? (
    <EmptyState icon={search.connected ? 'circle-alert' : 'cloud-off'} title="検索できませんでした"
      body={search.connected && search.error ? friendlyError(search.error) : 'サーバーにつながると、自動で検索します。'}
      style={{ paddingBottom: 120 }}>
      <PillButton label={search.connected ? '再試行' : '再接続'} icon="refresh-cw" onPress={search.retry} style={{ marginTop: 8 }} />
    </EmptyState>
  ) : search.loading ? (
    <View accessible accessibilityLabel="検索しています" style={{ height: 88, alignItems: 'center', justifyContent: 'center' }}>
      <Spinner size={20} />
    </View>
  ) : (
    <EmptyState icon="search" title={`「${q}」は見つかりませんでした`} body="短い言葉や、別の言い方で試してください。" style={{ paddingBottom: 120 }} />
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <FlatList
        data={q ? hits : []}
        keyExtractor={(r) => r.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: 24 + insets.bottom }}
        ListHeaderComponent={
          !q ? recent : hits.length ? (
            <View accessibilityLiveRegion="polite" style={{ height: 44, paddingTop: 4, paddingHorizontal: 16, justifyContent: 'center' }}>
              <Text accessibilityRole="header" style={{ ...TABULAR_NUMS, lineHeight: 20, fontSize: 13, ...fontStyle('600'), color: theme.fg2 }}>{hits.length === SEARCH_LIMIT ? `上位${SEARCH_LIMIT}件まで表示` : `${hits.length} 件のチャット`}</Text>
            </View>
          ) : undefined
        }
        ListEmptyComponent={state}
        renderItem={({ item }) => <Hit row={item} query={q} onPress={() => open(item)} />}
      />
      <ScreenHeader left={<HeaderBack onPress={() => navigation.goBack()} />} center={field} right={<View />} />
    </View>
  );
}

function Hit({ row, query, onPress }: { row: SessionSummary; query: string; onPress: () => void }) {
  const { theme } = useTheme();
  const title = sessionTitle(row);
  const line = row.preview ? snippetParts(row.preview, query) : [];
  const when = row.pinned ? 'ピン留め' : dayLabel(row.lastActive);
  const mark = { backgroundColor: theme.fill2 };
  return (
    <PressableRow
      accessibilityLabel={`${title}。${line.map((p) => p.text).join('')}${when ? `。${when}` : ''}`}
      onPress={onPress}
      style={{ paddingTop: 10, paddingHorizontal: 16, paddingBottom: 12, gap: 3 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>
          {highlight(title, query).map((p, i) => (p.hit ? <Text key={i} style={mark}>{p.text}</Text> : p.text))}
        </Text>
        {when ? <Text style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 12, lineHeight: 22, color: theme.fg2 }}>{when}</Text> : null}
      </View>
      {line.length ? (
        <Text numberOfLines={2} style={{ ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          {line.map((p, i) => (p.hit ? <Text key={i} style={[mark, { color: theme.fg, ...fontStyle('600') }]}>{p.text}</Text> : p.text))}
        </Text>
      ) : null}
    </PressableRow>
  );
}
