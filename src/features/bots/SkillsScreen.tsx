// D-Skills: turn a Bot's skills, toolsets and MCP servers on and off. Each switch shows its new state at once; the writes
// go out one at a time as whole lists (profiles.configure) and a refused one puts its switch back.
import React, { useCallback, useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card, EmptyState, HeaderBack, PrimaryButton, ScreenHeader, SegmentedControl, Separator, Spinner, useHeaderPad } from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import type { ProfilesDescribeResult } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { currentAccount } from '../../storage/account-data';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { BotAvatar } from './BotAvatar';
import { BotIcon } from './bot-icons';
import { CardRow, QuietAction } from './bot-parts';
import { guardMessage, useBotActions } from './bot-actions';
import { loadSkillRows } from './skills-logic';
import { useToast } from './Toast';
import { useBot } from './use-bot';

const TABS = [{ value: 'skills', label: 'スキル' }, { value: 'tools', label: 'ツール' }, { value: 'mcp', label: 'MCP' }] as const;
type Tab = (typeof TABS)[number]['value'];
const HINT: Record<Tab, string> = { skills: 'スキルを絞り込み', tools: 'ツールを絞り込み', mcp: 'サーバーを絞り込み' };
interface Item { name: string; label: string; note?: string; on: boolean; openName?: string; expectedPath?: string; blocked?: string }
type Lists = Record<Tab, Item[]>;

function listsOf(res: ProfilesDescribeResult): Lists {
  return {
    skills: (res.skills ?? []).map((s) => ({ name: s.name, label: s.name, on: s.enabled !== false })),
    tools: (res.toolsets ?? []).map((t) => ({ name: t.name, label: t.label || t.name, note: t.description || undefined, on: t.enabled !== false })),
    mcp: (res.mcp_servers ?? []).map((m) => ({ name: m.name, label: m.name, note: m.transport ? (m.transport === 'stdio' ? 'stdio' : 'HTTP') : undefined, on: m.enabled !== false })),
  };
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
  const top = useHeaderPad(58);
  const client = useHermesClient();
  const bot = useBot(profile);
  const { configure } = useBotActions();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('skills');
  const authorize = useStepUp(client, profile, tab);
  const [q, setQ] = useState('');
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
    setFailed(false);
    load().catch(() => setFailed(true));
  };
  const all = lists?.[tab] ?? [];
  const needle = q.trim().toLowerCase();
  const shown = needle ? all.filter((i) => [i.label, i.name, i.note ?? ''].join(' ').toLowerCase().includes(needle)) : all;
  const onCount = all.filter((i) => i.on).length;
  const quiet = { ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: top, paddingBottom: 28 + insets.bottom }}>
        <SegmentedControl label="機能の種類" options={TABS} value={tab} onChange={(t) => { setTab(t); setQ(''); }} stretch />

        <View style={{ marginTop: 12, height: 44, paddingHorizontal: 14, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev,
          flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <BotIcon name="search" size={18} strokeWidth={2.2} color={theme.fg2} />
          <TextInput value={q} onChangeText={setQ} placeholder={HINT[tab]} accessibilityLabel={HINT[tab]} returnKeyType="search"
            placeholderTextColor={theme.fg2} cursorColor={theme.fg} selectionColor={theme.badge}
            style={{ flex: 1, height: 44, padding: 0, ...fontStyle(), fontSize: 15, color: theme.fg }} />
        </View>

        {failed ? (
          <EmptyState icon="circle-alert" title="読み込めませんでした" style={{ paddingBottom: 40 }}>
            <PrimaryButton label="再試行" icon="refresh-cw" onPress={retry} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
          </EmptyState>
        ) : !lists ? (
          <View accessible accessibilityLabel="読み込んでいます" style={{ flex: 1, paddingBottom: 40, alignItems: 'center', justifyContent: 'center' }}><Spinner size={24} /></View>
        ) : (
          <>
            <View style={{ marginTop: 12, paddingHorizontal: 4, flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
              <Text style={[quiet, { ...TABULAR_NUMS, ...fontStyle('600') }]}>{`${onCount} / ${all.length} 有効`}</Text>
              <Text style={[quiet, { flexShrink: 1, textAlign: 'right' }]}>変更はすぐに反映されます</Text>
            </View>
            {shown.length ? (
              <Card style={{ marginTop: 6 }}>
                {shown.map((i, n) => (
                  <React.Fragment key={i.name}>
                    {n ? <Separator /> : null}
                    <CardRow strong label={i.label} note={i.note}
                      onPress={tab === 'skills' ? () => {
                        if (i.blocked) navigation.navigate('BotSkill', { profile, name: i.name, error: i.blocked });
                        else navigation.navigate('BotSkill', {
                          profile, name: i.openName ?? i.name,
                          ...(i.expectedPath ? { expectedPath: i.expectedPath } : {}),
                        });
                      } : undefined}
                      accessibilityLabel={tab === 'skills' ? `${i.label}${i.note ? `、${i.note}` : ''} の SKILL.md` : undefined}
                      hint={tab === 'skills' ? 'SKILL.md を開いて閲覧・編集します' : undefined}
                      toggle={{ value: i.on, onChange: (on) => flip(tab, i.name, on) }} />
                  </React.Fragment>
                ))}
              </Card>
            ) : (
              <Text style={{ marginTop: 40, ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>
                {needle ? `「${q.trim()}」に一致するものはありません。` : 'まだありません。'}
              </Text>
            )}
            {tab === 'mcp' ? <View style={{ marginTop: 8 }}><QuietAction icon="plus" label="MCP サーバーを追加" onPress={() => navigation.navigate('McpAdd', { profile })} /></View> : null}
            {tab === 'tools' ? <Text style={[quiet, { marginTop: 10, paddingHorizontal: 4 }]}>すべてオフにすると、既定のツールに戻ります。</Text> : null}
          </>
        )}
      </ScrollView>

      <ScreenHeader
        left={<HeaderBack label={`${bot.name}の詳細に戻る`} onPress={() => navigation.goBack()} />}
        center={
          <View accessible accessibilityRole="header" accessibilityLabel={`${bot.name}の機能`} pointerEvents="none"
            style={{ flex: 1, height: 44, marginHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <BotAvatar row={bot.row} meta={bot.meta} size={34} box={26} />
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 17, ...fontStyle('600'), lineHeight: 24, color: theme.fg }}>{`${bot.name}の機能`}</Text>
          </View>
        }
      />
      {toast.node}
    </KeyboardAvoidingView>
  );
}
