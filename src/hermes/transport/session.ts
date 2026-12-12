import { CookieJar } from './cookies';

export interface SocketTicket {
  url: string;
  ticket: string;
  nativeAttach?: true;
}

export interface GatewaySessionOptions {
  cookies?: Record<string, string>;
  onCookiesChanged?: (snapshot: Record<string, string>) => void;
  fetchImpl?: typeof fetch;
}

export function validateGatewayOrigin(base: string): URL {
  const url = new URL(base);
  // Match Android's network_security_config for adb reverse in both debug and release.
  const localHttp = url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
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
  private readonly onCookiesChanged?: (snapshot: Record<string, string>) => void;
  private readonly fetchImpl: typeof fetch;

  constructor(base: string, options: GatewaySessionOptions = {}) {
    this.origin = validateGatewayOrigin(base).origin;
    this.jar = new CookieJar(options.cookies);
    this.onCookiesChanged = options.onCookiesChanged;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async request(path: string, options?: RequestInit): Promise<Response> {
    if (!path.startsWith('/') || path.startsWith('//')) throw Error('Invalid gateway path');
    const method = (options?.method ?? 'GET').toUpperCase();
    const headers = new Headers(options?.headers);
    const cookie = this.jar.header();
    if (cookie) headers.set('Cookie', cookie);
    // Native clients omit Origin (and Fetch Metadata): Hermes's cookie_origin_is_allowed()
    // accepts Origin-less non-browser requests while rejecting mismatched browser Origins.
    const response = await this.fetchImpl(this.origin + path, {
      ...options,
      method,
      credentials: 'omit',
      redirect: 'error',
      headers,
    });
    if (this.jar.apply(response.headers)) {
      this.onCookiesChanged?.(this.jar.snapshot());
    }
    if (!response.ok) throw Object.assign(Error(`Gateway HTTP ${response.status}`), { status: response.status });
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
      this.onCookiesChanged?.({});
    }
  }
}

export async function loginSession(
  base: string,
  username: string,
  password: string,
  options?: GatewaySessionOptions,
): Promise<GatewaySession> {
  const session = new GatewaySession(base, options);
  // The first advertised provider may be OAuth-only: pick one that takes a password.
  const { providers } = await (await session.request('/api/auth/providers')).json();
  const provider = (providers as { name?: string; supports_password?: boolean }[] | undefined)?.find(
    (p) => p.supports_password,
  )?.name;
  if (typeof provider !== 'string' || !provider) throw Error('No password login provider');
  await session.request('/auth/password-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider, username, password }),
  });
  if (session.jar.size === 0) throw Error('No session cookie');
  return session;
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
