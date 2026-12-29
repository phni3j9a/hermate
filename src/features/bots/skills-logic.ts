// profiles.describe gives directory names only. Even a unique directory can collide with another skill's
// declared name in the content API, so prefer the catalog directory for every identifiable skill.
import {
  fetchSkillCatalog, SKILL_DUPLICATE_UNIDENTIFIED_TEXT, SKILL_UNVERIFIED_SAVE_TEXT,
  type SkillCatalogEntry, type SkillClient,
} from '../../hermes/bots/skill-content-api';
import { UnsafeProfileTargetError } from '../../hermes/transport/profile-guard';
import type { ProfilesDescribeResult } from '../../hermes/vendor/gateway-contract.generated';

export type SkillMemoryClient = SkillClient & {
  readRpc<T>(method: string, params?: Record<string, unknown>): Promise<T>;
};

export type SkillDescribeRow = { name: string; enabled?: boolean };

export type SkillRowItem = {
  /** The directory name: the gateway's names-based switch key. */
  name: string;
  label: string;
  note?: string;
  on: boolean;
  /** Identifier sent to /api/skills/content as `name` (relative path for a disambiguated duplicate). */
  openName: string;
  /** Directory path from GET /api/skills (Hermes v1.1.2+), forwarded to content GET/PUT for the exact skill. */
  path?: string;
  /** Legacy relative path GET's resolved SKILL.md `path` must match (old gateways without a directory path). */
  expectedPath?: string;
  /** Japanese error shown instead of loading when this duplicate cannot be identified. */
  blocked?: string;
};

export type SkillListFilter = 'all' | 'on' | 'off';

export const SKILL_LIST_FILTERS: readonly { value: SkillListFilter; label: string }[] = [
  { value: 'all', label: 'すべて' },
  { value: 'on', label: 'オン' },
  { value: 'off', label: 'オフ' },
];

export type SkillFilterItem = Pick<SkillRowItem, 'name' | 'label' | 'note' | 'on'>;

/** Filter one tab's rows by name/label/note search and the on/off pills. Order and row objects stay untouched. */
export function filterSkillItems<T extends SkillFilterItem>(
  items: readonly T[], query: string, filter: SkillListFilter,
): T[] {
  const needle = query.trim().toLowerCase();
  return items.filter((item) => {
    if (filter === 'on' && !item.on) return false;
    if (filter === 'off' && item.on) return false;
    if (!needle) return true;
    return [item.label, item.name, item.note ?? ''].join(' ').toLowerCase().includes(needle);
  });
}

/** Toolset rows show only what `profiles.describe` actually returned: its tool count and description. */
export function toolsetNote(tool: { tool_count?: number; description?: string }): string | undefined {
  const parts: string[] = [];
  if (typeof tool.tool_count === 'number' && Number.isFinite(tool.tool_count) && tool.tool_count >= 0) {
    parts.push(`${tool.tool_count}個のツール`);
  }
  const description = tool.description?.trim();
  if (description) parts.push(description);
  return parts.length ? parts.join('・') : undefined;
}

/** MCP rows only know their transport from `profiles.describe`; the detail screen shows the rest. */
export function mcpTransportNote(transport?: string): string | undefined {
  if (!transport) return undefined;
  return transport === 'stdio' ? 'stdio' : 'HTTP';
}

export const SKILL_DUPLICATE_NOTE = '同名のスキルを区別できません';
export const SKILL_TARGET_AMBIGUOUS_TEXT =
  '同名のスキルがあるため、このスキルを特定できません。スキル一覧から操作してください。';
export const SKILL_TARGET_UNAVAILABLE_TEXT =
  'この Gateway ではスキルを特定できないため操作できません。Gateway を更新してからもう一度お試しください。';
export const SKILL_TARGET_UNIDENTIFIED_TEXT =
  'このスキルを一意に特定できないため操作できません。スキル一覧から操作してください。';

const dirNameOf = (name: string) => name.split('/').pop() ?? name;
/** Directory basename from the catalog `path` when present, else the load-name basename (old gateways). */
const catalogDirectoryName = (entry: SkillCatalogEntry): string => {
  if (typeof entry.path === 'string' && entry.path) {
    const base = entry.path.split(/[\\/]+/).filter(Boolean).at(-1);
    if (base && base !== '.' && base !== '..') return base;
  }
  return dirNameOf(entry.name);
};
const byName = (a: SkillCatalogEntry, b: SkillCatalogEntry) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const duplicateNote = (entry: SkillCatalogEntry, dirName: string) =>
  (entry.name === dirName ? entry.category ?? 'カテゴリなし' : entry.name);

