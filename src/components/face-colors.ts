// Which face a name gets and its colours per theme. Pure TS (no React Native) so it can be checked with bun.
import { AGENT_PALETTE, agentColor, normalizeAgentColor, type Theme } from '../theme/tokens';
import { FACES, type FaceName } from './faces';

/** The faces an unknown name is spread over (ren-thinking is a state of ren, not a face of its own). */
const POOL = ['haru', 'ren', 'yui', 'tomo', 'tsumugi', 'sora'] as const satisfies readonly FaceName[];

/** The face key for a face key or any Bot / profile name (the same name always gets the same face). */
export function faceOf(name = ''): FaceName {
  const key = name.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(FACES, key)) return key as FaceName;
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return POOL[h % POOL.length];
}

/** Head and eye colours: an explicit palette colour wins, otherwise the face's stable palette colour. */
export function faceColors(face: FaceName, theme: Theme, color?: unknown): { head: string; eyes: string } {
  const light = normalizeAgentColor(color) ?? AGENT_PALETTE.find(c => c.name === FACES[face].color)!.light;
  return { head: agentColor(light, theme.dark), eyes: theme.dark ? theme.bg : theme.fg };
}
