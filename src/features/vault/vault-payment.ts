// Adds a card through the shared vault.add contract. src/hermes/vault/vault-api.ts owns the validation / params but
// its PaymentDraft has no billing postal code; Hermes's PAYMENT_FIELDS accepts `billing_postal_code` as a secret.
// Only a payment that actually supplies one uses this path; everything else stays on addVaultItem.
import type { VaultAddResult } from '../../hermes/vendor/gateway-contract.generated';
import { guardSecrets } from '../../hermes/vault/secrets';
import {
  addVaultItem, draftParams, draftProblem, vaultProfile, type VaultClient, type VaultDraft,
} from '../../hermes/vault/vault-api';

export async function addVaultItemWithBillingPostalCode(
  c: VaultClient, d: VaultDraft, billingPostalCode: string | undefined, profile?: string,
): Promise<VaultAddResult> {
  const billing = d.kind === 'payment' ? (billingPostalCode ?? '').trim() : '';
  if (d.kind !== 'payment' || !billing) return addVaultItem(c, d, profile);
  const problem = draftProblem(d);
  if (problem) throw Error(problem);
  const params = draftParams(d);
  const secret = { ...params.secret, billing_postal_code: billing };
  const secrets = [...Object.values(secret), d.cardNumber, billingPostalCode];
  return guardSecrets(
    c.writeRpc<VaultAddResult>('vault.add', { ...params, secret, profile: vaultProfile(profile) }),
    secrets,
  );
}
