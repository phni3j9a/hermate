import type { ChatItem } from '../../hermes/bots/canonical-chat';
import { duration } from '../chat/thread/format';

type Bot = Extract<ChatItem, { kind: 'bot' }>;

/** Warning/unsaved line for a live reply or a recognized stored turn (never a raw storage code). */
export function botWarningText(item: Pick<Bot, 'warning' | 'unsaved'>): string | undefined {
  const warning = typeof item.warning === 'string' ? item.warning.trim() : '';
  if (warning) return item.warning;
  return item.unsaved ? 'この回答は保存できませんでした（未保存）' : undefined;
}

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
