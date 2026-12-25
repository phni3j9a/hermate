// Pieces only the Vault / VaultItem / Managers screens use: the real profiles (including `default`) offered to the
// owner CrewPicker, their display names / faces for MockPage's `who`, the icons of an item's kind and the fill note
// with the shield (what the vault does with what is in it). Under TEST_PROFILE_ONLY only the test profile is offered.
import React from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useProfiles } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY, type ProfileRow } from '../../hermes/transport/client';
import type { VaultEntry } from '../../hermes/vault/vault-api';
import { fontStyle, useTheme } from '../../theme';
import { VaultIcon, type VaultIconName } from './parts';

/** Never substitute a synthetic default agent. In restricted builds the test profile is the only owner. */
export function useVaultProfiles(): ProfileRow[] {
  const profiles = useProfiles();
  if (!TEST_PROFILE_ONLY) return profiles;
  const test = profiles.find((p) => p.name === TEST_PROFILE);
  return [test ?? { name: TEST_PROFILE, path: '', display_name: `テスト（${TEST_PROFILE}）` }];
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
