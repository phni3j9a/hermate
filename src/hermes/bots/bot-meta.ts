import { isOwnProfileAlias } from '../transport/profile-guard';
import type { ProfileRow } from '../transport/client';
import type { ProfilesConfigureResult } from '../vendor/gateway-contract.generated';
import { faceOf } from '../../components/face-colors';
import { FACES } from '../../components/faces';
import { normalizeOutline } from '../../components/face-shapes';
import { normalizeAgentColor } from '../../theme/tokens';

export const BOT_META_KEY = 'hermes-bots';
export interface BotMeta {
  title?: string; description?: string; shape?: string; color?: string; outline?: number[]; custom?: boolean;
  imageKind?: 'photo' | 'shape'; pinned?: boolean; hidden?: boolean; sectionId?: string | null;
  sectionName?: string | null; created?: number; [k: string]: unknown;
}
function rawBotMeta(row: ProfileRow | undefined): Record<string, unknown> {
  const raw = row?.ui_meta?.[BOT_META_KEY];
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
}
function cleanBotMeta(m: BotMeta): BotMeta {
  for (const key of ['title', 'description', 'shape', 'sectionId', 'sectionName']) {
    if (typeof m[key] !== 'string' && !(key.startsWith('section') && m[key] === null)) delete m[key];
  }
  if ('color' in m) {
    const color = normalizeAgentColor(m.color);
    if (color) m.color = color; else delete m.color;
  }
  if ('outline' in m) {
    const outline = normalizeOutline(m.outline);
    if (outline) m.outline = outline; else delete m.outline;
  }
  for (const key of ['custom', 'pinned', 'hidden']) if (typeof m[key] !== 'boolean') delete m[key];
  if (m.imageKind !== 'photo' && m.imageKind !== 'shape') delete m.imageKind;
  if (!Number.isFinite(m.created)) delete m.created;
  return m;
}
export function readBotMeta(row: ProfileRow | undefined): BotMeta {
  return cleanBotMeta({ ...rawBotMeta(row) });
}
export function metaRevision(row: ProfileRow | undefined) {
  const rev = row?.ui_meta_revisions?.[BOT_META_KEY];
  return typeof rev === 'number' && Number.isInteger(rev) && rev >= 0 ? rev : null;
}
export function displayName(row: ProfileRow, meta = readBotMeta(row)) {
  return meta.title?.trim() || row.display_name?.trim() || row.name.trim();
}
export function botTag(row: ProfileRow, meta = readBotMeta(row)) {
  return row.description?.trim() || meta.description?.trim() || '';
}
export function faceKeyOf(row: ProfileRow, meta = readBotMeta(row)) {
  return meta.custom && meta.shape && Object.prototype.hasOwnProperty.call(FACES, meta.shape) ? meta.shape : faceOf(row.name);
}
export function slugifyProfileName(value: string) {
  const slug = value.normalize('NFC').replace(/[\p{L}\p{N}]/gu, ch => {
    const base = ch.normalize('NFKD').replace(/\p{M}+/gu, '');
    return /^[a-zA-Z0-9]+$/.test(base) ? base : `-u${ch.codePointAt(0)!.toString(16)}-`;
  }).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/-+/g, '-').replace(/^[-_]+|[-_]+$/g, '');
  if (slug.length <= 64) return slug;
  const cut = slug.slice(0, 64);
  const boundary = slug[64] === '-' ? 64 : cut.lastIndexOf('-');
  return (boundary > 0 ? cut.slice(0, boundary) : cut).replace(/[-_]+$/, '');
}
export function botProfileIdentity(name: string) {
  const title = name.trim();
  return { slug: slugifyProfileName(title), title: /[^\x00-\x7f]/.test(title) ? title : '' };
}
export const PROFILE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** Names Hermes refuses for a new profile (hermes_cli/profiles.py `_RESERVED_NAMES`). */
export const RESERVED_PROFILE_NAMES = new Set(['hermes', 'default', 'test', 'tmp', 'root', 'sudo']);
export const PROFILE_NAME_PROBLEMS = {
  invalid: '名前に使えない文字があります',
  reserved: 'この名前は予約されているため使えません',
  exists: '同じ名前の Agent がすでにあります',
} as const;
/** Why `slug` (botProfileIdentity's, so trimmed and lowercased) cannot name a new Bot, or null. */
export function profileNameProblem(slug: string, existing: readonly string[] = []): keyof typeof PROFILE_NAME_PROBLEMS | null {
  if (!PROFILE_NAME_RE.test(slug)) return 'invalid';
  // Even a valid Hermes name must be addressable by the HTTP config API.
  if (RESERVED_PROFILE_NAMES.has(slug) || isOwnProfileAlias(slug)) return 'reserved';
  return existing.includes(slug) ? 'exists' : null;
}
export interface BotMetaDeps {
  listProfiles(): Promise<ProfileRow[]>;
  configure(params: Record<string, unknown>): Promise<ProfilesConfigureResult>;
}
export class BotMetaError extends Error {
  constructor(public reason: 'missing' | 'conflict' | 'not_applied') { super(reason); }
}
export async function saveBotMeta(deps: BotMetaDeps, name: string, patch: Partial<BotMeta>): Promise<BotMeta> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = (await deps.listProfiles()).find(r => r.name === name);
    if (!row) throw new BotMetaError('missing');
    const raw = rawBotMeta(row);
    const next = cleanBotMeta({ ...raw, ...patch });
    delete next.image;
    delete next.chat;
    for (const key of Object.keys(patch)) if (patch[key] === undefined) delete next[key];
    // This RPC replaces the namespace. Don't erase a look from another client just because we can't draw it.
    const stored: Record<string, unknown> = { ...next };
    for (const key of ['color', 'outline']) if (!(key in patch) && key in raw) stored[key] = raw[key];
    const rev = metaRevision(row);
    const result = await deps.configure({ name, ui_meta: { [BOT_META_KEY]: stored },
      ...(rev !== null && { ui_meta_expected_revisions: { [BOT_META_KEY]: rev } }) });
    if (result.applied?.ui_meta_conflicts) continue;
    if (result.applied?.ui_meta !== true) throw new BotMetaError('not_applied');
    return next;
  }
  throw new BotMetaError('conflict');
}
