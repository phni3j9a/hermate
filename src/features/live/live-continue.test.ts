import assert from 'node:assert/strict';
import { enterDemoAccount } from '../../storage/account-data';
import { queueMainContinue, takeMainContinue } from './live-continue';

queueMainContinue('レン', 100);
assert(!takeMainContinue('main:ほか', 101));
assert(!takeMainContinue('session:レン:s1', 101));
assert(takeMainContinue('main:レン', 102));
assert(!takeMainContinue('main:レン', 103));
queueMainContinue('レン', 100);
assert(!takeMainContinue('main:レン', 60_100));
queueMainContinue('レン', 100);
const leave = enterDemoAccount();
assert(!takeMainContinue('main:レン', 101));
leave();
