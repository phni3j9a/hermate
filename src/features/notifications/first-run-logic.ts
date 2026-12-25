// Pure decisions for the first-run Ask tooltip and the first real send's push offer (#251 / #262).
// Kept free of React Native imports so `bun poc/test-first-run.ts` can drive every branch.

import type { PushStatus } from '../../hermes/push/service';

export interface FirstAskTipInput {
  /** firstAskTipPending from prefs (strict boolean). */
  pending: boolean;
  /** The main Team root is focused (not the Hub copy, not a chat pushed above it). */
  focused: boolean;
  /** Ask mode is open. */
  asking: boolean;
  /** Already dismissed in this mount. */
  dismissed: boolean;
  /** The Hub's Team copy has no tab bar 依頼 button to point at. */
  inHub: boolean;
}

export function shouldShowFirstAskTip(input: FirstAskTipInput): boolean {
  return input.pending && input.focused && !input.asking && !input.dismissed && !input.inHub;
}

export interface FirstPushClaimInput {
  pending: boolean;
  /** A real send was confirmed by the server (not failed, not uncertain, not just typed). */
  sent: boolean;
  demo: boolean;
}

/** Claim the one-time offer on the first confirmed real send. Demo never consumes or offers. */
export function claimFirstPushOffer(input: FirstPushClaimInput): boolean {
  return input.pending && input.sent && !input.demo;
}

export interface FirstPushShowInput {
  status: Pick<PushStatus, 'phase' | 'error'> | null;
  locked: boolean;
  demo: boolean;
  sameAccount: boolean;
  pushSupported: boolean;
}

/** Show the sheet only when every safety condition holds. */
export function shouldShowFirstPushOffer(input: FirstPushShowInput): boolean {
  return input.status?.phase === 'off' && !input.status.error && !input.locked && !input.demo && input.sameAccount && input.pushSupported;
}
