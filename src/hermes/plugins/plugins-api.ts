// Plugins management on the gateway (`plugins.manage` + `plugins.catalog.lookup`). Pure TS over
// HermesClient.writeRpc, so `bun poc/test-plugins.ts` drives it with a fake or DemoBackend.
//
// Every call names the target profile explicitly (never the serving/launch profile): the server treats an
// omitted profile as the connected authority, and `current`/empty as the serving profile. `pluginProfile`
// refuses those aliases before any request, and TEST_PROFILE_ONLY stays enforced by writeRpc's profile guard
// (plugins.manage is not a read-only method name, so every action including list/check goes through writeRpc).
import { isNanoHermes, TEST_PROFILE, type HermesClient, type HermesSnapshot } from '../transport/client';
import { isOwnProfileAlias, UnsafeProfileTargetError } from '../transport/profile-guard';
import { gatewayFailureKind } from '../vendor/gateway-failure';
import {
  JsonRpcGatewayError, jsonRpcErrorReason,
} from '../vendor/json-rpc-channel';
import type {
  PluginCapabilityConsent, PluginsManageParams, PluginsManageResult, PluginCatalogLookupResult,
} from '../vendor/gateway-contract.generated';

export type PluginsClient = Pick<HermesClient, 'writeRpc'> & { getSnapshot(): Pick<HermesSnapshot, 'kind'> };

class UnsupportedPluginBackend extends Error {}

// runtime.describe may identify nanoHermes between the screen opening and a confirmation.
function requirePluginBackend(client: PluginsClient) {
  if (isNanoHermes(client.getSnapshot())) throw new UnsupportedPluginBackend('nanoHermes ではプラグイン管理を利用できません。');
}

/** Clone / update / inspect / check / update_all / catalog lookup may outlast the 120 s default; name it so
 *  callers agree on the deadline (the channel's default is the same 120 s today, but not a promise). */
export const PLUGIN_LONG_TIMEOUT_MS = 120_000;
/** The exact commit SHA `inspect` read, and the only SHA an install is held to. */
export const PLUGIN_SHA_RE = /^[0-9a-f]{40}$/i;

export class PluginInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PluginInputError';
  }
}

export function pluginProfile(profile: string): string {
  if (typeof profile !== 'string') throw new UnsafeProfileTargetError('');
  const trimmed = profile.trim();
  if (isOwnProfileAlias(trimmed)) throw new UnsafeProfileTargetError(trimmed);
  return trimmed;
}

export type PluginSource =
  | { kind: 'catalog'; catalogName: string }
  | { kind: 'identifier'; identifier: string };

export interface PluginInstallRequest {
  source: PluginSource;
  /** The full 40-hex commit SHA shown by `inspect`. */
  inspectedSha: string;
  /** Only the exact `{sha, hash}` from that inspection; never synthesized or reused across reviews. */
  capabilityConsent?: PluginCapabilityConsent | null;
  enable?: boolean;
}

function sourceParams(source: PluginSource): Pick<PluginsManageParams, 'identifier' | 'catalog_name'> {
  if (source.kind === 'catalog') {
    const name = typeof source.catalogName === 'string' ? source.catalogName.trim() : '';
    if (!name) throw new PluginInputError('カタログ名を入力してください。');
    return { catalog_name: name };
  }
  const identifier = typeof source.identifier === 'string' ? source.identifier.trim() : '';
  if (!identifier) throw new PluginInputError('識別子を入力してください。');
  return { identifier };
}

function targetParam(target: string, message = 'プラグインを特定できません。'): string {
  const value = typeof target === 'string' ? target.trim() : '';
  if (!value) throw new PluginInputError(message);
  return value;
}

type ManageParams = PluginsManageParams & { action: string; profile: string };
function manage(c: PluginsClient, params: ManageParams, timeoutMs?: number) {
  requirePluginBackend(c);
  return c.writeRpc<PluginsManageResult>('plugins.manage', { ...params }, timeoutMs);
}

/** `list` — installed plugins (bundled + user/git + entrypoints) for one profile. */
export function listPlugins(c: PluginsClient, profile: string): Promise<PluginsManageResult> {
  return manage(c, { action: 'list', profile: pluginProfile(profile) });
}

