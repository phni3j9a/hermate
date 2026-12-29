// Skills & tools (#235): one Agent's skills, toolsets and MCP servers from design/mock/js/agent.js. The page sits on
// the Agent's pale colour above a rounded paper sheet: a segmented tab control (スキル N / ツール / MCP), name search,
// すべて / オン / オフ pills and paper rows. Skill rows open SKILL.md and keep a separate switch; MCP rows lead to the
// existing detail screen and keep the add action. Switches still show their new state at once; whole-list writes go
// out one at a time (profiles.configure) and a refused one puts its switch back.
import React, { useCallback, useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, HeaderBack, PrimaryButton, SegmentedControl, Spinner } from '../../components';
import { faceColors, faceOf } from '../../components/face-colors';
import { useHermesClient } from '../../hermes/client-context';
import { fetchMemoryGraph } from '../../hermes/bots/memory-api';
import type { ProfilesDescribeResult } from '../../hermes/vendor/gateway-contract.generated';
import type { MemoryGraph } from '../memory/memory-logic';
import type { RootScreenProps } from '../../navigation/types';
import { currentAccount } from '../../storage/account-data';
import { fontStyle, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { BotIcon } from './bot-icons';
import { CardRow, QuietAction } from './bot-parts';
import { guardMessage, useBotActions } from './bot-actions';
import {
  filterSkillItems, loadSkillRows, mcpTransportNote, SKILL_LIST_FILTERS, toolsetNote, type SkillListFilter,
} from './skills-logic';
import { useToast } from './Toast';
import { useBot } from './use-bot';

const TABS = [
  { value: 'skills', label: 'スキル' },
  { value: 'tools', label: 'ツール' },
  { value: 'mcp', label: 'MCP' },
] as const;
type Tab = (typeof TABS)[number]['value'];

export interface Item {
  name: string; label: string; note?: string; on: boolean; openName?: string; path?: string; expectedPath?: string; blocked?: string;
  /** Real values from `/api/learning/graph` when that read succeeds: no invented counts or states. */
  useCount?: number; archived?: boolean;
}
type Lists = Record<Tab, Item[]>;

function listsOf(res: ProfilesDescribeResult): Lists {
  return {
    skills: (res.skills ?? []).map((s) => ({ name: s.name, label: s.name, on: s.enabled !== false })),
    tools: (res.toolsets ?? []).map((t) => ({
      name: t.name, label: t.label || t.name, note: toolsetNote(t), on: t.enabled !== false,
    })),
    mcp: (res.mcp_servers ?? []).map((m) => ({
      name: m.name, label: m.name, note: mcpTransportNote(m.transport), on: m.enabled !== false,
    })),
  };
}

/** Merge what `/api/learning/graph` knows about skills into the describe rows. Duplicate names stay untouched
 *  (the graph id is a declared name, not a directory path); archived nodes missing from describe add restore rows. */
export function addSkillStats(rows: Item[], graph: MemoryGraph): Item[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.name, (counts.get(row.name) ?? 0) + 1);
  const nodes = graph.nodes.filter((node) => node.kind === 'skill');
  const matched = new Set<string>();
  const out = rows.map((row) => {
    if ((counts.get(row.name) ?? 0) !== 1) return row;
    const hits = nodes.filter((node) => node.id === row.name);
    if (hits.length !== 1) return row;
    const node = hits[0]!;
    matched.add(node.id);
    const useCount = Number.isFinite(node.useCount) ? Math.max(0, Math.trunc(node.useCount)) : 0;
    const usage = `${useCount}回使用`;
    return {
      ...row,
      note: row.note ? `${row.note}・${usage}` : usage,
      useCount,
      archived: node.state === 'archived',
    };
  });
  for (const node of nodes) {
    if (node.state !== 'archived' || matched.has(node.id) || counts.has(node.id)) continue;
    out.push({
      name: node.id, label: (node.label || '').trim() || node.id, on: true, openName: node.id, archived: true,
      useCount: Number.isFinite(node.useCount) ? Math.max(0, Math.trunc(node.useCount)) : 0,
    });
  }
  return out;
}

/** The whole list a tab writes back (profiles.configure replaces it). */
function paramsOf(tab: Tab, items: Item[]): Record<string, string[]> {
  const names = (on: boolean) => items.filter((i) => i.on === on).map((i) => i.name);
  return tab === 'skills' ? { disabled_skills: names(false) } : tab === 'tools' ? { enabled_toolsets: names(true) } : { enabled_mcp_servers: names(true) };
}

