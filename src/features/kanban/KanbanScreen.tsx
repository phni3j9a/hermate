import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, FlatList, Keyboard, RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, EmptyState, HeaderBack, HeaderCircleButton, ScreenHeader, TAB_ROW, Tap, TextButton, useDockFoot,
  useDockPad, useHeaderPad, useKeyboardHeight,
} from '../../components';
import { BACK_TO_HUB } from '../../navigation/hub-mode';
import type { HubStackScreenProps, MainTabScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Notice, SearchField } from '../connectors/parts';
import { SearchDockFrame } from '../connectors/SearchDock';
import { KanbanBoardPicker } from './KanbanBoardPicker';
import { KanbanLoadState } from './KanbanParts';
import { KanbanTaskCard, statusName } from './KanbanTaskCard';
import { KanbanTaskEditor } from './KanbanTaskEditor';
import { KanbanTaskSheet } from './KanbanTaskSheet';
import { filterTasks } from './logic';
import type { KanbanColumn, KanbanTask } from './types';
import { useKanban } from './useKanban';

type Props = MainTabScreenProps<'KanbanTab'> | HubStackScreenProps<'HubKanban'>;
const centered = { width: '100%', maxWidth: 760, alignSelf: 'center' } as const;

export function KanbanScreen({ route, navigation }: Props) {
  const { theme } = useTheme();
  const { fontScale } = useWindowDimensions();
  const top = useHeaderPad(), foot = useDockFoot(), keyboard = useKeyboardHeight();
  const height = Math.max(50, Math.ceil(24 * fontScale));
  const bottom = useDockPad('dock') + Math.max(0, keyboard - TAB_ROW - foot) + height - 50;
  const tabs = useDockPad('dockt');
  const board = useKanban();
  const { boards, columns, selectedBoard, connected, unavailable, error, loading, refreshing, refresh } = board;
  const selected = boards.find(b => b.slug === selectedBoard);
  const ready = connected && !unavailable && !loading && !!selected && (!error || !!columns.length);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [detail, setDetail] = useState<{ id: string; open: boolean }>();
  const list = useRef<FlatList<KanbanTask>>(null);
  // The hook loads on mount and reconnect. Revisit an already mounted tab without duplicating that request.
  const lastFocus = useRef<typeof refresh>(null);
  useFocusEffect(useCallback(() => {
    if (lastFocus.current === refresh) void refresh();
    lastFocus.current = refresh;
  }, [refresh]));
  useEffect(() => {
    setQuery(''); setStatus(null); setCreating(false); setDetail(undefined);
  }, [selectedBoard]);
  useFocusEffect(useCallback(() => {
    if (!query && !status) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (query) setQuery(''); else setStatus(null);
      return true;
    });
    return () => back.remove();
  }, [query, status]));

  const matching = useMemo(() => columns.map(c => ({ ...c, tasks: filterTasks(c.tasks, query) })), [columns, query]);
  const active = matching.find(c => c.name === status);
  const tasks = active?.tasks ?? matching.flatMap(c => c.tasks);
  const empty = !columns.some(c => c.tasks.length);
  const names = [...new Set([...board.profiles, ...board.assignees].map(item => item.name))];
  useEffect(() => { list.current?.scrollToOffset({ offset: 0, animated: false }); }, [selectedBoard, status, query]);
  const create = () => { Keyboard.dismiss(); setCreating(true); };
  const update = () => { if (connected && !loading && !refreshing) void refresh(); };
  const reset = () => { Keyboard.dismiss(); setQuery(''); setStatus(null); };

  return (
    <View style={{ flex: 1, paddingTop: top, backgroundColor: theme.bg }}>
      {ready && !empty && <StatusFilters columns={matching} selected={active?.name ?? null} onSelect={setStatus} />}
      <FlatList ref={list} data={ready ? tasks : []} keyExtractor={item => item.id} showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled"
        contentContainerStyle={[centered, { flexGrow: 1, paddingTop: 6, paddingBottom: ready ? bottom : tabs }]}
        refreshControl={<RefreshControl refreshing={refreshing} enabled={connected && !loading} onRefresh={update}
          colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />}
        ListHeaderComponent={ready && error ? <Notice tone="error" text={`${error}。前回の内容を表示しています。`}
          action="再試行" onAction={update} style={{ marginHorizontal: 16, marginBottom: 10 }} /> : undefined}
        ListEmptyComponent={!ready ? <KanbanLoadState {...board} /> : empty ? (
          <EmptyState icon="clipboard-list" title="まだタスクはありません" body="最初のタスクを追加して、Agent に作業を依頼しましょう。"
            style={{ flex: 0, flexGrow: 1, paddingHorizontal: 28, paddingVertical: 16 }}>
            <Tap accessibilityLabel="最初のタスクを追加" onPress={create}
              style={{ minHeight: 52, paddingVertical: 10, paddingHorizontal: 20, marginTop: 14, borderRadius: 26,
                backgroundColor: theme.inv, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <AppIcon name="plus" size={20} color={theme.invfg} />
              <Text style={{ flexShrink: 1, textAlign: 'center', ...fontStyle('600'), fontSize: 16, lineHeight: 24, color: theme.invfg }}>最初のタスクを追加</Text>
            </Tap>
          </EmptyState>
        ) : (
          <EmptyState icon={query.trim() ? 'search' : 'list-filter'} title={query.trim() ? '一致するタスクはありません' : 'この状態のタスクはありません'}
            style={{ flex: 0, flexGrow: 1, paddingVertical: 16, paddingHorizontal: 24 }}>
            <TextButton label="すべて表示" onPress={reset} style={{ height: 'auto', minHeight: 48 }} />
          </EmptyState>
        )}
        renderItem={({ item }) => <KanbanTaskCard task={item} onPress={() => {
          Keyboard.dismiss(); setDetail({ id: item.id, open: true });
        }} />} />
      {ready ? <SearchDockFrame>
        <View style={[centered, { flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
          <SearchField value={query} onChangeText={setQuery} placeholder="タスクを検索" height={height} style={{ flex: 1 }} />
          <Tap accessibilityLabel="タスクを追加" onPress={create} haptic="light" style={{ width: 50, height: 50, borderRadius: 25,
            backgroundColor: theme.inv, boxShadow: theme.elev, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name="plus" size={24} strokeWidth={2.2} color={theme.invfg} />
          </Tap>
        </View>
      </SearchDockFrame> : <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: tabs,
        backgroundImage: `linear-gradient(${theme.bg0}, ${theme.bg} 18px)` }} />}
      <ScreenHeader left={route.name === 'HubKanban' ? <HeaderBack label="Hub に戻る" onPress={() => navigation.dispatch(BACK_TO_HUB)} /> : null}
        title={selected ? undefined : 'Kanban'}
        center={selected && <KanbanBoardPicker boards={boards} selected={selected} onSelect={slug => void board.selectBoard(slug)} />}
        right={<HeaderCircleButton icon="refresh-cw" label="ボードを更新" accessibilityState={{ disabled: !connected || loading || refreshing,
          busy: loading || refreshing }} onPress={update} />} />
      {selected && <KanbanTaskEditor visible={creating} names={names} createTask={board.createTask} onClose={() => setCreating(false)}
        onCreated={() => { reset(); list.current?.scrollToOffset({ offset: 0, animated: false }); }} />}
      {selected && detail && <KanbanTaskSheet key={detail.id} slug={selected.slug} id={detail.id} names={names} visible={detail.open}
        onClose={() => setDetail({ ...detail, open: false })} />}
    </View>
  );
}

function StatusFilters({ columns, selected, onSelect }: {
  columns: KanbanColumn[]; selected: string | null; onSelect: (status: string | null) => void;
}) {
  const { theme } = useTheme();
  const strip = useRef<React.ComponentRef<typeof ScrollView>>(null);
  useEffect(() => { if (selected === null) strip.current?.scrollTo({ x: 0, animated: false }); }, [selected]);
  const pill = (value: string | null, count: number) => {
    const checked = value === selected, label = value ? statusName(value) : 'すべて';
    return <Tap key={value ? `status:${value}` : 'all'} accessibilityLabel={`${label}、${count} 件`}
      accessibilityRole="radio" accessibilityState={{ checked }} haptic={checked ? undefined : 'selection'} onPress={() => onSelect(value)}
      style={{ minHeight: 44, minWidth: 44, justifyContent: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 7,
        backgroundColor: checked ? theme.inv : theme.fill }}>
        <Text style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: checked ? theme.invfg : theme.fg }}>{label}</Text>
        <Text style={{ ...fontStyle('500'), ...TABULAR_NUMS, fontSize: 13, color: checked ? theme.invfg2 : theme.fg2 }}>{count}</Text>
      </View>
    </Tap>;
  };
  return <View style={centered} accessibilityRole="radiogroup" accessibilityLabel="ステータス">
    <ScrollView ref={strip} horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
      {pill(null, columns.reduce((count, column) => count + column.tasks.length, 0))}
      {columns.map(column => pill(column.name, column.tasks.length))}
    </ScrollView>
  </View>;
}
