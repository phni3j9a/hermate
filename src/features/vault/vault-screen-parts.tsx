// Pieces only the Vault / VaultItem / Managers screens use: the real profiles (including `default`) offered to the
// owner CrewPicker, their display names / faces for MockPage's `who`, the icons of an item's kind and the fill note
// with the shield (what the vault does with what is in it). Under TEST_PROFILE_ONLY only the test profile is offered.
import React from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useProfiles } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY, type ProfileRow } from '../../hermes/transport/client';
import type { VaultEntry } from '../../hermes/vault/vault-api';
import { fontStyle, useTheme } from '../../theme';
import { BotAvatar } from '../bots/BotAvatar';
import { VaultIcon, type VaultIconName } from './parts';
import { dedupeProfiles, vaultMiniFaces } from './vault-groups';

/** Never substitute a synthetic default agent. In restricted builds the test profile is the only owner. */
export function useVaultProfiles(): ProfileRow[] {
  const profiles = dedupeProfiles(useProfiles());
  if (!TEST_PROFILE_ONLY) return profiles;
  const test = profiles.find((p) => p.name === TEST_PROFILE);
  return test ? [test] : [{ name: TEST_PROFILE, path: '', display_name: `テスト（${TEST_PROFILE}）` }];
}

/** The overlapping mini faces on a cross-agent row plus `+N` when more owners exist than fit. */
export function VaultMiniFaces({ rows, size = 24, max = 2 }: {
  rows: readonly ProfileRow[]; size?: number; max?: number;
}) {
  const { theme } = useTheme();
  const { shown, overflowCount } = vaultMiniFaces(rows.map((row) => row.name), max);
  const byName = new Map(rows.map((row) => [row.name, row]));
  if (!shown.length) return null;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 0 }}>
      {shown.map((name, i) => {
        const row = byName.get(name);
        return (
          <View key={name} style={{ marginLeft: i ? -7 : 0, borderRadius: size / 2, backgroundColor: theme.surface }}>
            {row ? <BotAvatar row={row} size={size} /> : null}
          </View>
        );
      })}
      {overflowCount > 0 ? (
        <Text style={{ marginLeft: 4, ...fontStyle('700'), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>{`+${overflowCount}`}</Text>
      ) : null}
    </View>
  );
}

export function useVaultOwner(profile: string) {
  return useVaultProfiles().find((row) => row.name === profile);
}

export const KIND_ICON: Record<VaultEntry['kind'], VaultIconName> = {
  login: 'key-round', payment: 'credit-card', address: 'map-pin', other: 'lock',
};

/** The fill note with shield-check (13 / 20 fg2). Write the line breaks in. */
export function ShieldNote({ children, style }: { children: string; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <View style={[{ borderRadius: 18, backgroundColor: theme.fill, paddingVertical: 12, paddingHorizontal: 14, flexDirection: 'row', gap: 10 }, style]}>
      <View style={{ height: 20, justifyContent: 'center' }}>
        <VaultIcon name="shield-check" size={16} strokeWidth={2} color={theme.fg2} />
      </View>
      <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{children}</Text>
    </View>
  );
}
