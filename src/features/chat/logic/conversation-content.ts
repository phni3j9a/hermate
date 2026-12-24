// Pure helpers for the conversation content (#229 Phase 5a): approval scopes limited to what the server offered,
// clarify answers in the existing Bot Chat wire format, and tool steps recovered from the stored transcript.
// No React Native imports so `bun poc/test-chat-content.ts` can drive them directly.
import type { TranscriptMessage } from '../../../hermes/vendor/gateway-contract.generated';
import { buildChatItems, classifyRow, type ChatItem } from '../../../hermes/bots/canonical-chat';
import { choiceLabel, terminalExitCode } from '../thread/format';
import { transcriptText, type ToolPart } from './thread';

// ---- Approval ----

/** How long the allow button must be held before it sends (#229 design mock `.hold`: 720 ms). */
export const APPROVAL_HOLD_MS = 720;

export const APPROVAL_SCOPE_LABELS = {
  once: '今回だけ',
  session: 'この会話中',
  always: '常に',
} as const;
export type ApprovalScope = keyof typeof APPROVAL_SCOPE_LABELS;

const SCOPES: readonly ApprovalScope[] = ['once', 'session', 'always'];
/** The approvals tool always offers at least these two when a broken card omits `choices`. */
const FALLBACK_CHOICES = ['once', 'deny'] as const;

/** Only choices the server offered may be shown or sent; unknown values are ignored. */
export function offeredApprovalChoices(choices?: readonly string[] | null): string[] {
  const raw = Array.isArray(choices) && choices.length ? choices : FALLBACK_CHOICES;
  return raw.filter((c): c is string =>
    typeof c === 'string' && (c === 'deny' || (SCOPES as readonly string[]).includes(c)));
}

/** The allow scopes available for this prompt, in segment order (#229 mock SCOPES). */
export function approvalScopes(choices?: readonly string[] | null): ApprovalScope[] {
  const offered = offeredApprovalChoices(choices);
  return SCOPES.filter((s) => offered.includes(s));
}

export function approvalAllowsDeny(choices?: readonly string[] | null): boolean {
  return offeredApprovalChoices(choices).includes('deny');
}

/** Initial scope: 今回だけ when offered, else the first offered allow scope, else none. */
export function defaultApprovalScope(choices?: readonly string[] | null): ApprovalScope | undefined {
  const scopes = approvalScopes(choices);
  return scopes.includes('once') ? 'once' : scopes[0];
}

/** An outgoing approval answer must be one the prompt still offers. */
export function approvalChoiceAllowed(choices: readonly string[] | null | undefined, value: string): boolean {
  return offeredApprovalChoices(choices).includes(value);
}

// ---- Clarify ----

/**
 * Bot Chat's `clarify.respond` answer: a single choice/typed words, or a JSON array for multi-select
 * (the existing wire kept by the previous ClarifyCard). `null` means nothing to answer yet (skip sends '').
 */
export function clarifyAnswerValue(
  choices: readonly string[] | null | undefined,
  picks: readonly number[],
  other: string,
  multi: boolean,
): string | null {
  const list = Array.isArray(choices) ? choices : [];
  const picked = picks.map((i) => choiceLabel(list[i] ?? '').label).filter(Boolean);
  const typed = other.trim();
  const parts = typed ? [...picked, typed] : picked;
  if (!parts.length) return null;
  return multi ? JSON.stringify(parts) : parts[parts.length - 1];
}

export interface ClarifyChoice {
  raw: string;
  label: string;
  recommended: boolean;
}

/** Choices as shown: `(Recommended)` is a badge, not part of the answer (existing Bot Chat behaviour). */
export function clarifyChoices(choices: readonly string[] | null | undefined): ClarifyChoice[] {
  return (Array.isArray(choices) ? choices : []).map((raw) => ({ raw, ...choiceLabel(raw) }));
}

// ---- Transcript tool steps ----

const timestampMs = (r: TranscriptMessage): number | null =>
  typeof r.timestamp === 'number' && Number.isFinite(r.timestamp) ? r.timestamp * 1000 : null;
