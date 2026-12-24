export type LockSettings = { enabled: boolean; grace: '0' | '1' | '5' };
export const DEFAULT_LOCK: LockSettings = { enabled: false, grace: '0' };

export function parseLock(raw: string | null): LockSettings {
  if (raw === null) return DEFAULT_LOCK;
  const { enabled, grace } = JSON.parse(raw);
  if (typeof enabled !== 'boolean' || !['0', '1', '5'].includes(grace)) throw Error('Invalid lock settings');
  return { enabled, grace };
}

export function lockOnResume(settings: LockSettings, since: number | null, now: number): boolean {
  if (!settings.enabled || since === null) return false;
  const elapsed = now - since;
  return elapsed < 0 || elapsed >= Number(settings.grace) * 60_000;
}

// Cover even during grace: a notification URL may arrive before the active event.
export function covered(state: { settings: LockSettings | null; locked: boolean; since: number | null }) {
  return !state.settings || state.locked || state.since !== null;
}

export type LockPhase = 'loading' | 'error' | 'locked' | 'celebrating' | 'open';
export interface LockPresentationInput {
  settings: LockSettings | null;
  locked: boolean;
  since: number | null;
  busy: boolean;
  error: string;
  celebrating: boolean;
}
export interface LockPresentation {
  covered: boolean;
  overlay: boolean;
  phase: LockPhase;
  face: 'sleeping' | 'happy';
  title: string;
  showUnlock: boolean;
  showRetry: boolean;
  showError: boolean;
  canUnlock: boolean;
}

/**
 * The lock overlay is driven by the real lock store every render: while covered (missing settings, locked, or
 * backgrounded since the grace timer), a stale celebration/timer can never reveal the app or show a happy face.
 */
export function lockPresentation(input: LockPresentationInput): LockPresentation {
  if (covered(input)) {
    if (!input.settings && input.error) {
      return { covered: true, overlay: true, phase: 'error', face: 'sleeping', title: 'アプリロック',
        showUnlock: false, showRetry: true, showError: true, canUnlock: false };
    }
    if (!input.settings) {
      return { covered: true, overlay: false, phase: 'loading', face: 'sleeping', title: '',
        showUnlock: false, showRetry: false, showError: false, canUnlock: false };
    }
    return { covered: true, overlay: true, phase: 'locked', face: 'sleeping', title: 'ロック中',
      showUnlock: true, showRetry: false, showError: !!input.error, canUnlock: !input.busy };
  }
  if (input.celebrating) {
    return { covered: false, overlay: true, phase: 'celebrating', face: 'happy', title: 'ロックを解除しました',
      showUnlock: false, showRetry: false, showError: false, canUnlock: false };
  }
  return { covered: false, overlay: false, phase: 'open', face: 'sleeping', title: '',
    showUnlock: false, showRetry: false, showError: false, canUnlock: false };
}

/** How long the unlocked smile stays before the app is revealed (mock waits ~1s; reduced motion is brief). */
export function unlockCelebrationMs(reducedMotion: boolean): number {
  return reducedMotion ? 80 : 1000;
}
