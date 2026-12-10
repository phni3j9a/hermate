import type { RoomContext, RoomEvent, RoomMember } from '../vendor/gateway-contract.generated';
import type { Attempt } from './groups-api';

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
export const memberName = (m?: RoomMember) => m?.display_name || m?.handle || m?.profile || m?.member_id || 'Bot';
export const isLead = (m?: RoomMember, ctx?: RoomContext | null) =>
  !!m?.member_id && ctx?.routing === 'lead' && ctx.lead_member_id === m.member_id;
export const routingLabel = (routing: RoomContext['routing'], member?: RoomMember) =>
  routing === 'lead' ? `リーダー: ${memberName(member)}` : routing === 'auto' ? '回答者を自動で選ぶ' : '全員が答える';
export function roomTime(seconds: number, now = new Date()) {
  const date = new Date(seconds * 1000);
  const today = now.toDateString() === date.toDateString();
  return {
    day: today ? '今日' : date.toLocaleDateString('ja-JP'),
    time:
      today && now.getTime() - date.getTime() < 60000
        ? 'いま'
        : date.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }),
  };
}
const notices: Record<string, string> = {
  'room.continued': '会話を再開しました',
  'room.stop_requested': '停止をリクエストしました',
  'room.disbanded': 'グループを解散しました',
  'turn.failed': '応答に失敗しました',
  'turn.cancelled': '応答を中止しました',
  'turn.deferred': '応答を保留しました',
  'member.unavailable': 'メンバーが利用できません',
  'authority.lost': '管理ゲートウェイが変更されました',
};
export function timeline(events: RoomEvent[], members: RoomMember[]) {
  return events.flatMap((e) => {
    const p = e.payload ?? {},
      m = members.find((m) => m.member_id === (p.member_id ?? e.actor?.id));
    const bot = e.kind === 'message.member' || e.actor?.kind === 'member';
    const message = ['message', 'message.member', 'message.user'].includes(e.kind);
    const names = Array.isArray(p.member_ids)
      ? p.member_ids
          .map((id) => members.find((m) => m.member_id === id))
          .filter((m) => !!m)
          .map(memberName)
          .join('、')
      : '';
    const tool = e.kind.startsWith('tool.');
    let body = Object.hasOwn(notices, e.kind) ? notices[e.kind] : '';
    if (message) body = str(p.text) || str(p.content) || (Array.isArray(p.attachments) && p.attachments.length ? '添付ファイル' : '');
    else if (e.kind === 'room.assignment')
      body = `${memberName(members.find((m) => m.member_id === p.lead_member_id))} が ${names || '全員'} に依頼`;
    else if (e.kind === 'room.routed') body = `${names || '全員'} に依頼`;
    else if (e.kind === 'room.activity' && p.status === 'bounded') body = '発言数の上限に達しました';
    else if (e.kind === 'room.activity' && p.status === 'settled') body = '完了 — 誰も追加の発言はありません';
    else if (tool) body = `ツール · ${str(p.tool) || str(p.name) || e.kind}`;
    return body
      ? [
          {
            key: e.event_id,
            kind: message ? (bot ? 'bot' : 'user') : tool ? 'tool' : 'system',
            member: m,
            label: m ? memberName(m) : str(e.actor?.display_name) || str(e.actor?.id),
            body,
            ...roomTime(e.created_at),
          },
        ]
      : [];
  });
}
export type Action =
  | { kind: 'continue'; discussion: string }
  | { kind: 'retry' | 'discard'; attempt: Attempt }
  | { kind: 'approval'; attempt: Attempt; request: string; preview: string; allow: boolean; deny: boolean };
export function pendingAction(p: Record<string, unknown>): Action | null {
  if (!p) return null;
  if (p.kind === 'continue' && str(p.discussion_event_id)) return { kind: 'continue', discussion: str(p.discussion_event_id) };
  const { member_id, task_id, execution_generation: gen } = p;
  if (
    typeof member_id !== 'string' ||
    !member_id ||
    typeof task_id !== 'string' ||
    !task_id ||
    typeof gen !== 'number' ||
    !Number.isSafeInteger(gen) ||
    gen < 1
  )
    return null;
  const attempt = { member_id, task_id, execution_generation: gen };
  if (p.kind === 'retry' || p.kind === 'discard') return { kind: p.kind, attempt };
  const a = p.approval as Record<string, unknown> | null;
  const request = str(p.request_id);
  if (p.kind !== 'approval' || !request || !Array.isArray(a?.choices)) return null;
  const command = str(a.command),
    desc = str(a.description),
    synthetic = /^<[^>]+> \(/.test(command);
  const matching = (!a.request_id || a.request_id === request) && (!a.prompt_id || a.prompt_id === request);
  return {
    kind: 'approval',
    attempt,
    request,
    preview: [command, desc].filter(Boolean).join('\n'),
    allow: matching && !!(synthetic ? desc : command) && a.choices.includes('once'),
    deny: matching && a.choices.includes('deny'),
  };
}
// Continue is normally derived from a bounded discussion, not a driver attempt.
export function pausedActions(events: RoomEvent[], max: number): Action[] {
  const sources = new Map<string, string>(),
    grants = new Map<string, number>(),
    latest = new Map<string, string>(),
    paused = new Set<string>();
  for (const e of events) {
    const thread = str(e.payload?.thread_id),
      id = str(e.payload?.discussion_event_id);
    if (e.kind === 'room.stop_requested') {
      paused.clear();
      sources.clear();
    }
    if (e.kind === 'message.user') {
      sources.set(e.event_id, thread);
      latest.set(thread, e.event_id);
    }
    if (e.kind === 'room.continued') {
      paused.delete(id);
      grants.set(id, (grants.get(id) ?? 0) + 1);
    }
    if (e.kind === 'room.activity' && e.payload.status === 'bounded') paused.add(id);
  }
  return [...paused]
    .filter((id) => sources.has(id) && latest.get(sources.get(id)!) === id && (grants.get(id) ?? 0) < max)
    .map((discussion) => ({ kind: 'continue', discussion }));
}
