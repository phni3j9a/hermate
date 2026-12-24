// Shared Ask-mode handoff: the tab bar's 「依頼」 opens Team's Ask state from any tab. Sending a prompt reuses
// quick-send / initialPrompt so BotChat's own submission path sends it once to the targeted conversation.
import { onAccountChange } from '../../storage/account-data';

// ---------------------------------------------------------------- open / request Team's Ask state
let pendingRequest = false;
let requestVersion = 0;
let askingOpen = false;
const requestListeners = new Set<() => void>();
const openListeners = new Set<() => void>();

export function requestAsk(): void {
  pendingRequest = true;
  requestVersion++;
  for (const listener of [...requestListeners]) listener();
}

/** Team's focused screen calls this once when it becomes active; a single request opens Ask once. */
export function takeAskRequest(): boolean {
  if (!pendingRequest) return false;
  pendingRequest = false;
  return true;
}

export const askRequestVersion = (): number => requestVersion;
export function subscribeAskRequest(listener: () => void): () => void {
  requestListeners.add(listener);
  return () => { requestListeners.delete(listener); };
}

export function isAskOpen(): boolean {
  return askingOpen;
}
export function setAskOpen(open: boolean): void {
  if (askingOpen === open) return;
  askingOpen = open;
  for (const listener of [...openListeners]) listener();
}
export function subscribeAskOpen(listener: () => void): () => void {
  openListeners.add(listener);
  return () => { openListeners.delete(listener); };
}

onAccountChange(() => {
  pendingRequest = false;
  askingOpen = false;
  for (const listener of [...openListeners]) listener();
});
