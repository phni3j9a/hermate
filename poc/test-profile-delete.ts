// bun poc/test-profile-delete.ts — DELETE /api/profiles/{name} JSON settlement interpretation and bot-actions wiring.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { deleteProfileViaHttp, parseProfileDeleteResponse } from '../src/hermes/bots/profile-delete';

// ---------------------------------------------------------------- response parsing
assert.deepEqual(parseProfileDeleteResponse(null), {
  settlementPending: false, retryCommand: null,
});
assert.deepEqual(parseProfileDeleteResponse([]), {
  settlementPending: false, retryCommand: null,
});
assert.deepEqual(parseProfileDeleteResponse({ ok: true, path: '/home/u/.hermes/profiles/a' }), {
  settlementPending: false, retryCommand: null,
});
assert.deepEqual(parseProfileDeleteResponse({
  ok: true, path: '/home/u/.hermes/profiles/a', identity_settled: false,
  settlement_pending: true, retry_command: 'hermes profile purge-identity a',
}), {
  settlementPending: true, retryCommand: 'hermes profile purge-identity a',
});
// Either flag marks the delete as completed with pending post-processing, even when only one is present.
assert.deepEqual(parseProfileDeleteResponse({ ok: true, identity_settled: false }), {
  settlementPending: true, retryCommand: null,
});
assert.deepEqual(parseProfileDeleteResponse({ ok: true, settlement_pending: true }), {
  settlementPending: true, retryCommand: null,
});
assert.deepEqual(parseProfileDeleteResponse({
  ok: true, settlement_pending: true, retry_command: '  hermes profile purge-identity gone  ',
}), {
  settlementPending: true, retryCommand: 'hermes profile purge-identity gone',
});
// Strict flags/types only: strings, whitespace commands and unrelated fields are not treated as pending.
for (const raw of [
  { identity_settled: 'false' }, { identity_settled: 0 }, { identity_settled: null },
  { settlement_pending: 'true' }, { settlement_pending: 1 }, { settlement_pending: false },
  { retry_command: 42 }, { retry_command: '   ' }, { retry_command: null },
  'pending', 1, true,
]) {
  const outcome = parseProfileDeleteResponse(raw);
  assert.equal(outcome.settlementPending, false, JSON.stringify(raw));
  assert.equal(outcome.retryCommand, null, JSON.stringify(raw));
}

// ---------------------------------------------------------------- HTTP call
{
  const requests: { path: string; init?: RequestInit }[] = [];
  const client = (response: Response) => ({
    requestHttp: async (path: string, init?: RequestInit) => {
      requests.push({ path, init });
      return response;
    },
  });
  const pending = await deleteProfileViaHttp(client(new Response(JSON.stringify({
    ok: true, path: '/p', identity_settled: false, settlement_pending: true,
    retry_command: 'hermes profile purge-identity a',
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })), 'a b/星?');
  assert.deepEqual(pending, {
    settlementPending: true, retryCommand: 'hermes profile purge-identity a',
  });
  assert.deepEqual(requests[0], {
    path: `/api/profiles/${encodeURIComponent('a b/星?')}`, init: { method: 'DELETE' },
  });
  // A normal 200, an old bodyless 200 and malformed JSON all stay clean successes.
  for (const response of [
    new Response(JSON.stringify({ ok: true, path: '/p' }), { status: 200 }),
    new Response(null, { status: 200 }),
    new Response('not json', { status: 200 }),
    { ok: true, status: 200 } as unknown as Response,
  ]) {
    const outcome = await deleteProfileViaHttp(client(response), 'gone');
    assert.deepEqual(outcome, { settlementPending: false, retryCommand: null });
  }
  await assert.rejects(deleteProfileViaHttp(client(new Response('{"detail":"boom"}', { status: 500 })), 'gone'),
    /Delete failed/);
}

// ---------------------------------------------------------------- useBotActions.deleteBot wiring
{
  const invalidated: string[] = [];
  let refreshed = 0;
  let response = new Response(JSON.stringify({
    ok: true, path: '/p', identity_settled: false, settlement_pending: true,
    retry_command: 'hermes profile purge-identity gone',
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const httpCalls: { path: string; init?: RequestInit }[] = [];
  const fakeClient = {
    requestHttp: async (path: string, init?: RequestInit) => {
      httpCalls.push({ path, init });
      return response;
    },
    refreshProfiles: async () => { refreshed++; return []; },
  };
  mock.module('react', () => ({ useMemo: (fn: Function) => fn() }));
  mock.module('../src/hermes/client-context', () => ({ useHermesClient: () => fakeClient }));
  mock.module('../src/features/bots/use-bot', () => ({
    invalidateAvatar: (profile: string) => { invalidated.push(profile); },
  }));
  const { useBotActions } = await import('../src/features/bots/bot-actions');
  const actions = useBotActions();
  const outcome = await actions.deleteBot('gone');
  assert.deepEqual(outcome, {
    settlementPending: true, retryCommand: 'hermes profile purge-identity gone',
  });
  assert.deepEqual(httpCalls[0], { path: '/api/profiles/gone', init: { method: 'DELETE' } });
  assert.deepEqual(invalidated, ['gone']);
  assert.equal(refreshed, 1, 'the profile list is refreshed even when settlement is pending');
  // A genuine HTTP failure rejects and does not invalidate/refresh as if deleted.
  response = new Response('{"detail":"nope"}', { status: 500 });
  await assert.rejects(actions.deleteBot('gone'), /Delete failed/);
  assert.deepEqual(invalidated, ['gone']);
  assert.equal(refreshed, 1);
  // A normal delete reports no pending settlement.
  response = new Response(JSON.stringify({ ok: true, path: '/p' }), { status: 200 });
  assert.deepEqual(await actions.deleteBot('gone'), {
    settlementPending: false, retryCommand: null,
  });
  assert.deepEqual(invalidated, ['gone', 'gone']);
  assert.equal(refreshed, 2);
  response = new Response(JSON.stringify({ ok: true, identity_settled: false, retry_command: 'settle gone' }));
  fakeClient.refreshProfiles = async () => { throw Error('offline'); };
  assert.deepEqual(await actions.deleteBot('gone'), { settlementPending: true, retryCommand: 'settle gone' });
}

console.log('profile delete: settlement JSON, HTTP wrapper and bot-actions wiring OK');
