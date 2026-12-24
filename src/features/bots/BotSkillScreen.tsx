// The SKILL.md screen: binds one Agent's skill to the shared DocumentScreen in the paper layout, on the Agent's
// pale colour. Raw full-text editing keeps frontmatter, and duplicate choices only stay editable after GET's path
// matched the exact directory they were opened from.
import React, { useCallback, useRef } from 'react';
import { loadSkillDocument, saveSkillDocument } from '../../hermes/bots/skill-content-api';
import { useHermesClient } from '../../hermes/client-context';
import { DocumentSaveError } from '../documents/document-logic';
import type { RootScreenProps } from '../../navigation/types';
import { agentSurface, useTheme } from '../../theme';
import { DocumentScreen } from '../documents/DocumentScreen';
import { agentFaceColor } from './avatar-draft';
import { skillSaveRefusal } from './skills-logic';
import { useBot } from './use-bot';

const EMPTY = {
  title: 'まだ内容がありません',
  body: 'このスキルの手順や\n使い方を書けます。',
};

export function BotSkillScreen({ navigation, route }: RootScreenProps<'BotSkill'>) {
  const { profile, name, expectedPath, error: blocked } = route.params;
  const client = useHermesClient();
  const { theme } = useTheme();
  const bot = useBot(profile);
  const surface = agentSurface(agentFaceColor(bot.meta.color, bot.face), theme);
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
      paper
      surface={surface}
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
