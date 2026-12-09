// A segmented control (segtrack / seghit / segpill): 44 dp tall targets around 30 dp pills; the chosen one is
// raised (segon + elev).
import React from 'react';
import { Text, View } from 'react-native';
import { useTheme } from '../theme';
import { Tap } from './Tap';

export interface SegmentedControlProps<T extends string> {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** The group's name for TalkBack. */
  label: string;
  /** `seg` on a card, `seg0` on the page background (default). */
  track?: 'seg' | 'seg0';
  /** Minimum pill width (44 in the mock's popover, 58 for the theme switch). */
  minWidth?: number;
  /** Segments share the width of the track. */
  stretch?: boolean;
}

export function SegmentedControl<T extends string>({
  options, value, onChange, label, track = 'seg0', minWidth = 44, stretch,
}: SegmentedControlProps<T>) {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label}
      style={{ flexDirection: 'row', padding: 3, borderRadius: 18, backgroundColor: theme[track] }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Tap key={o.value} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={o.label}
            onPress={() => onChange(o.value)}
            style={{ height: 44, marginVertical: -4, justifyContent: 'center', flex: stretch ? 1 : undefined }}>
            <View
              style={{
                minWidth,
                height: 30,
                paddingHorizontal: 10,
                borderRadius: 15,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {on ? (
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    top: 0,
                    right: 0,
                    bottom: 0,
                    left: 0,
                    borderRadius: 15,
                    backgroundColor: theme.segon,
                    boxShadow: theme.elev,
                  }}
                />
              ) : null}
              <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '600', color: on ? theme.fg : theme.fg2 }}>{o.label}</Text>
            </View>
          </Tap>
        );
      })}
    </View>
  );
}
