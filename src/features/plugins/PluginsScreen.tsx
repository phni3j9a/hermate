import React, { memo, useEffect, useState } from 'react';
import { FlatList, Keyboard, Text, useWindowDimensions, View } from 'react-native';
import { AppSwitch, Card, EmptyState, SegmentedControl, Spinner } from '../../components';
import { useAuthState } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { AgentListScreen, emptyStyle, ListSearch, NoMatches, useAgentListProps } from '../bots/AgentListScreen';
import { useToast } from '../bots/Toast';
import { Note, Notice } from '../connectors/parts';
import { filterPlugins, PLUGINS_UNAVAILABLE_MESSAGE, pluginSummary } from './logic';
import type { PluginFilter, PluginItem } from './types';
import { usePlugins, type UsePluginsResult } from './usePlugins';

const filters = [{ value: 'all', label: 'すべて' }, { value: 'enabled', label: '有効' }, { value: 'disabled', label: '無効' }] as const;

function sourceLabel(source: string) {
  switch (source) {
    case 'bundled': return '同梱';
    case 'user': return 'ユーザー';
    case 'entrypoint': return 'エントリーポイント';
    case 'git': return 'Git';
    case 'unknown': return '提供元不明';
    default: return source;
  }
}

const PluginRow = memo(function PluginRow({ item, pending, disabled, toggle }: {
  item: PluginItem; pending: boolean; disabled: boolean; toggle: UsePluginsResult['toggle'];
}) {
  const { theme } = useTheme();
  const meta = { ...fontStyle(), ...TABULAR_NUMS, fontSize: 12, lineHeight: 18, color: theme.fg2 };
  const source = sourceLabel(item.source);
  const tools = item.toolsCount != null ? `ツール ${item.toolsCount} 件` : '';
  const update = item.updateAvailable ? '更新あり' : '';
  return <Card style={{ marginBottom: 10, boxShadow: theme.elevSoft }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingLeft: 16, paddingRight: 12 }}>
      <View accessible accessibilityLabel={[item.name, item.description, item.version, source, tools, update].filter(Boolean).join('、')}
        style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text numberOfLines={2} style={{ flexShrink: 1, ...fontStyle('600'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{item.name}</Text>
          {pending && <Spinner size={15} />}
        </View>
        {!!item.description && <Text numberOfLines={2} style={{ ...fontStyle(), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{item.description}</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 2 }}>
          {!!item.version && <Text numberOfLines={1} style={[meta, { flexShrink: 1 }]}>{item.version}</Text>}
          <View style={{ flexShrink: 1, borderRadius: 12, backgroundColor: theme.fill2, paddingHorizontal: 8, paddingVertical: 2 }}>
            <Text numberOfLines={1} style={[meta, { ...fontStyle('500'), color: theme.fg }]}>{source}</Text>
          </View>
          {!!tools && <Text style={meta}>{tools}</Text>}
          {!!update && <Text style={[meta, { ...fontStyle('600'), color: theme.fg }]}>{update}</Text>}
        </View>
      </View>
      <AppSwitch label={`${item.name}、有効`} value={item.enabled} busy={pending} disabled={pending || disabled}
        onValueChange={enable => { Keyboard.dismiss(); void toggle(item.key, enable); }} />
    </View>
  </Card>;
});

function PluginList({ result }: { result: UsePluginsResult }) {
  const { theme } = useTheme();
  const { fontScale } = useWindowDimensions();
  const connected = useAuthState().state === 'connected';
  const { items, refreshing, pendingKeys, toggle, toggleError, clearToggleError, restartPending } = result;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<PluginFilter>('all');
  const { show, node } = useToast();
  useEffect(() => {
    if (!toggleError) return;
    const name = items.find(item => item.key === toggleError.key)?.name ?? toggleError.key;
    show(`${name}：${toggleError.message}`);
    clearToggleError();
  }, [toggleError, items, show, clearToggleError]);

  const { total, enabled } = pluginSummary(items);
  // Keep a busy switch under the finger until the server confirms its new state.
  const shown = pendingKeys.size && filter !== 'all'
    ? filterPlugins(items, query).filter(item => pendingKeys.has(item.key) || item.enabled === (filter === 'enabled'))
    : filterPlugins(items, query, filter);
  const count = { ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const listProps = useAgentListProps(result, !!total && <View style={{ gap: 12, marginBottom: 10 }}>
    <ListSearch placeholder="プラグインを検索" value={query} onChangeText={setQuery} />
    <SegmentedControl label="プラグインの状態" options={filters} value={filter} stretch compact
      pillHeight={Math.max(30, Math.ceil(18 * fontScale) + 8)} onChange={value => { Keyboard.dismiss(); setFilter(value); }} />
    <View style={{ paddingHorizontal: 4, flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' }}>
      <Text style={count}>{`インストール済み ${total}`}</Text>
      <Text style={count}>{`有効 ${enabled}`}</Text>
    </View>
  </View>, pendingKeys.size === 0);

  return <>
    {restartPending && <View accessibilityLiveRegion="polite" style={{ width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: 16, paddingBottom: 10 }}>
      <Notice tone="info" text="変更の一部は Hermes の再起動後に反映されます" />
    </View>}
    <FlatList {...listProps} data={shown} keyExtractor={item => item.key}
      renderItem={({ item }) => <PluginRow item={item} pending={pendingKeys.has(item.key)} disabled={!connected || refreshing} toggle={toggle} />}
      ListEmptyComponent={total ? <NoMatches reset={() => { setQuery(''); setFilter('all'); }} />
        : <EmptyState icon="puzzle" title="プラグインはありません" style={emptyStyle}
          body="この Agent にインストールしたプラグインがここに表示されます。" />}
      ListFooterComponent={total ? <Note>変更はこの Agent のプロフィール設定に保存されます。</Note> : undefined} />
    {node}
  </>;
}

export function PluginsScreen({ route, navigation }: RootScreenProps<'Plugins'>) {
  const result = usePlugins(route.params.profile);
  return <AgentListScreen title="プラグイン" onBack={() => navigation.goBack()} result={result} unavailableMessage={PLUGINS_UNAVAILABLE_MESSAGE}>
    <PluginList result={result} />
  </AgentListScreen>;
}
