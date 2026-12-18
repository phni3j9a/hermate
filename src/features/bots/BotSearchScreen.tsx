// D-BotSearch: recent searches, then Agents and groups by name / member and every Agent's chats (main and side
// chats, titles and message bodies via the server's FTS search across non-hidden profiles, 300 ms after the last
// keystroke).
import React, { useEffect, useMemo, useState } from 'react';
import { Text, TextInput, View, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, PressableRow, Spinner, Tap, useHeaderPad } from '../../components';
import { useHermesClient, useProfiles } from '../../hermes/client-context';
import { pushRecent } from '../../hermes/bots/local-state';
import { timeLabel } from '../../hermes/bots/roster';
import { getPrefs } from '../../storage/prefs-store';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import type { Room } from '../../hermes/vendor/gateway-contract.generated';
import { highlight, snippetParts } from '../chat/logic/history';
import { FaceCluster, useGroups } from '../groups/group-parts';
import { BotAvatar } from './BotAvatar';
import { BotIcon } from './bot-icons';
import { updateBotsLocal, useBotsLocal } from './bots-store';
import { matchAgents, matchGroups, searchAgents, type ChatHit } from './search-logic';
import { searchAgentChats } from './search-messages';

function Section({ title }: { title: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ height: 40, paddingTop: 4, paddingHorizontal: 16, justifyContent: 'center' }}>
      <Text accessibilityRole="header" style={{ fontSize: 13, ...fontStyle('600'), color: theme.fg2 }}>{title}</Text>
    </View>
  );
}

