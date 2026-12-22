// The colours an Agent lends to its surroundings, all mixed from its face (face-colors.ts): the flat field behind the
// face, the words said to it, and the button that sends them. Pure TS (no React Native) so it can be checked with bun.
import { mix, type Theme } from '../theme/tokens';
import { faceColors } from './face-colors';
import type { FaceName } from './faces';

export interface AgentPalette {
  /** The face itself; also the disc of the send button. */
  head: string;
  /** The eyes; also the mark on that disc. */
  eyes: string;
  /** The flat colour behind the face and at the top of its chat. */
  field: string;
  /** `field` at no opacity (a gradient's end; plain `transparent` would grey the fade). */
  field0: string;
  /** What the person said to it. */
  bubble: string;
}

const clear = (hex: string) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')}, 0)`;

export function agentPalette(face: FaceName, theme: Theme): AgentPalette {
  const { head, eyes } = faceColors(face, theme);
  const field = mix(head, theme.bg, theme.dark ? 0.3 : 0.46);
  return { head, eyes, field, field0: clear(field), bubble: mix(head, theme.bg, theme.dark ? 0.28 : 0.4) };
}
