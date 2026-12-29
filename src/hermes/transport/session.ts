import { CookieJar } from './cookies';
import { nativeTokens, type NativeTokens } from './native-auth';

export type Bearer = ({ mode: 'native-bearer'; provider: string } & NativeTokens)
  | { mode: 'session-token'; sessionToken: string };
const httpError = (status: number) => Object.assign(Error(`Gateway HTTP ${status}`), { status });
// Hermes' FastAPI errors carry `{"detail": "..."}`; keep it on the thrown error so callers can show the server's words.
// Non-JSON bodies (an HTML fallback page, an empty body) carry no detail.
async function withDetail(response: Response, error: Error): Promise<Error> {
  try {
    const text = await response.text();
    if (!text) return error;
    const data: unknown = JSON.parse(text);
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const detail = (data as { detail?: unknown }).detail;
      if (typeof detail === 'string' && detail) return Object.assign(error, { detail });
    }
  } catch { /* non-JSON body */ }
  return error;
}

export interface SocketTicket {
  url: string;
  ticket: string;
  nativeAttach?: true;
}

export interface GatewaySessionOptions {
  bearer?: Bearer;
  now?: () => number;
  onRotation?: (tokens: NativeTokens, usedRefreshToken: string) => Promise<void>;
  cookies?: Record<string, string>;
  onCookiesChanged?: (snapshot: Record<string, string>) => void;
  fetchImpl?: typeof fetch;
  nativeLogoutFetch?: typeof fetch;
}