/** `toggle` — addressed by canonical key only (manifest names collide across categories). No `force`. */
export function togglePlugin(
  c: PluginsClient, profile: string, key: string, enable: boolean,
): Promise<PluginsManageResult> {
  return manage(c, {
    action: 'toggle', key: targetParam(key, 'プラグインを特定できません。'), enable: enable === true, profile: pluginProfile(profile),
  });
}

/** `inspect` — read-only clone/manifest read at a catalog pin or custom source. */
export function inspectPlugin(
  c: PluginsClient, profile: string, source: PluginSource,
): Promise<PluginsManageResult> {
  return manage(c, { action: 'inspect', ...sourceParams(source), profile: pluginProfile(profile) }, PLUGIN_LONG_TIMEOUT_MS);
}

/** `install` — installs exactly the reviewed commit (`inspected_sha`) with the reviewed capability consent.
 *  Never sends `force` or `ref`. Custom sources and catalog installs both stay held to the reviewed SHA. */
export function installPlugin(
  c: PluginsClient, profile: string, request: PluginInstallRequest,
): Promise<PluginsManageResult> {
  const requested = typeof request.inspectedSha === 'string' ? request.inspectedSha.trim() : '';
  if (!PLUGIN_SHA_RE.test(requested)) {
    throw new PluginInputError('確認した SHA（40桁）が正しくないため、安全のため追加できません。');
  }
  const consent = request.capabilityConsent ?? null;
  let capabilityConsent: PluginCapabilityConsent | undefined;
  if (consent) {
    const sha = typeof consent.sha === 'string' ? consent.sha : '';
    const hash = typeof consent.hash === 'string' ? consent.hash : '';
    if (sha !== requested || !hash.trim()) {
      throw new PluginInputError('権限の同意内容が確認した版と一致しません。もう一度内容を確認してください。');
    }
    // The exact sha/hash the dialog showed, verbatim.
    capabilityConsent = { sha, hash };
  }
  return manage(c, {
    action: 'install',
    ...sourceParams(request.source),
    inspected_sha: requested,
    ...(capabilityConsent ? { capability_consent: capabilityConsent } : {}),
    enable: request.enable ?? true,
    profile: pluginProfile(profile),
  }, PLUGIN_LONG_TIMEOUT_MS);
}

/** `remove` — user installs only (bundled/entrypoint are refused server-side). The `name` field carries the
 *  canonical key; no `force`. */
export function removePlugin(
  c: PluginsClient, profile: string, target: string,
): Promise<PluginsManageResult> {
  return manage(c, { action: 'remove', name: targetParam(target), profile: pluginProfile(profile) });
}

export interface PluginUpdateOptions {
  /** Explicit user consent after a `consent_required` answer for the same confirmed SHA. */
  acceptCapabilities?: boolean;
}

/** `update` — re-pins a catalog install / pulls a git install. The server does not pin to an inspected SHA
 *  (the UI states that); `accept_capabilities` is sent only when explicitly requested. Never sends `force`. */
export function updatePlugin(
  c: PluginsClient, profile: string, target: string, options: PluginUpdateOptions = {},
): Promise<PluginsManageResult> {
  const params: ManageParams = {
    action: 'update', name: targetParam(target), profile: pluginProfile(profile),
  };
  if (options.acceptCapabilities === true) params.accept_capabilities = true;
  return manage(c, params, PLUGIN_LONG_TIMEOUT_MS);
}

/** `check` — update check (records cadence and refreshes the catalog server-side; still an RPC write). */
export function checkPlugins(c: PluginsClient, profile: string): Promise<PluginsManageResult> {
  return manage(c, { action: 'check', profile: pluginProfile(profile) }, PLUGIN_LONG_TIMEOUT_MS);
}

/** `update_all` — unattended batch update. API only; the UI never starts it (widened pins/caution stop for review). */
export function updateAllPlugins(c: PluginsClient, profile: string): Promise<PluginsManageResult> {
  return manage(c, { action: 'update_all', profile: pluginProfile(profile) }, PLUGIN_LONG_TIMEOUT_MS);
}

