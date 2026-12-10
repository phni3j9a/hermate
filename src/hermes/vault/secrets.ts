// Secret handling shared by the Vault and the provider / API key settings. Pure TS (no React Native).
// A secret (a password, a card number, an API key, a master password) is input-only: it leaves in one request and never
// comes back — not in a result, not in an error message, not in an error's data.
import { TEST_PROFILE } from '../transport/client';
import { jsonRpcErrorReason } from '../vendor/json-rpc-channel';

const MASK = '••••';

/** Replaces every occurrence of each secret (2+ characters, longest first) in a text. */
export function scrubSecrets(text: string, secrets: readonly (string | null | undefined)[]): string {
  const list = [...new Set(secrets.flatMap((s) => (s ? [s, s.trim()] : [])))].filter((s) => s.length >= 2);
  return list.sort((a, b) => b.length - a.length).reduce<string>((t, s) => t.split(s).join(MASK), text);
}

/** HermesClient's own refusals: fixed texts that never carry a request. */
const CLIENT_TEXTS = new Set(['Test authority required', 'No HTTP session', 'Not connected', 'Cancelled', 'Disconnected']);

/**
 * Awaits a request that carries secrets; a failure is rethrown as a new Error whose message is scrubbed and which keeps
 * only `code` / `status` / `reason` (never `data`, never a cause that could hold the request).
 */
export async function guardSecrets<T>(pending: Promise<T>, secrets: readonly (string | null | undefined)[]): Promise<T> {
  try {
    return await pending;
  } catch (e) {
    // a one-character secret cannot be scrubbed safely: withhold the text altogether
    const message = (e as Error | null)?.message ?? String(e);
    const short = !CLIENT_TEXTS.has(message) && secrets.some((s) => !!s && (s.length < 2 || s.trim().length < 2));
    const err = Error(short ? 'Request failed' : scrubSecrets(message, secrets));
    const { code, status } = (e ?? {}) as { code?: unknown; status?: unknown };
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

/** A short Japanese message for a failed call. Gateway texts (English, may carry details) give way to `fallback`. */
export function describeError(e: unknown, fallback = 'うまくいきませんでした'): string {
  const message = (e as Error | null)?.message ?? '';
  const { status, code } = (e ?? {}) as { status?: unknown; code?: unknown };
  const name = (e as Error | null)?.name;
  if (name === 'FlowCancelled') return 'キャンセルしました';
  if (name === 'FlowTimeout') return '時間内に終わりませんでした。もう一度お試しください';
  if (message === 'Test authority required') return TEST_GUARD_TEXT;
  if (message === 'No HTTP session') return NO_HTTP_TEXT;
  if (['Not connected', 'Cancelled', 'Disconnected'].includes(message)) return 'サーバーにつながっていません';
  if (status === 401) return 'サインインし直してください';
  if (status === 403) return 'この操作は許可されていません';
  if (code === 4006) return 'このサーバーでは鍵を変更できません（管理されたインストール）';
  return JA.test(message) ? message : fallback;
}
