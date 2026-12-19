// The SKILL.md screen: binds one Agent's skill to the shared DocumentScreen.
import React, { useCallback } from 'react';
import { loadSkillDocument, saveSkillDocument } from '../../hermes/bots/skill-content-api';
import { useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { DocumentScreen } from '../documents/DocumentScreen';
import { frontmatterAsCode } from '../documents/document-logic';

const EMPTY = {
  title: 'まだ内容がありません',
  body: 'このスキルの手順や\n使い方を書けます。',
};

export function BotSkillScreen({ navigation, route }: RootScreenProps<'BotSkill'>) {
  const { profile, name } = route.params;
  const client = useHermesClient();
  const load = useCallback(() => loadSkillDocument(client, profile, name), [client, profile, name]);
  const save = useCallback((text: string) => saveSkillDocument(client, profile, name, text), [client, profile, name]);
  return (
    <DocumentScreen
      key={`${profile}\0${name}`}
      title="SKILL.md"
      subtitle={name}
      onBack={() => navigation.goBack()}
      load={load}
      save={save}
      empty={EMPTY}
      viewText={frontmatterAsCode}
      placeholder={`---\nname: ${name}\ndescription: 何をするスキルか\n---\n\n# 手順`}
    />
  );
}
