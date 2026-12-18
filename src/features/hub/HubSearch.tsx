import { useFocusEffect, useIsFocused, useNavigation } from '@react-navigation/native';
import React, { useCallback, useEffect, useState } from 'react';
import { BackHandler, Keyboard, SectionList, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, EmptyState, PressableRow, ScreenHeader, Spinner, TAB_ROW, Tap, useDockFoot, useDockPad, useHeaderPad, useKeyboardHeight,
} from '../../components';
import { useAuthState, useProfiles } from '../../hermes/client-context';
import { featureLink } from '../../navigation/hub-layout';
import { getPrefs } from '../../storage/prefs-store';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { BotAvatar } from '../bots/BotAvatar';
import { isCanonical } from '../bots/conversation';
import { chatProfile } from '../chat/logic/api';
import { insertTranscript } from '../chat/logic/dictation';
import { highlight, snippetParts } from '../chat/logic/history';
import { MicButton } from '../chat/thread/Attachments';
import { DictateBar } from '../chat/thread/DictateBar';
import { composerShadow, FlashNote, useComposerDraft, useFlash } from '../chat/thread/InputBar';
import { Logo, McpTile, SearchField } from '../connectors/parts';
import { SearchDockFrame } from '../connectors/SearchDock';
import { SearchTabs } from './SearchTabs';
import { searchSections, type Category, type Result, type Results } from './search-logic';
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
      {focused && !editing && <SearchDockFrame extended={active}>
        <FlashNote note={note} />
        {active && dictating ? (
          <View style={{ height: 50, paddingHorizontal: 3, borderRadius: 25, backgroundColor: theme.surface, boxShadow: composerShadow(theme.dark), flexDirection: 'row' }}>
            <DictateBar profile={chatProfile()} onText={text => setQuery(insertTranscript(query, text))} onClose={endDictation} />
          </View>
        ) : (
          <SearchField value={query} onChangeText={setQuery} placeholder="検索" height={50} style={{ boxShadow: composerShadow(theme.dark) }} onFocus={() => setActive(true)}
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
  const { agents, includeConnectors } = useHubSearch(focused, query, category);
  const bottom = useDockPad('dock') + Math.max(0, useKeyboardHeight() - TAB_ROW - useDockFoot());
  const props = { category, query, agents, bottom };
  return (
    <>
      {includeConnectors ? <WithConnectors {...props} /> : <ResultList {...props} connectors={{ data: [] }} />}
      <ScreenHeader left={false} right={false} center={<SearchTabs category={category} onChange={setCategory} />} />
    </>
  );
}

type ListProps = { category: Category; query: string; agents: Results; bottom: number };
function WithConnectors(props: ListProps) {
  const connectors = useConnectorResults(props.query);
  return <ResultList {...props} connectors={connectors} />;
}

function ResultList(props: ListProps & { connectors: Results }) {
  const { category, query } = props;
  const navigation = useNavigation();
  const profiles = useProfiles();
  const { theme } = useTheme();
  const top = useHeaderPad();
  const { width, fontScale } = useWindowDimensions();
  // Leave the second line for the match even with large type and a 44 dp logo.
  const before = Math.max(0, Math.min(12, Math.floor((width - 32 - 44 - 12) / (14 * fontScale)) - 2));
  const open = (target: Result['target']) => {
    Keyboard.dismiss();
    const { pinnedTabs } = getPrefs();
    if (typeof target === 'string') {
      switch (target) {
        case 'agents': case 'connectors': case 'rateLimits': case 'settings':
          return navigation.navigate('Main', featureLink(pinnedTabs, target));
        default: return navigation.navigate(target);
      }
    }
    if ('storedSessionId' in target) {
      const profile = chatProfile();
      const row = profiles.find((p) => p.name === profile);
      const params = isCanonical(row, target.storedSessionId)
        ? { profile }
        : { profile, sessionId: target.storedSessionId };
      return navigation.navigate('Main', featureLink(pinnedTabs, 'agents', { screen: 'BotChat', params }));
    }
    if ('profile' in target) return navigation.navigate('Main', featureLink(pinnedTabs, 'agents', { screen: 'BotChat', params: target }));
    if ('groupId' in target) return navigation.navigate('Main', featureLink(pinnedTabs, 'agents', { screen: 'Group', params: target }));
    if ('slug' in target) return navigation.navigate('AppDetail', target);
    if ('id' in target) return navigation.navigate('VaultItem', target);
    navigation.navigate('McpDetail', target);
  };
  const mark = (parts: ReturnType<typeof highlight>) => parts.map((p, i) => p.hit ?
    <Text key={i} style={{ color: theme.fg, backgroundColor: theme.blue_t, ...fontStyle('600') }}>{p.text}</Text> : p.text);
  const { sections, status, warning } = searchSections(category, query, props);
  return (
    <SectionList key={`${category}:${query}`} sections={sections} stickySectionHeadersEnabled={false}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}
      contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: props.bottom }}
      ListHeaderComponent={warning ? (
        <View style={{ paddingHorizontal: 16, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <AppIcon name="circle-alert" size={16} color={theme.fg2} />
          <Text style={{ color: theme.fg2, flex: 1, fontSize: 14, lineHeight: 22, ...fontStyle() }}>{warning}</Text>
        </View>
      ) : undefined}
      ListEmptyComponent={status === 'idle' ? (
        <EmptyState icon="search" title="まとめて検索" body={'Agents や Connectors、\nSettings を探せます。'} />
      ) : status === 'loading' ? (
        <View accessible accessibilityLabel="検索しています" style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Spinner size={20} /></View>
      ) : <EmptyState icon="search" title="見つかりませんでした" />}
      renderSectionHeader={({ section }) => (
        <View style={{ paddingHorizontal: 16, height: 40, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text accessibilityRole="header" style={{ color: theme.fg2, fontSize: 13, ...fontStyle('600') }}>{section.title}</Text>
          {section.loading && <Spinner size={14} />}
        </View>
      )}
      renderItem={({ item }) => {
        const line = item.snippet ? snippetParts(item.snippet, query, before) : [];
        const target = typeof item.target === 'object' ? item.target : null;
        return (
          <PressableRow onPress={() => open(item.target)} accessibilityLabel={[item.title, item.subtitle, line.map(p => p.text).join('')].filter(Boolean).join('、')}
            style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingTop: 10, paddingBottom: 12, paddingHorizontal: 16, gap: 12 }}>
            {item.bot ? <BotAvatar row={item.bot} size={32} />
              : target && 'slug' in target ? <Logo bare slug={target.slug} name={item.title} url={item.logoUrl} />
              : target && 'name' in target ? <McpTile bare name={target.name} />
              : item.icon ? <AppIcon name={item.icon} size={20} color={theme.fg2} /> : null}
            <View style={{ flex: 1, gap: 3 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text numberOfLines={item.titleParts ? 2 : 1} style={{ flex: 1, color: theme.fg, fontSize: 16, lineHeight: 22, ...fontStyle('600') }}>{mark(item.titleParts ?? highlight(item.title, query))}</Text>
                {!!item.subtitle && <Text numberOfLines={1} style={{ maxWidth: '45%', color: theme.fg2, fontSize: 12, lineHeight: 22, ...TABULAR_NUMS, ...fontStyle() }}>{item.subtitle}</Text>}
              </View>
              {!!line.length && <Text numberOfLines={2} style={{ color: theme.fg2, fontSize: 14, lineHeight: 22, ...fontStyle() }}>{mark(line)}</Text>}
            </View>
          </PressableRow>
        );
      }} />
  );
}
