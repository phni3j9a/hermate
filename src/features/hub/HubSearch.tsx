import { useFocusEffect, useIsFocused, useNavigation } from '@react-navigation/native';
import React, { useCallback, useEffect, useState } from 'react';
import { BackHandler, Keyboard, ScrollView, SectionList, Text, View } from 'react-native';
import {
  AppIcon, EmptyState, PressableRow, ScreenHeader, Spinner, TAB_ROW, Tap, useDockFoot, useDockPad, useHeaderPad, useKeyboardHeight,
} from '../../components';
import { useAuthState } from '../../hermes/client-context';
import { featureLink } from '../../navigation/hub-layout';
import { getPrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { chatProfile } from '../chat/logic/api';
import { insertTranscript } from '../chat/logic/dictation';
import { highlight, snippetParts } from '../chat/logic/history';
import { MicButton } from '../chat/thread/Attachments';
import { DictateBar } from '../chat/thread/DictateBar';
import { FlashNote, useComposerDraft, useFlash } from '../chat/thread/InputBar';
import { Chip, SearchField } from '../connectors/parts';
import { SearchDockFrame } from '../connectors/SearchDock';
import { FILTERS, searchSections, type Category, type Result, type Results } from './search-logic';
import { useConnectorResults, useHubSearch } from './use-hub-search';

export function HubSearch({ editing, children }: { editing: boolean; children: React.ReactNode }) {
  const { theme } = useTheme();
  const focused = useIsFocused();
  const connected = useAuthState().state === 'connected';
  const [active, setActive] = useState(false);
  const [query, setQuery] = useState('');
  const { flash, note } = useFlash();
  const { dictating, startDictation, endDictation } = useComposerDraft(flash);
  const exit = useCallback(() => {
    endDictation();
    Keyboard.dismiss();
    setQuery('');
    setActive(false);
  }, [endDictation]);
  useEffect(() => { if (editing && active) exit(); }, [editing, active, exit]);
  useFocusEffect(useCallback(() => {
    if (!active || editing) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { exit(); return true; });
    return () => back.remove();
  }, [active, editing, exit]));

  return (
    <>
      {active && !editing ? <SearchBody query={query.trim()} focused={focused} /> : children}
      {focused && !editing && <SearchDockFrame>
        <FlashNote note={note} />
        {active && dictating ? (
          <View style={{ height: 50, paddingHorizontal: 3, borderRadius: 25, backgroundColor: theme.surface, boxShadow: theme.elev, flexDirection: 'row' }}>
            <DictateBar profile={chatProfile()} onText={text => setQuery(insertTranscript(query, text))} onClose={endDictation} />
          </View>
        ) : (
          <SearchField value={query} onChangeText={setQuery} placeholder="検索" height={50} onFocus={() => setActive(true)}
            left={active ? <Tap accessibilityLabel="検索を終了" onPress={exit} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name="arrow-left" size={21} color={theme.fg} />
            </Tap> : null}
            right={<MicButton disabled={!connected} onPress={() => { setActive(true); Keyboard.dismiss(); startDictation(); }} />} />
        )}
      </SearchDockFrame>}
    </>
  );
}

function SearchBody({ query, focused }: { query: string; focused: boolean }) {
  const [category, setCategory] = useState<Category>('all');
  const { chat, bots, includeConnectors } = useHubSearch(focused, query, category);
  const bottom = useDockPad('dock') + Math.max(0, useKeyboardHeight() - TAB_ROW - useDockFoot());
  const props = { category, query, chat, bots, bottom };
  return (
    <>
      {includeConnectors ? <WithConnectors {...props} /> : <ResultList {...props} connectors={{ data: [] }} />}
      <ScreenHeader left={false} right={false} center={
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ height: 44 }}
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', gap: 6 }}>
          {(Object.keys(FILTERS) as Category[]).map(key => (
            <Chip key={key} role="button" label={FILTERS[key]} on={category === key} onPress={() => setCategory(key)} />
          ))}
        </ScrollView>
      } />
    </>
  );
}

