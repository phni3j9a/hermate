// One-shot intent from 接続先 / the saved list: adding or removing the active server leaves signed_out without an
// origin, so the navigator must open the sign-in form (never onboarding / welcome) when it returns to the auth gate.
let requested = false;

export function requestSignInEntry(): void {
  requested = true;
}

/** Add another server (keep existing saved connections; open the existing sign-in form). */
export function requestAddServer(): void {
  requestSignInEntry();
}

export function isSignInEntryRequested(): boolean {
  return requested;
}

export function clearSignInEntryRequest(): void {
  requested = false;
}
