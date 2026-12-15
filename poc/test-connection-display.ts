// bun poc/test-connection-display.ts — drawer labels and full account details.
import assert from 'node:assert/strict';
import { authMethod, displayUser, drawerAccountLabel } from '../src/features/connection';

const signedOut = { username: null, subject: null, provider: null, authMode: null, devAttach: false, demo: false };
const uuid = '3b5fa95b-d92b-4123-a456-123456789abc';
const subject = `nas_user:${uuid}`;
const nous = { ...signedOut, username: subject, subject, provider: 'nous', authMode: 'native-bearer' } as const;
assert.equal(drawerAccountLabel(nous), 'Nous アカウント');
assert.equal(displayUser(nous), subject);
assert.equal(authMethod(nous), 'nous の外部ログイン');
assert.equal(drawerAccountLabel({ ...signedOut, username: subject }), 'Nous アカウント');
assert.equal(drawerAccountLabel({ ...nous, username: 'Alice Smith' }), 'Alice Smith');
assert.equal(drawerAccountLabel({ ...nous, username: 'alice@example.org' }), 'alice@example.org');
assert.equal(drawerAccountLabel({ ...signedOut, username: 'alice', authMode: 'cookie' }), 'alice');
assert.equal(drawerAccountLabel({ ...signedOut, username: 'demo', demo: true }), 'デモモード');
assert.equal(drawerAccountLabel({ ...signedOut, devAttach: true }), '開発チケット');
assert.equal(drawerAccountLabel(signedOut), '');

const internal = { ...signedOut, username: 'user-42', subject: 'user-42' };
assert.equal(drawerAccountLabel({ ...internal, provider: 'NOUS' }), 'Nous アカウント');
assert.equal(drawerAccountLabel({ ...internal, authMode: 'session-token' }), 'セッショントークン');
assert.equal(drawerAccountLabel({ ...internal, provider: 'session-token' }), 'セッショントークン');
assert.equal(drawerAccountLabel({ ...signedOut, username: uuid, provider: 'github' }), 'Github アカウント');
assert.equal(drawerAccountLabel({ ...signedOut, username: uuid }), '接続中のアカウント');

console.log('connection display: ok');
