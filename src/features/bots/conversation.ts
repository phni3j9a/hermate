// Pure conversation identity for the unified Bot chat: main (canonical), an existing side chat (stored session id),
// or an unsent draft side chat. The runtime session id is deliberately not part of the identity.
import type { ProfileRow } from '../../hermes/transport/client';
import type { ReasoningLevel } from '../../storage/prefs-store';
import { canonicalIds } from '../../hermes/bots/roster';

export type AgentConversation =
  | { kind: 'main'; profile: string }
  | { kind: 'session'; profile: string; storedSessionId: string }
  | { kind: 'draft'; profile: string; draftId: string };

export interface ConversationDraftModel {
  /** The draft's chosen model; absent = the Agent default. */
  model?: string;
  provider?: string;
  /** The draft's chosen thinking; absent = the Agent default. */
  reasoning?: ReasoningLevel;
}

export interface ConversationRouteParams {
  profile: string;
  sessionId?: string;
  draftId?: string;
}

/** Route params → conversation. A stored session wins over a draft id if both are somehow present. */
export function conversationFromParams(params: ConversationRouteParams): AgentConversation {
  if (params.sessionId) return { kind: 'session', profile: params.profile, storedSessionId: params.sessionId };
  if (params.draftId) return { kind: 'draft', profile: params.profile, draftId: params.draftId };
  return { kind: 'main', profile: params.profile };
}

/** Route params with absent fields explicitly undefined, so `navigation.setParams(...)` clears a previous
 *  session/draft id instead of leaving it merged on the route. */
export function conversationParams(conversation: AgentConversation): ConversationRouteParams {
  return {
    profile: conversation.profile,
    sessionId: conversation.kind === 'session' ? conversation.storedSessionId : undefined,
    draftId: conversation.kind === 'draft' ? conversation.draftId : undefined,
  };
}

/** Stable identity for a conversation (never includes a runtime session id). */
export function conversationKey(conversation: AgentConversation): string {
  switch (conversation.kind) {
    case 'main':
      return `main:${conversation.profile}`;
    case 'session':
      return `session:${conversation.profile}:${conversation.storedSessionId}`;
    case 'draft':
      return `draft:${conversation.profile}:${conversation.draftId}`;
  }
}

export function sameConversation(a: AgentConversation, b: AgentConversation): boolean {
  if (a.kind !== b.kind || a.profile !== b.profile) return false;
  if (a.kind === 'session' && b.kind === 'session') return a.storedSessionId === b.storedSessionId;
  if (a.kind === 'draft' && b.kind === 'draft') return a.draftId === b.draftId;
  return true;
}

export function newDraftId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
      const n = (Math.random() * 16) | 0;
      return (ch === 'x' ? n : (n & 3) | 8).toString(16);
    })
  );
}

/** Draft storage key per conversation: main keeps the legacy key so existing drafts survive. */
export function conversationDraftKey(conversation: AgentConversation): string {
  switch (conversation.kind) {
    case 'main':
      return `bot:${conversation.profile}`;
    case 'session':
      return `bot:${conversation.profile}:session:${conversation.storedSessionId}`;
    case 'draft':
      return `bot:${conversation.profile}:draft:${conversation.draftId}`;
  }
}

export interface SideChatRow {
  id?: string | null;
  session_id?: string | null;
  resolved_id?: string | null;
  source?: string | null;
}

/** Side-chat rows: drop the canonical session's id/resolved_id and routine (cron) runs. */
export function sideChatRows<T extends SideChatRow>(rows: readonly T[], canonical: readonly string[]): T[] {
  const ids = new Set(canonical.filter(Boolean));
  return rows.filter((row) => {
    if (String(row.source ?? '').toLowerCase() === 'cron') return false;
    return ![row.id, row.resolved_id, row.session_id].some((id) => !!id && ids.has(id));
  });
}

const BRANCH_TITLE_MAX = 40;

/** A branch's title: the first non-empty line, trimmed, at most 40 characters plus an ellipsis. */
export function branchTitle(text: string): string {
  const line = String(text ?? '').split(/\r?\n/).map((part) => part.trim()).find(Boolean) ?? '';
  const chars = Array.from(line);
  return chars.length <= BRANCH_TITLE_MAX ? line : chars.slice(0, BRANCH_TITLE_MAX).join('') + '…';
}

export function isCanonical(row: ProfileRow | undefined, id: string | null | undefined): boolean {
  return !!row && !!id && canonicalIds(row).includes(id);
}

/** The header's second line for a side chat / draft; null for main (one line as before). */
export function conversationSubtitle(conversation: AgentConversation, title?: string | null): string | null {
  if (conversation.kind === 'main') return null;
  if (conversation.kind === 'draft') return '新しいサイドチャット';
  const text = String(title ?? '').trim();
  return text || 'サイドチャット';
}

/** A session title carried by a resume snapshot (`title` or `info.title`), when the gateway includes one. */
export function snapshotTitle(snapshot: unknown): string | undefined {
  if (!snapshot || typeof snapshot !== 'object') return undefined;
  const snap = snapshot as Record<string, unknown>;
  const info = snap.info && typeof snap.info === 'object' ? (snap.info as Record<string, unknown>) : undefined;
  for (const value of [snap.title, info?.title]) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}
