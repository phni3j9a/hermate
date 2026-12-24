// Computer knows the profile but not the running chat. Consume once on focus/readiness,
// including when the main chat was already mounted under Computer.
import { onAccountChange } from '../../storage/account-data';
import { conversationKey } from '../bots/conversation';

let pending: { conversationId: string; at: number } | undefined;
onAccountChange(() => { pending = undefined; });

export function queueMainContinue(profile: string, now = Date.now()) {
  pending = { conversationId: conversationKey({ kind: 'main', profile }), at: now };
}

export function takeMainContinue(conversationId: string, now = Date.now()) {
  if (!pending || pending.conversationId !== conversationId) return false;
  const age = now - pending.at;
  pending = undefined;
  return age >= 0 && age < 60_000;
}
