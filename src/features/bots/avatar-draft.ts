// The look being edited, shared by BotEdit and Avatar until BotEdit saves it. Keyed by profile ('' = the new Bot).
import { onAccountChange } from '../../storage/account-data';
import { useSyncExternalStore } from 'react';
import { FACES } from '../../components/faces';
import { SHAPES, normalizeOutline } from '../../components/face-shapes';
import type { BotMeta } from '../../hermes/bots/bot-meta';
import { AGENT_PALETTE, normalizeAgentColor } from '../../theme/tokens';

export interface AvatarDraft {
  /** The chosen face key (used while `custom`). */
  face: string;
  /** The face stays fixed; otherwise it follows the name (`auto`). */
  custom: boolean;
  /** undefined = the picture is unchanged, null = remove it, string = a new PNG data URL. */
  image?: string | null;
  /** The face the name gives (BotEdit keeps it current as the name is typed). */
  auto?: string;
  /** `<name — description>` for the default image prompt. */
  who?: string;
  /** Picking a named face replaces a saved freehand contour, even if their base face keys match. */
  clearOutline?: boolean;
  /** A freehand 48-point contour to save (undefined = unchanged, null = remove). */
  outline?: number[] | null;
  /** Chosen agent colour (palette light hex) to save; undefined = unchanged. */
  color?: string;
}

const drafts = new Map<string, AvatarDraft>();
onAccountChange(() => drafts.clear());
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const notify = () => { for (const l of listeners) l(); };

/** The face to draw for a draft (a picture, when there is one, is drawn instead). */
export const shownFace = (d: AvatarDraft) => (d.custom ? d.face : d.auto ?? d.face);

export function getAvatarDraft(key: string): AvatarDraft | undefined { return drafts.get(key); }
export function setAvatarDraft(key: string, patch: Partial<AvatarDraft>) {
  drafts.set(key, { face: 'haru', custom: false, ...drafts.get(key), ...patch });
  notify();
}
export function clearAvatarDraft(key: string) {
  if (drafts.delete(key)) notify();
}
export function useAvatarDraft(key: string): AvatarDraft | undefined {
  return useSyncExternalStore(subscribe, () => drafts.get(key));
}

/** The palette light colour a Bot wears: an explicit colour, else its face's default. */
export function agentFaceColor(color: unknown, face: string): string {
  const explicit = normalizeAgentColor(color);
  if (explicit) return explicit;
  const name = Object.prototype.hasOwnProperty.call(FACES, face) ? FACES[face as keyof typeof FACES].color : undefined;
  return AGENT_PALETTE.find((entry) => entry.name === name)?.light ?? AGENT_PALETTE[0].light;
}

export interface ResolvedAvatarLook {
  /** The face key to draw when no freehand outline replaces it. */
  face: string;
  /** Palette light hex for faces and pale surfaces. */
  color: string;
  /** The active freehand contour, when one is being previewed. */
  outline?: number[];
  /** The face stays fixed (pinned, or a freehand contour is in use). */
  fixed: boolean;
}

/** What the draft shows now, over the Bot's saved look. */
export function resolveAvatarLook(meta: Pick<BotMeta, 'color' | 'outline' | 'custom'>, draft: AvatarDraft, auto: string): ResolvedAvatarLook {
  const face = shownFace({ ...draft, auto });
  const color = agentFaceColor(draft.color ?? meta.color, face);
  const outline = draft.outline !== undefined
    ? normalizeOutline(draft.outline) ?? undefined
    : draft.clearOutline ? undefined : normalizeOutline(meta.outline);
  return { face, color, outline, fixed: draft.custom || !!outline };
}

export interface AvatarLookPatch {
  meta: Partial<BotMeta>;
  /** undefined = leave the asset alone; null = clear it; string = a new PNG data URL. */
  image?: string | null;
}

/** What saving the draft changes in BotMeta (and the avatar asset); untouched fields stay out. */
export function avatarLookPatch({ meta, draft, initial, auto }: {
  meta: Pick<BotMeta, 'color' | 'outline' | 'custom' | 'shape'>;
  draft: AvatarDraft;
  initial: Pick<AvatarDraft, 'face' | 'custom'>;
  auto: string;
}): AvatarLookPatch {
  const patch: Partial<BotMeta> = {};
  const face = shownFace({ ...draft, auto });
  const touched = draft.custom !== initial.custom || (draft.custom && draft.face !== initial.face);
  if (touched) {
    patch.custom = draft.custom;
    patch.shape = draft.custom ? draft.face : face;
  }
  const color = normalizeAgentColor(draft.color);
  if (color && color !== normalizeAgentColor(meta.color)) patch.color = color;
  const outline = draft.outline !== undefined && draft.outline !== null ? normalizeOutline(draft.outline) : undefined;
  if (outline) patch.outline = [...outline];
  else if ((draft.outline === null || draft.clearOutline) && meta.outline) patch.outline = undefined;
  const result: AvatarLookPatch = { meta: patch };
  if (draft.image !== undefined) {
    result.image = draft.image;
    patch.imageKind = draft.image ? 'photo' : 'shape';
  }
  return result;
}

/** A random shape and colour different from the current ones (the mock's dice). */
export function randomAvatarLook(face: string, color: string, rng: () => number = Math.random): { face: string; color: string } {
  const shapes = Object.keys(SHAPES).filter((key) => key !== face);
  const current = normalizeAgentColor(color);
  const colors = AGENT_PALETTE.filter((entry) => entry.light !== current);
  const pick = <T,>(list: readonly T[], fallback: T): T => (list.length ? list[Math.floor(Math.min(0.999999, Math.max(0, rng())) * list.length)]! : fallback);
  return {
    face: pick(shapes, face) as string,
    color: pick(colors, AGENT_PALETTE[0]).light,
  };
}
