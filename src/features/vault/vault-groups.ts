// Pure grouping / owner / copy rules for the vault's cross-agent view and detail page.
// Only local copies with identical public metadata are bundled; external items, same-owner duplicates and
// different kinds stay separate. A failed or stale profile load is never treated as "does not own it".
import { TEST_PROFILE, type ProfileRow } from '../../hermes/transport/client';
import type { VaultEntry } from '../../hermes/vault/vault-api';
import { vaultReplaceSeed } from './vault-replace';
import { vaultKindTabs } from './vault-ui-logic';

/** Sentinel selected in the owner picker for the cross-agent view (never sent to the server as a profile). */
export const VAULT_ALL_OWNERS = '\u0000all-vault-owners';

/** Deduped real profile rows: never invent a profile or repeat one name. */
export function dedupeProfiles(profiles: readonly ProfileRow[]): ProfileRow[] {
  const seen = new Set<string>();
  const rows: ProfileRow[] = [];
  for (const row of profiles) {
    const name = typeof row?.name === 'string' ? row.name : '';
    if (!name.trim() || seen.has(name)) continue;
    seen.add(name);
    rows.push(row);
  }
  return rows;
}

export function vaultProfileNames(profiles: readonly ProfileRow[]): string[] {
  return dedupeProfiles(profiles).map((row) => row.name);
}

export interface VaultOwnerResolution {
  mode: 'all' | 'profile';
  /** Value for CrewPicker: VAULT_ALL_OWNERS or the profile name. */
  owner: string;
  /** The single profile in profile mode (null in all mode). */
  profile: string | null;
  names: string[];
  /** True when the cross-agent view is available (non-test, 2+ real profiles). */
  canAll: boolean;
}

// Managers can target only one owner. Preserve the Hub's default profile even when it isn't first.
export function resolveVaultProfile(
  profiles: readonly ProfileRow[], route: { profile?: string } | undefined, options: { testMode?: boolean } = {},
): string {
  const { profile, names } = resolveVaultOwner(profiles, route, options);
  return profile ?? (names.includes('default') ? 'default' : names[0]);
}

/**
 * Resolves the owner selection: test mode is a single test profile; non-test with 2+ real profiles defaults to
 * `すべて`, an explicit real profile opens that one, and 0/1 real profile stays on a single profile.
 */
export function resolveVaultOwner(
  profiles: readonly ProfileRow[],
  route: { profile?: string } | undefined,
  options: { testMode?: boolean } = {},
): VaultOwnerResolution {
  const names = options.testMode ? [TEST_PROFILE] : vaultProfileNames(profiles);
  const canAll = names.length >= 2;
  const requested = route?.profile;
  if (requested && (!names.length || names.includes(requested))) {
    return { mode: 'profile', owner: requested, profile: requested, names, canAll };
  }
  if (canAll) return { mode: 'all', owner: VAULT_ALL_OWNERS, profile: null, names, canAll };
  const profile = names[0] ?? 'default';
  return { mode: 'profile', owner: profile, profile, names, canAll };
}

/** The public metadata identity of a local item. Secrets are never present on a VaultEntry. */
export function publicVaultSignature(entry: VaultEntry): string | null {
  if (!entry.local || entry.backend !== 'local' || entry.kind === 'other') return null;
  return JSON.stringify([
    entry.kind, entry.label, entry.origin ?? '', entry.host ?? '', entry.identifier ?? '', !!entry.hasOtp,
  ]);
}

export interface VaultOwnerEntry {
  profile: string;
  entry: VaultEntry;
}

export interface VaultGroupedRow {
  key: string;
  kind: VaultEntry['kind'];
  primary: VaultOwnerEntry;
  entries: VaultOwnerEntry[];
  owners: string[];
  local: boolean;
  grouped: boolean;
}

/**
 * Cross-agent rows: local items with the same kind + public metadata and one copy per distinct owner become one
 * row with all owner copies. External items, different metadata / kinds, and same-owner duplicates each stay as
 * their own single row (nothing is hidden or merged).
 */
export function groupVaultEntries(
  items: readonly VaultOwnerEntry[],
  profileOrder: readonly string[],
): VaultGroupedRow[] {
  const order = new Map(profileOrder.map((profile, i) => [profile, i]));
  const rank = (name: string) => order.get(name) ?? Number.MAX_SAFE_INTEGER;
  const rows: VaultGroupedRow[] = [];
  const localBuckets = new Map<string, VaultOwnerEntry[]>();

  const single = (item: VaultOwnerEntry): VaultGroupedRow => ({
    key: `s:${item.profile}:${item.entry.id}`,
    kind: item.entry.kind,
    primary: item,
    entries: [item],
    owners: [item.profile],
    local: item.entry.local,
    grouped: false,
  });

  for (const item of items) {
    const signature = publicVaultSignature(item.entry);
    if (!signature) {
      rows.push(single(item));
      continue;
    }
    const bucket = localBuckets.get(signature);
    if (bucket) bucket.push(item); else localBuckets.set(signature, [item]);
  }

  for (const [signature, bucket] of localBuckets) {
    // A duplicate makes pairing ambiguous. Keep every item separately addressable.
    if (bucket.length === 1 || new Set(bucket.map((item) => item.profile)).size !== bucket.length) {
      for (const item of bucket) rows.push(single(item));
      continue;
    }
    const entries = [...bucket].sort((a, b) => rank(a.profile) - rank(b.profile));
    const owners = entries.map((item) => item.profile);
    rows.push({
      key: `g:${signature}`,
      kind: entries[0].entry.kind,
      primary: entries[0],
      entries,
      owners,
      local: true,
      grouped: true,
    });
  }

  return rows.sort((a, b) => {
    const ae = a.primary.entry;
    const be = b.primary.entry;
    return ae.label.localeCompare(be.label, 'ja')
      || ae.kind.localeCompare(be.kind)
      || ae.host.localeCompare(be.host)
      || (ae.identifier ?? '').localeCompare(be.identifier ?? '', 'ja')
      || rank(a.primary.profile) - rank(b.primary.profile)
      || a.key.localeCompare(b.key);
  });
}

