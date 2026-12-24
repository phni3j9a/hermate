// The SOUL.md screen: binds one Agent's profile to the shared DocumentScreen in the paper layout, and keeps it
// read-only with the test-mode notice when this profile may not be written.
import React, { useCallback } from 'react';
import { loadSoulDocument, saveSoulDocument } from '../../hermes/bots/soul-api';
import { useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { agentSurface, useTheme } from '../../theme';
import { DocumentScreen } from '../documents/DocumentScreen';
import { agentFaceColor } from './avatar-draft';
import { NoticeBar } from './bot-parts';
import { canWriteProfile, GuardError, TEST_MODE_NOTICE } from './guard-message';
import { useBot } from './use-bot';

const EMPTY = {
  title: 'まだ内容がありません',
  body: 'この Agent の話し方や\n作業の進め方を書けます。',
};

export function BotSoulScreen({ navigation, route }: RootScreenProps<'BotSoul'>) {
  const { profile } = route.params;
  const client = useHermesClient();
  const bot = useBot(profile);
  const { theme } = useTheme();
  const canWrite = canWriteProfile(profile);
  const load = useCallback(() => loadSoulDocument(client, profile), [client, profile]);
  const save = useCallback(async (text: string) => {
    if (!canWrite) throw new GuardError('save');
    return saveSoulDocument(client, profile, text);
  }, [client, profile, canWrite]);
  return (
    <DocumentScreen
      key={profile}
      paper
      surface={agentSurface(agentFaceColor(bot.meta.color, bot.face), theme)}
      notice={!canWrite ? <NoticeBar icon="lock" text={TEST_MODE_NOTICE} /> : undefined}
      title="SOUL.md"
      subtitle={bot.name}
      onBack={() => navigation.goBack()}
      load={load}
      save={canWrite ? save : undefined}
      empty={EMPTY}
      placeholder="例：結論から手短に答える。"
    />
  );
}
