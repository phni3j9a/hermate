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
