// Pure sequential multi-agent add for the vault: authorise once, then send addVaultItemWithBillingPostalCode to
// each selected profile one at a time. Before every send the caller's snapshot is re-checked for the same account,
// connection, focus, lock state and a real existing target; any change stops the rest of the batch as not-sent.
// Success is only a non-empty id. Timeout / disconnect / missing id are unknown results (never auto-retried) and
// secrets are scrubbed from every stored outcome / error message.
import type { VaultAddResult } from '../../hermes/vendor/gateway-contract.generated';
import { describeError, guardSecrets, scrubSecrets } from '../../hermes/vault/secrets';
import { draftParams, listVault, type VaultClient, type VaultDraft, type VaultEntry } from '../../hermes/vault/vault-api';
import { publicVaultSignature } from './vault-groups';
import { addVaultItemWithBillingPostalCode } from './vault-payment';

export const VAULT_BATCH_COPY_NOTE = '選択した各保管庫に同じ内容を保存します。保存後の変更や削除は個別に行います。';
export const VAULT_BATCH_UNKNOWN = '保存結果を確認できませんでした。保管庫を確認してください';
export const VAULT_SELECT_ALL_LABEL = '全員を選ぶ';
export const VAULT_CLEAR_ALL_LABEL = 'すべて解除';
export const VAULT_BATCH_ERROR_FALLBACK = '保存できませんでした';

export const vaultSelectedCountLabel = (count: number) => `${count}人選択中`;

/** The save button for the batch form: 0 is disabled, 1 keeps the existing 保存 label, 2+ names the count. */
export function vaultBatchSaveLabel(count: number): { label: string; disabled: boolean } {
  if (count <= 0) return { label: '保存先を選んでください', disabled: true };
  if (count === 1) return { label: '保存', disabled: false };
  return { label: `${count}人の保管庫に保存`, disabled: false };
}

/** Toggles a selection while keeping canonical profile order so the step-up binding stays stable. */
export function vaultBatchToggle(selected: readonly string[], name: string, order: readonly string[]): string[] {
  const next = new Set(selected);
  if (next.has(name)) next.delete(name);
  else if (order.includes(name)) next.add(name);
  return order.filter((profile) => next.has(profile));
}

export type VaultBatchStopReason =
  | 'account' | 'disconnected' | 'not-focused' | 'locked' | 'profile-missing' | 'unverified' | 'already-owned';

export interface VaultBatchGuardSnapshot {
  /** Current account still equals the account captured when the batch started. */
  accountMatches: boolean;
  connected: boolean;
  focused: boolean;
  unlocked: boolean;
  /** Real profiles that currently exist on the server. */
  profiles: readonly string[];
}

export const VAULT_BATCH_STOP_TEXT: Record<VaultBatchStopReason, string> = {
  account: 'アカウントが切り替わったため中断しました',
  disconnected: 'サーバーとの接続が切れたため中断しました',
  'not-focused': '画面を離れたため中断しました',
  locked: 'ロックされたため中断しました',
  'profile-missing': '保存先のエージェントが見つからないため中断しました',
  unverified: '状態を確認できなかったため中断しました',
  'already-owned': '同じ項目がすでにあります',
};

/** Why this target may not be written right now, or null when every boundary still holds. */
export function vaultBatchBlockReason(snapshot: VaultBatchGuardSnapshot, target: string): VaultBatchStopReason | null {
  if (!snapshot.accountMatches) return 'account';
  if (!snapshot.connected) return 'disconnected';
  if (!snapshot.focused) return 'not-focused';
  if (!snapshot.unlocked) return 'locked';
  if (!snapshot.profiles.includes(target)) return 'profile-missing';
  return null;
}

/** Every secret value of a draft (plus the optional billing postal code) for scrubbing error text. */
export function vaultDraftSecrets(draft: VaultDraft, billingPostalCode = ''): string[] {
  return [...new Set([...Object.values(draftParams(draft).secret), ...Object.values(draft), billingPostalCode]
    .filter((value): value is string => typeof value === 'string' && !!value))];
}

/** Timeouts, disconnects and cancellations may have reached the server: the result is unknown, not failed. */
export function isUnknownVaultError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: unknown }).name;
  const status = (error as { status?: unknown }).status;
  const message = (error as { message?: unknown }).message;
  const text = typeof message === 'string' ? message : '';
  if (name === 'FlowTimeout' || name === 'TimeoutError' || name === 'AbortError') return true;
  if (typeof status === 'number' && (status === 408 || status === 504)) return true;
  if (/timed?\s*out|timeout/i.test(text)) return true;
  if (/not connected|disconnected|websocket closed|websocket error|no websocket|offline|cancelled/i.test(text)) return true;
  return false;
}

