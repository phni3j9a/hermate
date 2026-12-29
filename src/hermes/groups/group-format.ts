import type { RoomContext, RoomEvent, RoomMember } from '../vendor/gateway-contract.generated';
import type { ToolPart } from '../../features/chat/logic/thread';
import type { Attempt, ManifestEntry } from './groups-api';

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
export const memberName = (m?: RoomMember) => m?.display_name || m?.handle || m?.profile || m?.member_id || 'エージェント';

/** What a `room.members_changed` event says in the conversation, using names from both rosters. */
export function membersChangedText(payload: Record<string, unknown>): string {
  const previous = Array.isArray(payload.previous_members) ? (payload.previous_members as RoomMember[]) : [];
  const current = Array.isArray(payload.members) ? (payload.members as RoomMember[]) : [];
  const key = (member: RoomMember) => String(member?.member_id ?? member?.profile ?? member?.handle ?? '');
  const before = new Set(previous.map(key));
  const after = new Set(current.map(key));
  const added = current.filter((member) => !before.has(key(member))).map(memberName);
  const removed = previous.filter((member) => !after.has(key(member))).map(memberName);
  if (added.length && removed.length) return `メンバーを変更しました（追加: ${added.join('、')} / 削除: ${removed.join('、')}）`;
  if (added.length) return `メンバーに ${added.join('、')} を追加しました`;
  if (removed.length) return `メンバーから ${removed.join('、')} を外しました`;
  return 'メンバーを変更しました';
}

/** The gateway's structured refusal reason (`error.data.reason`) when present. */
export function groupErrorReason(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const data = (error as { data?: { reason?: unknown } | null }).data;
  if (data && typeof data.reason === 'string') return data.reason;
  const message = (error as { message?: unknown }).message;
  return typeof message === 'string' && Object.hasOwn(MEMBER_EDIT_MESSAGES, message) ? message : '';
}

const MEMBER_EDIT_MESSAGES: Record<string, string> = {
  room_membership_busy: 'グループで作業中です。完了するか停止してから、メンバーを変更してください。',
  room_membership_conflict: 'グループの内容が更新されました。最新の状態を読み込んで、メンバーを選び直してください。',
  room_membership_identity: 'メンバーの情報が重なっているか、変更できない部分があります。最新の状態を読み込んで、選び直してください。',
  room_membership_lead: 'リーダーは外せません。先に「指名がないときの回答者」でリーダーを変更してください。',
  room_membership_peer: '別のゲートウェイのメンバーは、この画面では変更できません。',
  runtime_coordination_required: 'このグループを管理するゲートウェイが起動していません。起動してからもう一度お試しください。',
  permission_denied: 'このグループのメンバーを変更する権限がありません。',
  profile_mismatch: 'プロフィールが一致しません。接続し直してからもう一度お試しください。',
  invalid_params: 'メンバーの指定が正しくありません。選び直してからもう一度お試しください。',
};

/** User-facing Japanese copy for a member-update failure; never leaks protocol strings. */
export function groupMemberEditError(error: unknown): string {
  const reason = groupErrorReason(error);
  if (Object.hasOwn(MEMBER_EDIT_MESSAGES, reason)) return MEMBER_EDIT_MESSAGES[reason];
  const message = error instanceof Error ? error.message : '';
  if (message.length <= 160 && !message.includes('\n') && /[\u3040-\u30ff\u3400-\u9fff]/.test(message)) return message;
  return 'グループのメンバーを保存できませんでした。もう一度お試しください。';
}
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
type Item = { key: string; kind: 'user' | 'bot' | 'system'; body: string; member?: RoomMember; label: string;
  day: string; time: string; tools: ToolPart[]; attachments: ManifestEntry[] };
