// bun poc/test-first-run.ts — first-run Ask tooltip and first-send push offer decisions (#251 / #262).
import assert from 'node:assert/strict';
import {
  claimFirstPushOffer, shouldShowFirstAskTip, shouldShowFirstPushOffer,
} from '../src/features/notifications/first-run-logic';

// --- Ask tooltip: only on the focused main Team root, pending, not asking, not dismissed
const tip = { pending: true, focused: true, asking: false, dismissed: false, inHub: false };
assert.equal(shouldShowFirstAskTip(tip), true);
assert.equal(shouldShowFirstAskTip({ ...tip, pending: false }), false);
assert.equal(shouldShowFirstAskTip({ ...tip, focused: false }), false);
assert.equal(shouldShowFirstAskTip({ ...tip, asking: true }), false);
assert.equal(shouldShowFirstAskTip({ ...tip, dismissed: true }), false);
assert.equal(shouldShowFirstAskTip({ ...tip, inHub: true }), false);

// --- push offer claim: only a confirmed real send with the pending flag; demo never claims
const claim = { pending: true, sent: true, demo: false };
assert.equal(claimFirstPushOffer(claim), true);
assert.equal(claimFirstPushOffer({ ...claim, pending: false }), false);
assert.equal(claimFirstPushOffer({ ...claim, sent: false }), false, 'failed / unsent sends do not consume the offer');
assert.equal(claimFirstPushOffer({ ...claim, demo: true }), false, 'demo never offers or consumes');

// --- push offer show: every safety condition must hold
const show = {
  status: { phase: 'off' as const }, locked: false, demo: false, sameAccount: true, pushSupported: true,
};
assert.equal(shouldShowFirstPushOffer(show), true);
assert.equal(shouldShowFirstPushOffer({ ...show, status: null }), false, 'unknown check result never shows');
for (const phase of ['busy', 'ok', 'plugin', 'signin', 'perm'] as const) {
  assert.equal(shouldShowFirstPushOffer({ ...show, status: { phase } }), false, phase);
}
assert.equal(shouldShowFirstPushOffer({ ...show, status: { phase: 'off', error: 'gateway' } }), false);
assert.equal(shouldShowFirstPushOffer({ ...show, locked: true }), false, 'locked never shows');
assert.equal(shouldShowFirstPushOffer({ ...show, demo: true }), false, 'demo never shows');
assert.equal(shouldShowFirstPushOffer({ ...show, sameAccount: false }), false, 'another account never shows');
assert.equal(shouldShowFirstPushOffer({ ...show, pushSupported: false }), false, 'unsupported build never shows');

console.log('OK: 初回ヒントと初回送信後の通知提案の判定');
