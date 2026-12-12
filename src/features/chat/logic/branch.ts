import type { TranscriptMessage } from '../../../hermes/vendor/gateway-contract.generated';
import { splitAttachments } from './attachments';
import { transcriptText, type ChatSnapshot, type ThreadItem } from './thread';

// A policy-withheld prompt stores a placeholder; what the user typed is in display_metadata (session_rules/turns.py).
const storedText = (r: TranscriptMessage) => {
  const held = (r.display_metadata as { withheld_prompt?: unknown } | null | undefined)?.withheld_prompt;
  return typeof held === 'string' ? held : transcriptText(r);
};
// Compaction can fold its summary into a prompt row (agent/context_compressor.py, session_rules/turns.py).
const compacted = (r: TranscriptMessage, text: string) =>
  !!r._compressed_summary || /\[PRIOR CONTEXT — for reference only|\[CONTEXT COMPACTION|\[CONTEXT SUMMARY\]:/.test(text);

export type BranchTarget = {
  rowId: number;
  editThrough?: number;
  editText?: string;
  branchThrough: number;
  generation: number;
};

/** Live events have no durable ids. Match the entire run of sent prompts after the last known
 * stored row, not just the selected text (a regenerate can repeat it). Never guess on a mismatch. */
function liveRow(items: ThreadItem[], id: string, rows: TranscriptMessage[], wires?: ReadonlyMap<string, string>) {
  const edge = items.findLastIndex((i) => i.id.startsWith('row:'));
  const start = edge < 0 ? -1 : rows.findIndex((r) => `row:${r.row_id}` === items[edge].id);
  if (edge >= 0 && start < 0) return;
  const live = items.slice(edge + 1).filter((i): i is Extract<ThreadItem, { type: 'user' }> => i.type === 'user' && i.status === 'sent');
  const saved = rows.slice(start + 1).filter((r) =>
    r.role === 'user' && !r.display_kind && !storedText(r).trimStart().startsWith('[System:'));
  const index = live.findIndex((i) => i.id === id);
  if (index < 0 || live.length !== saved.length) return;
  // A retry can invert persistence order without moving the original bubble.
  if (new Set(live.map((i) => i.text.trim())).size !== live.length) return;
  if (live.some((item, n) => !item.skill && !wires?.has(item.id) && item.text !== splitAttachments(storedText(saved[n])).text)) return;
  return saved[index];
}

/** Only the raw resume history includes silent tool calls and durable tool-result ids. Every
 * stored row counts towards the inclusive boundary, even a prompt we cannot itself edit. */
export function branchTarget(items: ThreadItem[], id: string, fresh: ChatSnapshot, wires?: ReadonlyMap<string, string>): { target?: BranchTarget; reason?: string } {
  if (fresh.running) return { reason: '実行中' };
  const generation = fresh.execution_generation;
  if (generation == null || !fresh.messages) return { reason: 'セッション情報を取得できません' };
  const rows = fresh.messages.filter((r) => !r.archived && r.active !== false);
  const stored = id.startsWith('row:');
  const row = stored ? rows.find((r) => `row:${r.row_id}` === id) : liveRow(items, id, rows, wires);
  if (!row) return { reason: stored ? '圧縮済み・無効な履歴です' : '最新の状態と照合できません。会話を開き直してからお試しください' };
  const rowId = row.row_id;
  const text = storedText(row);
  const skill = wires?.has(id) || items.some((i) => i.id === id && i.type === 'user' && i.skill) ||
    /^\[IMPORTANT: The (?:user has invoked the "|"[^"]+" skill is auto-loaded\.)/.test(text);
  if (skill || row.role !== 'user' || row.display_kind || row.truncated || !rowId || !Number.isSafeInteger(rowId) || rowId < 0)
    return { reason: 'この発言は分岐できません' };
  const plain = row.content == null || typeof row.content === 'string' || (Array.isArray(row.content) && row.content.every((p) =>
    typeof p?.text === 'string' && ['text', 'input_text', 'output_text'].includes(p.type) && Object.keys(p).length === 2));
  const editText = plain && text && !compacted(row, transcriptText(row)) ? splitAttachments(text).text : undefined;
  let through: number | undefined, target: BranchTarget | undefined;
  for (const r of rows) {
    if (target && r.role === 'user') break;
    if (r === row) target = { rowId, editText, editThrough: through, branchThrough: rowId, generation };
    through = r.row_id ?? through;
    if (target && through != null) target.branchThrough = through;
  }
  return { target };
}

export function branchError(error: unknown): string {
  const reason = String((error as { data?: { reason?: string } })?.data?.reason ?? error);
  if (/session_busy|unknown_execution/i.test(reason)) return '実行中は分岐できません。応答が終わってからお試しください';
  if (/revision[ _]conflict|stale_generation|セッションが更新されました/i.test(reason)) return '会話が更新されました。読み込み直してからお試しください';
  if (/invalid_params/i.test(reason)) return '圧縮済み・未保存などでこの位置からは分岐できません';
  if (/No HTTP session|セッション情報を取得できません/i.test(reason)) return 'セッション情報を取得できません';
  if (/permission_denied|profile_mismatch/.test(reason)) return 'この会話を分岐する権限がありません';
  if (/not_found/.test(reason)) return '元の会話が見つかりません';
  return '会話を分岐できませんでした。もう一度お試しください';
}
