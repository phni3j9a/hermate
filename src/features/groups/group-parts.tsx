import React, { useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PressableRow, useHeaderPad, useKeyboardHeight } from '../../components';
import { useTheme } from '../../theme';
import { groupsApi } from '../../hermes/groups/groups-api';
import { useHermesClient, useProfiles } from '../../hermes/client-context';
import type { RoomMember } from '../../hermes/vendor/gateway-contract.generated';
import { BotAvatar } from '../bots/BotAvatar';

export function useGroups(profile?: string) {
  const client = useHermesClient();
  return useMemo(() => groupsApi(client, profile), [client, profile]);
}
export function GroupForm({ children }: { children: React.ReactNode }) {
  const top = useHeaderPad(),
    bottom = Math.max(useSafeAreaInsets().bottom, useKeyboardHeight());
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingTop: top + 12, paddingBottom: bottom + 24, paddingHorizontal: 16, gap: 14 }}
    >
      {children}
    </ScrollView>
  );
}
export function Faces({ members, size = 32 }: { members: RoomMember[]; size?: number }) {
  const profiles = useProfiles();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {members.slice(0, 3).map((m, i) => (
        <View key={i} style={{ marginLeft: i ? -size * 0.28 : 0 }}>
          <BotAvatar size={size} row={profiles.find((r) => r.name === m.profile) ?? { name: m.profile || '', path: '' }} />
        </View>
      ))}
    </View>
  );
}
export function MemberRow({
  members,
  name,
  value,
  onPress,
  checked,
  disabled,
}: {
  members: RoomMember[];
  name: string;
  value?: string;
  onPress: () => void;
  checked?: boolean;
  disabled?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <PressableRow
      disabled={disabled}
      accessibilityLabel={[name, value].filter(Boolean).join('、')}
      accessibilityRole={checked == null ? 'button' : 'checkbox'}
      accessibilityState={{ disabled, checked }}
      onPress={onPress}
      style={{ minHeight: 60, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}
    >
      <Faces members={members} />
      <Text style={{ color: theme.fg, flex: 1, fontSize: 16, fontWeight: '600' }}>{name}</Text>
      <Text style={{ color: theme.fg2 }}>{value}</Text>
    </PressableRow>
  );
}
