// Write-and-reread operations for the ModelPicker's Fast / Approve card. No optimistic state and no "write
// failed, keep the old value": after every write attempt (success, refusal, transport error, timeout or HTTP
// fallback) the server's actual value is re-read. `value` is present only when that read confirmed it; an
// outcome without `value` means the old display is unknown and the card must show its error row + reload.
import {
  getProfileApprovalMode, getSessionFast, setProfileApprovalMode, setSessionFast, type ChatTransport,
} from './api';
import {
  approvalErrorMessage, fastErrorMessage, fastIsOn, normalizeFastTier, type ApprovalMode, type SessionFast,
} from './model-controls';

export type ControlChange<T> =
  | { ok: true; value: T }
  /** The write failed or was not reflected; `value` is the re-read server value when known. */
  | { ok: false; reason: 'write' | 'reload'; message: string; value?: T };

export async function changeApprovalMode(
  t: ChatTransport, profile: string, next: ApprovalMode,
): Promise<ControlChange<ApprovalMode>> {
  let writeFailed = false;
  let failure: unknown;
  try {
    await setProfileApprovalMode(t, profile, next);
  } catch (e) {
    writeFailed = true;
    failure = e;
  }
  let actual: ApprovalMode;
  try {
    actual = await getProfileApprovalMode(t, profile);
  } catch {
    return {
      ok: false, reason: writeFailed ? 'write' : 'reload',
      message: writeFailed ? approvalErrorMessage(failure, 'write') : '変更しましたが、承認の設定を確認できませんでした',
    };
  }
  if (writeFailed) {
    return { ok: false, reason: 'write', message: approvalErrorMessage(failure, 'write'), value: actual };
  }
  if (actual !== next) {
    return {
      ok: false, reason: 'reload', value: actual,
      message: '承認の設定を反映できませんでした（管理者が固定されている可能性があります）',
    };
  }
  return { ok: true, value: actual };
}

export async function changeSessionFast(
  t: ChatTransport, profile: string, sessionId: string, on: boolean,
): Promise<ControlChange<SessionFast>> {
  let writeFailed = false;
  let failure: unknown;
  try {
    await setSessionFast(t, profile, sessionId, on ? 'fast' : 'normal');
  } catch (e) {
    writeFailed = true;
    failure = e;
  }
  let actual: SessionFast;
  try {
    actual = await getSessionFast(t, profile, sessionId);
  } catch {
    return {
      ok: false, reason: writeFailed ? 'write' : 'reload',
      message: writeFailed ? fastErrorMessage(failure, 'write') : '変更しましたが、Fast の状態を確認できませんでした',
    };
  }
  if (writeFailed) {
    return { ok: false, reason: 'write', message: fastErrorMessage(failure, 'write'), value: actual };
  }
  const tier = normalizeFastTier(actual.value);
  if (!tier) return { ok: false, reason: 'reload', message: '変更しましたが、Fast の状態を確認できませんでした' };
  if (fastIsOn(tier) !== on) {
    return { ok: false, reason: 'reload', value: actual, message: 'Fast の変更を反映できませんでした' };
  }
  return { ok: true, value: actual };
}
