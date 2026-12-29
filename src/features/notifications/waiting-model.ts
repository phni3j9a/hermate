// Everything that waits on the person, in one list: approvals and questions of any conversation, approvals inside a
// group, blocked tasks of every board, and inputs only the conversation or the server's terminal can take. The slip
// counts it, the inbox tray answers it and Team's faces follow it. Pure TS so bun poc/test-waiting.ts can drive it.
import type { Action } from '../../hermes/groups/group-format';
import type { KanbanTask } from '../../hermes/kanban/types';
import type { Room } from '../../hermes/vendor/gateway-contract.generated';
import { approvalHeading } from '../approvals/approval-card';
import { approvalKey, type ApprovalCard } from './inbox-model';

/** A question this client saw being asked (bots-store's attention notes). */
export interface QuestionNote {
  profile: string;
  /** The side chat's stored session id; none for the main chat. */
  sessionId?: string;
  text: string;
}
export interface RoomAsk { room: Room; action: Extract<Action, { kind: 'approval' }> }
export interface BlockedTask { board: string; boardName: string; task: KanbanTask }

export type WaitingItem =
  | { kind: 'approval'; id: string; profile: string; card: ApprovalCard }
  | { kind: 'question'; id: string; profile: string; note: QuestionNote }
  | { kind: 'room'; id: string; profile: string; name: string; ask: RoomAsk }
  | { kind: 'task'; id: string; profile: string; blocked: BlockedTask }
  | { kind: 'input'; id: string; profile: string; sessionId: string };

export const approvalItemId = (card: Pick<ApprovalCard, 'profile' | 'sessionId' | 'requestId'>) => `a:${approvalKey(card)}`;
export const questionItemId = (profile: string, sessionId?: string) => `q:${profile}\u0000${sessionId ?? ''}`;
export const inputItemId = (profile: string, sessionId: string) => `s:${profile}\u0000${sessionId}`;
export const taskItemId = (board: string, id: string) => `t:${board}\u0000${id}`;

/** What stops an agent mid-conversation first, then the stopped tasks, then what cannot be entered here. */
export function buildWaiting(input: {
  approvals: readonly ApprovalCard[];
  questions: readonly QuestionNote[];
  rooms: readonly RoomAsk[];
  tasks: readonly BlockedTask[];
  inputs: readonly { id: string; profile: string }[];
}): WaitingItem[] {
  return [
    ...input.approvals.map((card): WaitingItem => ({ kind: 'approval', id: approvalItemId(card), profile: card.bot || card.profile, card })),
    ...input.questions.map((note): WaitingItem => ({ kind: 'question', id: questionItemId(note.profile, note.sessionId), profile: note.profile, note })),
    ...input.rooms.map((ask): WaitingItem => {
      const member = ask.room.members?.find((m) => m.member_id === ask.action.attempt.member_id);
      // a peer's profile name may be a local Agent's too: it never stands for that one
      const local = member && (member.target == null || member.target.kind === 'local');
      return {
        kind: 'room', id: `r:${ask.room.room_id}\u0000${ask.action.request}`, profile: (local && member.profile) || '',
        name: member?.display_name || member?.handle || member?.profile || ask.action.attempt.member_id, ask,
      };
    }),
    ...input.tasks.map((blocked): WaitingItem => ({
      kind: 'task', id: taskItemId(blocked.board, blocked.task.id), profile: blocked.task.assignee ?? '', blocked,
    })),
    ...input.inputs.map(({ id, profile }): WaitingItem => ({ kind: 'input', id: inputItemId(profile, id), profile, sessionId: id })),
  ];
}

/** The line over a card's title. */
export function waitingEyebrow(item: WaitingItem, name: string): string {
  switch (item.kind) {
    case 'approval': case 'room': return `${name}が許可を待っています`;
    case 'question': return `${name}からの質問`;
    case 'task': return name ? `${name}のタスクが止まっています` : 'タスクが止まっています';
    case 'input': return `${name}が入力を待っています`;
  }
}

export function waitingTitle(item: WaitingItem): string {
  switch (item.kind) {
    case 'approval': {
      const { card } = item, plain = (card.approval_kind ?? 'command') === 'command' && !card.jobs?.length;
      // a closed card says more with the command itself than with a question about some command
      return card.description.trim() || (plain && card.command.trim()) || approvalHeading(card);
    }
    case 'question': return item.note.text.trim() || '確認したいことがあります';
    case 'room': return item.ask.action.description || item.ask.action.command || '操作の確認';
    case 'task': return item.blocked.task.title;
    case 'input': return '入力が必要です';
  }
}

/** Where it holds things up. */
export function waitingFrom(item: WaitingItem): string {
  switch (item.kind) {
    case 'approval':
      return item.card.routine ? `ルーティン「${item.card.title}」` : item.card.title === 'チャット' ? '会話' : `会話「${item.card.title}」`;
    case 'question': return item.note.sessionId ? 'サイドチャット' : 'メインチャット';
    case 'room': return `グループ「${item.ask.room.name || 'グループ'}」`;
    case 'task': return `タスク・${item.blocked.boardName}`;
    case 'input': return '会話';
  }
}

/** The small text on the slip, and what is read for the whole of it. */
export function slipLabels(waiting: number, unread: number, links: number): { sub: string; label: string } {
  const sub = unread ? `新着 ${unread}` : !waiting && links ? `連携の確認 ${links}` : '';
  return { sub, label: `受信トレイを開く。対応待ち ${waiting}件${sub ? `、${sub}件` : ''}` };
}

/** Which card is open: the chosen one while it is there, else the first; '' keeps them all closed. */
export function openCard(chosen: string | undefined, ids: readonly string[]): string {
  if (chosen === '') return '';
  return chosen !== undefined && ids.includes(chosen) ? chosen : ids[0] ?? '';
}
