// The unit that per-user local data (search history, Bot local state, drafts, caches) is keyed and wiped by:
// normalized Gateway origin + who signed in. Gateway password sign-in has only a user name; external sign-in
// (OAuth / OIDC, a later issue) passes its issuer and subject so two providers' "alice" never share a scope.

export interface AccountIdentity {
  origin: string;
  /** The stable user id: the Gateway user name today, the OIDC `sub` with external sign-in. */
  subject: string;
  /** Absent for the Gateway's own password sign-in. */
  issuer?: string;
}

/** Scheme + host + non-default port, lower-cased by URL parsing; path, query and trailing slash dropped. */
export function normalizeScopeOrigin(origin: string): string {
  return new URL(origin.trim()).origin;
}

/**
 * Deterministic and collision-free (each part is URI-encoded, so the `|` separator cannot appear inside one).
 * The subject is kept case-sensitive: the Gateway decides whether "Alice" and "alice" are the same user.
 */
export function accountScopeKey({ origin, subject, issuer }: AccountIdentity): string {
  const parts = [normalizeScopeOrigin(origin), issuer ?? 'gateway', subject];
  return 'acct1|' + parts.map(encodeURIComponent).join('|');
}

/** The scope of a client snapshot, or null when nobody is signed in (or dev-attach, which has no user). */
export function scopeOf(snap: { origin: string | null; username: string | null }): string | null {
  if (!snap.origin || !snap.username) return null;
  try { return accountScopeKey({ origin: snap.origin, subject: snap.username }); }
  catch { return null; } // A corrupt stored identity owns nothing.
}

/** A storage key under `base` (e.g. `hermate.chat.recentSearches.v2`) private to one account scope. */
export const scopedKey = (base: string, scope: string) => `${base}:${scope}`;