/** Kind + case-insensitive search over the public row metadata. */
export function filterVaultRows(
  rows: readonly VaultGroupedRow[],
  kind: VaultEntry['kind'],
  q = '',
): VaultGroupedRow[] {
  const needle = q.trim().toLowerCase();
  return rows.filter((row) => {
    const entry = row.primary.entry;
    if (entry.kind !== kind) return false;
    if (!needle) return true;
    return [entry.label, entry.host, entry.identifier ?? ''].some((text) => text.toLowerCase().includes(needle));
  });
}

/** Kind tab labels / counts for grouped rows (one row counts as one visible item). */
export function vaultKindTabsFromRows(rows: readonly VaultGroupedRow[]) {
  return vaultKindTabs(rows.map((row) => row.primary.entry));
}

/** Faces shown in a row / storage list plus the overflow count (`+N`). */
export function vaultMiniFaces(owners: readonly string[], max = 3): { shown: string[]; overflowCount: number } {
  const unique = [...new Set(owners)];
  const shown = unique.slice(0, Math.max(0, max));
  return { shown, overflowCount: unique.length - shown.length };
}

/** Never widen a destructive action beyond the exact row shown in the cross-agent list. */
export function vaultGroupCopies(
  items: readonly VaultOwnerEntry[], current: VaultOwnerEntry, profileOrder: readonly string[],
): VaultOwnerEntry[] {
  const signature = publicVaultSignature(current.entry);
  if (!signature) return [current];
  const matches = items.filter((item) => publicVaultSignature(item.entry) === signature);
  if (!matches.some((item) => item.profile === current.profile && item.entry.id === current.entry.id)) return [current];
  return groupVaultEntries(matches, profileOrder).find((row) => row.grouped)?.entries ?? [current];
}

export interface VaultLoadState {
  profile: string;
  data: readonly VaultEntry[] | null;
  error: string | null;
  fresh: boolean;
}

export interface VaultCopyInfo {
  eligible: boolean;
  owners: string[];
  /** Freshly confirmed profiles without a copy: initial/selectable destinations for "別のエージェントにも追加". */
  unowned: string[];
  /** Profiles whose ownership could not be confirmed (failed/stale load) — never counted as unowned. */
  unknown: string[];
  allFresh: boolean;
}

/**
 * Who already holds this local item and which profiles can safely receive a copy. A profile that failed or has not
 * been freshly loaded is `unknown`, never `unowned`, and blocks offering the action until every profile is known.
 */
export function vaultCopyInfo(
  profiles: readonly ProfileRow[],
  states: readonly VaultLoadState[],
  entry: VaultEntry,
  options: { testMode?: boolean } = {},
): VaultCopyInfo {
  const names = vaultProfileNames(profiles);
  const byProfile = new Map(states.map((state) => [state.profile, state]));
  const signature = publicVaultSignature(entry);
  const owners: string[] = [];
  const unowned: string[] = [];
  const unknown: string[] = [];
  for (const profile of names) {
    const state = byProfile.get(profile);
    const data = state?.data ?? null;
    const fresh = !!state && state.fresh && !state.error && data !== null;
    const hasMatch = !!signature && !!data?.some((item) => item.local && publicVaultSignature(item) === signature);
    if (hasMatch) owners.push(profile);
    if (!fresh) unknown.push(profile);
    else if (!hasMatch) unowned.push(profile);
  }
  const allFresh = names.length > 0 && !unknown.length;
  const eligible = !options.testMode && entry.local && signature !== null && allFresh && unowned.length > 0;
  return { eligible, owners, unowned, unknown, allFresh };
}

export const vaultCopySeed = (entry: VaultEntry) => entry.local ? vaultReplaceSeed(entry) : null;

export function vaultCopyNote(entry: Pick<VaultEntry, 'kind' | 'hasOtp'>): string {
  const what = entry.kind === 'login' ? 'パスワード' : entry.kind === 'payment' ? 'カード番号や名義など' : '住所';
  return `サーバーから秘密の情報は取得できません。${what}を再入力すると、選択したエージェントの保管庫に追加できます。`
    + (entry.hasOtp ? '\nワンタイムコード（OTP）は引き継げません。' : '');
}

export const VAULT_ADD_TO_OTHERS_LABEL = '別のエージェントにも追加';
export const VAULT_COPY_UNOWNED_NOTE = 'すでに持っているエージェントは選べません。未所持のエージェントだけを表示しています。';
