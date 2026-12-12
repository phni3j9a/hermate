// bun poc/test-cookie-jar.ts — unit tests for CookieJar & GatewaySession (no network).
import assert from 'node:assert/strict';
import { CookieJar, splitSetCookieHeader } from '../src/hermes/transport/cookies';
import { GatewaySession, loginSession } from '../src/hermes/transport/session';

Object.assign(globalThis, { __DEV__: false });

// 1. splitSetCookieHeader handles Android RN's comma-joined Set-Cookie including Expires dates
{
  const combined =
    '__Host-hermes_session_at_abc=tok1; HttpOnly; Max-Age=43200; Path=/; SameSite=lax; Secure, ' +
    '__Host-hermes_session_rt_abc=rt1; Expires=Wed, 09 Dec 2026 12:00:00 GMT; HttpOnly; Path=/; Secure, ' +
    '__Host-hermes_webapp_signin_abc=si1; Max-Age=2592000; Path=/';
  const parts = splitSetCookieHeader(combined);
  assert.equal(parts.length, 3);
  assert.ok(parts[0].startsWith('__Host-hermes_session_at_abc=tok1;'));
  assert.ok(parts[1].includes('Expires=Wed, 09 Dec 2026 12:00:00 GMT'));
  assert.ok(parts[2].startsWith('__Host-hermes_webapp_signin_abc=si1;'));
}

// 2. CookieJar tracks updates, transparent refresh rotation, and Max-Age=0 deletion
{
  const jar = new CookieJar();
  const h1 = new Headers();
  h1.append('set-cookie', '__Host-a=v1; HttpOnly; Max-Age=43200; Path=/');
  h1.append('set-cookie', '__Host-b=v2; HttpOnly; Max-Age=2592000; Path=/');
  assert.equal(jar.apply(h1), true);
  assert.equal(jar.header(), '__Host-a=v1; __Host-b=v2');

  // Same values -> no change
  assert.equal(jar.apply(h1), false);

  // Rotation updates __Host-a and clears __Host-b
  const h2 = new Headers();
  h2.append('set-cookie', '__Host-a=v1-rotated; Max-Age=43200; Path=/');
  h2.append('set-cookie', '__Host-b=; Max-Age=0; Path=/');
  assert.equal(jar.apply(h2), true);
  assert.equal(jar.header(), '__Host-a=v1-rotated');
  assert.deepEqual(jar.snapshot(), { '__Host-a': 'v1-rotated' });

  jar.clear();
  assert.equal(jar.header(), undefined);
}

// 3. GatewaySession enforces credentials:'omit', sends Cookie + Origin on writes,
//    absorbs rotated Set-Cookie, and clears both server & local cookies on logout.
{
  const seen: { url: string; method: string; credentials?: RequestCredentials; origin: string | null; cookie: string | null }[] = [];
  const snapshots: Record<string, string>[] = [];
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const method = (init?.method ?? 'GET').toUpperCase();
    seen.push({
      url,
      method,
      credentials: init?.credentials,
      origin: headers.get('origin'),
      cookie: headers.get('cookie'),
    });
    if (url.endsWith('/api/auth/providers')) {
      return new Response(JSON.stringify({ providers: [{ name: 'basic', supports_password: true }] }), { status: 200 });
    }
    if (url.endsWith('/auth/password-login')) {
      const h = new Headers({ 'content-type': 'application/json' });
      // Simulate RN Android comma-joined Set-Cookie via single header
      h.set(
        'set-cookie',
        '__Host-at=t1; HttpOnly; Max-Age=43200; Path=/; Secure, __Host-rt=r1; HttpOnly; Max-Age=2592000; Path=/; Secure',
      );
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: h });
    }
    if (url.endsWith('/api/sessions?profile=hermate-test&limit=5')) {
      // Simulate transparent middleware refresh rotation on GET
      const h = new Headers({ 'content-type': 'application/json' });
      h.set('set-cookie', '__Host-at=t2; HttpOnly; Max-Age=43200; Path=/; Secure');
      return new Response(JSON.stringify({ sessions: [], total: 3 }), { status: 200, headers: h });
    }
    if (url.endsWith('/api/webapp/socket-ticket?socket=gateway&profile=hermate-test')) {
      return new Response(JSON.stringify({ ticket: 'tk-scoped', ttl_seconds: 30 }), { status: 200 });
    }
    if (url.endsWith('/api/auth/ws-ticket')) {
      return new Response(JSON.stringify({ ticket: 'tk-host', ttl_seconds: 30 }), { status: 200 });
    }
    if (url.endsWith('/auth/logout')) {
      assert.equal(init?.redirect, 'manual');
      const h = new Headers({ location: '/login' });
      h.set('set-cookie', '__Host-at=; Max-Age=0; Path=/, __Host-rt=; Max-Age=0; Path=/');
      return new Response(null, { status: 303, headers: h });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;

  const session = await loginSession('https://gw.example.ts.net:8444', 'admin', 'pw', {
    fetchImpl: fakeFetch,
    onCookiesChanged: (snap) => snapshots.push(snap),
  });
  assert.equal(session.jar.header(), '__Host-at=t1; __Host-rt=r1');

  const sessionsRes = await (await session.request('/api/sessions?profile=hermate-test&limit=5')).json();
  assert.equal(sessionsRes.total, 3);
  assert.equal(session.jar.header(), '__Host-at=t2; __Host-rt=r1');

  const scoped = await session.mintWsTicket({ profile: 'hermate-test' });
  assert.deepEqual(scoped, { url: 'wss://gw.example.ts.net:8444/api/ws', ticket: 'tk-scoped' });

  const host = await session.mintWsTicket();
  assert.deepEqual(host, { url: 'wss://gw.example.ts.net:8444/api/ws', ticket: 'tk-host' });

  await session.logout();
  assert.equal(session.jar.size, 0);
  assert.deepEqual(snapshots.at(-1), {});

  // Every request used credentials: 'omit' and omitted browser Origin
  for (const r of seen) {
    assert.equal(r.credentials, 'omit');
    assert.equal(r.origin, null);
  }
  assert.equal(seen[2].cookie, '__Host-at=t1; __Host-rt=r1');
  assert.equal(seen[3].cookie, '__Host-at=t2; __Host-rt=r1');
  assert.equal(seen[5].url, 'https://gw.example.ts.net:8444/auth/logout');

  // Release permits adb reverse for exactly the two hosts declared in Android's network security config.
  for (const base of ['http://127.0.0.1:9120', 'http://localhost:9120']) {
    const local = await loginSession(base, 'admin', 'pw', { fetchImpl: fakeFetch });
    assert.equal(seen.at(-1)?.url, base + '/auth/password-login');
    assert.equal((await local.mintWsTicket()).url, base.replace('http:', 'ws:') + '/api/ws');
  }
  for (const base of [
    'http://gw.example', 'http://192.168.1.1:9120', 'http://10.0.2.2', 'http://127.0.0.2', 'http://[::1]',
    'http://sub.localhost', 'http://localhost.example', 'http://127.0.0.1.example', 'http://localhost@evil.example',
    'http://user:pw@localhost', 'http://localhost/path', 'http://localhost?q=1', 'http://localhost#x', 'ftp://localhost',
  ]) assert.throws(() => new GatewaySession(base), /Invalid gateway origin/, base);
  await assert.rejects(session.request('//evil.example/x'), /Invalid gateway path/);
}

console.log('test-cookie-jar: all assertions passed');
