// The board's search & filter sheet (design/mock/js/board.js filterSheet):
// 「検索と絞り込み」 with a live search field, horizontal assignee / tenant pills,
// the include-archived switch, and 条件をクリア / N件を見る actions. Filters apply
// immediately (chip labels and live counts on the board update as you pick).
import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { AppIcon, AppSwitch, BottomSheet, PrimaryButton, SecondaryButton, Tap } from '../../components';
import type { KanbanFilters } from '../../hermes/kanban/scope';
import type { KanbanAssignee, KanbanProfile } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { UNASSIGNED_FILTER } from './kanban-logic';
import { assigneeProfileNames } from './kanban-phase3-logic';
import { OptionChip, useAgentName } from './parts';

export interface FilterSheetProps {
  visible: boolean;
  onClose: () => void;
  filters: KanbanFilters;
  assignees: KanbanAssignee[];
  profiles: KanbanProfile[];
  tenants: string[];
  onChange: (patch: Partial<KanbanFilters>) => void;
  onClear: () => void;
  query: string;
  onChangeQuery: (query: string) => void;
  matchCount: number;
}

export function FilterSheet({
  visible, onClose, filters, assignees, profiles, tenants, onChange, onClear,
  query, onChangeQuery, matchCount,
}: FilterSheetProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const nameOf = useAgentName();
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!visible) setFocused(false);
  }, [visible]);
  const agentNames = useMemo(() => assigneeProfileNames(profiles, assignees), [profiles, assignees]);
  const allAgents = filters.assignee && filters.assignee !== UNASSIGNED_FILTER && !agentNames.includes(filters.assignee)
    ? [filters.assignee, ...agentNames] : agentNames;
  const allTenants = filters.tenant && !tenants.includes(filters.tenant) ? [filters.tenant, ...tenants] : tenants;
  const scrollMax = Math.max(220, Math.min(height * 0.68, height - 180));
  const label = {
    paddingHorizontal: 4, marginTop: 14, marginBottom: 4,
    ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg,
  } as const;
  const pillBleed = { marginHorizontal: -16 } as const;
  const pillRow = { paddingHorizontal: 16, paddingVertical: 2, gap: 6, alignItems: 'center' as const };

  return (
    <BottomSheet visible={visible} onClose={onClose} title="検索と絞り込み" avoidKeyboard>
      <ScrollView
        style={{ maxHeight: scrollMax }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ gap: 2, paddingTop: 6, paddingBottom: 8 }}>
          <View style={{
            flexDirection: 'row', alignItems: 'center', gap: 9,
            minHeight: 50, paddingLeft: 15, paddingRight: query ? 4 : 15, borderRadius: 25,
            backgroundColor: theme.fill,
            ...(focused ? { boxShadow: `0 0 0 2.5px ${theme.fg}` } : null),
          }}>
            <AppIcon name="search" size={20} strokeWidth={2.2} color={theme.fg2} />
            <TextInput
              value={query}
              onChangeText={onChangeQuery}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              placeholder="カードを検索"
              accessibilityLabel="カードを検索"
              placeholderTextColor={theme.fg2}
              cursorColor={theme.fg}
              selectionColor={theme.badge}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              style={{
                flex: 1, height: 48, padding: 0,
                ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg,
              }}
            />
            {query ? (
              <Tap accessibilityLabel="検索を消す" onPress={() => onChangeQuery('')}
                style={{ width: 40, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <AppIcon name="x" size={17} strokeWidth={2.3} color={theme.fg2} />
              </Tap>
            ) : null}
          </View>

          <Text style={label}>担当</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}
            accessibilityRole="radiogroup" accessibilityLabel="担当で絞り込む"
            style={pillBleed} contentContainerStyle={pillRow}>
            <OptionChip label="すべて" on={filters.assignee === ''}
              accessibilityLabel="担当: すべて" onPress={() => onChange({ assignee: '' })} />
            <OptionChip label="未割当" on={filters.assignee === UNASSIGNED_FILTER}
              accessibilityLabel="担当: 未割当" onPress={() => onChange({ assignee: UNASSIGNED_FILTER })} />
            {allAgents.map((name) => {
              const display = nameOf(name);
              return (
                <OptionChip key={name} label={display} on={filters.assignee === name}
                  accessibilityLabel={`担当: ${display}`}
                  onPress={() => onChange({ assignee: name })} />
              );
            })}
          </ScrollView>

          {allTenants.length ? (
            <>
              <Text style={label}>テナント</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}
                accessibilityRole="radiogroup" accessibilityLabel="テナントで絞り込む"
                style={pillBleed} contentContainerStyle={pillRow}>
                <OptionChip label="すべて" on={filters.tenant === ''}
                  accessibilityLabel="テナント: すべて" onPress={() => onChange({ tenant: '' })} />
                {allTenants.map((tenant) => (
                  <OptionChip key={tenant} label={tenant} on={filters.tenant === tenant}
                    accessibilityLabel={`テナント: ${tenant}`}
                    onPress={() => onChange({ tenant })} />
                ))}
              </ScrollView>
            </>
          ) : null}

          <View style={{
            marginTop: 14, minHeight: 58, paddingHorizontal: 14, borderRadius: 18,
            backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 12,
          }}>
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>
                アーカイブも含める
              </Text>
              <Text style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
                アーカイブ済みのカードも完了の列に表示します
              </Text>
            </View>
            <AppSwitch label="アーカイブも含める" value={filters.includeArchived}
              onValueChange={(includeArchived) => onChange({ includeArchived })} />
          </View>

          <View style={{ flexDirection: 'row', gap: 8, marginTop: 16 }}>
            <SecondaryButton label="条件をクリア" onPress={onClear} style={{ flex: 1, height: 50, borderRadius: 25 }} />
            <PrimaryButton
              label={`${matchCount}件を見る`}
              onPress={onClose}
              style={{ flex: 1, height: 50, borderRadius: 25 }}
            />
          </View>
        </View>
      </ScrollView>
    </BottomSheet>
  );
}