export type VaultBatchOutcome =
  | { profile: string; status: 'saved' }
  | { profile: string; status: 'failed'; message: string }
  | { profile: string; status: 'unknown'; message: string }
  | { profile: string; status: 'not-sent'; reason: VaultBatchStopReason };

export interface VaultBatchRunResult {
  outcomes: VaultBatchOutcome[];
  saved: string[];
  failed: string[];
  unknown: string[];
  notSent: string[];
  allSaved: boolean;
  /** Evict these profiles together when the batch settles (saved + unknown). */
  invalidated: string[];
}

export interface VaultBatchAddOptions {
  client: VaultClient;
  profiles: readonly string[];
  draft: VaultDraft;
  billingPostalCode?: string;
  /** Only for "別のエージェントにも追加": recheck the source signature at the destination. */
  copyFrom?: VaultEntry;
  snapshot: (profile: string) => VaultBatchGuardSnapshot;
  /** Test seam; defaults to the real addVaultItemWithBillingPostalCode. */
  add?: (client: VaultClient, draft: VaultDraft, billingPostalCode: string | undefined, profile: string) => Promise<VaultAddResult>;
}

/** Runs the sequential add loop. Never retries a target automatically and never keeps a raw exception. */
export async function runVaultBatchAdd(options: VaultBatchAddOptions): Promise<VaultBatchRunResult> {
  const add = options.add ?? addVaultItemWithBillingPostalCode;
  const billing = options.billingPostalCode ?? '';
  const secrets = vaultDraftSecrets(options.draft, billing);
  const targets = [...new Set(options.profiles)];
  const outcomes: VaultBatchOutcome[] = [];
  const invalidated: string[] = [];
  let stopped: VaultBatchStopReason | null = null;

  for (const profile of targets) {
    if (stopped) {
      outcomes.push({ profile, status: 'not-sent', reason: stopped });
      continue;
    }
    try {
      stopped = vaultBatchBlockReason(options.snapshot(profile), profile);
      if (!stopped && options.copyFrom) {
        const signature = publicVaultSignature(options.copyFrom);
        const entries = await listVault(options.client, profile);
        stopped = vaultBatchBlockReason(options.snapshot(profile), profile);
        if (!signature) stopped = 'unverified';
        if (!stopped && entries.some((entry) => publicVaultSignature(entry) === signature)) {
          outcomes.push({ profile, status: 'not-sent', reason: 'already-owned' });
          continue;
        }
      }
    } catch {
      stopped = 'unverified';
    }
    if (stopped) {
      outcomes.push({ profile, status: 'not-sent', reason: stopped });
      continue;
    }

    // guardSecrets deliberately withholds even timeout text for one-character secrets.
    // Capture only the transport classification before the shared add helper scrubs the error.
    let uncertain = false;
    const classify = (error: unknown): never => {
      uncertain ||= isUnknownVaultError(error);
      throw error;
    };
    const client: VaultClient = {
      readRpc: options.client.readRpc,
      writeRpc: <T>(...args: Parameters<VaultClient['writeRpc']>) => options.client.writeRpc<T>(...args).catch(classify),
    };
    let outcome: VaultBatchOutcome;
    try {
      const reply = await guardSecrets(add(client, options.draft, billing, profile).catch(classify), secrets);
      // A returned ID is only evidence of success; never retain an untrusted server echo in UI state.
      outcome = typeof reply?.id === 'string' && reply.id.trim()
        ? { profile, status: 'saved' } : { profile, status: 'unknown', message: VAULT_BATCH_UNKNOWN };
    } catch (error) {
      outcome = uncertain || isUnknownVaultError(error)
        ? { profile, status: 'unknown', message: VAULT_BATCH_UNKNOWN }
        : { profile, status: 'failed', message: scrubSecrets(describeError(error, VAULT_BATCH_ERROR_FALLBACK), secrets) };
    }
    outcomes.push(outcome);
    if (outcome.status === 'saved' || outcome.status === 'unknown') {
      invalidated.push(profile);
    }
  }

  const by = (status: VaultBatchOutcome['status']) => outcomes.filter((outcome) => outcome.status === status).map((outcome) => outcome.profile);
  return {
    outcomes,
    saved: by('saved'),
    failed: by('failed'),
    unknown: by('unknown'),
    notSent: by('not-sent'),
    allSaved: outcomes.length > 0 && outcomes.every((outcome) => outcome.status === 'saved'),
    invalidated,
  };
}
