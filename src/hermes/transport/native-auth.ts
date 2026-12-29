import { toBase64, utf8Encode } from '../push/crypto';

export interface AuthCrypto { randomBytes(length: number): Uint8Array; sha256(data: Uint8Array): Promise<Uint8Array>; }
export interface LoopbackCallback { code?: string; state?: string; error?: string; errorDescription?: string; }
export interface LoopbackListener { redirectUri: string; callback: Promise<LoopbackCallback>; close(): Promise<void>; }
export interface LoopbackReceiver {
  listen(options: { path: string; timeoutMs: number; completeUrl: string; expectedState: string }): Promise<LoopbackListener>;
}
export interface AuthBrowser { open(url: string, returnUrl: string, signal?: AbortSignal): Promise<'returned' | 'closed'>; }
export interface NativeAuthPlatform { crypto: AuthCrypto; loopback: LoopbackReceiver; browser: AuthBrowser; }

const base64url = (bytes: Uint8Array) => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export async function createPkce(crypto: AuthCrypto) {
  const verifier = base64url(crypto.randomBytes(32));
  const challenge = base64url(await crypto.sha256(utf8Encode(verifier)));
  return { verifier, challenge, state: base64url(crypto.randomBytes(24)) };
}

export function parseLoopbackCallback(callback: LoopbackCallback, state: string) {
  if (!state || callback.state !== state) throw Error('auth');
  if (callback.error === 'access_denied') throw Error('cancelled');
  if (callback.error || !callback.code) throw Error('auth');
  return callback.code;
}

export async function authorize(origin: string, provider: string, platform: NativeAuthPlatform, signal: AbortSignal,
  { returnedGraceMs = 8000, closedGraceMs = 4000 } = {}) {
  const { verifier, challenge, state } = await createPkce(platform.crypto);
  if (signal.aborted) throw Error('cancelled');
  const completeUrl = 'hermate://auth-complete?attempt=' + base64url(platform.crypto.randomBytes(16));
  const listener = await platform.loopback.listen({ path: '/callback', timeoutMs: 300_000, completeUrl, expectedState: state });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop!: (error: Error) => void;
  const cancelled = new Promise<never>((_, reject) => { stop = reject; });
  const cancel = () => stop(Error('cancelled'));
  signal.addEventListener('abort', cancel);
  // Even validation or a synchronous browser failure closes (and rejects) the listener.
  void listener.callback.catch(() => {});
  try {
    if (signal.aborted) throw Error('cancelled');
    const redirect = listener.redirectUri;
    const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/callback$/.exec(redirect)?.[1];
    if (!port || +port > 65535) throw Error('auth');
    const query = new URLSearchParams({ code_challenge: challenge, code_challenge_method: 'S256',
      redirect_uri: redirect, state, provider });
    // The Custom Tab may return before the native callback crosses the bridge.
    const browser = platform.browser.open(`${origin}/auth/native/authorize?${query}`, completeUrl, signal);
    const first = await Promise.race([listener.callback, browser, cancelled]);
    if (first === 'returned') timer = setTimeout(() => stop(Error('timeout')), returnedGraceMs);
    if (first === 'closed') timer = setTimeout(cancel, closedGraceMs);
    const callback = await Promise.race([listener.callback, cancelled]);
    return { code: parseLoopbackCallback(callback, state), code_verifier: verifier };
  } finally {
    signal.removeEventListener('abort', cancel);
    clearTimeout(timer);
    await listener.close().catch(() => {});
  }
}

export interface NativeTokens { accessToken: string; refreshToken: string; expiresAt: number; subject?: string; provider?: string; loginId?: string; }
export async function nativeTokens(fetchImpl: typeof fetch, origin: string, action: 'token' | 'refresh', body: object): Promise<NativeTokens> {
  const response = await fetchImpl(`${origin}/auth/native/${action}`, {
    method: 'POST', credentials: 'omit', redirect: 'error', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => { throw Error('unreachable'); });
  if (!response.ok) throw Object.assign(Error('unreachable'), { status: response.status });
  const data = await response.json().catch(() => null);
  if (typeof data?.access_token !== 'string' || !data.access_token) {
    // A successful refresh may have spent the token even if the response was truncated.
    if (action === 'refresh') throw Object.assign(Error('auth'), { status: 401 });
    throw Error('auth');
  }
  const expiresAt = Number(data.expires_at);
  const loginId = response.headers.get('X-Hermes-Login-Id')?.trim();
  return { accessToken: data.access_token, refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : '',
    expiresAt: Number.isFinite(expiresAt) ? expiresAt : 0,
    ...(typeof data.user_id === 'string' && data.user_id && { subject: data.user_id }),
    ...(typeof data.provider === 'string' && data.provider && { provider: data.provider }),
    ...(loginId && { loginId }) };
}
