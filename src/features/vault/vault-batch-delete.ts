// Pure sequential multi-agent delete for the vault detail page: one confirmation + step-up, then vault.remove one
// selected copy at a time with the same account / connection / focus / lock / real-profile guard before each call.
// Timeouts / disconnects are unknown results (no automatic retry) and saved/unknown destinations invalidate cache.
import { describeError, guardSecrets } from '../../hermes/vault/secrets';
import { removeVaultItem, type VaultClient } from '../../hermes/vault/vault-api';
import {
  isUnknownVaultError, vaultBatchBlockReason, type VaultBatchGuardSnapshot, type VaultBatchStopReason,
} from './vault-batch-add';

export const VAULT_BATCH_DELETE_UNKNOWN = '削除結果を確認できませんでした。保管庫を確認してください';
export const VAULT_BATCH_DELETE_FALLBACK = '削除できませんでした';

export interface VaultBatchDeleteTarget {
  profile: string;
  id: string;
}

export type VaultBatchDeleteOutcome =
  | { profile: string; id: string; status: 'removed' }
  | { profile: string; id: string; status: 'failed'; message: string }
  | { profile: string; id: string; status: 'unknown'; message: string }
  | { profile: string; id: string; status: 'not-sent'; reason: VaultBatchStopReason };

export interface VaultBatchDeleteResult {
  outcomes: VaultBatchDeleteOutcome[];
  removed: VaultBatchDeleteTarget[];
  failed: VaultBatchDeleteTarget[];
  unknown: VaultBatchDeleteTarget[];
  notSent: VaultBatchDeleteTarget[];
  allRemoved: boolean;
  invalidated: string[];
}

export interface VaultBatchDeleteOptions {
  client: VaultClient;
  targets: readonly VaultBatchDeleteTarget[];
  snapshot: (profile: string) => VaultBatchGuardSnapshot;
  remove?: (client: VaultClient, id: string, profile: string) => Promise<{ removed?: unknown } | null | undefined>;
}

export async function runVaultBatchDelete(options: VaultBatchDeleteOptions): Promise<VaultBatchDeleteResult> {
  const remove = options.remove ?? ((client, id, profile) => removeVaultItem(client, id, profile));
  const seen = new Set<string>();
  const targets = options.targets.filter((target) => {
    const key = `${target.profile}\u0000${target.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const outcomes: VaultBatchDeleteOutcome[] = [];
  const invalidated: string[] = [];
  let stopped: VaultBatchStopReason | null = null;

  for (const target of targets) {
    if (stopped) {
      outcomes.push({ ...target, status: 'not-sent', reason: stopped });
      continue;
    }
    if (!target.id.trim()) {
      outcomes.push({ ...target, status: 'failed', message: VAULT_BATCH_DELETE_FALLBACK });
      continue;
    }
    let snapshot: VaultBatchGuardSnapshot | null = null;
    try {
      snapshot = options.snapshot(target.profile);
    } catch {
      snapshot = null;
    }
    const blocked = snapshot ? vaultBatchBlockReason(snapshot, target.profile) : 'unverified';
    if (blocked) {
      stopped = blocked;
      outcomes.push({ ...target, status: 'not-sent', reason: blocked });
      continue;
    }

    let outcome: VaultBatchDeleteOutcome;
    try {
      const reply = await guardSecrets(remove(options.client, target.id, target.profile), []);
      outcome = reply && typeof reply === 'object' && reply.removed === true
        ? { ...target, status: 'removed' }
        : { ...target, status: 'failed', message: VAULT_BATCH_DELETE_FALLBACK };
    } catch (raw) {
      outcome = isUnknownVaultError(raw)
        ? { ...target, status: 'unknown', message: VAULT_BATCH_DELETE_UNKNOWN }
        : { ...target, status: 'failed', message: describeError(raw, VAULT_BATCH_DELETE_FALLBACK) };
    }
    outcomes.push(outcome);
    if (outcome.status === 'removed' || outcome.status === 'unknown') {
      invalidated.push(target.profile);
    }
  }

  const pick = (status: VaultBatchDeleteOutcome['status']): VaultBatchDeleteTarget[] => outcomes
    .filter((outcome) => outcome.status === status)
    .map((outcome) => ({ profile: outcome.profile, id: outcome.id }));
  return {
    outcomes,
    removed: pick('removed'),
    failed: pick('failed'),
    unknown: pick('unknown'),
    notSent: pick('not-sent'),
    allRemoved: outcomes.length > 0 && outcomes.every((outcome) => outcome.status === 'removed'),
    invalidated,
  };
}
