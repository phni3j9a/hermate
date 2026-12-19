import type { ChatItem } from '../../hermes/bots/canonical-chat';
import { duration } from '../chat/thread/format';

type Bot = Extract<ChatItem, { kind: 'bot' }>;

/** Only the selected search result gets a query. Keep Markdown inside each message intact. */
export function turnText({ text, progress }: Bot, query?: string) {
  if (!progress) return { answer: text, answerHit: !!query };
  const { answerStart, count, seconds } = progress;
  const answer = text.slice(answerStart);
  const interim = text.slice(0, answerStart).trimEnd();
  const time = seconds ? `作業時間 ${duration(seconds * 1000)} · ` : '';
  const q = query?.trim().toLowerCase();
  return {
    answer,
    answerHit: !!q && answer.toLowerCase().includes(q),
    progress: { text: interim, label: `${time}途中経過 ${count}件`, hit: !!q && interim.toLowerCase().includes(q) },
  };
}
