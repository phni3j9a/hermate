// One-time first-send push offer state. Send paths call noteFirstRealSend after the server confirms a real send;
// the host in Team checks "already on" with the existing push service and shows the sheet at most once.
import { pushEnabled } from '../../config/release';
import type { RoomMember } from '../../hermes/vendor/gateway-contract.generated';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import { getPrefs, updatePrefs } from '../../storage/prefs-store';
import { claimFirstPushOffer } from './first-run-logic';

export interface FirstPushOfferContext {
  profile?: string;
  members?: RoomMember[];
}

export interface FirstPushOfferEntry {
  id: number;
  epoch: number;
  context: FirstPushOfferContext;
}

export interface FirstPushOfferSnapshot {
  /** Claimed by a real send; the host is checking eligibility before showing. */
  request: FirstPushOfferEntry | null;
  /** The sheet is open. */
  active: FirstPushOfferEntry | null;
}

let request: FirstPushOfferEntry | null = null;
let active: FirstPushOfferEntry | null = null;
let claimedEpoch: number | null = null;
let nextId = 1;
let snapshot: FirstPushOfferSnapshot = { request: null, active: null };
const listeners = new Set<() => void>();

function publish(): void {
  snapshot = { request, active };
  for (const listener of [...listeners]) listener();
}

export function subscribeFirstPushOffer(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const getFirstPushOfferSnapshot = (): FirstPushOfferSnapshot => snapshot;

/** Called only after a real send is confirmed. Consumes the pending flag even when the offer cannot be shown. */
export function noteFirstRealSend(context: FirstPushOfferContext = {}): void {
  if (request || active) return;
  const owner = currentAccount();
  if (claimedEpoch === owner.epoch) return;
  if (!claimFirstPushOffer({
    pending: getPrefs().firstPushOfferPending,
    sent: true,
    demo: owner.demo,
  })) return;
  claimedEpoch = owner.epoch;
  void updatePrefs({ firstPushOfferPending: false }).catch(() => {});
  if (!pushEnabled) return;
  request = { id: nextId++, epoch: owner.epoch, context };
  publish();
}

/** The host finished its eligibility check and may show the sheet. */
export function showFirstPushOffer(id: number): void {
  if (!request || request.id !== id) return;
  const owner = currentAccount();
  if (request.epoch !== owner.epoch || owner.demo) {
    request = null;
    publish();
    return;
  }
  active = request;
  request = null;
  publish();
}

export function skipFirstPushOffer(id: number): void {
  if (!request || request.id !== id) return;
  request = null;
  publish();
}

export function dismissFirstPushOffer(): void {
  if (!active) return;
  active = null;
  publish();
}

/** Lock, account switch or unmount: drop both the pending check and any open sheet. */
export function cancelFirstPushOffer(): void {
  if (!request && !active) return;
  request = null;
  active = null;
  publish();
}

onAccountChange(() => {
  claimedEpoch = null;
  if (request || active) {
    request = null;
    active = null;
    publish();
  }
});
