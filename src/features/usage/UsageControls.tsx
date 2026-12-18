import React, { useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { AppIcon, BottomSheet, PressableRow, SectionLabel, SegmentedControl, Tap } from '../../components';
import { displayName } from '../../hermes/bots/bot-meta';
import type { ProfileRow } from '../../hermes/transport/client';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { USAGE_METRICS, USAGE_PERIOD_OPTIONS } from './logic';
import type { UsageMetricKey, UsagePeriod } from './types';

const metricLabels = { cost: 'Cost', tokens: 'Tokens', sessions: 'Sessions', apiCalls: 'API Calls' };
const metrics = USAGE_METRICS.map(value => ({ value, label: metricLabels[value] }));

export function UsageHeading({ title, note }: { title: string; note: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 }}>
      <SectionLabel inset={4} style={{ height: 'auto', minHeight: 40 }}>{title}</SectionLabel>
      <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 13, paddingHorizontal: 4, paddingVertical: 8, color: theme.fg2 }}>{note}</Text>
    </View>
  );
}

/** Wrap whole choices, not letters, when the system text size outgrows a single row. */
function Choices<T extends string | number>({ label, options, value, onChange, columns }: {
  label: string; options: readonly { value: T; label: string }[]; value: T; onChange: (value: T) => void; columns?: 1 | 2;
}) {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label}
      style={{ flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1, gap: 4 }}>
      {options.map(option => {
        const on = option.value === value;
        return (
          <Tap key={option.value} accessibilityRole="radio" accessibilityState={{ checked: on }}
            accessibilityLabel={typeof option.value === 'number' ? `過去${option.value}日間` : option.label}
            onPress={() => onChange(option.value)} haptic={on ? undefined : 'selection'}
            style={{ minWidth: 44, minHeight: 44, flexBasis: columns === 2 ? '45%' : columns === 1 ? '100%' : 'auto',
              flexGrow: 1, justifyContent: 'center' }}>
            <View style={{ minHeight: 30, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 15,
              justifyContent: 'center', backgroundColor: on ? theme.inv : theme.fill }}>
              <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 13, textAlign: 'center', color: on ? theme.invfg : theme.fg }}>{option.label}</Text>
            </View>
          </Tap>
        );
      })}
    </View>
  );
}

export function MetricSwitch({ value, onChange }: { value: UsageMetricKey; onChange: (metric: UsageMetricKey) => void }) {
  const { fontScale, width } = useWindowDimensions();
  const props = { value, onChange, label: '日別推移の指標', options: metrics };
  const room = (Math.min(width, 760) - 64) / fontScale;
  return fontScale > 1.3 || room < 260
    ? <Choices {...props} columns={room < 148 ? 1 : 2} />
    : <SegmentedControl {...props} track="seg" compact stretch />;
}

export function UsageControls({ profiles, profile, onProfile, days, onDays }: {
  profiles: ProfileRow[]; profile: string; onProfile: (profile: string) => void; days: UsagePeriod | null; onDays: (days: UsagePeriod) => void;
}) {
  const { theme } = useTheme();
  const { fontScale } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  if (profiles.length <= 1 && !days) return null;
  const selected = profiles.find(p => p.name === profile);
  const name = selected ? displayName(selected) : profile;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 8 }}>
      {profiles.length > 1 ? <>
        <Tap accessibilityLabel={`プロファイル: ${name}`} accessibilityState={{ expanded: open }} onPress={() => setOpen(true)}
          style={{ flexGrow: 1, flexShrink: 1, flexBasis: 116 * fontScale, minHeight: 44, paddingLeft: 4, gap: 6, flexDirection: 'row', alignItems: 'center' }}>
          <AppIcon name="user-round" size={18} color={theme.fg2} />
          <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('600'), fontSize: 15, color: theme.fg }}>{name}</Text>
          <AppIcon name="chevron-down" size={16} color={theme.fg2} />
        </Tap>
        <BottomSheet title="プロファイル" visible={open} onClose={() => setOpen(false)}>
          <ScrollView contentContainerStyle={{ maxWidth: 760, width: '100%', alignSelf: 'center' }}>
            <View accessibilityRole="radiogroup" accessibilityLabel="プロファイル">
              {profiles.map(p => {
                const checked = profile === p.name, title = displayName(p);
                return <PressableRow key={p.name} accessibilityRole="radio" accessibilityState={{ checked }}
                  accessibilityLabel={title === p.name ? title : `${title}、${p.name}`} haptic={checked ? undefined : 'selection'}
                  onPress={() => { onProfile(p.name); setOpen(false); }}
                  style={{ minHeight: 52, paddingVertical: 8, paddingHorizontal: 8, borderRadius: 16, flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ ...fontStyle('500'), fontSize: 16, color: theme.fg }}>{title}</Text>
                    {title !== p.name && <Text style={{ ...fontStyle(), fontSize: 13, color: theme.fg2 }}>{p.name}</Text>}
                  </View>
                  {checked && <AppIcon name="check" size={20} />}
                </PressableRow>;
              })}
            </View>
          </ScrollView>
        </BottomSheet>
      </> : <SectionLabel inset={4} style={{ height: 'auto', minHeight: 40 }}>使用量</SectionLabel>}
      {days && <Choices label="集計期間" options={USAGE_PERIOD_OPTIONS} value={days} onChange={onDays} />}
    </View>
  );
}