export function validateGatewayOrigin(base: string): URL {
  // URL normalizes dot segments, empty query/fragment delimiters and abbreviated IPv4 literals away.
  const authority = /^https?:\/\/([^/?#@\\\s]+)\/?$/i.exec(base)?.[1];
  if (!authority) throw Error('Invalid gateway origin');
  const url = new URL(base);
  // Match Android's network_security_config for adb reverse in both debug and release.
  const localHttp = url.protocol === 'http:' && /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(authority)
    && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
  if (
    (url.protocol !== 'https:' && !localHttp) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw Error('Invalid gateway origin');
  }
  return url;
}

export class GatewaySession {
  readonly origin: string;
  readonly jar: CookieJar;
  private refreshing?: Promise<void>;
  private bearer?: Bearer;
  private readonly fetchImpl: typeof fetch;

  constructor(base: string, private options: GatewaySessionOptions = {}) {
    this.origin = validateGatewayOrigin(base).origin;
    this.jar = new CookieJar(options.cookies);
    this.bearer = options.bearer;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  // Includes persistence of the rotated credentials, not just the HTTP exchange.
  get pendingRefresh() { return this.refreshing; }

  private refresh(used: Bearer): Promise<void> {
    if (this.refreshing) return this.refreshing;
    if (used !== this.bearer) return Promise.resolve(); // Another request already rotated this token.
    if (used.mode !== 'native-bearer' || !used.refreshToken) throw httpError(401);
    this.refreshing = nativeTokens(this.fetchImpl, this.origin, 'refresh', {
      refresh_token: used.refreshToken, provider: used.provider,
    }).then(async tokens => {
      // The Gateway always names the owner (_bearer_payload); never adopt another or an unnamed one.
      if (tokens.subject !== used.subject || tokens.provider !== used.provider) throw httpError(401);
      if (!tokens.loginId && used.loginId) tokens.loginId = used.loginId;
      this.bearer = { ...used, ...tokens };
      await this.options.onRotation?.(tokens, used.refreshToken);
    }).finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }

  async request(path: string, options?: RequestInit): Promise<Response> {
    if (!path.startsWith('/') || path.startsWith('//')) throw Error('Invalid gateway path');
    const headers = new Headers(options?.headers);
    const send = (bearer?: Bearer) => {
      if (bearer) {
        headers.delete('Cookie');
        headers.set('Authorization', 'Bearer ' + (bearer.mode === 'session-token' ? bearer.sessionToken : bearer.accessToken));
      } else {
        const cookie = this.jar.header();
        if (cookie) headers.set('Cookie', cookie);
      }
      // Native requests omit Origin; keep the OS cookie manager out of both modes.
      return this.fetchImpl(this.origin + path, { ...options, method: (options?.method ?? 'GET').toUpperCase(),
        credentials: 'omit', redirect: 'error', headers });
    };
    const current = this.bearer;
    if (current?.mode === 'native-bearer') {
      const due = current.expiresAt > 0 ? (this.options.now ?? Date.now)() / 1000 >= current.expiresAt - 60 : !!current.refreshToken;
      if (this.refreshing || due) await this.refresh(current);
    }
    const used = this.bearer;
    let response = await send(used);
    if (response.status === 401 && used?.mode === 'native-bearer') {
      await this.refresh(used);
      response = await send(this.bearer);
    }
    if (!used && this.jar.apply(response.headers)) this.options.onCookiesChanged?.(this.jar.snapshot());
    if (!response.ok) throw await withDetail(response, httpError(response.status));
    return response;
  }

  async mintWsTicket(options?: { profile?: string }): Promise<SocketTicket> {
    const path = options?.profile
      ? `/api/webapp/socket-ticket?socket=gateway&profile=${encodeURIComponent(options.profile)}`
      : '/api/auth/ws-ticket';
    const { ticket } = await (await this.request(path, { method: 'POST' })).json();
    if (typeof ticket !== 'string' || !ticket) throw Error('No ticket');
    return { url: this.origin.replace(/^http/, 'ws') + '/api/ws', ticket };
  }

  async logout(): Promise<void> {
    const { origin, bearer } = this;
    if (bearer?.mode === 'session-token') return;
    if (bearer) {
      const { loginId, refreshToken, accessToken } = bearer;
      // Hermes requires the login id to match either token. Never refresh or retry against the next session.
      if (!loginId || (!refreshToken && !accessToken)) return;
      const revoke = this.options.nativeLogoutFetch ?? this.fetchImpl;
      await revoke(origin + '/auth/native/logout', {
        method: 'POST', credentials: 'omit', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login_id: loginId, token: refreshToken, access_token: accessToken }),
      });
      return;
    }
    try {
      const cookie = this.jar.header();
      if (cookie) {
        // /auth/logout revokes the server session and responds with a 303 redirect to /login.
        // Use redirect: 'manual' so the revoke completes without following the HTML login page.
        const response = await this.fetchImpl(this.origin + '/auth/logout', {
          method: 'POST',
          credentials: 'omit',
          redirect: 'manual',
          headers: { Cookie: cookie },
        });
        this.jar.apply(response.headers);
      }
    } finally {
      this.jar.clear();
      this.options.onCookiesChanged?.({});
    }
  }
}

export async function loginSession(
  base: string,
  username: string,
  password: string,
  options?: GatewaySessionOptions,
  passwordProvider?: string,
) {
  const session = new GatewaySession(base, options);
  // The first advertised provider may be OAuth-only: pick one that takes a password.
  const { providers } = await (await session.request('/api/auth/providers')).json();
  const passwords = (providers as { name?: string; supports_password?: boolean }[] | undefined)?.filter(p => p.supports_password);
  const provider = passwordProvider === undefined ? passwords?.[0]?.name : passwords?.find(p => p.name === passwordProvider)?.name;
  if (typeof provider !== 'string' || !provider) throw Error('No password login provider');
  await session.request('/auth/password-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider, username, password }),
  });
  if (session.jar.size === 0) throw Error('No session cookie');
  // Pre-#106 scopes had no provider and the built-in `basic` was the password provider; keep its key by name, not
  // by list order, so a reordered or added provider can never inherit it.
  return Object.assign(session, { provider, defaultProvider: provider === 'basic' });
}

export async function login(
  base: string,
  username: string,
  password: string,
  options?: { profile?: string },
): Promise<{ session: GatewaySession; ticket: SocketTicket }> {
  const session = await loginSession(base, username, password);
  try {
    const ticket = await session.mintWsTicket(options);
    return { session, ticket };
  } catch (err) {
    await session.logout().catch(() => {});
    throw err;
  }
}
