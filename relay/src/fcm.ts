// FCM HTTP v1 client: service-account RS256 JWT -> OAuth2 access token (cached) -> messages:send.
// Web Crypto only: runs in Workers and Durable Objects without Node compatibility.

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/** Parses and checks the service account JSON. Errors never include its content. */
export function parseServiceAccount(json: string): ServiceAccount {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not a JSON object');
  }
  const sa = parsed as Partial<ServiceAccount>;
  for (const field of ['project_id', 'client_email', 'private_key'] as const) {
    if (typeof sa?.[field] !== 'string' || !sa[field]) {
      throw new Error(`FIREBASE_SERVICE_ACCOUNT_JSON is missing "${field}"`);
    }
  }
  if (sa.token_uri !== undefined && typeof sa.token_uri !== 'string') {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON has an invalid "token_uri"');
  }
  return sa as ServiceAccount;
}

export type FcmSendResult =
  | { ok: true }
  | { ok: false; invalidToken: boolean; status: number; errorCode?: string };

/** What the relay needs from FCM; tests may substitute it. */
export interface FcmSender {
  send(token: string, data: Record<string, string>): Promise<FcmSendResult>;
}

export interface FcmClientOptions {
  serviceAccount: ServiceAccount;
  fetch?: typeof fetch;
  /** Defaults to the service account's token_uri, then Google's. */
  tokenUrl?: string;
  /** Defaults to https://fcm.googleapis.com */
  fcmBaseUrl?: string;
  now?: () => number;
}

export const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;

const encoder = new TextEncoder();

function b64url(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? encoder.encode(input) : input;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** PKCS8 PEM -> DER bytes. Errors never include the key material. */
function pemToPkcs8(pem: string): Uint8Array {
  const match = /-----BEGIN PRIVATE KEY-----([\s\S]+?)-----END PRIVATE KEY-----/.exec(pem);
  if (!match) throw new Error('Firebase service account private_key is not a PKCS8 PEM');
  try {
    const binary = atob(match[1].replace(/\s+/g, ''));
    const der = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) der[i] = binary.charCodeAt(i);
    return der;
  } catch {
    throw new Error('Firebase service account private_key is not a PKCS8 PEM');
  }
}

interface FcmErrorBody {
  error?: {
    status?: string;
    message?: string;
    details?: { '@type'?: string; errorCode?: string; fieldViolations?: { field?: string }[] }[];
  };
}

/** Whether an FCM error means the registration token is dead (prune the device). */
export function isInvalidTokenError(body: FcmErrorBody | undefined): { invalid: boolean; code?: string } {
  const err = body?.error;
  const details = err?.details ?? [];
  const code = details.find((d) => d.errorCode)?.errorCode ?? err?.status;
  // A bare 404 NOT_FOUND (e.g. a wrong project_id) must not prune every device.
  if (code === 'UNREGISTERED') return { invalid: true, code };
  if (code === 'INVALID_ARGUMENT') {
    // INVALID_ARGUMENT also covers oversize / malformed messages; only a bad token prunes.
    const tokenField = details.some((d) => d.fieldViolations?.some((f) => f.field === 'message.token'));
    const tokenMessage = /registration token/i.test(err?.message ?? '');
    return { invalid: tokenField || tokenMessage, code };
  }
  return { invalid: false, code };
}

export class FcmClient implements FcmSender {
  private readonly sa: ServiceAccount;
  private readonly fetchImpl: typeof fetch;
  private readonly tokenUrl: string;
  private readonly sendUrl: string;
  private readonly now: () => number;
  private keyPromise: Promise<CryptoKey> | undefined;
  private cached: { token: string; expiresAt: number } | undefined;
  private inflight: Promise<string> | undefined;

  constructor(opts: FcmClientOptions) {
    this.sa = opts.serviceAccount;
    // Workers reject fetch called as a method of another object (Illegal invocation).
    this.fetchImpl = opts.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
    this.tokenUrl = opts.tokenUrl ?? this.sa.token_uri ?? 'https://oauth2.googleapis.com/token';
    const base = (opts.fcmBaseUrl ?? 'https://fcm.googleapis.com').replace(/\/+$/, '');
    this.sendUrl = `${base}/v1/projects/${encodeURIComponent(this.sa.project_id)}/messages:send`;
    this.now = opts.now ?? Date.now;
  }

  /** Imports the signing key; rejects when the private key is unusable. */
  async ready(): Promise<void> {
    await this.getKey();
  }

  private getKey(): Promise<CryptoKey> {
    this.keyPromise ??= (async () => {
      const der = pemToPkcs8(this.sa.private_key);
      try {
        return await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
      } catch {
        throw new Error('Firebase service account private_key is not a valid PKCS8 key');
      }
    })();
    return this.keyPromise;
  }

  /** Signed JWT assertion for the OAuth2 jwt-bearer grant. */
  async createAssertion(): Promise<string> {
    const iat = Math.floor(this.now() / 1000);
    const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = b64url(
      JSON.stringify({ iss: this.sa.client_email, scope: FCM_SCOPE, aud: this.tokenUrl, iat, exp: iat + 3600 }),
    );
    const signature = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      await this.getKey(),
      encoder.encode(`${header}.${claims}`),
    );
    return `${header}.${claims}.${b64url(new Uint8Array(signature))}`;
  }

  /** Cached access token, refreshed 5 minutes before expiry; concurrent callers share one fetch. */
  async getAccessToken(): Promise<string> {
    if (this.cached && this.now() < this.cached.expiresAt - TOKEN_REFRESH_BUFFER_MS) return this.cached.token;
    this.inflight ??= this.fetchAccessToken().finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  private async fetchAccessToken(): Promise<string> {
    const assertion = await this.createAssertion();
    const res = await this.fetchImpl(this.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    // The error body is not surfaced: it may echo request details.
    if (!res.ok) throw new Error(`OAuth2 token request failed: HTTP ${res.status}`);
    const body = (await res.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof body.access_token !== 'string' || !body.access_token) throw new Error('OAuth2 token response has no access_token');
    const expiresIn = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 3600;
    this.cached = { token: body.access_token, expiresAt: this.now() + expiresIn * 1000 };
    return body.access_token;
  }

  async send(token: string, data: Record<string, string>): Promise<FcmSendResult> {
    const message = { message: { token, android: { priority: 'HIGH' }, data } };
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      let accessToken: string;
      try {
        accessToken = await this.getAccessToken();
        res = await this.fetchImpl(this.sendUrl, {
          method: 'POST',
          headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
          body: JSON.stringify(message),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch {
        return { ok: false, invalidToken: false, status: 0, errorCode: 'network' };
      }
      if (res.ok) {
        await res.body?.cancel();
        return { ok: true };
      }
      if (res.status === 401 && attempt === 0) {
        // Access token revoked or expired early: drop it (unless a parallel send already did) and retry once.
        await res.body?.cancel();
        if (this.cached?.token === accessToken) this.cached = undefined;
        continue;
      }
      const body = (await res.json().catch(() => undefined)) as FcmErrorBody | undefined;
      const { invalid, code } = isInvalidTokenError(body);
      return { ok: false, invalidToken: invalid, status: res.status, errorCode: code };
    }
  }
}