export function BotSearchScreen({ navigation }: RootScreenProps<'BotSearch'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const rows = useProfiles();
  const groups = useGroups();
  const [rooms, setRooms] = useState<Room[]>([]);
  useEffect(() => {
    let live = true;
    groups.list().then((items) => { if (live) setRooms(items); }, () => { if (live) setRooms([]); });
    return () => { live = false; };
  }, [groups]);
  const { recent } = useBotsLocal();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ q: string; items: ChatHit[]; failed: boolean } | null>(null);
  const query = q.trim();
  const now = new Date();

  const agents = useMemo(() => searchAgents(rows), [rows]);
  const found = useMemo(() => matchAgents(agents, query), [agents, query]);
  const matches = useMemo(() => matchGroups(rooms, query), [rooms, query]);
  const hasResults = found.length + matches.length > 0;

  useEffect(() => {
    if (!query) return;
    let live = true;
    const timer = setTimeout(async () => {
      const result = await searchAgentChats(client, agents, query, () => live)
        .catch(() => ({ hits: [], failed: true }));
      if (!live) return; // a later query took over
      setHits({ q: query, items: result.hits, failed: result.failed });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [query, agents, client]);

  const remember = (text = query) => void updateBotsLocal((s) => pushRecent(s, text)).catch(() => {});
  const open = (profile: string, sessionId?: string, searchQuery?: string) => {
    remember();
    navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'agents', { screen: 'BotChat', params: {
      profile, ...(sessionId ? { sessionId } : {}), ...(searchQuery ? { searchQuery } : {}),
    } }));
  };
  const state = hits?.q === query ? hits : null;
  const msgs = state?.items ?? null;
  const mark = (parts: ReturnType<typeof highlight>) => parts.map((p, i) => p.hit
    ? <Text key={i} style={{ ...fontStyle('700'), color: theme.fg }}>{p.text}</Text> : p.text);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: 24 + insets.bottom }}>
        {!query ? (
          recent.length ? (
            <>
              <Section title="最近の検索" />
              {recent.map((text) => (
                <PressableRow key={text} accessibilityLabel={`${text} を検索`} onPress={() => setQ(text)}
                  style={{ height: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                  <BotIcon name="history" size={19} color={theme.fg2} />
                  <Text numberOfLines={1} style={{ flex: 1, ...fontStyle(), fontSize: 16, color: theme.fg }}>{text}</Text>
                  <BotIcon name="arrow-up-left" size={17} color={theme.fg2} />
                </PressableRow>
              ))}
            </>
          ) : null
        ) : (
          <>
            {hasResults ? <Section title="Agent とグループ" /> : null}
            {[
              ...found.map((b) => ({ key: `bot:${b.row.name}`, name: b.name, tag: b.tag,
                avatar: <BotAvatar row={b.row} meta={b.meta} size={60} box={48} />, onPress: () => open(b.row.name) })),
              ...matches.map((r) => ({ key: `room:${r.room_id}`, name: r.name, tag: `${r.members.length} Agent${r.members.length === 1 ? '' : 's'}`,
                avatar: <FaceCluster members={r.members} size={48} />, onPress: () => { remember(); navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'agents', { screen: 'Group', params: { groupId: r.room_id } })); } })),
            ].map((b) => (
              <PressableRow key={b.key} accessibilityLabel={b.tag ? `${b.name}、${b.tag}` : b.name} onPress={b.onPress}
                style={{ height: 64, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                {b.avatar}
                <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                  <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{b.name}</Text>
                  {b.tag ? <Text numberOfLines={1} style={{ flexShrink: 2, ...fontStyle(), ...TABULAR_NUMS, fontSize: 12, color: theme.fg2 }}>{b.tag}</Text> : null}
                </View>
                <BotIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
              </PressableRow>
            ))}

            {msgs?.length ? <Section title="メッセージ" /> : null}
            {state?.failed ? (
              <Text style={{ paddingHorizontal: 16, paddingVertical: 8, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
                一部の Agent の会話を検索できませんでした
              </Text>
            ) : null}
            {msgs?.map((m) => {
              const named = !!m.row.title.trim(), titleText = m.row.title.replace(/>>>|<<</g, '');
              const titleParts = named ? highlight(titleText, query) : [];
              const bodyParts = snippetParts(m.row.preview, query);
              const when = timeLabel(Math.floor(m.row.lastActive / 1000), now);
              const text = named ? titleText : bodyParts.map((p) => p.text).join('');
              return (
                <PressableRow key={m.key} accessibilityLabel={[m.agent.name, m.archived ? 'アーカイブ済み' : '', when, text].filter(Boolean).join('、')}
                  onPress={() => open(m.agent.row.name, m.kind === 'side' ? m.sessionId : undefined, query)}
                  style={{ minHeight: 76, paddingHorizontal: 16, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <BotAvatar row={m.agent.row} meta={m.agent.meta} size={60} box={48} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                      <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{m.agent.name}</Text>
                      {m.archived ? <Text style={{ ...fontStyle('500'), fontSize: 11, lineHeight: 16, color: theme.fg2 }}>アーカイブ</Text> : null}
                      {when ? <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 12, color: theme.fg2 }}>{when}</Text> : null}
                    </View>
                    {named ? (
                      <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg }}>
                        {mark(titleParts)}
                      </Text>
                    ) : null}
                    {bodyParts.length ? (
                      <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
                        {mark(bodyParts)}
                      </Text>
                    ) : null}
                  </View>
                </PressableRow>
              );
            })}

            {!msgs ? (
              hasResults ? null : <View style={{ paddingTop: 24, alignItems: 'center' }}><Spinner size={18} /></View>
            ) : !hasResults && !msgs.length ? (
              <EmptyState style={{ paddingBottom: 120 }}
                mark={
                  <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
                    style={{ width: 72, height: 72, marginBottom: 10, borderRadius: 24, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                    <BotIcon name="search-x" size={30} strokeWidth={1.8} color={theme.fg2} />
                  </View>
                }
                title="見つかりませんでした"
                body={`「${query}」に一致する Agent、グループ、\nメッセージはありません。`} />
            ) : null}
          </>
        )}
      </ScrollView>

      <View pointerEvents="box-none"
        style={{ position: 'absolute', zIndex: 3, top: 0, left: 0, right: 0, paddingTop: insets.top + 6, paddingLeft: 12, paddingRight: 6, paddingBottom: 14,
          flexDirection: 'row', alignItems: 'center', gap: 2, backgroundImage: `linear-gradient(${theme.bg} 80%, ${theme.bg0})` }}>
        <View style={{ flex: 1, minWidth: 0, height: 44, paddingLeft: 14, borderRadius: 22, backgroundColor: theme.fill,
          flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <BotIcon name="search" size={18} strokeWidth={2.2} color={theme.fg2} />
          <TextInput value={q} onChangeText={setQ} autoFocus placeholder="Agent とメッセージを検索" accessibilityLabel="Agent とメッセージを検索"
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
    </View>
  );
}
