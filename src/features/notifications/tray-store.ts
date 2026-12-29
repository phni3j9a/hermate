// The inbox tray is a sheet over whatever screen is on, not a route: anything may ask for it, and closing it
// leaves the screen beneath exactly as it was. InboxTray.tsx draws it, InboxSlip.tsx is its usual way in.
import { useSyncExternalStore } from 'react';
import type { InboxOpen } from '../../hermes/push/deep-link';
import type { TabRoute } from '../../navigation/tabs';
import { onAccountChange } from '../../storage/account-data';

export interface TrayState {
  visible: boolean;
  /** A tapped notification still looking for its item. */
  request?: InboxOpen & { profile?: string };
  /** Which 対応待ち card is open: undefined = the first one, '' = none. */
  open?: string;
  /** Where the tray was left for a conversation or a task: back there it opens again, as it was. `away` once that
   *  screen is on. */
  left?: { route?: string; tab?: TabRoute; away?: boolean };
}

const CLOSED: TrayState = { visible: false };
let state = CLOSED;
/** Something waits, so every root keeps room for the slip above its tab bar. */
let slip = false;
const listeners = new Set<() => void>();
function emit() {
  for (const l of listeners) l();
}
function set(next: TrayState) {
  state = next;
  emit();
}

export const getTray = () => state;
export function subscribeTray(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
export const useTray = () => useSyncExternalStore(subscribeTray, getTray);

/** Opens the tray afresh over the current screen. */
export function openInboxTray(params: { profile?: string; open?: InboxOpen } = {}): void {
  const { open, profile } = params;
  set({ visible: true, ...(open && { request: { ...open, ...(profile && { profile }) } }) });
}

export function closeInboxTray(): void {
  if (state !== CLOSED) set(CLOSED);
}

/** Which card is open (only one at a time); '' closes them all. */
export function setTrayCard(open: string | undefined): void {
  if (state.open !== open) set({ ...state, open });
}

/** The tapped notification's item was found, or is gone. */
export function endTrayRequest(): void {
  if (state.request) set({ ...state, request: undefined });
}

/** Leaves for a conversation, a task or a connector opened from the tray. */
export function leaveTray(from: { route?: string; tab?: TabRoute }): void {
  if (state.visible) set({ ...state, visible: false, request: undefined, left: from });
}

/** Follows the screens opened from the tray. Returns the tab to go back to when the tray opens again over another one. */
export function trayRouteChanged(route: { key: string; root: boolean; tab?: TabRoute }): TabRoute | undefined {
  const { left } = state;
  if (!left) return;
  const back = route.key === left.route || route.root;
  if (!back) {
    if (!left.away) state = { ...state, left: { ...left, away: true } };
    return;
  }
  // Navigating into Team's stack passes its root first: only a return counts.
  if (!left.away) return;
  set({ ...state, visible: true, left: undefined });
  return route.key !== left.route && left.tab !== route.tab ? left.tab : undefined;
}

/** Nothing opened (the conversation was already on screen): the tray is simply closed. */
export function settleLeave(): void {
  if (state.left && !state.left.away) set(CLOSED);
}

export const SLIP_ROOM = 44;
export function setSlipWaiting(on: boolean): void {
  if (slip === on) return;
  slip = on;
  emit();
}
/** The room a root leaves for the slip. Team always has it. */
export const useSlipRoom = (always = false) => useSyncExternalStore(subscribeTray, () => slip) || always ? SLIP_ROOM : 0;

onAccountChange(() => { slip = false; set(CLOSED); });