/** `auto_update` read — `{auto_apply, check_hours}`. API only. */
export function getPluginAutoUpdate(c: PluginsClient, profile: string): Promise<PluginsManageResult> {
  return manage(c, { action: 'auto_update', profile: pluginProfile(profile) });
}

/** `auto_update` write — `enable` is always sent explicitly (false must not be read as omitted). API only. */
export function setPluginAutoUpdate(
  c: PluginsClient, profile: string, enable: boolean,
): Promise<PluginsManageResult> {
  return manage(c, { action: 'auto_update', enable: enable === true, profile: pluginProfile(profile) });
}

/** `settings` — non-secret schema values, already coerced to their wire types. Secrets never travel here. */
export function savePluginSettings(
  c: PluginsClient, profile: string, key: string, values: Record<string, unknown>,
): Promise<PluginsManageResult> {
  const target = targetParam(key);
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    throw new PluginInputError('保存する設定が正しくありません。');
  }
  return manage(c, { action: 'settings', key: target, values, profile: pluginProfile(profile) });
}

/** `plugins.catalog.lookup` — resolve a curated catalog name (`found` / `invalid_name` / `unknown` / `unavailable`). */
export function lookupCatalogPlugin(
  c: PluginsClient, profile: string, name: string,
): Promise<PluginCatalogLookupResult> {
  const value = typeof name === 'string' ? name.trim() : '';
  if (!value) throw new PluginInputError('カタログ名を入力してください。');
  requirePluginBackend(c);
  return c.writeRpc<PluginCatalogLookupResult>('plugins.catalog.lookup', {
    name: value, profile: pluginProfile(profile),
  }, PLUGIN_LONG_TIMEOUT_MS);
}

// ---------------------------------------------------------------- errors
export type PluginErrorKind =
  | 'unsupported' | 'profile' | 'auth' | 'temporary' | 'refused' | 'not_found' | 'invalid'
  | 'source_moved' | 'exists' | 'other';

export interface PluginFailure {
  kind: PluginErrorKind;
  message: string;
  /** Raw gateway text (for refusals with no localized mapping); display only, never branch on it. */
  detail: string | null;
  code: number | null;
  reason: string | null;
}

const JA = /[\u3040-\u30ff\u4e00-\u9fff]/;

function numeric(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function rawReason(error: unknown): string | null {
  if (error instanceof JsonRpcGatewayError) {
    const reason = jsonRpcErrorReason(error);
    return typeof reason === 'string' && reason ? reason : null;
  }
  const data = (error as { data?: unknown } | null)?.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const reason = (data as { reason?: unknown }).reason;
    if (typeof reason === 'string' && reason) return reason;
  }
  const reason = (error as { reason?: unknown } | null)?.reason;
  return typeof reason === 'string' && reason ? reason : null;
}

/** Refusal texts the gateway sends without structured data (pinned updates, managed installs, …). */
function refusalMessage(raw: string): string | null {
  if (/pinned|--ref/i.test(raw)) return '固定版のため、このアプリからは更新できません。再インストールで更新してください。';
  if (/not a git checkout|cannot pull updates/i.test(raw)) return 'インストール元の情報がないため、このアプリからは更新できません。';
  if (/bundled plugins cannot be removed/i.test(raw)) return '同梱プラグインは削除できません。';
  if (/managed/i.test(raw)) return '管理されたインストールでは変更できません。';
  if (/not found under|was not found|is not installed or bundled/i.test(raw)) return 'プラグインが見つかりませんでした。一覧を更新してからもう一度お試しください。';
  if (/already exists/i.test(raw)) return '同じ名前のプラグインが既にインストールされています。上書きしません。';
  if (/security scan|scan blocked|blocked by.*scan/i.test(raw)) return 'セキュリティスキャンにより停止しました。詳細を確認してください。';
  if (/source changed|changed since you reviewed|source moved/i.test(raw)) return '確認した後に配布元が更新されました。もう一度内容を確認してください。';
  return null;
}

