import { validateGatewayOrigin, type Bearer } from '../hermes/transport/session';

export type StoredAuth = { origin: string; username: string } & (
  | { mode: 'cookie'; cookies: Record<string, string>; provider?: string; issuer?: string }
  | (Bearer & { provider: string; issuer: string; subject: string })
);

export function parseStoredAuth(raw: string | null): StoredAuth | null {
  if (!raw) return null;
  try {
    const { origin, username, mode = 'cookie', cookies, provider, issuer, subject,
      sessionToken, accessToken, refreshToken, expiresAt, loginId } = JSON.parse(raw);
    if (typeof origin !== 'string' || validateGatewayOrigin(origin).origin !== origin || typeof username !== 'string') return null;
    if (mode === 'cookie') {
      if (!cookies || typeof cookies !== 'object' || Array.isArray(cookies) ||
          !Object.values(cookies).every(value => typeof value === 'string')) return null;
      if (provider === undefined && issuer === undefined) return { origin, username, mode, cookies };
      if (typeof provider !== 'string' || !provider || issuer !== `provider:${provider}`) return null;
      return { origin, username, mode, cookies, provider, issuer };
    }
    if (![provider, issuer, subject, username].every(value => typeof value === 'string' && value)) return null;
    const identity = { origin, username, provider, issuer, subject };
    // Empty credentials preserve the owner for auth_expired, not a usable session.
    if (mode === 'session-token' && typeof sessionToken === 'string') return { ...identity, mode, sessionToken };
    if (mode === 'native-bearer' && typeof accessToken === 'string' && typeof refreshToken === 'string' &&
        Number.isFinite(expiresAt) && (accessToken || (!refreshToken && expiresAt === 0))) {
      if (loginId !== undefined && (typeof loginId !== 'string' || !loginId.trim())) return null;
      return { ...identity, mode, accessToken, refreshToken, expiresAt, ...(loginId && { loginId }) };
    }
  } catch { /* Invalid JSON or gateway origin. */ }
  return null;
}
