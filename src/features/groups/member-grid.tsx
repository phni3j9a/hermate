// Shared 3-column face grid of D-GroupNew and メンバーを変更: 62 dp faces on a 98 dp card, the chosen
// faces ringed in ink. Kept as a plain renderer so the screen and its tests share the same tree.
import React from 'react';
import { Text, View } from 'react-native';
import { Tap } from '../../components';
import type { RoomMember } from '../../hermes/vendor/gateway-contract.generated';
import { fontStyle, type Theme } from '../../theme';
import { MemberFace } from './group-parts';

export interface MemberGridItem {
  id: string;
  label: string;
  /** Face source; a saved seat keeps its exact descriptor. */
  member: RoomMember;
  checked: boolean;
  disabled: boolean;
  /** Small secondary line under the name (locked, unavailable, conflict). */
  note?: string;
  /** Defaults to the card label; the editor includes the note for screen readers. */
  accessibilityLabel?: string;
}

export interface MemberGridProps {
  theme: Theme;
  items: readonly MemberGridItem[];
  onToggle: (id: string) => void;
}

export function MemberFaceGrid({ theme, items, onToggle }: MemberGridProps) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -3 }}>
      {items.map((item) => {
        const accessibilityLabel = item.accessibilityLabel
          ?? (item.note ? `${item.label}、${item.note}` : item.label);
        return (
          <View key={item.id} style={{ width: '33.333%', paddingHorizontal: 3, paddingVertical: 3 }}>
            <Tap
              accessibilityRole="checkbox"
              accessibilityLabel={accessibilityLabel}
              accessibilityState={{ checked: item.checked, disabled: item.disabled }}
              disabled={item.disabled}
              onPress={() => onToggle(item.id)}
              style={{
                minHeight: item.note ? 118 : 98,
                borderRadius: 24,
                paddingTop: 12,
                paddingBottom: 10,
                paddingHorizontal: 6,
                alignItems: 'center',
                gap: 4,
                backgroundColor: item.checked ? theme.fill : 'transparent',
                boxShadow: item.checked ? `inset 0 0 0 2.5px ${theme.inv}` : undefined,
                opacity: item.disabled && !item.checked ? 0.5 : item.disabled ? 0.72 : 1,
              }}
            >
              <MemberFace member={item.member} size={62} />
              <Text numberOfLines={1} style={{ maxWidth: '100%', fontSize: 14, ...fontStyle('700'), lineHeight: 20, color: theme.fg }}>
                {item.label}
              </Text>
              {item.note ? (
                <Text numberOfLines={2} style={{ maxWidth: '100%', textAlign: 'center', ...fontStyle('400'), fontSize: 11, lineHeight: 14, color: theme.fg2 }}>
                  {item.note}
                </Text>
              ) : null}
            </Tap>
          </View>
        );
      })}
    </View>
  );
}
