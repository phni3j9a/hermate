// D-Bots quick send → D-BotChat: the words typed in the Bot tab's dock (or Ask's send) wait here for the exact
// conversation (main or a fresh side-chat draft), which sends them once through its own path (optimistic bubble,
// staging, failure back into the box) once it has opened. Ask prompts are literal so `/new` etc. stay user text.
import { onAccountChange } from '../../storage/account-data';
import { conversationKey, type AgentConversation } from './conversation';

export interface QuickSend {
  text: string;
  literal: boolean;
}

const pending = new Map<string, QuickSend>();
onAccountChange(() => pending.clear());

/** Leave `text` for `conversation` (the newest wins). */
export function queueQuickSend(
  conversation: AgentConversation,
  text: string,
  opts: { literal?: boolean } = {},
): void {
  pending.set(conversationKey(conversation), { text, literal: opts.literal === true });
}

/** The words left for `conversation`, once: taking them clears them. */
export function takeQuickSend(conversation: AgentConversation): QuickSend | undefined {
  const key = conversationKey(conversation);
  const value = pending.get(key);
  pending.delete(key);
  return value;
}
