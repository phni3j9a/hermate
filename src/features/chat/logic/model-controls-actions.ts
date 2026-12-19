// Write-and-reread operations for the ModelPicker's Fast / Approve card. No optimistic state: a successful
// write is followed by a fresh server read; a write failure leaves the caller's displayed value untouched
// and reports the mapped message.
import {
  getProfileApprovalMode, getSessionFast, setProfileApprovalMode, setSessionFast, type ChatTransport,
} from './api';
import {
  approvalErrorMessage, fastErrorMessage, fastIsOn, normalizeFastTier, type ApprovalMode, type SessionFast,
} from './model-controls';

export type ControlChange<T> =
  | { ok: true; value: T }
  /** The write was refused / failed: keep the previous displayed value and show `message`. */
  | { ok: false; reason: 'write'; message: string }
  /** The write landed but the server's value could not be confirmed; `value` is the server value when known. */
  | { ok: false; reason: 'reload'; message: string; value?: T };

export async function changeApprovalMode(
  t: ChatTransport, profile: string, next: ApprovalMode,
): Promise<ControlChange<ApprovalMode>> {
  try {
    await setProfileApprovalMode(t, profile, next);
  } catch (e) {
    return { ok: false, reason: 'write', message: approvalErrorMessage(e, 'write') };
  }
  try {
    const actual = await getProfileApprovalMode(t, profile);
    if (actual !== next) {
      return {
        ok: false, reason: 'reload', value: actual,
        message: '承認の設定を反映できませんでした（管理者が固定されている可能性があります）',
      };
    }
    return { ok: true, value: actual };
  } catch {
    return { ok: false, reason: 'reload', message: '変更しましたが、承認の設定を確認できませんでした' };
  }
}

export async function changeSessionFast(
  t: ChatTransport, profile: string, sessionId: string, on: boolean,
): Promise<ControlChange<SessionFast>> {
  try {
    await setSessionFast(t, profile, sessionId, on ? 'fast' : 'normal');
  } catch (e) {
    return { ok: false, reason: 'write', message: fastErrorMessage(e, 'write') };
  }
  try {
    const actual = await getSessionFast(t, profile, sessionId);
    const tier = normalizeFastTier(actual.value);
    if (!tier) return { ok: false, reason: 'reload', message: '変更しましたが、Fast の状態を確認できませんでした' };
    if (fastIsOn(tier) !== on) {
      return { ok: false, reason: 'reload', value: actual, message: 'Fast の変更を反映できませんでした' };
    }
    return { ok: true, value: actual };
  } catch {
    return { ok: false, reason: 'reload', message: '変更しましたが、Fast の状態を確認できませんでした' };
  }
}
