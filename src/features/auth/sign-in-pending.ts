// True while SignIn waits for client.signIn(). signIn() moves the state to 'connecting' at once; the navigator keeps
// the sign-in screens up until the call settles, so a wrong password shows its message instead of a flash of Home.
import { useSyncExternalStore } from 'react';

let pending = false;
const listeners = new Set<() => void>();

export function setSignInPending(on: boolean): void {
  if (pending === on) return;
  pending = on;
  for (const l of listeners) l();
}

export function useSignInPending(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => pending,
  );
}