export function SkillsScreen({ navigation, route }: RootScreenProps<'Skills'>) {
  const { profile } = route.params;
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const client = useHermesClient();
  const bot = useBot(profile);
  const { configure } = useBotActions();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('skills');
  const authorize = useStepUp(client, profile, tab);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<SkillListFilter>('all');
  const [lists, setListsState] = useState<Lists | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef<Lists | null>(null); // what the switches show
  const confirmed = useRef<Lists | null>(null); // what the server last accepted
  const flips = useRef<Record<string, number>>({});
  const queue = useRef<Promise<void>>(Promise.resolve());
  const target = useRef(0);
  const reading = useRef(false); // a refocus read is on its way: a flip now would write a list without what was just added

  const load = useCallback(async (active: () => boolean = () => true, tools?: Item[]) => {
    const described = await client.readRpc<ProfilesDescribeResult>('profiles.describe', { name: profile });
    if (!active()) return;
    const next = listsOf(described);
    next.skills = await loadSkillRows(client, profile, described.skills ?? []);
    if (!active()) return;
    if (!tools) {
      // An empty catalog can still have archived skills. Old gateways may lack the graph entirely.
      const graph = await fetchMemoryGraph(client, profile).catch(() => null);
      if (!active()) return;
      if (graph) next.skills = addSkillStats(next.skills, graph);
    }
    if (tools && confirmed.current && latest.current) {
      confirmed.current = { ...confirmed.current, tools: next.tools };
      if (latest.current.tools !== tools) return; // another tools flip is queued
      latest.current = { ...latest.current, tools: next.tools };
    } else latest.current = confirmed.current = next;
    setListsState(latest.current);
  }, [client, profile]);
  useFocusEffect(useCallback(() => {
    let live = true;
    setFailed(false);
    reading.current = true;
    // Include a newly added MCP server (McpAdd) before the next whole-list write.
    queue.current.then(() => live ? load(() => live) : undefined).catch(() => { if (live) setFailed(true); })
      .finally(() => { if (live) reading.current = false; });
    return () => { live = false; reading.current = false; target.current++; };
  }, [load]));

  const flip = (t: Tab, name: string, on: boolean) => {
    if (reading.current) return;
    const changed = (items: Item[], v: boolean) => items.map(i => i.name === name ? { ...i, on: v } : i);
    const apply = (v: boolean) => {
      const cur = latest.current;
      if (!cur) return;
      latest.current = { ...cur, [t]: changed(cur[t], v) };
      setListsState(latest.current);
    };
    const id = `${t}:${name}`, mine = (flips.current[id] ?? 0) + 1;
    flips.current[id] = mine;
    const { epoch } = currentAccount(), screen = target.current;
    const valid = () => epoch === currentAccount().epoch && (t !== 'mcp' || screen === target.current);
    const rollback = () => {
      if (flips.current[id] === mine) apply(confirmed.current?.[t].find((i) => i.name === name)?.on ?? !on);
    };
    apply(on);
    queue.current = queue.current.then(async () => {
      if (!valid() || !confirmed.current || !latest.current) return;
      try {
        if (t === 'mcp' && !await authorize('MCP サーバーの有効・無効を変更する', () => valid() && flips.current[id] === mine)) return rollback();
        // Don't send another queued flip before its own authorization.
        const items = t === 'mcp' ? changed(confirmed.current[t], on) : latest.current[t];
        const params = paramsOf(t, items);
        await configure(profile, params);
        if (confirmed.current) confirmed.current = { ...confirmed.current, [t]: items };
        // an empty toolset list brings the server's default set back: show what it applied
        if (t === 'tools' && !params.enabled_toolsets.length) await load(valid, items).catch(() => {});
      } catch (e) {
        // back to what the server has, unless a later flip of this switch is on its way
        rollback();
        toast.show(guardMessage(e));
      }
    });
  };

  const retry = () => {
    setListsState(null);
    setFailed(false);
    load().catch(() => setFailed(true));
  };

  const skillRows = lists?.skills ?? [];
  const archivedSkills = filterSkillItems(skillRows.filter((i) => i.archived), q, 'all');
  const showArchived = tab === 'skills' && filter !== 'on' && archivedSkills.length > 0;
  const all = tab === 'skills' ? skillRows.filter((i) => !i.archived) : (lists?.[tab] ?? []);
  const shown = filterSkillItems(all, q, filter);
  const needle = q.trim();
  const agentTint = faceColors(faceOf(bot.face), theme, bot.meta?.color).head;
  const skillCount = skillRows.filter((i) => !i.archived).length;
  const tabOptions = TABS.map((t) => ({ value: t.value, label: t.value === 'skills' && lists ? `スキル ${skillCount}` : t.label }));
  const openItem = (item: Item) => {
    if (tab === 'skills') {
      if (item.blocked) navigation.navigate('BotSkill', { profile, name: item.name, error: item.blocked });
      else navigation.navigate('BotSkill', {
        profile, name: item.openName ?? item.name,
        ...(item.path ? { path: item.path } : {}),
        ...(item.expectedPath ? { expectedPath: item.expectedPath } : {}),
      });
    } else if (tab === 'mcp') {
      navigation.navigate('McpDetail', { profile, name: item.name });
    }
  };

  let emptyTitle = '見つかりませんでした';
  let emptyBody = '';
  if (!all.length) {
    if (tab === 'skills') {
      emptyTitle = 'スキルはまだありません';
      emptyBody = '同じ作業を繰り返すと、手順がスキルとして保存されます。';
    } else if (tab === 'tools') {
      emptyTitle = 'ツールはまだありません';
    } else {
      emptyTitle = 'MCP サーバーはまだありません';
      emptyBody = '「MCP サーバーを追加」から追加できます。';
    }
  } else if (needle) {
    emptyBody = `「${needle}」に一致する項目はありません。`;
  } else if (filter === 'on') {
    emptyBody = 'オンの項目はありません。';
  } else if (filter === 'off') {
    emptyBody = 'オフの項目はありません。';
  }

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <View pointerEvents="none" style={{
        position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
        backgroundColor: agentTint, opacity: theme.dark ? 0.16 : 0.3,
      }} />
      <View style={{ paddingTop: (insets.top ?? 0) + 6, paddingHorizontal: 12 }}>
        <HeaderBack label={`${bot.name}の詳細に戻る`} onPress={() => navigation.goBack()} />
      </View>
      <View style={{ paddingHorizontal: 22, paddingTop: 6, paddingBottom: 20 }}>
        <Text accessibilityRole="header" numberOfLines={2}
          style={{ ...fontStyle('700'), fontSize: 29, lineHeight: 37, letterSpacing: -0.6, color: theme.fg }}>
          スキルとツール
        </Text>
        <Text numberOfLines={1}
          style={{ marginTop: 5, ...fontStyle('700'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>
          {`${bot.name}のスキルとツール`}
        </Text>
      </View>

      <View style={{
        flex: 1, overflow: 'hidden', borderTopLeftRadius: 34, borderTopRightRadius: 34, backgroundColor: theme.surface,
      }}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{
            flexGrow: 1, paddingHorizontal: 20, paddingTop: 22, paddingBottom: 26 + (insets.bottom ?? 0),
          }}
        >
          {failed ? (
            <EmptyState icon="circle-alert" title="読み込めませんでした" body={'接続を確認して、\nもう一度お試しください。'} style={{ paddingBottom: 40 }}>
              <PrimaryButton label="再試行" icon="refresh-cw" onPress={retry} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
            </EmptyState>
          ) : !lists ? (
            <View accessible accessibilityLabel="読み込んでいます" accessibilityState={{ busy: true }}
              style={{ flex: 1, minHeight: 260, alignItems: 'center', justifyContent: 'center', gap: 12, paddingBottom: 40 }}>
              <Spinner size={24} />
              <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>読み込んでいます</Text>
            </View>
          ) : (
            <>
              <SegmentedControl label="機能の種類" options={tabOptions} value={tab}
                onChange={(t) => { setTab(t); setQ(''); }} track="seg" stretch />

              <View style={{
                marginTop: 10, height: 48, paddingHorizontal: 14, borderRadius: 24,
                backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 8,
              }}>
                <BotIcon name="search" size={18} strokeWidth={2.2} color={theme.fg2} />
                <TextInput value={q} onChangeText={setQ} placeholder="名前で検索" accessibilityLabel="名前で検索" returnKeyType="search"
                  autoCapitalize="none" autoCorrect={false} placeholderTextColor={theme.fg2} cursorColor={theme.fg} selectionColor={theme.badge}
                  style={{ flex: 1, height: 46, padding: 0, ...fontStyle('400'), fontSize: 15, color: theme.fg }} />
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
                style={{ flexGrow: 0, marginTop: 2, marginHorizontal: -20 }}
                contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 6, gap: 8, alignItems: 'center' }}>
                {SKILL_LIST_FILTERS.map((f) => (
                  <Text key={f.value} accessibilityRole="radio" accessibilityState={{ checked: filter === f.value }}
                    accessibilityLabel={f.label} onPress={() => setFilter(f.value)}
                    style={{ overflow: 'hidden', borderRadius: 22, paddingHorizontal: 16, paddingVertical: 13,
                      ...fontStyle('700'), fontSize: 14, lineHeight: 18, color: filter === f.value ? theme.invfg : theme.fg,
                      backgroundColor: filter === f.value ? theme.inv : theme.fill }}>
                    {f.label}
                  </Text>
                ))}
              </ScrollView>

              {shown.length ? (
                <View style={{ marginTop: 6 }}>
                  {shown.map((i, n) => {
                    const openable = tab !== 'tools';
                    const label = tab === 'skills'
                      ? `${i.label}${i.note ? `、${i.note}` : ''} の SKILL.md`
                      : `${i.label}${i.note ? `、${i.note}` : ''}`;
                    return (
                      <CardRow key={`${tab}:${i.name}:${n}`} paper first={n === 0}
                        label={i.label} note={i.note}
                        onPress={openable ? () => openItem(i) : undefined}
                        accessibilityLabel={openable ? label : undefined}
                        hint={tab === 'skills' ? 'SKILL.md を開いて閲覧・編集します'
                          : tab === 'mcp' ? 'MCP サーバーの詳細を開きます' : undefined}
                        toggle={{ value: i.on, onChange: (on) => flip(tab, i.name, on) }} />
                    );
                  })}
                </View>
              ) : showArchived ? null : (
                <EmptyState icon={all.length ? 'search' : 'info'} title={emptyTitle} body={emptyBody || undefined}
                  style={{ paddingVertical: 36 }} />
              )}

              {showArchived ? (
                <View style={{ marginTop: 24, borderTopWidth: 1, borderTopColor: theme.line, paddingTop: 18 }}>
                  <Text accessibilityRole="header"
                    style={{ ...fontStyle('700'), fontSize: 18, lineHeight: 26, color: theme.fg }}>
                    アーカイブしたスキル
                  </Text>
                  <View style={{ marginTop: 4 }}>
                    {archivedSkills.map((i, n) => (
                      <View key={`archived:${i.name}:${n}`} accessible
                        accessibilityLabel={`${i.label}、アーカイブ済み、hermes curator restore ${i.name}`}
                        style={{ minHeight: 58, paddingVertical: 9, justifyContent: 'center', gap: 2,
                          ...(n === 0 ? null : { borderTopWidth: 1, borderTopColor: theme.line }) }}>
                        <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{i.label}</Text>
                        <Text selectable style={{ ...fontStyle('400', true), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
                          {`アーカイブ済み・hermes curator restore ${i.name}`}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {tab === 'tools' ? (
                <Text style={{ marginTop: 10, paddingHorizontal: 2, ...fontStyle('400'), fontSize: 12.5, lineHeight: 19, color: theme.fg2 }}>
                  すべてオフにすると、既定のツールに戻ります。
                </Text>
              ) : null}

              {tab === 'mcp' ? (
                <View style={{ marginTop: 10 }}>
                  <QuietAction icon="plus" label="MCP サーバーを追加" onPress={() => navigation.navigate('McpAdd', { profile })} />
                </View>
              ) : null}
            </>
          )}

          {!failed && !!lists ? <View style={{ flexGrow: 1 }} /> : null}
          <Text style={{ marginTop: 16, paddingHorizontal: 2, ...fontStyle('400'), fontSize: 13.5, lineHeight: 21, color: theme.fg2 }}>
            変更は、次の会話から反映されます。
          </Text>
        </ScrollView>
      </View>
      {toast.node}
    </KeyboardAvoidingView>
  );
}
