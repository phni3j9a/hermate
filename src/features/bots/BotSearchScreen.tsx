// D-BotSearch: unified search over Agents and groups, past conversations (main/side/archived chats across every
// non-hidden profile via server FTS), connectors (apps / MCP) and settings shortcuts, laid out as the mock's
// PAGES.search page (title, paper slab, search field, range pills, recent searches and sectioned rows). The ask
// panel's 「ほかN件をすべて見る」 opens this screen with the query prefilled; opening a result goes straight to it.
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { EmptyState, MockPage, PillRow, PressableRow, Spinner } from '../../components';
import { pushRecent } from '../../hermes/bots/local-state';
import { getPrefs } from '../../storage/prefs-store';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { highlight } from '../chat/logic/history';
import { Blank, MiniAction, PageSection, SearchField } from '../connectors/parts';
import { FaceCluster } from '../groups/group-parts';
import { BotAvatar } from './BotAvatar';
import { BotIcon } from './bot-icons';
import { updateBotsLocal, useBotsLocal } from './bots-store';
import { ConversationRow, LinkRow, MarkParts } from './SearchRows';
import {
  SEARCH_CATEGORIES, sectionsFor, totalCount, type SearchCategory, type UnifiedItem,
} from './search-unified';
import { openSearchTarget } from './search-open';
import { useUnifiedSearch } from './use-unified-search';

export function BotSearchScreen({ navigation, route }: RootScreenProps<'BotSearch'>) {
  const { theme } = useTheme();
  const initial = route.params?.query ?? '';
  const [q, setQ] = useState(initial);
  const [category, setCategory] = useState<SearchCategory>('all');
  const { recent } = useBotsLocal();
  const query = q.trim();
  const now = new Date();
  const { results, loading, warning } = useUnifiedSearch(true, query);
  const sections = sectionsFor(results, category);
  const total = totalCount(results);

  // The same route can be opened again with another query (Ask → すべて見る).
  useEffect(() => {
    const next = route.params?.query;
    if (next !== undefined) setQ(next);
  }, [route.params?.query]);

  const remember = (text = query) => {
    const value = text.trim();
    if (value) void updateBotsLocal((s) => pushRecent(s, value)).catch(() => {});
  };

  const openItem = (item: UnifiedItem) => {
    remember();
    openSearchTarget(navigation, item.target, { query, pinnedTabs: getPrefs().pinnedTabs });
  };

  const renderAgentRow = (item: UnifiedItem) => (
    <PressableRow
      key={item.key}
      accessibilityLabel={[item.title, item.subtitle].filter(Boolean).join('、')}
      onPress={() => openItem(item)}
      style={{ minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12 }}
    >
      {item.kind === 'group'
        ? item.room
          ? <FaceCluster members={item.room.members ?? []} size={40} />
          : <View style={{ width: 40, height: 40, borderRadius: 14, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
              <BotIcon name="bot" size={20} color={theme.fg2} />
            </View>
        : item.bot
          ? <BotAvatar row={item.bot.row} meta={item.bot.meta} size={40} box={40} />
          : <View style={{ width: 40, height: 40, borderRadius: 14, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
              <BotIcon name="bot" size={20} color={theme.fg2} />
            </View>}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontSize: 16, ...fontStyle('700'), lineHeight: 23, color: theme.fg }}>
          <MarkParts parts={highlight(item.title, query)} />
        </Text>
        {item.subtitle ? (
          <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{item.subtitle}</Text>
        ) : null}
      </View>
      <BotIcon name="chevron-right" size={18} strokeWidth={2.2} color={theme.fg2} />
    </PressableRow>
  );

  const fullBleed = { marginHorizontal: -16 };

  return (
    <MockPage title="検索" onBack={() => navigation.goBack()}>
      <SearchField flat height={50} value={q} onChangeText={setQ} onSubmitEditing={() => remember()}
        placeholder="会話、エージェント、連携、設定を検索" autoFocus={!initial} />
      <PillRow label="検索範囲" options={SEARCH_CATEGORIES} value={category}
        onChange={(value) => setCategory(value as SearchCategory)} style={{ marginTop: 4 }} />

      {warning ? (
        <Text accessibilityLiveRegion="polite"
          style={{ paddingHorizontal: 4, paddingTop: 6, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {warning}
        </Text>
      ) : null}

      {!query ? (
        recent.length ? (
          <>
            <PageSection title="最近の検索" action={
              <MiniAction label="削除" accessibilityLabel="最近の検索を削除"
                onPress={() => { void updateBotsLocal((s) => ({ ...s, recent: [] })).catch(() => {}); }} />
            } />
            <View>
              {recent.map((text, i) => (
                <PressableRow key={text} accessibilityLabel={`${text} を検索`} onPress={() => setQ(text)}
                  style={{ minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12,
                    borderTopWidth: i ? 1 : 0, borderTopColor: theme.line }}>
                  <View style={{ width: 24, alignItems: 'center', justifyContent: 'center' }}>
                    <BotIcon name="history" size={21} strokeWidth={2} color={theme.fg2} />
                  </View>
                  <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{text}</Text>
                  <BotIcon name="chevron-right" size={18} strokeWidth={2.2} color={theme.fg2} />
                </PressableRow>
              ))}
            </View>
          </>
        ) : (
          <EmptyState icon="search" title="まとめて検索" body={'会話、エージェント、連携、設定を\nまとめて探せます。'}
            style={{ paddingTop: 48, paddingBottom: 48 }} />
        )
      ) : loading && total === 0 ? (
        <View accessible accessibilityLabel="検索しています" style={{ paddingTop: 36, alignItems: 'center' }}>
          <Spinner size={20} />
        </View>
      ) : sections.length === 0 ? (
        <Blank title="見つかりませんでした">{`「${query}」に一致する項目はありません。`}</Blank>
      ) : (
        sections.map((section) => (
          <View key={section.key}>
            <PageSection title={section.title} />
            {section.items.map((item, index) => (
              <View key={item.key} style={{ borderTopWidth: index ? 1 : 0, borderTopColor: theme.line }}>
                {item.kind === 'conversation' ? (
                  <View style={fullBleed}>
                    <ConversationRow item={item} query={query} now={now} onPress={() => openItem(item)} />
                  </View>
                ) : item.kind === 'agent' || item.kind === 'group' ? renderAgentRow(item) : (
                  <View style={fullBleed}>
                    <LinkRow item={item} query={query} onPress={() => openItem(item)} />
                  </View>
                )}
              </View>
            ))}
          </View>
        ))
      )}
    </MockPage>
  );
}
