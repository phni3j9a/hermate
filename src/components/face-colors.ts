// Which face a name gets and its colours per theme. Pure TS (no React Native) so it can be checked with bun.
import { ACCENTS, hue, mix, type Theme } from '../theme/tokens';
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

/** Head and eye colours (build.py face_colors): the head moved to the nearest accent by hue, then softened. */
export function faceColors(face: FaceName, theme: Theme): { head: string; eyes: string } {
  const h = FACES[face].hue;
  const dist = (a: (typeof ACCENTS)[number]) => {
    const d = Math.abs(hue(theme[a]) - h);
    return Math.min(d, 360 - d);
  };
  const near = ACCENTS.reduce((best, a) => (dist(a) < dist(best) ? a : best));
  // '#FFFFFF' is the formula constant of face_colors() (the accent half-way to white), not a UI colour.
  return theme.dark
    ? { head: mix(theme[near], theme.bg, 0.88), eyes: theme.bg }
    : { head: mix(theme[near], '#FFFFFF', 0.5), eyes: theme.fg };
}