type ListProps = { category: Category; query: string; chat: Results; bots: Results; bottom: number };
function WithConnectors(props: ListProps) {
  const connectors = useConnectorResults(props.query);
  return <ResultList {...props} connectors={connectors} />;
}

function ResultList(props: ListProps & { connectors: Results }) {
  const { category, query } = props;
  const navigation = useNavigation();
  const { theme } = useTheme();
  const top = useHeaderPad();
  const open = (target: Result['target']) => {
    Keyboard.dismiss();
    const { pinnedTabs } = getPrefs();
    if (typeof target === 'string') {
      switch (target) {
        case 'chat': case 'bots': case 'connectors': case 'rateLimits': case 'settings':
          return navigation.navigate('Main', featureLink(pinnedTabs, target));
        default: return navigation.navigate(target);
      }
    }
    if ('storedSessionId' in target) return navigation.navigate('Main', featureLink(pinnedTabs, 'chat',
      { screen: 'ChatThread', params: { ...target, searchQuery: query } }));
    if ('profile' in target) return navigation.navigate('Main', featureLink(pinnedTabs, 'bots', { screen: 'BotChat', params: target }));
    if ('groupId' in target) return navigation.navigate('Main', featureLink(pinnedTabs, 'bots', { screen: 'Group', params: target }));
    if ('slug' in target) return navigation.navigate('AppDetail', target);
    if ('id' in target) return navigation.navigate('VaultItem', target);
    navigation.navigate('McpDetail', target);
  };
  const mark = (parts: ReturnType<typeof highlight>) => parts.map((p, i) => p.hit ?
    <Text key={i} style={{ color: theme.fg, backgroundColor: theme.blue_t, ...fontStyle('600') }}>{p.text}</Text> : p.text);
  // Local matches fold width (matchesQuery), so highlight with the folded query too.
  const hl = query.normalize('NFKC');
  return (
    <SectionList key={`${category}:${query}`} sections={searchSections(category, query, props)} stickySectionHeadersEnabled={false}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}
      contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: props.bottom }}
      ListEmptyComponent={<EmptyState icon="search" title="ハブから検索" body="チャットやボット、コネクタ、設定を検索できます。" />}
      renderSectionHeader={({ section }) => (
        <View style={{ paddingHorizontal: 16, height: 40, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text accessibilityRole="header" style={{ color: theme.fg2, fontSize: 13, ...fontStyle('600') }}>{section.title}</Text>
          {section.loading && <Spinner size={14} />}
        </View>
      )}
      renderSectionFooter={({ section }) => section.warning || (!section.loading && !section.data.length) ? (
        <View style={{ paddingHorizontal: 16, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {section.warning && <AppIcon name="circle-alert" size={16} color={theme.fg2} />}
          <Text style={{ color: theme.fg2, flex: 1, fontSize: 14, ...fontStyle() }}>{section.warning ?? '見つかりませんでした'}</Text>
        </View>
      ) : null}
      renderItem={({ item }) => {
        const line = item.snippet ? snippetParts(item.snippet, hl) : [];
        return (
          <PressableRow onPress={() => open(item.target)} accessibilityLabel={[item.title, item.subtitle, line.map(p => p.text).join('')].filter(Boolean).join('、')}
            style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingVertical: 10, paddingHorizontal: 16, gap: 12 }}>
            <AppIcon name={item.icon} size={21} color={theme.fg2} />
            <View style={{ flex: 1, gap: 3 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text numberOfLines={1} style={{ flex: 1, color: theme.fg, fontSize: 16, ...fontStyle('500') }}>{mark(highlight(item.title, hl))}</Text>
                {!!item.subtitle && <Text numberOfLines={1} style={{ maxWidth: '45%', color: theme.fg2, fontSize: 12, ...fontStyle() }}>{item.subtitle}</Text>}
              </View>
              {!!line.length && <Text numberOfLines={2} style={{ color: theme.fg2, fontSize: 14, ...fontStyle() }}>{mark(line)}</Text>}
            </View>
          </PressableRow>
        );
      }} />
  );
}
