// #182 shared pure logic for the inline "memory / skill updated" chat notes.
// Detection is independent of the tool-call display toggle: buildChatItems (history) and
// liveFrame/liveItem (live tail) both feed tool completions through memoryNoteFromTool and
// only keep explicitly successful, already-applied writes (never failures, staged/pending
// approvals, or transcript rows whose result was omitted).

export type MemoryNoteKind = 'memory' | 'skill';

/** One inline note on a bot ChatItem: `key` is shared by history and live (`mem:<tool id>`) so the
 *  two paths can be deduped while a finished live turn is being replaced by its transcript rows. */
export interface MemoryNote {
  key: string;
  kind: MemoryNoteKind;
}

/** Tool names that produce an inline update note when they complete successfully. */
export const MEMORY_NOTE_TOOLS: Readonly<Record<string, MemoryNoteKind>> = {
  memory: 'memory',
  skill_manage: 'skill',
};

/** Note kind for a Hermes tool name, or null when the tool is not a memory/skill updater. */
export function memoryToolKind(name: unknown): MemoryNoteKind | null {
  if (typeof name !== 'string') return null;
  const key = name.trim();
  return Object.hasOwn(MEMORY_NOTE_TOOLS, key) ? MEMORY_NOTE_TOOLS[key] : null;
}

/** Stable note key for a tool_call_id / tool_id (null for a missing id). */
export function memoryNoteKey(toolId: unknown): string | null {
  if (typeof toolId !== 'string' || !toolId.trim()) return null;
  return `mem:${toolId}`;
}

/** User-facing label for an inline note. */
export function memoryNoteLabel(kind: MemoryNoteKind): string {
  return kind === 'skill' ? 'スキルを更新しました' : '記憶を更新しました';
}

/** Append a note, keeping the first position when the same tool id completes twice in one turn. */
export function addMemoryNote(
  notes: readonly MemoryNote[] | undefined,
  note: MemoryNote,
): MemoryNote[] {
  const list = notes ?? [];
  const at = list.findIndex((existing) => existing.key === note.key);
  if (at < 0) return [...list, note];
  if (list[at].kind === note.kind) return list as MemoryNote[];
  return list.map((existing, index) => (index === at ? note : existing));
}

// ---------------------------------------------------------------- result inspection

type Rec = Record<string, unknown>;

const isRecord = (v: unknown): v is Rec =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const FAILED_STATUSES = new Set([
  'error', 'failed', 'failure', 'timeout', 'cancelled', 'canceled',
]);
const PENDING_STATUSES = new Set([
  'staged', 'pending', 'awaiting_approval', 'pending_approval', 'pending_review',
]);

const RESULT_FIELDS = [
  'result', 'result_text', 'output', 'text', 'content', 'summary', 'data', 'body', 'error', 'message',
] as const;

/** Collect the result record plus any JSON envelopes embedded in its output fields (bounded). */
function collectResultRecords(value: unknown, out: Rec[], depth = 0): void {
  if (depth > 4 || value == null) return;
  if (typeof value === 'string') {
    const text = value.trim();
    if (text.startsWith('{') || text.startsWith('[')) {
      try {
        collectResultRecords(JSON.parse(text), out, depth + 1);
      } catch { /* plain output, not a JSON result */ }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectResultRecords(entry, out, depth + 1);
    return;
  }
  if (!isRecord(value)) return;
  out.push(value);
  for (const field of RESULT_FIELDS) {
    const nested: unknown = value[field];
    if (nested === undefined || nested === value) continue;
    collectResultRecords(nested, out, depth + 1);
  }
}

function resultFailed(record: Rec): boolean {
  if (record.success === false || record.ok === false) return true;
  if (record.is_error === true || record.isError === true) return true;
  if (record.failed === true) return true;
  if (typeof record.error === 'string' && record.error.trim()) return true;
  if (isRecord(record.error) && Object.keys(record.error).length > 0) return true;
  if (typeof record.status === 'string' && FAILED_STATUSES.has(record.status.trim().toLowerCase())) return true;
  const exit = record.exit_code ?? record.exitCode;
  if (typeof exit === 'number' && Number.isFinite(exit) && exit !== 0) return true;
  return false;
}

function resultStaged(record: Rec): boolean {
  // Hermes memory_tool / skill_manager_tool approval gate: a write held for approval returns
  // {"success": true, "staged": true, "pending_id": ...} (background-review memory also sets
  // "proposal_staged": true). It has not been applied, so it must not say "updated".
  if (record.staged === true || record.proposal_staged === true) return true;
  const pendingId = record.pending_id;
  if (pendingId !== undefined && pendingId !== null && pendingId !== '') return true;
  if (record.pending === true) return true;
  if (typeof record.status === 'string' && PENDING_STATUSES.has(record.status.trim().toLowerCase())) return true;
  return false;
}

function resultSucceeded(record: Rec): boolean {
  // Hermes memory_tool / skill_manager_tool success results are JSON with `"success": true`.
  // Missing/empty tool results (e.g. compacted session.transcript tool rows) are not success.
  return record.success === true || record.ok === true;
}

/**
 * Detect whether a completed tool call is a successful memory/skill update.
 * `result` may be a `tool.complete` event payload, a stored transcript tool row, a ToolItem-like
 * object, or a raw JSON result string. Returns 'memory' | 'skill' | null.
 *
 * Success requires an explicit `success: true` (or `ok: true`) in the result record(s), and no
 * existing toolResult failure flags (`is_error`, `error`, failed status, non-zero exit code) or
 * JSON result with `success: false` / `ok: false`. Staged/pending approval results (`staged: true`,
 * `pending_id`, pending status) return null because nothing was written yet. A tool row without a
 * result (Hermes' compact `session.transcript` omits `memory` tool output) also returns null.
 * `args` is accepted for callers/future action-level filters; the current decision is
 * shape-independent (any successful memory / skill_manage action counts).
 */
export function memoryNoteFromTool(name: unknown, args: unknown, result: unknown): MemoryNoteKind | null {
  const kind = memoryToolKind(name);
  if (!kind) return null;
  void args;
  if (isRecord(result) && (resultFailed(result) || resultStaged(result))) return null;
  const records: Rec[] = [];
  collectResultRecords(result, records);
  for (const record of records) {
    if (resultFailed(record) || resultStaged(record)) return null;
  }
  return records.some(resultSucceeded) ? kind : null;
}

/** Build the deduped note for a completed tool call; `key` is `mem:<toolId>` (null without an id). */
export function memoryNoteFor(
  toolId: unknown,
  name: unknown,
  args: unknown,
  result: unknown,
): MemoryNote | null {
  const kind = memoryNoteFromTool(name, args, result);
  const key = memoryNoteKey(toolId);
  return kind && key ? { key, kind } : null;
}
