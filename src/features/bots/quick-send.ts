// D-Bots quick send → D-BotChat: the words typed in the Bot tab's dock wait here for the Bot's chat screen, which
// sends them through its own path (optimistic bubble, staging, failure back into the box) once it has opened.
import { onAccountChange } from '../../storage/account-data';

const pending = new Map<string, string>();
onAccountChange(() => pending.clear());

/** Leave `text` for `profile`'s Bot Chat (the newest wins). */
export function queueQuickSend(profile: string, text: string): void {
  pending.set(profile, text);
}

/** The words left for `profile`, once: taking them clears them. */
export function takeQuickSend(profile: string): string | undefined {
  const text = pending.get(profile);
  pending.delete(profile);
  return text;
}
