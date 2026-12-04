// bun poc/test-chat-guard.ts — local fake gateway; never touches a real profile.
import assert from 'node:assert/strict';
import { Chat } from '../src/hermes/transport/chat';
Object.assign(globalThis, { __DEV__: true });
const methods: string[] = [];
const gateway = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(req, server) {
    if (!server.upgrade(req, { headers: { 'Sec-WebSocket-Protocol': 'hermes-gateway-v1' } }))
      return new Response(null, { status: 400 });
  },
  websocket: {
    message(ws, frame) {
      const { id, method } = JSON.parse(String(frame));
      methods.push(method);
      const result =
        method === 'runtime.describe'
          ? { profile_id: '/profiles/hermate-test-other' }
          : method === 'profiles.list'
            ? { profiles: [{ name: 'hermate-test', canonical_session: { id: 'stored' } }] }
            : { sessions: [] };
      ws.send(JSON.stringify({ jsonrpc: '2.0', id, result }));
    },
  },
});
const c = new Chat({ url: `ws://127.0.0.1:${gateway.port}`, ticket: 'fake' });
try {
  const noop = () => {};
  assert.equal((await c.connect(noop, noop, noop, noop)).writable, false);
  await assert.rejects(c.open(false), /Test authority/);
  await assert.rejects(c.open(true), /Test authority/);
  await assert.rejects(c.submit('no', 'fake'), /No session/);
  await assert.rejects(c.stop(), /No session/);
  assert.deepEqual(methods, ['runtime.describe', 'profiles.list', 'session.list', 'profiles.list']);
} finally {
  c.close();
  gateway.stop(true);
}