/** Pure mapping: `catalog === null` leaves non-duplicates untouched and blocks every duplicate group. */
export function mapSkillRows(
  rows: readonly SkillDescribeRow[], catalog: readonly SkillCatalogEntry[] | null,
  unresolved = SKILL_DUPLICATE_UNIDENTIFIED_TEXT,
): SkillRowItem[] {
  const groups = new Map<string, number[]>();
  rows.forEach((row, index) => {
    const list = groups.get(row.name);
    if (list) list.push(index);
    else groups.set(row.name, [index]);
  });
  const out: Array<SkillRowItem | undefined> = new Array(rows.length);
  for (const [dirName, indices] of groups) {
    const candidates = catalog?.filter((entry) => catalogDirectoryName(entry) === dirName) ?? [];
    if (indices.length === 1 && candidates.length <= 1) {
      const row = rows[indices[0]];
      const entry = candidates[0];
      out[indices[0]] = { name: dirName, label: dirName, on: row.enabled !== false,
        openName: entry?.path ? entry.name : dirName, ...(entry?.path ? { path: entry.path } : {}) };
      continue;
    }
    const uniqueNames = new Set(candidates.map((entry) => entry.name)).size === candidates.length;
    const paths = candidates.flatMap((entry) => entry.path ? [entry.path] : []);
    const resolved = candidates.length === indices.length && new Set(paths).size === paths.length
      && (uniqueNames || paths.length === candidates.length)
      ? [...candidates].sort(byName)
      : null;
    indices.forEach((rowIndex, position) => {
      const row = rows[rowIndex];
      if (resolved) {
        const entry = resolved[position];
        const path = typeof entry.path === 'string' && entry.path ? entry.path : undefined;
        out[rowIndex] = {
          name: dirName, label: dirName, note: uniqueNames ? duplicateNote(entry, dirName) : path, on: row.enabled !== false,
          openName: entry.name,
          ...(path ? { path } : { expectedPath: entry.name }),
        };
      } else {
        out[rowIndex] = {
          name: dirName, label: dirName, note: SKILL_DUPLICATE_NOTE, on: row.enabled !== false,
          openName: dirName, blocked: unresolved,
        };
      }
    });
  }
  return out as SkillRowItem[];
}

export async function loadSkillRows(
  client: SkillClient, profile: string, rows: readonly SkillDescribeRow[],
): Promise<SkillRowItem[]> {
  if (!rows.length) return [];
  let catalog: SkillCatalogEntry[] | null = null;
  let unresolved = SKILL_DUPLICATE_UNIDENTIFIED_TEXT;
  try {
    catalog = await fetchSkillCatalog(client, profile);
  } catch (e) {
    if (e instanceof UnsafeProfileTargetError) unresolved = e.message;
    catalog = null;
  }
  return mapSkillRows(rows, catalog, unresolved);
}

/** Why a save must be refused for this screen: a blocked choice, or a duplicate never verified by GET's path. */
export function skillSaveRefusal(input: {
  blocked?: string; path?: string; expectedPath?: string; verified: boolean;
}): string | null {
  if (input.blocked) return input.blocked;
  if ((input.path || input.expectedPath) && !input.verified) return SKILL_UNVERIFIED_SAVE_TEXT;
  return null;
}

/** Memory star map actions: the graph names a skill by its declared name only, so require one catalog row
 *  with that load name AND one directory with that name in `profiles.describe` (which lists hidden copies
 *  the catalog omits). A declared name that differs from its directory (no matching dir row) cannot be
 *  linked to the graph node, so it is refused rather than guessed. */
export async function verifyMemorySkill(
  client: SkillMemoryClient, profile: string, name: string,
): Promise<{ ok: true; path?: string } | { ok: false; message: string }> {
  let catalog: SkillCatalogEntry[];
  try {
    catalog = await fetchSkillCatalog(client, profile);
  } catch (e) {
    return {
      ok: false,
      message: e instanceof UnsafeProfileTargetError ? e.message : SKILL_TARGET_UNAVAILABLE_TEXT,
    };
  }
  const matches = catalog.filter((entry) => entry.name === name);
  if (matches.length !== 1) {
    return { ok: false, message: SKILL_TARGET_AMBIGUOUS_TEXT };
  }
  let described: ProfilesDescribeResult;
  try {
    described = await client.readRpc<ProfilesDescribeResult>('profiles.describe', { name: profile });
  } catch (e) {
    return {
      ok: false,
      message: e instanceof UnsafeProfileTargetError ? e.message : SKILL_TARGET_UNAVAILABLE_TEXT,
    };
  }
  const skills = Array.isArray(described?.skills) ? described.skills : null;
  if (!skills || skills.some((row) => !row || typeof row.name !== 'string')) {
    return { ok: false, message: SKILL_TARGET_UNAVAILABLE_TEXT };
  }
  const dirs = skills.filter((row) => row.name === name).length;
  if (dirs > 1) return { ok: false, message: SKILL_TARGET_AMBIGUOUS_TEXT };
  if (dirs !== 1) return { ok: false, message: SKILL_TARGET_UNIDENTIFIED_TEXT };
  const entry = matches[0];
  if (catalogDirectoryName(entry) !== name) return { ok: false, message: SKILL_TARGET_UNIDENTIFIED_TEXT };
  return entry.path ? { ok: true, path: entry.path } : { ok: true };
}
