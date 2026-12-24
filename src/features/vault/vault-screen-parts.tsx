// Pieces only the Vault / VaultItem / Managers screens use: whose vault it is (the default Agent, another Agent
// profile or, under TEST_PROFILE_ONLY, the test profile), the icons of an item's kind and the fill note with the
// shield (what the vault does with what is in it). Only the explicit owner selector draws an Agent's face.
import React, { useMemo } from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { displayName, faceKeyOf, readBotMeta } from '../../hermes/bots/bot-meta';
import { useProfiles } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { VaultEntry } from '../../hermes/vault/vault-api';
import { fontStyle, useTheme } from '../../theme';
import { VaultIcon, type VaultIconName } from './parts';

/** A vault: the default Agent (`default`), another Agent's profile or, under TEST_PROFILE_ONLY, the test profile. */
export interface VaultScope {
  profile: string;
  /** The owner in a sentence: 既定のエージェント / the Agent's name (`{who}の保管庫`). */
  who: string;
  /** The name in the explicit owner selector. */
  label: string;
  /** An Agent’s saved look; otherwise `icon`. */
  face?: { name: string; color?: string; outline?: number[] };
  icon?: VaultIconName;
}

export function useVaultScopes(): VaultScope[] {
  const profiles = useProfiles();
  return useMemo(() => {
    if (TEST_PROFILE_ONLY) return [{ profile: TEST_PROFILE, who: 'テスト', label: `テスト（${TEST_PROFILE}）`, icon: 'flask-conical' }];
    const bots = profiles.filter((r) => !r.is_default && r.name !== 'default').map((row): VaultScope => {
      const meta = readBotMeta(row);
      const who = displayName(row, meta);
      return { profile: row.name, who, label: who, face: { name: faceKeyOf(row, meta), color: meta.color, outline: meta.outline } };
    });
    return [{ profile: 'default', who: '既定のエージェント', label: '既定のエージェント', icon: 'message-circle' }, ...bots];
  }, [profiles]);
}

export const scopeOf = (scopes: readonly VaultScope[], profile: string): VaultScope =>
  scopes.find((s) => s.profile === profile) ?? { profile, who: profile, label: profile };

export const KIND_ICON: Record<VaultEntry['kind'], VaultIconName> = {
  login: 'key-round', payment: 'credit-card', address: 'map-pin', other: 'lock',
};

/** The 44 dp tile of an item (key / credit-card / map-pin, 21 / 1.9). */
export function KindTile({ kind }: { kind: VaultEntry['kind'] }) {
  const { theme } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
      <VaultIcon name={KIND_ICON[kind]} size={21} strokeWidth={1.9} />
    </View>
  );
}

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
