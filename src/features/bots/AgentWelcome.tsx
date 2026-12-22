// A chat with nothing said yet: the Agent waits where it stood on Home, behind the edge of the sheet, and looks down at
// what is being typed. The stage gives way when the keyboard takes the room.
import React, { useEffect } from 'react';
import { Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LivingFace, SHEET_RADIUS, SPRING_GENTLE, agentPalette, peekTop, usePeekSize, useHeaderPad } from '../../components';
import type { FaceName } from '../../components/faces';
import type { BotMeta } from '../../hermes/bots/bot-meta';
import type { ProfileRow } from '../../hermes/transport/client';
import { fontStyle, useTheme } from '../../theme';
import { useBotAvatar } from './use-bot';

export function AgentWelcome({ row, meta, face, title, body, below, room, asleep, listening }: {
  row?: ProfileRow; meta: BotMeta; face: FaceName; title: string; body?: string;
  /** Room something floating under the header takes. */
  below: number;
  /** Room the composer takes at the bottom. */
  room: number;
  asleep: boolean;
  listening: boolean;
}) {
  const { theme } = useTheme();
  const inset = useSafeAreaInsets().top, header = useHeaderPad();
  const live = useIsFocused();
  const uri = useBotAvatar(row, meta);
  const size = usePeekSize();
  const gazeY = useSharedValue(0);
  useEffect(() => { gazeY.value = withSpring(listening ? 1.3 : 0, SPRING_GENTLE); }, [listening, gazeY]);
  return (
    <View style={{ flex: 1, paddingBottom: room, backgroundColor: theme.bg }}>
      <View style={{ flexShrink: 1, flexBasis: Math.round(inset + 58 + size * 0.57) + below + SHEET_RADIUS, minHeight: header, backgroundColor: agentPalette(face, theme).field, overflow: 'hidden' }}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
          style={{ position: 'absolute', left: 0, right: 0, bottom: SHEET_RADIUS + peekTop(face, size) - size, alignItems: 'center' }}>
          <LivingFace name={face} uri={uri} size={size} mood={asleep ? 'asleep' : 'idle'} live={live} gazeY={gazeY} />
        </View>
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: SHEET_RADIUS, borderTopLeftRadius: SHEET_RADIUS, borderTopRightRadius: SHEET_RADIUS, backgroundColor: theme.bg }} />
      </View>
      <View style={{ marginTop: 20 - SHEET_RADIUS, paddingHorizontal: 24, paddingBottom: 12 }}>
        <Text accessibilityRole="header" numberOfLines={2} style={{ ...fontStyle('700'), fontSize: 30, lineHeight: 38, letterSpacing: -0.4, color: theme.fg }}>{title}</Text>
        {body ? <Text style={{ marginTop: 2, ...fontStyle(), fontSize: 15, lineHeight: 24, color: theme.fg2 }}>{body}</Text> : null}
      </View>
    </View>
  );
}
