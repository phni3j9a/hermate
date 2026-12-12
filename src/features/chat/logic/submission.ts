// S-6: what a prompt was sent as, and what is known of it after a lost answer, for the normal chat and Bot Chat
// (and the queue controls that will reuse them). A submission_id is the only handle on a prompt until its
// admission answer arrives; after a reconnect it is matched against the session's pending[] (input_id), and an
// admission_id, once known, is asked about with prompt.receipt. Nothing here ever submits again: an unconfirmed
// prompt stays 'uncertain' until the person retries it, which replays the same id, text and staged attachments.
import { promptReceipt, submitPrompt, type ChatTransport } from './api';
import { receiptOutcome, type Wire } from './thread';

/** The exact wire payload: an explicit retry must be byte-identical (file.attach would name a new copy). */
export type SentPayload = { text: string; attachments: { path: string; mime: string }[] };
export type Outcome = 'sent' | 'failed' | 'uncertain';
/** Submission id → what it was sent with and the admission its answer (or a pending row) named. */
export type Ledger = Map<string, { payload: SentPayload; admission?: string }>;
export interface Confirmation { outcome: Outcome; admission?: string; generation?: number | null; result?: Wire }

const num = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : null);

/** The payload `id` was first sent with, else the one `make` stages now (kept for a later replay). */
export async function payloadFor(ledger: Ledger, id: string, make: () => Promise<SentPayload>): Promise<SentPayload> {
  const known = ledger.get(id)?.payload;
  if (known) return known;
  const payload = await make();
  ledger.set(id, { ...ledger.get(id), payload });
  return payload;
}

/** prompt.submit of a ledger entry; the admission its answer names is remembered for prompt.receipt. */
export async function submitPayload(t: ChatTransport, sessionId: string, id: string, payload: SentPayload, ledger: Ledger, profile?: string) {
  const r = await submitPrompt(t, sessionId, payload.text, id, payload.attachments, profile);
  const admission = typeof r.result.admission_id === 'string' && r.result.admission_id ? r.result.admission_id : undefined;
  if (admission) ledger.set(id, { payload, admission });
  return { ...r, admission, generation: num(r.result.execution_generation) };
}

/** The pending row (session.resume / session.info `pending[]`) the server keeps for submission `id`. */
export function pendingFor(pending: unknown, id: string): Confirmation | null {
  if (!Array.isArray(pending)) return null;
  const row = pending.find((p) => !!p && typeof p === 'object' && (p as Wire).input_id === id) as Wire | undefined;
  if (!row) return null;
  return {
    outcome: receiptOutcome(row) === 'failed' ? 'failed' : 'sent',
    admission: typeof row.admission_id === 'string' ? row.admission_id : undefined,
    generation: num(row.execution_generation),
    result: row,
  };
}

/**
 * What is known about submission `id` now: its pending row, else its admission's receipt, else 'uncertain'.
 * A finished input is no longer pending, and a lost first answer leaves no admission to ask about, so neither
 * absence means it failed. A receipt that cannot be read leaves it uncertain too.
 */
export async function confirmSubmission(t: ChatTransport, sessionId: string, id: string, admission: string | undefined,
  pending: unknown, profile?: string): Promise<Confirmation> {
  const row = pendingFor(pending, id);
  if (row) return row;
  if (!admission) return { outcome: 'uncertain' };
  try {
    const r = (await promptReceipt(t, sessionId, admission, profile)) as unknown as Wire;
    return { outcome: receiptOutcome(r), admission, generation: num(r.execution_generation), result: r };
  } catch {
    return { outcome: 'uncertain', admission };
  }
}
