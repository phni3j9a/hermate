// Loads each Agent's SOUL.md and skill catalog for Ask inference. Reads stay out of the UI path: name, role and
// description already pick a recipient, then SOUL / skills refine it once they arrive. Failures are ignored.
import { useEffect, useState } from 'react';
import { useHermesClient } from '../../hermes/client-context';
import { fetchSoul } from '../../hermes/bots/soul-api';
import { fetchSkillCatalog } from '../../hermes/bots/skill-content-api';
import { readBotMeta } from '../../hermes/bots/bot-meta';
import type { ProfileRow } from '../../hermes/transport/client';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import type { AskCandidate } from './ask-logic';

export interface AskExtra {
  soul?: string;
  skills?: AskCandidate['skills'];
}
const cache = new Map<string, AskExtra>();
onAccountChange(() => cache.clear());

const LIMIT = 3;

export function useAskExtras(profiles: readonly ProfileRow[], active: boolean): Record<string, AskExtra> {
  const client = useHermesClient();
  const [extras, setExtras] = useState<Record<string, AskExtra>>({});
  const key = active
    ? profiles.filter((row) => !readBotMeta(row).hidden).map((row) => row.name).join('\n')
    : '';

  useEffect(() => {
    if (!key) return;
    const owner = currentAccount();
    const names = key.split('\n');
    let live = true;
    const queue = names.filter((name) => !cache.has(name));
    const seed: Record<string, AskExtra> = {};
    for (const name of names) {
      const hit = cache.get(name);
      if (hit) seed[name] = hit;
    }
    if (Object.keys(seed).length) setExtras((old) => ({ ...old, ...seed }));

    let next = 0;
    async function work() {
      while (live && next < queue.length) {
        const name = queue[next++];
        const [soul, skills] = await Promise.all([
          fetchSoul(client, name).then((doc) => doc.content).catch(() => undefined),
          fetchSkillCatalog(client, name).catch(() => undefined),
        ]);
        if (!live || owner !== currentAccount()) return;
        const extra: AskExtra = {
          ...(soul !== undefined ? { soul } : {}),
          ...(skills !== undefined ? { skills: skills.map((s) => ({ name: s.name, description: s.description })) } : {}),
        };
        if (soul !== undefined || skills !== undefined) cache.set(name, extra);
        setExtras((old) => ({ ...old, [name]: extra }));
      }
    }
    for (let i = 0; i < Math.min(LIMIT, queue.length); i++) void work();
    return () => { live = false; };
  }, [client, key]);

  return extras;
}