function manifest(raw: unknown): ManifestEntry[] {
  return Array.isArray(raw) ? raw.flatMap((a) =>
    a && str(a.attachment_id) && typeof a.name === 'string' && typeof a.mime === 'string' &&
    Number.isSafeInteger(a.size) && a.size >= 0 && ['image', 'pdf', 'file'].includes(a.kind)
      ? [{ attachment_id: a.attachment_id, kind: a.kind, name: a.name, mime: a.mime, size: a.size }] : []) : [];
}
export function timeline(events: RoomEvent[], members: RoomMember[]) {
  // Earlier messages and assignments still belong to the people who have left.
  const roster = new Map(members.map((member) => [member.member_id, member]));
  for (const event of events) {
    if (event.kind !== 'room.members_changed' || !Array.isArray(event.payload?.previous_members)) continue;
    for (const member of event.payload.previous_members as RoomMember[]) {
      if (member?.member_id && !roster.has(member.member_id)) roster.set(member.member_id, member);
    }
  }
  const items: Item[] = [];
  const pending = new Map<string, { item: Item; tools: Map<string, ToolPart> }>();
  for (const e of events) {
    const p = e.payload ?? {}, owner = str(p.member_id ?? e.actor?.id);
    const m = roster.get(owner);
    const bot = e.kind === 'message.member' || e.actor?.kind === 'member';
    const message = ['message', 'message.member', 'message.user'].includes(e.kind);
    const item: Item = { key: e.event_id, kind: message ? (bot ? 'bot' : 'user') : 'system',
      member: m, label: m ? memberName(m) : str(e.actor?.display_name) || owner, body: '',
      tools: [], attachments: [], ...roomTime(e.created_at) };
    if (e.kind.startsWith('tool.')) {
      if (!['tool.start', 'tool.started', 'tool.progress', 'tool.complete', 'tool.completed'].includes(e.kind)) continue;
      const batch = pending.get(owner) ?? { item: { ...item, kind: 'bot' as const }, tools: new Map<string, ToolPart>() };
      pending.set(owner, batch);
      const toolId = str(p.tool_id ?? p.call_id ?? p.id) || e.event_id;
      const tool: ToolPart = batch.tools.get(toolId) ?? { type: 'tool', toolId, name: 'tool', preview: '',
        progress: '', output: '', status: 'running', startedAt: null, endedAt: null };
      tool.name = str(p.name ?? p.tool) || tool.name;
      tool.args = p.args ?? p.input ?? p.arguments ?? p.args_text ?? tool.args;
      tool.preview = str(p.preview ?? p.context) || tool.preview;
      if (e.kind.startsWith('tool.start')) tool.startedAt = e.created_at * 1000;
      else if (e.kind === 'tool.progress') tool.progress = str(p.message ?? p.text) || String(p.progress ?? p.percent ?? '');
      else {
        const result = p.result as Record<string, unknown> | null;
        tool.status = p.error || result?.error || /^(error|failed|failure|timeout)$/i.test(str(p.status ?? result?.status)) ? 'error' : 'done';
        tool.endedAt = e.created_at * 1000;
        const output = p.result_text ?? p.summary ?? p.output ?? p.result ?? p.error ?? '';
        tool.output = typeof output === 'string' ? output : JSON.stringify(output, null, 2);
      }
      batch.tools.set(toolId, tool);
      continue;
    }
    const names = Array.isArray(p.member_ids)
      ? p.member_ids
          .map((id) => roster.get(id))
          .filter((m) => !!m)
          .map(memberName)
          .join('、')
      : '';
    let body = Object.hasOwn(notices, e.kind) ? notices[e.kind] : '';
    if (message) {
      body = str(p.text) || str(p.content);
      if (str(e.event_id)) item.attachments = manifest(p.attachments);
      if (e.kind === 'message.member' && pending.has(owner)) {
        item.tools = [...pending.get(owner)!.tools.values()];
        pending.delete(owner);
      }
    } else if (e.kind === 'room.members_changed') body = membersChangedText(p);
    else if (e.kind === 'room.assignment')
      body = `${memberName(roster.get(str(p.lead_member_id)))} が ${names || '全員'} に依頼`;
    else if (e.kind === 'room.routed') body = `${names || '全員'} に依頼`;
    else if (e.kind === 'room.activity' && p.status === 'bounded') body = '発言数の上限に達しました';
    else if (e.kind === 'room.activity' && p.status === 'settled') body = '完了 — 誰も追加の発言はありません';
    if (body || item.attachments.length || item.tools.length) items.push({ ...item, body });
  }
  for (const { item, tools } of pending.values()) items.push({ ...item, tools: [...tools.values()] });
  return items;
}
export type Action =
  | { kind: 'continue'; discussion: string }
  | { kind: 'retry' | 'discard'; attempt: Attempt }
  | { kind: 'approval'; attempt: Attempt; request: string; command: string; description: string; preview: string; allow: boolean; deny: boolean };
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
    command: command.trim(),
    description: desc.trim(),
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
    if (e.kind === 'room.stop_requested' || e.kind === 'room.members_changed') {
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
