// The SKILL.md screen: binds one Agent's skill to the shared DocumentScreen in the paper layout, on the Agent's
// pale colour. Raw full-text editing keeps frontmatter; duplicate choices carry the directory `path` from the
// catalog into GET/PUT so the exact skill is read and saved, and stay editable only after GET verified it.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { fetchMemoryGraph } from '../../hermes/bots/memory-api';
import { loadSkillDocument, saveSkillDocument } from '../../hermes/bots/skill-content-api';
import { useHermesClient } from '../../hermes/client-context';
import { DocumentSaveError } from '../documents/document-logic';
import type { RootScreenProps } from '../../navigation/types';
import { agentSurface, useTheme } from '../../theme';
import { DocumentScreen } from '../documents/DocumentScreen';
import type { MemoryGraph } from '../memory/memory-logic';
import { agentFaceColor } from './avatar-draft';
import { CardRow, PaperHeading } from './bot-parts';
import { skillSaveRefusal } from './skills-logic';
import { useBot } from './use-bot';

const EMPTY = {
  title: 'まだ内容がありません',
  body: 'このスキルの手順や\n使い方を書けます。',
};

/** Real SKILL.md usage values from `/api/learning/graph`; null until the node is unambiguously found. */
export type SkillUsage = { useCount: number; lastUsed: number | null };

export function skillUsageFromGraph(graph: MemoryGraph, name: string): SkillUsage | null {
  const nodes = graph.nodes.filter((node) => node.kind === 'skill' && node.id === name);
  if (nodes.length !== 1) return null;
  const node = nodes[0]!;
  return {
    useCount: Number.isFinite(node.useCount) ? Math.max(0, Math.trunc(node.useCount)) : 0,
    lastUsed: node.useCount > 0 && typeof node.timestamp === 'number' && Number.isFinite(node.timestamp) && node.timestamp > 0 ? node.timestamp : null,
  };
}

/** Relative day label for a real epoch-seconds timestamp; null whenever the timestamp is missing. */
export function formatSkillLastUsed(timestamp: number | null, nowSec: number = Date.now() / 1000): string | null {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0 || !Number.isFinite(nowSec)) return null;
  const days = Math.round(Math.max(0, (nowSec - timestamp) / 86_400));
  return days <= 0 ? '今日' : `${days}日前`;
}

export function BotSkillScreen({ navigation, route }: RootScreenProps<'BotSkill'>) {
  const { profile, name, path, expectedPath, error: blocked } = route.params;
  const client = useHermesClient();
  const { theme } = useTheme();
  const bot = useBot(profile);
  const surface = agentSurface(agentFaceColor(bot.meta.color, bot.face), theme);
  const [usage, setUsage] = useState<SkillUsage | null>(null);
  // A duplicate choice is editable only after GET returned a path matching that exact directory.
  const verified = useRef(false);
  useEffect(() => {
    let live = true;
    setUsage(null);
    if (blocked) return () => { live = false; };
    fetchMemoryGraph(client, profile).then((graph) => {
      if (live) setUsage(skillUsageFromGraph(graph, name));
    }, () => { if (live) setUsage(null); });
    return () => { live = false; };
  }, [client, profile, name, blocked]);
  const load = useCallback(async () => {
    verified.current = false;
    if (blocked) return { error: blocked };
    const options = {
      ...(path ? { path } : {}),
      ...(expectedPath ? { expectedPath } : {}),
    };
    const res = await loadSkillDocument(client, profile, name, Object.keys(options).length ? options : undefined);
    if ('exists' in res) verified.current = true;
    return res;
  }, [client, profile, name, path, expectedPath, blocked]);
  const save = useCallback(async (text: string) => {
    const refusal = skillSaveRefusal({ blocked, path, expectedPath, verified: verified.current });
    if (refusal) throw new DocumentSaveError(refusal);
    return saveSkillDocument(client, profile, name, text, path);
  }, [client, profile, name, path, expectedPath, blocked]);
  const lastUsed = usage ? formatSkillLastUsed(usage.lastUsed) : null;
  const more = usage ? (
    <View style={{ marginTop: 24, paddingTop: 18, borderTopWidth: 1, borderTopColor: theme.line }}>
      <PaperHeading first>このスキル</PaperHeading>
      <CardRow paper first label="使われた回数" value={`${usage.useCount}回`} />
      {lastUsed ? <CardRow paper label="最後に使った日" value={lastUsed} /> : null}
    </View>
  ) : undefined;
  return (
    <DocumentScreen
      key={`${profile}\0${name}\0${path ?? ''}\0${expectedPath ?? ''}\0${blocked ?? ''}`}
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
      more={more}
    />
  );
}
