// bun poc/test-ask-store.ts — Ask mode request/open and Ask → Bot chat handoff through quick-send:
// single request/open, per-conversation keys (main vs new side draft), literal prompts once, cleared on account change.
import assert from 'node:assert/strict';
import {
  askRequestVersion, isAskOpen, requestAsk, setAskOpen, subscribeAskOpen, takeAskRequest,
} from '../src/features/bots/ask-store';
import {
  conversationKey, type AgentConversation,
} from '../src/features/bots/conversation';
import { queueQuickSend, takeQuickSend } from '../src/features/bots/quick-send';
import { enterDemoAccount } from '../src/storage/account-data';

// Request handoff: one tab-bar tap opens Ask once, even if two Team screens focus.
const before = askRequestVersion();
let opened = 0;
const offOpen = subscribeAskOpen(() => { opened++; });
requestAsk();
assert.equal(takeAskRequest(), true);
assert.equal(takeAskRequest(), false);
requestAsk();
assert.equal(takeAskRequest(), true);
assert.ok(askRequestVersion() > before);
setAskOpen(true);
assert.equal(isAskOpen(), true);
setAskOpen(true); // no duplicate notification
setAskOpen(false);
assert.equal(isAskOpen(), false);
assert.equal(opened, 2);
offOpen();

// Quick-send handoff: main and a fresh side draft have separate keys, and each prompt is taken exactly once.
const main: AgentConversation = { kind: 'main', profile: 'haru' };
const draft: AgentConversation = { kind: 'draft', profile: 'haru', draftId: 'draft-1' };
assert.notEqual(conversationKey(main), conversationKey(draft));
queueQuickSend(main, 'メインへの依頼', { literal: true });
assert.equal(takeQuickSend(draft), undefined, 'another conversation cannot claim it');
assert.deepEqual(takeQuickSend(main), { text: 'メインへの依頼', literal: true });
assert.equal(takeQuickSend(main), undefined, 'a render/remount cannot send it twice');

queueQuickSend(draft, '別の会話への依頼', { literal: true });
assert.deepEqual(takeQuickSend(draft), { text: '別の会話への依頼', literal: true });
assert.equal(takeQuickSend(draft), undefined);

// Regular quick send keeps slash-command behavior unless marked literal (Ask), and the newest wins.
queueQuickSend(main, '古い下書き');
queueQuickSend(main, '/new');
assert.deepEqual(takeQuickSend(main), { text: '/new', literal: false });

// A new side draft gets its own key and an unclaimed prompt is dropped when the account changes.
const draft2: AgentConversation = { kind: 'draft', profile: 'haru', draftId: 'draft-2' };
queueQuickSend(draft2, '消える依頼', { literal: true });
const exitDemo = enterDemoAccount();
exitDemo();
assert.equal(takeQuickSend(draft2), undefined);

console.log('OK: Ask の起動要求と quick-send による会話別 1 回限りのリテラル受け渡し');
