// The 8 Agent colours from design/mock/js/create.js (#drawHues): 44 dp radio targets with a
// 28 dp swatch, the selected one ringed against the page colour. Reusable from the new-Agent
// screen and the appearance screen (pass the current page surface as `ringColor`).
import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { Tap, hapticSelection } from '../../components';
import { AGENT_PALETTE, agentColor, normalizeAgentColor } from '../../theme/tokens';
import { useTheme } from '../../theme';

export interface AgentColorPickerProps {
  /** Palette light hex (also accepts the dark value; BotMeta.color stores the light one). */
  value: string;
  onChange: (lightHex: string) => void;
  /** Paper behind the swatches; the selected outer ring uses this as its gap. */
  ringColor?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function AgentColorPicker({ value, onChange, ringColor, disabled, style }: AgentColorPickerProps) {
  const { theme } = useTheme();
  const selected = normalizeAgentColor(value) ?? value;
  const gap = ringColor ?? theme.bg;
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="色" style={[{ flexDirection: 'row' }, style]}>
      {AGENT_PALETTE.map((entry) => {
        const on = selected === entry.light;
        return (
          <Tap
            key={entry.light}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: !!disabled }}
            accessibilityLabel={entry.name}
            disabled={disabled}
            onPress={() => {
              if (on) return;
              hapticSelection();
              onChange(entry.light);
            }}
            style={{ flex: 1, height: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <View
              style={{
                width: 28,
                height: 28,
                borderRadius: 14,
                backgroundColor: agentColor(entry.light, theme.dark),
                boxShadow: on ? `0 0 0 3px ${gap}, 0 0 0 5.5px ${theme.fg}` : undefined,
              }}
            />
          </Tap>
        );
      })}
    </View>
  );
}