const rowKey = (r: TranscriptMessage, index: number) => (r.row_id != null ? String(r.row_id) : `i:${index}`);
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const textValue = (v: unknown): string => (typeof v === 'string' ? v : '');
const isError = (r: TranscriptMessage) => Boolean((r as { is_error?: unknown }).is_error);

function toolFromResult(r: TranscriptMessage, index: number): ToolPart {
  const name = textValue(r.name) || textValue((r as { tool_name?: unknown }).tool_name) || 'tool';
  const toolId = textValue(r.tool_call_id) || `row:${r.row_id ?? index}`;
  const output = transcriptText(r);
  const labels = Array.isArray(r.labels) ? r.labels : [];
  const preview = labels.map((l) => textValue(l?.text)).filter(Boolean).join(' · ') || textValue(r.context);
  const startedAt = timestampMs(r);
  const exitCode = name === 'terminal' ? terminalExitCode(output) : null;
  return {
    type: 'tool', toolId, name, ...(r.args != null ? { args: r.args } : {}), preview, progress: '', output,
    exitCode, status: isError(r) || exitCode ? 'error' : 'done', startedAt, endedAt: null,
  };
}

function toolsFromCalls(r: TranscriptMessage, index: number): ToolPart[] {
  const calls = (r as { tool_calls?: unknown }).tool_calls;
  if (!Array.isArray(calls)) return [];
  const startedAt = timestampMs(r);
  return calls.map((call, callIndex) => {
    const c = record(call);
    const f = record(c.function ?? c);
    const name = textValue(f.name) || textValue(c.name) || 'tool';
    const toolId = textValue(c.id) || `call:${index}:${callIndex}`;
    const args = f.arguments ?? c.arguments ?? f.args ?? c.args;
    return {
      type: 'tool' as const, toolId, name, ...(args != null ? { args } : {}), preview: '', progress: '', output: '',
      exitCode: null, status: 'done' as const, startedAt, endedAt: null,
    };
  });
}

function toolsFromRow(r: TranscriptMessage, index: number): ToolPart[] {
  if (r.role === 'tool') return [toolFromResult(r, index)];
  if (r.role === 'assistant') return toolsFromCalls(r, index);
  return [];
}

/** Merge a repeated tool id (assistant tool_calls then its tool result row) into one ToolPart. */
function mergeTool(tools: ToolPart[], byId: Map<string, ToolPart>, part: ToolPart) {
  const prev = byId.get(part.toolId);
  if (!prev) {
    tools.push(part);
    byId.set(part.toolId, part);
    return;
  }
  const resultAt = part.startedAt;
  const start = prev.startedAt ?? resultAt;
  let endedAt = prev.endedAt ?? null;
  if (resultAt != null && prev.startedAt != null && resultAt >= prev.startedAt) endedAt = resultAt;
  const status: ToolPart['status'] =
    part.status === 'error' || prev.status === 'error' ? 'error'
      : prev.status === 'running' && part.status !== 'done' ? 'running'
        : part.status === 'running' ? 'running' : 'done';
  const merged: ToolPart = {
    ...prev,
    name: prev.name || part.name,
    args: prev.args ?? part.args,
    preview: part.preview || prev.preview,
    progress: part.progress || prev.progress,
    output: part.output || prev.output,
    exitCode: part.exitCode ?? prev.exitCode ?? null,
    status,
    startedAt: start,
    endedAt,
  };
  const at = tools.indexOf(prev);
  if (at >= 0) tools[at] = merged;
  else tools.push(merged);
  byId.set(merged.toolId, merged);
}

export interface OrphanSteps {
  key: string;
  ts?: number;
  steps: ToolPart[];
}

export interface TranscriptToolScan {
  /** ChatItem bot key (first visible assistant row id) → tool steps in that turn. */
  byAnchor: Map<string, ToolPart[]>;
  /** Tools that ran after a user prompt with no visible assistant answer or after the last answer. */
  orphans: OrphanSteps[];
}

