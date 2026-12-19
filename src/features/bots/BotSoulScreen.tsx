// The SOUL.md screen: binds one Agent's profile to the shared DocumentScreen.
import React, { useCallback } from 'react';
import { loadSoulDocument, saveSoulDocument } from '../../hermes/bots/soul-api';
import { useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { DocumentScreen } from '../documents/DocumentScreen';
import { useBot } from './use-bot';

const EMPTY = {
  title: 'まだ内容がありません',
  body: 'この Agent の話し方や\n作業の進め方を書けます。',
};

export function BotSoulScreen({ navigation, route }: RootScreenProps<'BotSoul'>) {
  const { profile } = route.params;
  const client = useHermesClient();
  const bot = useBot(profile);
  const load = useCallback(() => loadSoulDocument(client, profile), [client, profile]);
  const save = useCallback((text: string) => saveSoulDocument(client, profile, text), [client, profile]);
  return (
    <DocumentScreen
      key={profile}
      title="SOUL.md"
      subtitle={bot.name}
      onBack={() => navigation.goBack()}
      load={load}
      save={save}
      empty={EMPTY}
      placeholder="例：結論から手短に答える。"
    />
  );
}
