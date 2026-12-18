import React, { useState } from 'react';
import { Keyboard, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, BottomSheet, EmptyState, FieldNote, PressableRow, SegmentedControl, Spinner, TextButton, useKeyboardHeight,
} from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { PRIORITY_OPTIONS, priorityLabel } from './logic';

export function KanbanLoadState({ connected, loading, unavailable, notFound, error, refresh }: {
  connected: boolean; loading: boolean; unavailable: boolean; notFound?: boolean; error: string | null; refresh: () => Promise<void>;
}) {
  const style = { flex: 0, flexGrow: 1, minHeight: 180, paddingVertical: 24, paddingHorizontal: 24 };
  if (!connected) return <EmptyState icon="cloud-off" title="サーバーにつながっていません" body="接続すると自動で読み込みます。" style={style} />;
  if (loading) return <View accessible accessibilityState={{ busy: true }} accessibilityLabel="読み込んでいます"
    style={{ flex: 1, minHeight: 180, alignItems: 'center', justifyContent: 'center' }}><Spinner size={24} /></View>;
  const retry = <TextButton label="再試行" icon="refresh-cw" onPress={() => void refresh()} style={{ height: 'auto', minHeight: 48 }} />;
  if (unavailable) return <EmptyState icon="puzzle" title="Kanban を利用できません" style={style}
    body="接続先の Hermes で Kanban プラグインが無効か、未対応の可能性があります。無効な場合はサーバーで hermes plugins enable kanban を実行し、ダッシュボードを再起動してください。">
    {retry}
  </EmptyState>;
  if (notFound) return <EmptyState icon="search" title="タスクが見つかりません" body="すでに削除された可能性があります。" style={style}>{retry}</EmptyState>;
  return <EmptyState icon={error ? 'circle-alert' : 'clipboard-list'} title={error ? '読み込めませんでした' : 'ボードがありません'}
    body={error || 'Hermes でボードを作成してください。'} style={style}>{retry}</EmptyState>;
}

export function KeyboardSpace() {
  const bottom = useSafeAreaInsets().bottom;
  const keyboard = useKeyboardHeight();
  return keyboard ? <View style={{ height: Math.max(0, keyboard - bottom) }} /> : null;
}

export function ActionError({ message }: { message: string }) {
  const { theme } = useTheme();
  return <FieldNote alert icon={<AppIcon name="circle-alert" color={theme.red} size={16} />}>{message}</FieldNote>;
}

export function PropertyRow({ label, value, children, onPress, expanded, disabled }: {
  label: string; value: string; children?: React.ReactNode; onPress: () => void; expanded: boolean; disabled?: boolean;
}) {
  const { theme } = useTheme();
  return <PressableRow accessibilityLabel={`${label}: ${value}`} accessibilityState={{ disabled, expanded }} disabled={disabled}
    onPress={onPress} style={{ minHeight: 52, paddingVertical: 8, paddingHorizontal: 4, gap: 8, borderRadius: 12,
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
    <Text style={{ ...fontStyle('500'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{label}</Text>
    <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {children ?? <Text style={{ flexShrink: 1, ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{value}</Text>}
      {!disabled && <AppIcon name="chevron-right" size={16} color={theme.fg2} />}
    </View>
  </PressableRow>;
}

export function Options({ label, options, selected, onSelect, disabled }: {
  label: string; options: { value: string; label: string }[]; selected: string; onSelect: (value: string) => void; disabled?: boolean;
}) {
  const { theme } = useTheme();
  return <View accessibilityRole="radiogroup" accessibilityLabel={label}>
    {options.map(option => {
      const checked = option.value === selected;
      return <PressableRow key={option.value} accessibilityRole="radio" accessibilityState={{ checked, disabled }}
        accessibilityLabel={option.label} haptic={checked ? undefined : 'selection'} disabled={disabled} onPress={() => onSelect(option.value)}
        style={{ minHeight: 48, padding: 10, gap: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ flex: 1, ...fontStyle(checked ? '600' : '400'), fontSize: 16, lineHeight: 24, color: theme.fg }}>{option.label}</Text>
        {checked && <AppIcon name="check" size={20} />}
      </PressableRow>;
    })}
  </View>;
}

const priorities = PRIORITY_OPTIONS.map(option => ({ ...option, value: String(option.value) }));

export function TaskFields({ names, assignee, priority, running, disabled, onAssign, onPriority }: {
  names: string[]; assignee: string | null; priority: number; running: boolean; disabled: boolean;
  onAssign: (name: string | null) => void; onPriority: (priority: number) => void;
}) {
  const { theme } = useTheme();
  const { fontScale, width } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const available = assignee && !names.includes(assignee) ? [assignee, ...names] : names;
  const options = [{ value: '', label: '未割り当て' }, ...available.map(name => ({ value: name, label: name }))];
  const selected = String(priority);
  const choices = priorities.some(p => p.value === selected) ? priorities : [...priorities, { value: selected, label: priorityLabel(priority) }];
  const change = (value: string) => { if (value !== selected) onPriority(Number(value)); };
  const compact = fontScale <= 1.3 && choices === priorities && width >= 320;
  return <>
    <PropertyRow label="担当者" value={assignee || '未割り当て'} disabled={disabled || running} expanded={open}
      onPress={() => { Keyboard.dismiss(); setOpen(true); }} />
    {running && <FieldNote>実行中は担当者を変更できません。</FieldNote>}
    <View style={{ flexDirection: compact ? 'row' : 'column', alignItems: compact ? 'center' : 'stretch', justifyContent: 'space-between',
      gap: 8, paddingVertical: 6, paddingHorizontal: 4 }}>
      <Text style={{ ...fontStyle('500'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>優先度</Text>
      {compact ? <SegmentedControl label="優先度" track="seg" minWidth={58} options={choices} value={selected} onChange={change} disabled={disabled} />
        : <Options label="優先度" options={choices} selected={selected} onSelect={change} disabled={disabled} />}
    </View>
    <BottomSheet title="担当者を選択" visible={open} onClose={() => setOpen(false)}>
      <ScrollView contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
        <Options label="担当者" options={options} selected={assignee || ''} disabled={disabled || running} onSelect={value => {
          setOpen(false);
          if ((value || null) !== assignee) onAssign(value || null);
        }} />
      </ScrollView>
    </BottomSheet>
  </>;
}
