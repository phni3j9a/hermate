// The SKILL.md screen: binds one Agent's skill to the shared DocumentScreen.
import React, { useCallback, useRef } from 'react';
import { loadSkillDocument, saveSkillDocument } from '../../hermes/bots/skill-content-api';
import { useHermesClient } from '../../hermes/client-context';
import { DocumentSaveError } from '../documents/document-logic';
import type { RootScreenProps } from '../../navigation/types';
import { DocumentScreen } from '../documents/DocumentScreen';
import { skillSaveRefusal } from './skills-logic';

const EMPTY = {
  title: 'まだ内容がありません',
  body: 'このスキルの手順や\n使い方を書けます。',
};

export function BotSkillScreen({ navigation, route }: RootScreenProps<'BotSkill'>) {
  const { profile, name, expectedPath, error: blocked } = route.params;
  const client = useHermesClient();
  // A duplicate choice is editable only after GET returned a path matching that exact directory.
  const verified = useRef(false);
  const load = useCallback(async () => {
    verified.current = false;
    if (blocked) return { error: blocked };
    const res = await loadSkillDocument(client, profile, name, expectedPath ? { expectedPath } : undefined);
    if ('exists' in res) verified.current = true;
    return res;
  }, [client, profile, name, expectedPath, blocked]);
  const save = useCallback(async (text: string) => {
    const refusal = skillSaveRefusal({ blocked, expectedPath, verified: verified.current });
    if (refusal) throw new DocumentSaveError(refusal);
    return saveSkillDocument(client, profile, name, text);
  }, [client, profile, name, expectedPath, blocked]);
  return (
    <DocumentScreen
      key={`${profile}\0${name}\0${expectedPath ?? ''}\0${blocked ?? ''}`}
      title="SKILL.md"
      subtitle={name}
      onBack={() => navigation.goBack()}
      load={load}
      save={save}
      empty={EMPTY}
      frontmatter
      placeholder={`---\nname: ${name}\ndescription: 何をするスキルか\n---\n\n# 手順`}
    />
  );
}
