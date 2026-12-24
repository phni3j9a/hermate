// D-Chat → D-ModelPicker (scope 'session'): 「ほかのモデル」 leaves the open conversation's model switch here, so the
// picker changes that conversation and route params stay plain (as logic/attachments.ts and bots/quick-send.ts).
/** Also carries the session-scoped 思考の深さ switch (session.mutate reasoning): a profile-wide write would change
 *  every chat instead of only this conversation. */

/** Switches the conversation to `model` on `provider`; resolves false when it could not. */
import { onAccountChange } from '../../storage/account-data';
import type { ReasoningLevel } from '../../storage/prefs-store';

export type SessionModelSwitch = (model: string, provider: string) => Promise<boolean>;
export type SessionReasoningSwitch = (level: ReasoningLevel) => Promise<boolean>;

let pending: SessionModelSwitch | null = null;
let pendingReasoning: SessionReasoningSwitch | null = null;
onAccountChange(() => { pending = null; pendingReasoning = null; });

/** Leave the switch for the picker about to open (the newest wins). */
export function setSessionModelSwitch(fn: SessionModelSwitch): void {
  pending = fn;
}

/** Leave the 思考の深さ switch for the picker about to open (the newest wins). */
export function setSessionReasoningSwitch(fn: SessionReasoningSwitch): void {
  pendingReasoning = fn;
}

/** The switch left for this picker, once: taking it clears it. */
export function takeSessionModelSwitch(): SessionModelSwitch | null {
  const fn = pending;
  pending = null;
  return fn;
}

/** The 思考の深さ switch left for this picker, once: taking it clears it. */
export function takeSessionReasoningSwitch(): SessionReasoningSwitch | null {
  const fn = pendingReasoning;
  pendingReasoning = null;
  return fn;
}

/** Drop switches that were left behind (e.g. the picker never opened) so they cannot reach another conversation. */
export function clearSessionModelSwitch(): void {
  pending = null;
  pendingReasoning = null;
}
