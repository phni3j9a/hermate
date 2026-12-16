// D-BotSearch: recent searches, then Bots and groups by name / member and the Bot Chats' messages (the server's FTS search,
// one request per listed Bot, 300 ms after the last keystroke).
import React, { useEffect, useMemo, useState } from 'react';
import { Text, TextInput, View, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, PressableRow, Spinner, Tap, useHeaderPad } from '../../components';
import { useHermesClient, useProfiles } from '../../hermes/client-context';
import { botTag, displayName, readBotMeta } from '../../hermes/bots/bot-meta';
import { pushRecent } from '../../hermes/bots/local-state';
import { canonicalIds, timeLabel } from '../../hermes/bots/roster';
import type { ProfileRow } from '../../hermes/transport/client';
import { getPrefs } from '../../storage/prefs-store';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import type { Room } from '../../hermes/vendor/gateway-contract.generated';
import { FaceCluster, useGroups } from '../groups/group-parts';
import { BotAvatar } from './BotAvatar';
import { BotIcon } from './bot-icons';
import { updateBotsLocal, useBotsLocal } from './bots-store';

interface SearchRow { session_id?: string; lineage_root?: string; id?: string | number; snippet?: string; session_started?: unknown; last_active?: unknown }
interface Hit { key: string; row: ProfileRow; snippet: string; at: number }

/** Epoch seconds from a number (seconds or ms) or a date string; 0 when unknown. */
function seconds(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? (Number(v) || Date.parse(v) / 1000) : NaN;
  return Number.isFinite(n) && n > 0 ? (n > 1e12 ? n / 1000 : n) : 0;
}

/** FTS snippet `…>>>hit<<<…` → parts; stray markers are dropped and the line is kept to one. */
function snippetParts(text: string) {
  return text.replace(/\s+/g, ' ').trim().split(/(>>>[\s\S]*?<<<)/)
    .map((t) => ({ hit: t.startsWith('>>>') && t.endsWith('<<<'), t: t.replace(/>>>|<<</g, '') }))
    .filter((p) => p.t);
}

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
  const [hits, setHits] = useState<{ q: string; items: Hit[] } | null>(null);
  const query = q.trim(), needle = query.toLowerCase();
  const now = new Date();

  const bots = useMemo(() => rows.map((row) => ({ row, meta: readBotMeta(row) }))
    .map((b) => ({ ...b, name: displayName(b.row, b.meta), tag: botTag(b.row, b.meta) })), [rows]);
  const targets = useMemo(() => bots.filter((b) => !b.meta.hidden && canonicalIds(b.row).length), [bots]);
  const found = needle ? bots.filter((b) => [b.name, b.tag, b.row.name].some((s) => s.toLowerCase().includes(needle))) : [];

  const matches = needle ? rooms.filter((r) => [r.name, ...r.members.flatMap((m) => [m.display_name, m.profile])]
    .some((name) => name?.toLowerCase().includes(needle))) : [];
  const hasResults = found.length + matches.length > 0;

  useEffect(() => {
    if (!query) return;
    let live = true;
    const timer = setTimeout(async () => {
      const settled = await Promise.allSettled(targets.map(async ({ row }) => {
        const res = await client.requestJson<{ results?: SearchRow[] }>(
          `/api/sessions/search?q=${encodeURIComponent(query)}&profile=${encodeURIComponent(row.name)}&limit=5`);
        const ids = canonicalIds(row);
        return (Array.isArray(res?.results) ? res.results : [])
          .filter((r) => [r.session_id, r.lineage_root, r.id].some((id) => id != null && ids.includes(String(id))))
          .map((r, i): Hit => ({ key: `${row.name}:${r.id ?? i}`, row, snippet: String(r.snippet ?? ''), at: seconds(r.last_active) || seconds(r.session_started) }));
      }));
      if (!live) return; // a later query took over
      const items = settled.flatMap((s) => (s.status === 'fulfilled' ? s.value : [])).sort((a, b) => b.at - a.at);
      setHits({ q: query, items });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [query, targets, client]);

  const remember = (text = query) => void updateBotsLocal((s) => pushRecent(s, text)).catch(() => {});
  const open = (profile: string) => { remember(); navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'bots', { screen: 'BotChat', params: { profile } })); };
  const msgs = hits?.q === query ? hits.items : null;
  const nameOf = (row: ProfileRow) => bots.find((b) => b.row === row)?.name ?? row.name;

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
            {hasResults ? <Section title="Bot とグループ" /> : null}
            {[
              ...found.map((b) => ({ key: `bot:${b.row.name}`, name: b.name, tag: b.tag,
                avatar: <BotAvatar row={b.row} meta={b.meta} size={60} box={48} />, onPress: () => open(b.row.name) })),
              ...matches.map((r) => ({ key: `room:${r.room_id}`, name: r.name, tag: `${r.members.length} Bot`,
                avatar: <FaceCluster members={r.members} size={48} />, onPress: () => { remember(); navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'bots', { screen: 'Group', params: { groupId: r.room_id } })); } })),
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
            {msgs?.map((m) => {
              const parts = snippetParts(m.snippet), when = timeLabel(m.at, now), name = nameOf(m.row);
              return (
                <PressableRow key={m.key} accessibilityLabel={`${name}、${when}。${parts.map((p) => p.t).join('')}`} onPress={() => open(m.row.name)}
                  style={{ height: 68, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <BotAvatar row={m.row} size={60} box={48} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                      <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{name}</Text>
                      {when ? <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 12, color: theme.fg2 }}>{when}</Text> : null}
                    </View>
                    <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
                      {parts.map((p, i) => p.hit ? <Text key={i} style={{ ...fontStyle('700'), color: theme.fg }}>{p.t}</Text> : p.t)}
                    </Text>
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
                body={`「${query}」に一致する Bot、グループ、\nメッセージはありません。`} />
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
          <TextInput value={q} onChangeText={setQ} autoFocus placeholder="Bot とメッセージを検索" accessibilityLabel="Bot とメッセージを検索"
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