/** Recover tool steps from raw transcript rows, grouped the same way `buildChatItems` groups turns. */
export function transcriptToolSteps(rows: readonly TranscriptMessage[]): TranscriptToolScan {
  const byAnchor = new Map<string, ToolPart[]>();
  const orphans: OrphanSteps[] = [];
  let tools: ToolPart[] = [];
  let byId = new Map<string, ToolPart>();
  let anchor: string | undefined;
  let startKey: string | undefined;
  let startTs: number | undefined;
  let lastDay = '';

  const endTurn = () => {
    if (tools.length) {
      if (anchor) byAnchor.set(anchor, tools);
      else orphans.push({
        key: `steps:${startKey ?? tools[0].toolId}`,
        ...(startTs !== undefined ? { ts: startTs } : {}),
        steps: tools,
      });
    }
    tools = [];
    byId = new Map();
    anchor = undefined;
    startKey = undefined;
    startTs = undefined;
  };
  const addRowTools = (r: TranscriptMessage, index: number) => {
    const parts = toolsFromRow(r, index);
    if (!parts.length) return;
    if (!tools.length) {
      startKey = rowKey(r, index);
      startTs = timestampMs(r) ?? undefined;
    }
    for (const part of parts) mergeTool(tools, byId, part);
  };

  rows.forEach((r, index) => {
    const kind = classifyRow(r);
    if (kind === 'skip') {
      addRowTools(r, index);
      return;
    }
    const ts = r.timestamp ?? undefined;
    if (ts !== undefined && !(kind === 'assistant' && anchor)) {
      const day = new Date(ts * 1000).toDateString();
      if (day !== lastDay) {
        // A day mark resets the visible bot turn, except an assistant row continuing/receiving the pending
        // tools before the first visible answer (buildChatItems keeps pendingPreviews across that boundary).
        if (kind !== 'assistant' && (anchor || tools.length)) endTurn();
        lastDay = day;
      }
    }
    if (kind === 'assistant') {
      const key = rowKey(r, index);
      if (!anchor) anchor = key;
      addRowTools(r, index);
      return;
    }
    // user / routine / notice end the assistant turn.
    if (anchor || tools.length) endTurn();
  });
  if (anchor || tools.length) endTurn();
  return { byAnchor, orphans };
}

export interface StepsRow {
  kind: 'steps';
  key: string;
  ts?: number;
  steps: ToolPart[];
}
export type ConversationItem = ChatItem | StepsRow;

/** `buildChatItems` plus tool-only steps rows (no existing item kind changes), in chronological order. */
export function buildConversationItems(
  rows: readonly TranscriptMessage[],
  now: Date,
): { items: ConversationItem[]; stepsByAnchor: Map<string, ToolPart[]> } {
  const transcript = rows as TranscriptMessage[];
  const base = buildChatItems(transcript, now);
  const { byAnchor, orphans } = transcriptToolSteps(transcript);
  if (!orphans.length) return { items: base, stepsByAnchor: byAnchor };

  const indexByKey = new Map<string, number>();
  transcript.forEach((r, i) => indexByKey.set(rowKey(r, i), i));
  const positionOf = (item: ChatItem): number => {
    if (item.kind === 'day') {
      const key = item.key.startsWith('day:') ? item.key.slice(4) : '';
      return indexByKey.get(key) ?? transcript.length;
    }
    return indexByKey.get(item.key) ?? transcript.length;
  };
  const pending = orphans
    .map((o) => ({
      ...o,
      pos: indexByKey.get(o.key.startsWith('steps:') ? o.key.slice(6) : '') ?? transcript.length,
    }))
    .sort((a, b) => a.pos - b.pos);
  const items: ConversationItem[] = [];
  let next = 0;
  const pushOrphan = () => {
    const o = pending[next++];
    items.push({ kind: 'steps', key: o.key, ...(o.ts !== undefined ? { ts: o.ts } : {}), steps: o.steps });
  };
  for (const item of base) {
    const pos = positionOf(item);
    while (next < pending.length && pending[next].pos < pos) pushOrphan();
    items.push(item);
  }
  while (next < pending.length) pushOrphan();
  return { items, stepsByAnchor: byAnchor };
}
