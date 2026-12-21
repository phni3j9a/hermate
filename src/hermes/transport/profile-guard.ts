// Hermes treats an empty profile or `current` (trimmed, case-insensitive) as the serving/dashboard profile
// (`hermes_cli/web_server_profiles.py` `_is_current_profile`). A profile actually named `current` must never travel
// that way in a query or JSON body, or the gateway would read/write the serving profile instead of the chosen Agent.
// Pure TS with no client dependency so APIs and UI can recognise the refusal without importing the whole transport.

export const isOwnProfileAlias = (value: string) => {
  const trimmed = value.trim();
  return trimmed === '' || trimmed.toLowerCase() === 'current';
};

const decodeQueryPart = (value: string) => {
  try { return decodeURIComponent(value.replace(/\+/g, ' ')); } catch { return value; }
};

/** The unsafe `profile` value in a request path's query or a JSON body, else null. */
export function unsafeProfileAlias(path: string, init?: RequestInit): string | null {
  const queryAt = path.indexOf('?');
  if (queryAt >= 0) {
    const query = path.slice(queryAt + 1).split('#')[0];
    for (const part of query.split('&')) {
      if (!part) continue;
      const eq = part.indexOf('=');
      const key = decodeQueryPart(eq < 0 ? part : part.slice(0, eq));
      if (key !== 'profile') continue;
      const value = decodeQueryPart(eq < 0 ? '' : part.slice(eq + 1));
      if (isOwnProfileAlias(value)) return value;
    }
  }
  if (typeof init?.body === 'string') {
    try {
      const body: unknown = JSON.parse(init.body);
      if (body && typeof body === 'object' && !Array.isArray(body)) {
        if ('profile' in body) {
          const profile = (body as { profile?: unknown }).profile;
          if (profile === null) return '';
          if (typeof profile === 'string' && isOwnProfileAlias(profile)) return profile;
        }
      }
    } catch { /* non-JSON body */ }
  }
  return null;
}

/** Refused before any HTTP request when the target profile is `current` (or empty). */
export class UnsafeProfileTargetError extends Error {
  constructor(profile?: string) {
    super(profile !== undefined && !profile.trim()
      ? 'Agent の指定が空のため、この接続では読み書きできません。Agent を選び直してください。'
      : '「current」という名前の Agent は、Gateway が接続先自身の Agent として扱うため、この接続では読み書きできません。別の名前に変えてからもう一度お試しください。');
    this.name = 'UnsafeProfileTargetError';
  }
}
