// Secret handling shared by the Vault and the provider / API key settings. Pure TS (no React Native).
// A secret (a password, a card number, an API key, a master password) is input-only: it leaves in one request and never
// comes back — not in a result, not in an error message, not in an error's data.
import { TEST_PROFILE } from '../transport/client';
import { JsonRpcGatewayError, jsonRpcErrorReason } from '../vendor/json-rpc-channel';

const MASK = '••••';

/** Replaces every occurrence of each secret (2+ characters, longest first) in a text. */
export function scrubSecrets(text: string, secrets: readonly (string | null | undefined)[]): string {
  const list = [...new Set(secrets.flatMap((s) => (s ? [s, s.trim()] : [])))].filter((s) => s.length >= 2);
  return list.sort((a, b) => b.length - a.length).reduce<string>((t, s) => t.split(s).join(MASK), text);
}

/** HermesClient's own refusals: fixed texts that never carry a request. */
const CLIENT_TEXTS = new Set(['Test authority required', 'No HTTP session', 'Not connected', 'Cancelled', 'Disconnected']);
const OFFLINE = /not connected|websocket closed|disconnected/i;

class GuardedError extends Error {
  constructor(message: string, readonly displayText?: string) { super(message); }
}

/**
 * Awaits a request that carries secrets; a failure is rethrown as a new Error whose message is scrubbed and which keeps
 * only `code` / `status` / `reason` from the original (never `data` or a cause that could hold the request).
 */
export async function guardSecrets<T>(pending: Promise<T>, secrets: readonly (string | null | undefined)[], method?: 'model.save_key'): Promise<T> {
  try {
    return await pending;
  } catch (e) {
    // a one-character secret cannot be scrubbed safely: withhold the text altogether
    const message = (e as Error | null)?.message ?? String(e);
    const short = secrets.some((s) => !!s && (s.length < 2 || s.trim().length < 2));
    const safe = short && !CLIENT_TEXTS.has(message)
      ? (OFFLINE.test(message) ? 'Not connected' : 'Request failed')
      : scrubSecrets(message, secrets);
    const { code, status } = (e ?? {}) as { code?: unknown; status?: unknown };
    // Classify before masking can erase the reason; keep only fixed local text, never CLI output.
    const displayText = code === 5095 ? vaultErrorText(message)
      : method === 'model.save_key' && typeof code === 'number' ? SAVE_KEY_TEXT[code] : undefined;
    const err = new GuardedError(safe, displayText);
    const reason = jsonRpcErrorReason(e);
    throw Object.assign(err,
      code !== undefined ? { code } : {},
      status !== undefined ? { status } : {},
      typeof reason === 'string' && !short ? { reason: scrubSecrets(reason, secrets) } : {});
  }
}

// Hermes's display-only previews (hermes_cli/web_routers/_common.py is_redacted_credential_preview): the «redacted…»
// sentinels, the bare `***` and the legacy `abcd...wxyz` mask. Our own •••• mask too.
const LEGACY_MASK = /^.{4}\.\.\..{4}$/s;
/** True for a redacted preview, which must never be written back as a value. */
export function isRedactedPreview(value: string): boolean {
  const v = value.trim();
  return v.startsWith('«redacted') || v === '***' || LEGACY_MASK.test(v) || /^[•*]+$/.test(v);
}
/** The readable part of a `«redacted:sk-a...wxyz»` preview (null when unset). Display only. */
export function previewText(redacted: string | null | undefined): string | null {
  if (!redacted) return null;
  const m = /^«redacted:?(.*)»$/s.exec(redacted);
  return m ? (m[1] || '••••') : redacted;
}

