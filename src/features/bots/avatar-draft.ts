// The look being edited, shared by BotEdit and Avatar until BotEdit saves it. Keyed by profile ('' = the new Bot).
import { onAccountChange } from '../../storage/account-data';
import { useSyncExternalStore } from 'react';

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
