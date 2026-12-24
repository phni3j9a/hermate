// The board's filter sheet: assignee (すべて / 未割当 / each Agent with AssigneeFace),
// tenant (only when the board exposes tenants) and the show-archived toggle.
import React, { useMemo } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { AppSwitch, BottomSheet, TextButton } from '../../components';
import type { KanbanFilters } from '../../hermes/kanban/scope';
import type { KanbanAssignee, KanbanProfile } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { UNASSIGNED_FILTER, hasActiveFilters } from './kanban-logic';
import { AssigneeFace, ChoiceRow, SectionTitle, useAgentName } from './parts';

export interface FilterSheetProps {
  visible: boolean;
  onClose: () => void;
  filters: KanbanFilters;
  assignees: KanbanAssignee[];
  profiles: KanbanProfile[];
  tenants: string[];
  onChange: (patch: Partial<KanbanFilters>) => void;
  onClear: () => void;
}

export function FilterSheet({ visible, onClose, filters, assignees, profiles, tenants, onChange, onClear }: FilterSheetProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const nameOf = useAgentName();

  const agentNames = useMemo(() => {
    const out: string[] = [];
    const add = (name: string) => { if (name && !out.includes(name)) out.push(name); };
    for (const p of profiles) add(p.name);
    for (const a of assignees) add(a.name);
    return out;
  }, [profiles, assignees]);
  const allAgents = filters.assignee && filters.assignee !== UNASSIGNED_FILTER && !agentNames.includes(filters.assignee)
    ? [filters.assignee, ...agentNames] : agentNames;
  const allTenants = filters.tenant && !tenants.includes(filters.tenant) ? [filters.tenant, ...tenants] : tenants;
  const sub = { ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 } as const;

  return (
    <BottomSheet visible={visible} onClose={onClose} title="フィルタ">
      <ScrollView style={{ maxHeight: height * 0.66 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 8, paddingTop: 4, paddingBottom: 8 }}>
          <SectionTitle>担当</SectionTitle>
          <View accessibilityRole="radiogroup" accessibilityLabel="担当で絞り込む" style={{ borderRadius: 18, backgroundColor: theme.fill, padding: 4 }}>
            <ChoiceRow title="すべて" selected={filters.assignee === ''} onPress={() => onChange({ assignee: '' })} />
            <ChoiceRow title="未割当" subtitle="担当のいないカード" selected={filters.assignee === UNASSIGNED_FILTER}
              leading={<View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ ...fontStyle('600'), fontSize: 12, color: theme.fg2 }}>–</Text>
              </View>}
              onPress={() => onChange({ assignee: UNASSIGNED_FILTER })} />
            {allAgents.map((name) => {
              const display = nameOf(name);
              return (
                <ChoiceRow key={name} title={display} subtitle={display !== name ? name : undefined}
                  leading={<AssigneeFace name={name} size={24} />}
                  selected={filters.assignee === name}
                  accessibilityLabel={`担当: ${display}`}
                  onPress={() => onChange({ assignee: name })} />
              );
            })}
          </View>

          {allTenants.length ? (
            <>
              <SectionTitle style={{ marginTop: 4 }}>テナント</SectionTitle>
              <View accessibilityRole="radiogroup" accessibilityLabel="テナントで絞り込む" style={{ borderRadius: 18, backgroundColor: theme.fill, padding: 4 }}>
                <ChoiceRow title="すべてのテナント" selected={filters.tenant === ''} onPress={() => onChange({ tenant: '' })} />
                {allTenants.map((tenant) => (
                  <ChoiceRow key={tenant} title={tenant} selected={filters.tenant === tenant}
                    accessibilityLabel={`テナント: ${tenant}`}
                    onPress={() => onChange({ tenant })} />
                ))}
              </View>
            </>
          ) : null}

          <SectionTitle style={{ marginTop: 4 }}>表示</SectionTitle>
          <View style={{ minHeight: 60, paddingHorizontal: 14, borderRadius: 18, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>アーカイブを表示</Text>
              <Text style={sub}>アーカイブ済みのカードも列に表示します</Text>
            </View>
            <AppSwitch label="アーカイブを表示" value={filters.includeArchived}
              onValueChange={(includeArchived) => onChange({ includeArchived })} />
          </View>

          {hasActiveFilters(filters) ? (
            <TextButton label="フィルタを解除" icon="x" onPress={onClear} style={{ marginTop: 4 }} />
          ) : null}
        </View>
      </ScrollView>
    </BottomSheet>
  );
}