export const TEST_GUARD_TEXT = `テストモード中は ${TEST_PROFILE} 以外を変更できません`;
export const NO_HTTP_TEXT = 'この接続（dev-attach）ではサーバーの設定を読み書きできません。サインインして接続してください';
const JA = /[\u3040-\u30ff\u4e00-\u9fff]/;
// Gateway refusals by JSON-RPC code: 4000 is rpc_dispatch's contract check (an unknown or invalid param, i.e. the app
// and Hermes disagree), before any handler runs. 4002–4004 have different meanings outside model.save_key.
const SAVE_KEY_TEXT: Record<number, string> = {
  4002: 'このプロバイダーはサーバーの Hermes に登録されていないため、ここでは API キーを保存できません',
  4003: 'このプロバイダーは API キーではつなげません。サーバーで hermes model を実行して設定してください',
  4004: 'このプロバイダーには API キーの保存先がありません。サーバーで hermes model を実行して設定してください',
};

// methods_vault.py and the op/bw backends use 5095 for both validation and CLI errors. Never quote CLI stderr.
function vaultErrorText(message: string): string | undefined {
  if (/\b(invalid|wrong|incorrect) (master |account )?password\b|\bpassword (is )?(invalid|wrong|incorrect)\b/i.test(message)) return 'マスターパスワードが正しくありません';
  if (/not an enabled password manager|manager (is )?not enabled/i.test(message)) return 'このパスワード管理アプリは有効になっていません';
  if (/CLI( \(\w+\))? (is )?(not found|missing|not installed)/i.test(message)) return 'サーバーにパスワード管理アプリのコマンドが見つかりません';
  if (/failed to invoke (op|bw)\b/i.test(message)) return 'サーバーでパスワード管理アプリのコマンドを実行できませんでした';
  if (/not logged in|not signed in/i.test(message)) return 'サーバーでパスワード管理アプリにサインインしてください';
  if (/no saved login|login not found/i.test(message)) return '保存済みのログイン情報が見つかりません';
  if (/master password is required/i.test(message)) return 'マスターパスワードを入れてください';
  if (/\b(is required|are required|required field|items require)\b/i.test(message)) return '必須項目が不足しています';
  if (/timed out|timeout/i.test(message)) return '保管庫の操作がタイムアウトしました。もう一度お試しください';
  if (/was locked while unlocking/i.test(message)) return '解除中にロックされました。もう一度お試しください';
  if (/\b(?:is|are|was|were|stays?|remains?) locked\b|\blocked again\b/i.test(message)) {
    return 'パスワード管理アプリがロックされています。「外部パスワード管理」でロックを解除してください';
  }
  if (/unknown vault source/i.test(message)) return '指定された保管庫が見つかりません';
}

/** A short Japanese message for a failed call. Gateway texts may carry details, even if they contain Japanese. */
export function describeError(e: unknown, fallback = 'うまくいきませんでした'): string {
  const message = (e as Error | null)?.message ?? '';
  const { status, code } = (e ?? {}) as { status?: unknown; code?: unknown };
  const name = (e as Error | null)?.name;
  if (name === 'FlowCancelled') return 'キャンセルしました';
  if (name === 'FlowTimeout') return '時間内に終わりませんでした。もう一度お試しください';
  if (message === 'Test authority required') return TEST_GUARD_TEXT;
  if (message === 'No HTTP session') return NO_HTTP_TEXT;
  if (message === 'Cancelled' || OFFLINE.test(message)) return 'サーバーにつながっていません';
  if (status === 401) return 'サインインし直してください';
  if (status === 403) return 'この操作は許可されていません';
  if (e instanceof GuardedError && e.displayText) return e.displayText;
  if (code === 5095) return vaultErrorText(message) ?? fallback;
  if (code === 4000) return 'アプリと Hermes のバージョンが合わず、サーバーが受け付けませんでした。アプリと Hermes を最新にしてください';
  if (code === 4006) return 'このサーバーでは鍵を変更できません（管理されたインストール）';
  if (e instanceof GuardedError || e instanceof JsonRpcGatewayError || code !== undefined || status !== undefined) return fallback;
  return JA.test(message) ? message : fallback;
}
