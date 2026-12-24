// Bot save errors as the user reads them. Kept free of React Native so the poc tests can run it.
import { BotMetaError, PROFILE_NAME_PROBLEMS } from '../../hermes/bots/bot-meta';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';

export const TEST_MODE_NOTICE = 'テストモードです。表示だけで、書き込みは止めています。';

/** True when this profile may be written under the test-mode guard (only the test profile there). */
export function canWriteProfile(profile: string, testOnly = TEST_PROFILE_ONLY): boolean {
  return !testOnly || profile === TEST_PROFILE;
}

export class GuardError extends Error {}
const META = {
  conflict: '他の端末で変更されました。もう一度お試しください',
  missing: 'Agent が見つかりません（一覧を更新してやり直してください）',
  not_applied: 'サーバーに変更が反映されませんでした',
} as const;
const OFFLINE = /^(Not connected|Disconnected|Cancelled|No gateway|gateway not connected|Network request failed|Aborted)$|timed out/i;

/** Known causes in words; anything else keeps a short code (JSON-RPC code + reason, HTTP status) to report. */
export function guardMessage(e: unknown): string {
  if (e instanceof GuardError && e.message === 'delete') return 'テストモード中は Agent を削除できません';
  const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  if (e instanceof GuardError || msg === 'Test authority required') return `テストモード中は ${TEST_PROFILE} 以外の Agent を変更できません`;
  if (e instanceof BotMetaError) return META[e.reason];
  const { code, status, data } = (e ?? {}) as { code?: unknown; status?: unknown; data?: { type?: unknown; reason?: unknown } };
  if (status === 401 || status === 403) return `サインインし直してください（HTTP ${status}）`;
  if (msg === 'No HTTP session') return 'この接続ではサーバーに保存できません（HTTP セッションがありません）';
  if (OFFLINE.test(msg)) return 'サーバーに接続できませんでした。接続を確かめてもう一度お試しください';
  if (code === 4062) { // a refused profiles.create (tui_gateway/methods_profiles.py), its text in English
    if (data?.type === 'FileExistsError' || /already exists/i.test(msg)) return PROFILE_NAME_PROBLEMS.exists;
    if (/reserved/i.test(msg)) return PROFILE_NAME_PROBLEMS.reserved;
    if (/not a valid profile name/i.test(msg)) return PROFILE_NAME_PROBLEMS.invalid;
  }
  if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(msg)) return msg; // this app's own errors are written for the user
  if (typeof __DEV__ !== 'undefined' && __DEV__) console.warn('save failed', e);
  const reason = typeof data?.reason === 'string' ? data.reason : msg;
  const detail = (typeof code === 'number' ? `${code} ${reason}` : typeof status === 'number' ? `HTTP ${status}` : msg)
    .replace(/\s+/g, ' ').trim();
  return detail ? `保存できませんでした（${detail.length > 60 ? detail.slice(0, 59) + '…' : detail}）` : '保存できませんでした';
}
