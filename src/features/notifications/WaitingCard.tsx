// Something an Agent cannot go on without: a card in its colour, with the Agent itself over the lower edge, waiting.
import React from 'react';
import { Text, View } from 'react-native';
import { LivingFace, Tap, agentPalette, faceOf, peekTop, useOnScreen } from '../../components';
import { faceKeyOf, readBotMeta } from '../../hermes/bots/bot-meta';
import type { ProfileRow } from '../../hermes/transport/client';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useBotAvatar } from '../bots/use-bot';
import { Icon } from '../routines/icons';

const FACE = 116;

export function WaitingCard({ row, who, icon, state, what, where, when, action, seed, label, onPress }: {
  row: ProfileRow; who: string; icon: React.ComponentProps<typeof Icon>['name'];
  /** 承認待ち / 質問 */
  state: string;
  what: string; where?: string; when?: string; action: string; seed: number; label: string; onPress: () => void;
}) {
  const { theme } = useTheme();
  const live = useOnScreen();
  const meta = readBotMeta(row), face = faceOf(faceKeyOf(row, meta));
  const uri = useBotAvatar(row, meta);
  const { head, field } = agentPalette(face, theme);
  const small = { ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: theme.fg };
  return (
    <Tap accessibilityLabel={label} onPress={onPress} style={{ marginHorizontal: 16, marginBottom: 10 }}>
      <View style={{ minHeight: 164, borderRadius: 28, backgroundColor: field, overflow: 'hidden', paddingTop: 16, paddingBottom: 16, paddingHorizontal: 18, justifyContent: 'space-between', gap: 14 }}>
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
          style={{ position: 'absolute', right: 10, bottom: peekTop(face, FACE) - FACE }}>
          <LivingFace name={face} uri={uri} size={FACE} mood="attention" live={live} seed={seed} />
        </View>
        <View style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name={icon} size={15} strokeWidth={2.3} color={theme.fg} />
            <Text style={small}>{state}</Text>
            <Text numberOfLines={1} style={{ ...small, ...fontStyle(), flex: 1 }}>{[who, where].filter(Boolean).join('・')}</Text>
            {when ? <Text style={{ ...small, ...fontStyle() }}>{when}</Text> : null}
          </View>
          <Text numberOfLines={3} style={{ ...fontStyle('600'), fontSize: 17, lineHeight: 26, color: theme.fg }}>{what}</Text>
        </View>
        <View style={{ alignSelf: 'flex-start', height: 40, paddingHorizontal: 18, borderRadius: 20, backgroundColor: head, justifyContent: 'center' }}>
          <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.dark ? theme.bg : theme.fg }}>{action}</Text>
        </View>
      </View>
    </Tap>
  );
}
