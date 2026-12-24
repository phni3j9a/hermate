// D-BotSearch: unified search over Agents and groups, past conversations (main/side/archived chats across every
// non-hidden profile via server FTS), connectors (apps / MCP) and settings shortcuts. The ask
// panel's 「ほかN件をすべて見る」 opens this screen with the query prefilled; opening a result goes straight to it.
import React, { useEffect, useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, PressableRow, Spinner, Tap, useHeaderPad, useKeyboardHeight } from '../../components';
import { pushRecent } from '../../hermes/bots/local-state';
import { getPrefs } from '../../storage/prefs-store';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { highlight } from '../chat/logic/history';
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

function Section({ title, aside }: { title: string; aside?: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={{ minHeight: 40, paddingTop: 4, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text accessibilityRole="header" style={{ flex: 1, fontSize: 13, ...fontStyle('600'), color: theme.fg2 }}>{title}</Text>
      {aside}
    </View>
  );
}

function RecallRow({ icon, label, onPress, trailing }: {
  icon: 'history' | 'search'; label: string; onPress: () => void; trailing?: React.ReactNode;
}) {
  const { theme } = useTheme();
  return (
    <PressableRow accessibilityLabel={label} onPress={onPress}
      style={{ height: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      <BotIcon name={icon} size={19} color={theme.fg2} />
      <Text numberOfLines={1} style={{ flex: 1, ...fontStyle(), fontSize: 16, color: theme.fg }}>{label}</Text>
      {trailing ?? <BotIcon name="arrow-up-left" size={17} color={theme.fg2} />}
    </PressableRow>
  );
}

export function BotSearchScreen({ navigation, route }: RootScreenProps<'BotSearch'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const keyboard = useKeyboardHeight();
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
      style={{ minHeight: 64, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}
    >
      {item.kind === 'group'
        ? item.room
          ? <FaceCluster members={item.room.members ?? []} size={48} />
          : <BotIcon name="bot" size={22} color={theme.fg2} />
        : item.bot
          ? <BotAvatar row={item.bot.row} meta={item.bot.meta} size={60} box={48} />
          : <BotIcon name="bot" size={22} color={theme.fg2} />}
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
        <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>
          <MarkParts parts={highlight(item.title, query)} />
        </Text>
        {item.subtitle ? (
          <Text numberOfLines={1} style={{ flexShrink: 2, ...fontStyle(), fontSize: 12, lineHeight: 20, color: theme.fg2 }}>{item.subtitle}</Text>
        ) : null}
      </View>
      <BotIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
    </PressableRow>
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ flexGrow: 1, paddingTop: top + 46, paddingBottom: 24 + (keyboard || insets.bottom) }}
      >
        {!query ? (
          recent.length ? (
            <View style={{ paddingTop: 4 }}>
              <Section
                title="最近の検索"
                aside={
                  <Tap accessibilityLabel="最近の検索を削除" onPress={() => { void updateBotsLocal((s) => ({ ...s, recent: [] })).catch(() => {}); }}
                    style={{ height: 44, paddingHorizontal: 8, justifyContent: 'center' }}>
                    <Text style={{ ...fontStyle('600'), fontSize: 13, color: theme.fg2 }}>削除</Text>
                  </Tap>
                }
              />
              {recent.map((text) => (
                <RecallRow key={text} icon="history" label={`${text} を検索`} onPress={() => setQ(text)} />
              ))}
            </View>
          ) : (
            <EmptyState icon="search" title="まとめて検索"
              body={'会話、エージェント、連携、設定を\nまとめて探せます。'} style={{ flex: 1, paddingBottom: 80 }} />
          )
        ) : (
          <View style={{ paddingTop: 2 }}>
            {warning ? (
              <Text accessibilityLiveRegion="polite"
                style={{ paddingHorizontal: 16, paddingVertical: 6, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
                {warning}
              </Text>
            ) : null}
            {loading && total === 0 ? (
              <View accessible accessibilityLabel="検索しています" style={{ paddingTop: 36, alignItems: 'center' }}>
                <Spinner size={20} />
              </View>
            ) : sections.length === 0 ? (
              <EmptyState
                mark={
                  <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
                    style={{ width: 72, height: 72, marginBottom: 10, borderRadius: 24, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                    <BotIcon name="search-x" size={30} strokeWidth={1.8} color={theme.fg2} />
                  </View>
                }
                title="見つかりませんでした"
                body={`「${query}」に一致する項目はありません。`} style={{ paddingTop: 24, paddingBottom: 80 }} />
            ) : (
              sections.map((section) => (
                <View key={section.key}>
                  <Section title={section.title} />
                  {section.items.map((item) => {
                    if (item.kind === 'conversation') {
                      return <ConversationRow key={item.key} item={item} query={query} now={now} onPress={() => openItem(item)} />;
                    }
                    if (item.kind === 'agent' || item.kind === 'group') return renderAgentRow(item);
                    return <LinkRow key={item.key} item={item} query={query} onPress={() => openItem(item)} />;
                  })}
                </View>
              ))
            )}
          </View>
        )}
      </ScrollView>

      <View pointerEvents="box-none"
        style={{ position: 'absolute', zIndex: 3, top: 0, left: 0, right: 0, paddingTop: insets.top + 6, paddingBottom: 6,
          backgroundImage: `linear-gradient(${theme.bg} 82%, ${theme.bg0})` }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 12, paddingRight: 6, gap: 2 }}>
          <View style={{ flex: 1, minWidth: 0, height: 44, paddingLeft: 14, paddingRight: q ? 0 : 14, borderRadius: 22, backgroundColor: theme.fill,
            flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <BotIcon name="search" size={18} strokeWidth={2.2} color={theme.fg2} />
            <TextInput value={q} onChangeText={setQ} autoFocus={!initial}
              placeholder="会話、エージェント、連携、設定を検索" accessibilityLabel="会話、エージェント、連携、設定を検索"
              placeholderTextColor={theme.fg2} cursorColor={theme.fg} selectionColor={theme.badge} returnKeyType="search"
              onSubmitEditing={() => remember()} autoCorrect={false}
              style={{ flex: 1, height: 44, padding: 0, ...fontStyle(), fontSize: 16, color: theme.fg }} />
            {q ? (
              <Tap accessibilityLabel="入力を消す" onPress={() => setQ('')} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <BotIcon name="circle-x" size={18} color={theme.fg2} />
              </Tap>
            ) : null}
          </View>
          <Tap onPress={() => navigation.goBack()} style={{ height: 44, paddingHorizontal: 10, justifyContent: 'center' }}>
            <Text style={{ fontSize: 15, ...fontStyle('600'), color: theme.fg }}>キャンセル</Text>
          </Tap>
        </View>

        <ScrollView horizontal accessibilityRole="tablist" accessibilityLabel="検索範囲"
          showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
          style={{ flexGrow: 0, marginTop: 2 }} contentContainerStyle={{ paddingHorizontal: 12, gap: 6 }}>
          {SEARCH_CATEGORIES.map((option) => {
            const on = category === option.value;
            return (
              <Tap key={option.value} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={option.label}
                onPress={() => setCategory(option.value)}
                style={{ height: 44, paddingHorizontal: 14, borderRadius: 22, justifyContent: 'center',
                  backgroundColor: on ? theme.inv : theme.fill }}>
                <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: on ? theme.invfg : theme.fg }}>
                  {option.label}
                </Text>
              </Tap>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}
