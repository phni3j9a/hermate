import type { AdmissionStatus, CanonicalCorrectionResult, CanonicalPendingAdmission } from '../../../hermes/vendor/gateway-contract.generated';
import { isUndeliveredCorrectionRefusal, jsonRpcErrorReason } from '../../../hermes/vendor/json-rpc-channel';
import type { Ledger } from './submission';
import { cancelPrompt, replaceQueued, steerQueued, steerSession, type ChatTransport } from './api';

/** Keep started rows so an open editor can distinguish cancellation from interruption. */
export type QueueRow = {
  admissionId: string; inputId: string; text: string; status: CanonicalPendingAdmission['status']; generation: number | null;
  steering: boolean; canEdit: boolean; canPromote: boolean; canCancel: boolean; cancelInterrupts: boolean;
  runningGeneration: number | null;
};

/** A full pending snapshot in FIFO order. Pass the running generation, or null when idle/unknown. */
export function queueRows(pending: unknown, runningGeneration: number | null): QueueRow[] {
  if (!Array.isArray(pending)) return [];
  return pending.flatMap((p): QueueRow[] => {
    if (!p || typeof p.admission_id !== 'string' || !p.admission_id || p.automation || p.display_kind === 'hidden') return [];
    const status = p.status === 'queued' || p.status === 'started' || p.status === 'terminal' ? p.status : 'unknown';
    const generation = Number.isSafeInteger(p.execution_generation) ? p.execution_generation : null;
    const steering = p.steering === true;
    const queued = status === 'queued' && !steering;
    const controls = queued && Array.isArray(p.controls) ? p.controls : [];
    const cancelInterrupts = status === 'started' && !steering;
    return [{
      admissionId: p.admission_id, inputId: typeof p.input_id === 'string' ? p.input_id : '',
      text: typeof p.text === 'string' ? p.text : '', status, generation, steering, runningGeneration,
      canEdit: controls.includes('replace'), canPromote: controls.includes('steer') && Number.isSafeInteger(runningGeneration),
      canCancel: queued || (cancelInterrupts && generation !== null && generation === runningGeneration), cancelInterrupts,
    }];
  });
}

/** Use the latest row by admissionId; only supply interruptGeneration after explicit confirmation. */
export type BusyAction =
  | { kind: 'steer'; generation: number; text: string }
  | { kind: 'replace'; row: QueueRow; submissionId: string; text: string }
  | { kind: 'promote'; row: QueueRow; generation: number }
  | { kind: 'cancel'; row: QueueRow; interruptGeneration?: number };

/** Only undelivered direct corrections may be offered as a new prompt. */
export type BusyResult =
  | { ok: true; result: AdmissionStatus | CanonicalCorrectionResult }
  | { ok: false; reason: string; message: string; stale: boolean; undelivered: boolean };

const messages = new Map([
  ['storage_unavailable', '操作結果が不明です。会話と予約の状態を確認してください'],
  ['admission_started', '予約はすでに開始または終了しています'],
  ['admission_conflict', '送信IDが別の予約に使われています'],
  ['not_found', '予約または会話が見つかりません'],
  ['session_idle', '実行中の依頼がありません'],
  ['execution_not_ready', '今は補足を受け取れません'],
  ['stale_generation', '実行状況が変わりました'],
  ['steer_unavailable', '今は補足できないため、予約のままです'],
  ['unsupported_control', 'この操作には対応していません'],
  ['queue_full', '予約がいっぱいです'],
  ['unknown_execution', '実行状況を確認できません'],
  ['permission_denied', 'この操作の権限がありません'],
  ['invalid_params', '入力内容を確認してください'],
  ['rejected', '補足の受け取りを確認できませんでした'],
]);
export function refusal(reason: string, undelivered = false) {
  return { ok: false as const, reason, message: messages.get(reason) ?? '操作が拒否されました',
    stale: !['invalid_params', 'queue_full', 'permission_denied'].includes(reason), undelivered };
}

/** Send one control, never replay it. Transport failures throw; use submission.submitPayload for a new reservation. */
export async function busyControl(t: ChatTransport, id: string, action: BusyAction, profile?: string, ledger?: Ledger): Promise<BusyResult> {
  try {
    if (action.kind === 'steer') {
      const result = await steerSession(t, id, action.generation, action.text, profile);
      if ('status' in result && result.status === 'rejected') return refusal('rejected', result.delivered === false);
      return { ok: true, result };
    }
    const { row } = action;
    if (action.kind === 'cancel') {
      if (row.cancelInterrupts && action.interruptGeneration === undefined) return refusal('admission_started');
      if (action.interruptGeneration !== (row.cancelInterrupts ? row.generation : undefined)
        || (row.cancelInterrupts && !row.canCancel)) return refusal('stale_generation');
      if (!row.canCancel) return refusal('unsupported_control');
      const result = await cancelPrompt(t, id, row.admissionId, profile);
      // A row that finished before the cancel returns its original terminal receipt unchanged.
      if (result.status === 'terminal' && result.outcome !== 'cancelled' && result.outcome !== 'interrupted')
        return refusal('admission_started');
      return { ok: true, result };
    }
    if (row.status !== 'queued') return refusal('admission_started');
    if (action.kind === 'replace') {
      if (!row.canEdit) return refusal('unsupported_control');
      const { submissionId, text } = action;
      const entry = { session: id, payload: { text, attachments: [] } };
      ledger?.set(submissionId, entry);
      const result = await replaceQueued(t, id, row.admissionId, submissionId, text, profile);
      ledger?.set(submissionId, { ...entry, admission: result.admission_id });
      ledger?.delete(row.inputId);
      return { ok: true, result };
    }
    // Unlike session.steer the wire has no generation fence; check the latest snapshot before dispatch.
    if (row.runningGeneration !== action.generation) return refusal('stale_generation');
    if (!row.canPromote) return refusal('unsupported_control');
    return { ok: true, result: await steerQueued(t, id, row.admissionId, profile) };
  } catch (error) {
    const reason = jsonRpcErrorReason(error);
    if (typeof reason !== 'string') throw error;
    // Storage can fail after commit (old admission settlement/media release). Keep the id for pending/receipt.
    if (action.kind === 'replace' && !ledger?.get(action.submissionId)?.admission &&
      ['admission_started', 'admission_conflict', 'unsupported_control', 'not_found', 'invalid_params', 'permission_denied', 'queue_full'].includes(reason))
      ledger?.delete(action.submissionId);
    return refusal(reason, action.kind === 'steer' && isUndeliveredCorrectionRefusal(error));
  }
}
