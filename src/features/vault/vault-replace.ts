// Pure rules of replacing a local vault item: Hermes has no update RPC, so a replacement is `vault.add` (a new id)
// followed by an explicit confirmation and identity check before `vault.remove` deletes the old id. The old item is
// never removed automatically on cancel, failure, an unknown/add-same-id response, a changed owner or a missing old
// item. No React Native imports, so `bun poc/test-vault-ui.ts` can check every guard without a device or a server.
import type { VaultEntry } from '../../hermes/vault/vault-api';
import type { VaultKind } from '../../hermes/vendor/gateway-contract.generated';

export interface VaultReplaceContext {
  testMode?: boolean;
  demo?: boolean;
}

/** Why replacing is unavailable (Japanese), or null when this local item can be replaced. */
export function vaultReplaceBlock(
  entry: Pick<VaultEntry, 'local' | 'kind' | 'hasOtp'>,
  context: VaultReplaceContext = {},
): string | null {
  if (context.testMode) return 'テスト中は入れ替えられません';
  if (context.demo) return 'デモモードでは入れ替えられません';
  if (!entry.local) return '外部のパスワード管理の項目は、ここでは入れ替えられません';
  if (entry.kind === 'other') return 'この種類の項目は入れ替えられません';
  if (entry.hasOtp) return 'OTP（ワンタイムコード）は引き継げないため、この項目は入れ替えられません';
  return null;
}

export interface VaultReplaceSeed {
  kind: VaultKind;
  label: string;
  site: string;
  identifier: string;
}

/**
 * The public metadata copied into the replacement form. Secrets are never in `VaultEntry`, and non-login kinds do
 * not carry an identifier. The kind is fixed to the old item's kind.
 */
export function vaultReplaceSeed(entry: VaultEntry): VaultReplaceSeed | null {
  if (entry.kind === 'other') return null;
  return {
    kind: entry.kind,
    label: entry.label,
    site: entry.origin ?? entry.host,
    identifier: entry.kind === 'login' ? entry.identifier ?? '' : '',
  };
}

export const VAULT_REPLACE_KEEP_OLD =
  '元の項目は削除していません。保存できたか分からないときは、保管庫に項目が増えていないか確認してください。';

export const VAULT_REPLACE_BOTH_REMAIN = '途中でやめたり削除に失敗すると、両方の項目が残ることがあります。';

export type VaultReplaceAddResult =
  | { status: 'saved'; newId: string }
  | { status: 'same-id' }
  | { status: 'unknown' }
  | { status: 'failed'; error: unknown };

/** The add half of a replace. Only a distinct, non-empty id counts as saved; the old item is never touched here. */
export async function addReplacementVaultItem(
  add: () => Promise<{ id?: unknown } | null | undefined>,
  oldId: string,
): Promise<VaultReplaceAddResult> {
  try {
    const result = await add();
    const id = result && typeof result === 'object' && typeof result.id === 'string' ? result.id : '';
    if (!id.trim()) return { status: 'unknown' };
    if (id === oldId) return { status: 'same-id' };
    return { status: 'saved', newId: id };
  } catch (error) {
    return { status: 'failed', error };
  }
}

export type VaultReplaceGuard =
  | 'ok' | 'same-id' | 'profile-changed' | 'owner-changed' | 'unverified'
  | 'old-missing' | 'old-changed' | 'new-missing' | 'new-mismatch';

export interface VaultReplaceOldSnapshot {
  id: string;
  kind: VaultEntry['kind'];
  local: boolean;
  backend: string;
}

export interface VaultReplaceCurrent {
  profile: string;
  owner: string;
  /** A fresh list of the same profile, or null when it could not be read. */
  entries: readonly VaultEntry[] | null;
}

/** Checks every safety boundary just before the old item may be removed. */
export function vaultReplaceGuard(
  old: VaultReplaceOldSnapshot,
  newId: string,
  profile: string,
  owner: string,
  current: VaultReplaceCurrent,
): VaultReplaceGuard {
  if (!newId || newId === old.id) return 'same-id';
  if (current.profile !== profile) return 'profile-changed';
  if (current.owner !== owner) return 'owner-changed';
  if (!current.entries) return 'unverified';
  const found = current.entries.find((e) => e.id === old.id);
  if (!found) return 'old-missing';
  if (found.kind !== old.kind || !found.local || found.backend !== old.backend || found.hasOtp) return 'old-changed';
  const fresh = current.entries.find((e) => e.id === newId);
  if (!fresh) return 'new-missing';
  if (fresh.kind !== old.kind || !fresh.local) return 'new-mismatch';
  return 'ok';
}

/** What to tell the user when the old item was not removed before `vault.remove`. */
export function vaultReplaceGuardMessage(reason: VaultReplaceGuard): string {
  switch (reason) {
    case 'same-id':
      return 'サーバーから元と同じ ID が返ったため、元の項目は削除しませんでした。保管庫を確認してください。';
    case 'profile-changed':
    case 'owner-changed':
      return '保管庫の持ち主が変わったため、元の項目は削除しませんでした。新しい項目は保存されています。';
    case 'old-missing':
      return '元の項目が見つからなくなったため、削除しませんでした。新しい項目は保存されています。';
    case 'old-changed':
      return '元の項目の内容が変わったため、削除しませんでした。新しい項目は保存されています。';
    case 'unverified':
      return '元の項目を確認できなかったため、削除しませんでした。新しい項目は保存されています。';
    case 'new-missing':
    case 'new-mismatch':
      return '新しい項目を確認できなかったため、元の項目は削除しませんでした。保管庫で確認してください。';
    default:
      return '元の項目は削除しませんでした。保管庫で確認してください。';
  }
}

export type VaultReplaceRemoveResult =
  | { status: 'removed' }
  | { status: 'not-removed' }
  | { status: 'blocked'; reason: VaultReplaceGuard }
  | { status: 'failed'; error: unknown };

/** Removes the old item only after every guard passed and the server answers `removed: true`; it never retries. */
export async function removeOldVaultItem(
  remove: (id: string) => Promise<{ removed?: unknown } | null | undefined>,
  guard: VaultReplaceGuard,
  oldId: string,
): Promise<VaultReplaceRemoveResult> {
  if (guard !== 'ok') return { status: 'blocked', reason: guard };
  try {
    const result = await remove(oldId);
    return result && typeof result === 'object' && result.removed === true
      ? { status: 'removed' }
      : { status: 'not-removed' };
  } catch (error) {
    return { status: 'failed', error };
  }
}