/** Classifies a failed plugins call. Unsupported (nano/old action) and auth/temporary failures stay distinct. */
export function pluginFailureOf(error: unknown, fallback = 'プラグインを操作できませんでした。'): PluginFailure {
  if (error instanceof UnsupportedPluginBackend) {
    return { kind: 'unsupported', message: error.message, detail: null, code: null, reason: null };
  }
  if (error instanceof PluginInputError) {
    return { kind: 'invalid', message: error.message, detail: null, code: null, reason: null };
  }
  if (error instanceof UnsafeProfileTargetError) {
    return { kind: 'profile', message: error.message, detail: null, code: null, reason: null };
  }
  const code = numeric((error as { code?: unknown } | null)?.code);
  const status = numeric((error as { status?: unknown } | null)?.status);
  const reason = rawReason(error);
  const raw = (error instanceof Error ? error.message : typeof error === 'string' ? error : '').trim();
  const detail = raw || null;
  const base = { detail, code, reason };

  if (reason === 'source_moved') {
    return { ...base, kind: 'source_moved', message: '確認した後に配布元が更新されました。最新の内容をもう一度確認してください。' };
  }
  if (reason === 'exists') {
    return { ...base, kind: 'exists', message: '同じ名前のプラグインが既にインストールされています。上書きしません。' };
  }
  if (code === -32601 || code === 4017) {
    return { ...base, kind: 'unsupported', message: 'このサーバーはプラグイン管理のこの操作に対応していません。' };
  }
  if (code === 4000) {
    return { ...base, kind: 'unsupported', message: 'アプリと Hermes のバージョンが合わないため、この操作はサーバーに受け付けられませんでした。' };
  }
  if (code === 4064) {
    return { ...base, kind: 'not_found', message: 'このエージェントが見つかりませんでした。エージェントを選び直してください。' };
  }
  if (code === 4019) {
    return { ...base, kind: 'invalid', message: '入力内容が正しくありません。' };
  }
  if (code === 4020) {
    return { ...base, kind: 'not_found', message: 'プラグインが見つかりませんでした。一覧を更新してからもう一度お試しください。' };
  }
  if (code === 4021 || code === 5026) {
    const mapped = refusalMessage(raw);
    return { ...base, kind: 'refused', message: mapped ?? '変更できませんでした。', detail: mapped ? null : detail };
  }
  if (raw === 'Test authority required') {
    return { ...base, kind: 'auth', message: `テストモード中は ${TEST_PROFILE} 以外のエージェントを変更できません。`, detail: null };
  }
  if (raw === 'No HTTP session') {
    return { ...base, kind: 'auth', message: 'この接続ではサーバーに接続できません。サインインして接続してください。', detail: null };
  }
  if (raw === 'デモモードでは利用できません') {
    return { ...base, kind: 'unsupported', message: 'デモモードではこの操作を利用できません。' };
  }
  const transport = gatewayFailureKind(error);
  if (transport) {
    const message = transport === 'no_reply'
      ? 'サーバーから時間内に応答がありませんでした。サーバー側で処理が完了している場合があります。一覧を確認してからやり直してください。'
      : 'サーバーと一時的に通信できませんでした。接続を確認してからもう一度お試しください。';
    return { ...base, kind: 'temporary', message, detail: null };
  }
  if (raw === 'Not connected') return { ...base, kind: 'temporary', message: 'サーバーに接続されていません。', detail: null };
  if (raw === 'Cancelled') {
    return { ...base, kind: 'temporary', message: '接続先が変わったため操作を中断しました。画面を開き直してください。', detail: null };
  }
  if (status === 401 || code === 401 || reason === 'unauthorized') return { ...base, kind: 'auth', message: 'サインインを確認してください。', detail: null };
  if (status === 403 || code === 403 || reason === 'forbidden' || reason === 'permission_denied') return { ...base, kind: 'auth', message: 'この操作は許可されていません。', detail: null };
  if (status === 408 || status === 429 || (status !== null && status >= 500)) {
    return { ...base, kind: 'temporary', message: 'サーバーと一時的に通信できませんでした。時間をおいてもう一度お試しください。', detail: null };
  }
  if (raw && JA.test(raw)) return { ...base, kind: 'other', message: raw };
  return { ...base, kind: 'other', message: fallback, detail };
}
