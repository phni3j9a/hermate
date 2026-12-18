// D-Chat → D-ModelPicker (scope 'session'): 「ほかのモデル」 leaves the open conversation's model switch here, so the
// picker changes that conversation and route params stay plain (as logic/attachments.ts and bots/quick-send.ts).

/** Switches the conversation to `model` on `provider`; resolves false when it could not. */
import { onAccountChange } from '../../storage/account-data';

export type SessionModelSwitch = (model: string, provider: string) => Promise<boolean>;

let pending: SessionModelSwitch | null = null;
onAccountChange(() => { pending = null; });

/** Leave the switch for the picker about to open (the newest wins). */
export function setSessionModelSwitch(fn: SessionModelSwitch): void {
  pending = fn;
}

/** The switch left for this picker, once: taking it clears it. */
export function takeSessionModelSwitch(): SessionModelSwitch | null {
  const fn = pending;
  pending = null;
  return fn;
}

/** Drop a switch that was left behind (e.g. the picker never opened) so it cannot reach another conversation. */
export function clearSessionModelSwitch(): void {
  pending = null;
}
