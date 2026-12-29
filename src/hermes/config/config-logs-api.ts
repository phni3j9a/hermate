import type { HermesClient, ServerStatus } from '../transport/client';
import { TEST_PROFILE_ONLY, isNanoHermes } from '../transport/client';
import { isOwnProfileAlias, UnsafeProfileTargetError } from '../transport/profile-guard';
import { currentAccount } from '../../storage/account-data';
import { isNanoHermesStatus, type ServerSystemStatus } from '../system/system-api';

export type ConfigLogsClient = Pick<HermesClient, 'requestJson'> & Partial<Pick<HermesClient, 'getSnapshot'>>;

// ---------------------------------------------------------------- errors

export type ConfigLogsErrorKind =
  | 'unsupported' | 'auth' | 'confirmation' | 'conflict' | 'invalid'
  | 'not-applied' | 'read-only' | 'stale' | 'temporary' | 'request';

export class ConfigLogsApiError extends Error {
  readonly kind: ConfigLogsErrorKind;
  readonly status?: number;
  constructor(message: string, kind: ConfigLogsErrorKind, status?: number) {
    super(message);
    this.name = 'ConfigLogsApiError';
    this.kind = kind;
    if (status !== undefined) this.status = status;
  }
}

const AUTH_TEXT = 'サインインが必要です。接続を確認してからもう一度お試しください。';
const UNSUPPORTED_TEXT = 'このサーバーは設定とログの表示に対応していません。';
const CONFLICT_TEXT = '管理対象の環境、または設定ファイルを使わない環境では、この操作はできません（HTTP 409）。';
const TEMPORARY_TEXT = 'サーバーと一時的に通信できませんでした。時間をおいて再度お試しください。';
const STALE_TEXT = '接続先または画面が変わったため操作を中断しました。画面を開き直してください。';
const READ_ONLY_TEXT = 'テストモード中はこの設定を変更できません。';
const INVALID_TEXT = '入力内容が正しくありません。';

/** Maps any failure to a local fixed message (no server detail / YAML excerpt / log text is retained). */
export function toConfigLogsError(error: unknown): ConfigLogsApiError {
  if (error instanceof ConfigLogsApiError) return error;
  if (error instanceof UnsafeProfileTargetError) return new ConfigLogsApiError(error.message, 'request');
  const rec = (typeof error === 'object' && error ? error : {}) as { status?: unknown; message?: unknown };
  const message = typeof rec.message === 'string' ? rec.message : '';
  if (message === 'Test authority required') return new ConfigLogsApiError(READ_ONLY_TEXT, 'read-only', undefined);
  if (message === 'No HTTP session') return new ConfigLogsApiError(AUTH_TEXT, 'auth');
  if (message === 'デモモードでは利用できません') return new ConfigLogsApiError(UNSUPPORTED_TEXT, 'unsupported');
  if (message === 'Cancelled') return new ConfigLogsApiError(STALE_TEXT, 'stale');
  const status = typeof rec.status === 'number' && Number.isFinite(rec.status) ? rec.status : undefined;
  if (status === 401 || status === 403) return new ConfigLogsApiError(AUTH_TEXT, 'auth', status);
  if (status === 404 || status === 405) return new ConfigLogsApiError(UNSUPPORTED_TEXT, 'unsupported', status);
  if (status === 409) return new ConfigLogsApiError(CONFLICT_TEXT, 'conflict', status);
  if (status === 400) return new ConfigLogsApiError(INVALID_TEXT, 'invalid', status);
  if (status !== undefined) {
    if (status === 408 || status === 429 || status === 502 || status === 503 || status === 504) {
      return new ConfigLogsApiError(TEMPORARY_TEXT, 'temporary', status);
    }
    return new ConfigLogsApiError(`リクエストに失敗しました (HTTP ${status})`, 'request', status);
  }
  if (error instanceof SyntaxError) return new ConfigLogsApiError('サーバーの応答を解釈できませんでした。', 'request');
  return new ConfigLogsApiError(TEMPORARY_TEXT, 'temporary');
}

export function configLogsErrorMessage(error: unknown): string {
  return toConfigLogsError(error).message;
}

// ---------------------------------------------------------------- nanoHermes support
export interface ConfigLogsSupport { nano: boolean; supported: boolean }

/** nanoHermes has no dashboard config/logs routes; old Hermes is left to 404/405 detection. */
export function configLogsSupport(status: ServerSystemStatus | ServerStatus | null | undefined): ConfigLogsSupport {
  const nano = isNanoHermesStatus(status as ServerSystemStatus | null | undefined);
  return { nano, supported: !nano };
}

// ---------------------------------------------------------------- response types
export interface ConfigField {
  type?: string;
  description?: string;
  category?: string;
  options?: unknown[];
  searchable?: boolean;
  clearable?: boolean;
  [key: string]: unknown;
}
export interface ConfigSchema {
  fields: Record<string, ConfigField>;
  category_order: string[];
}
export type ConfigValues = Record<string, unknown>;
export interface ConfigIssue { severity: string; message: string; hint?: string }
export interface ConfigSnapshot { effective: ConfigValues; explicit: ConfigValues }
export interface RawConfig { yaml: string; path: string }
export interface ConfigSaveResult { effective: ConfigValues }
export interface RawConfigSaveInput {
  /** The raw config the screen displayed: `{yaml, path}` from fetchRaw. */
  expected: RawConfig;
  yamlText: string;
  /** True only after the UI's step-up succeeded for this profile/screen. */
  stepUp: boolean;
  /** True only after the user explicitly confirmed this full-file replacement. */
  confirmed: boolean;
}

export type ConfigLogFile = 'agent' | 'gateway';
export type ConfigLogLines = 100 | 200 | 500;
export type ConfigLogLevel = 'ALL' | 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';
export interface LogQuery {
  file?: ConfigLogFile;
  lines?: ConfigLogLines;
  level?: ConfigLogLevel;
  search?: string;
}
export interface LogResult { file: ConfigLogFile; lines: string[] }

export type ConfigChange = { path: string; value: unknown };
export type ConfigChanges = readonly ConfigChange[];

// ---------------------------------------------------------------- URL builders (profile only in the query)
const UNSAFE_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

function profileQuery(profile: string): string {
  if (typeof profile !== 'string' || isOwnProfileAlias(profile)) {
    throw toConfigLogsError(new UnsafeProfileTargetError(typeof profile === 'string' ? profile : ''));
  }
  return `profile=${encodeURIComponent(profile)}`;
}

export function configSchemaPath(profile: string): string {
  return `/api/config/schema?${profileQuery(profile)}`;
}
export function configIssuesPath(profile: string): string {
  return `/api/config/issues?${profileQuery(profile)}`;
}
export function configEffectivePath(profile: string): string {
  return `/api/config?${profileQuery(profile)}`;
}
export function configExplicitPath(profile: string): string {
  return `/api/config?${profileQuery(profile)}&include_defaults=false`;
}
export function configRawPath(profile: string): string {
  return `/api/config/raw?${profileQuery(profile)}`;
}

function normalizeLogFile(file: unknown): ConfigLogFile {
  if (file === undefined) return 'agent';
  if (file === 'agent' || file === 'gateway') return file;
  throw new ConfigLogsApiError('ログファイルは agent か gateway を指定してください。', 'invalid');
}
function normalizeLogLines(lines: unknown): ConfigLogLines {
  if (lines === undefined) return 100;
  if (lines === 100 || lines === 200 || lines === 500) return lines;
  throw new ConfigLogsApiError('ログの行数は 100・200・500 のいずれかを指定してください。', 'invalid');
}
function normalizeLogLevel(level: unknown): ConfigLogLevel {
  if (level === undefined) return 'ALL';
  if (typeof level !== 'string') throw new ConfigLogsApiError('ログレベルが正しくありません。', 'invalid');
  const upper = level.trim().toUpperCase();
  if (upper === 'ALL' || upper === 'DEBUG' || upper === 'INFO' || upper === 'WARNING' || upper === 'ERROR' || upper === 'CRITICAL') {
    return upper as ConfigLogLevel;
  }
  throw new ConfigLogsApiError('ログレベルが正しくありません。', 'invalid');
}
function normalizeSearch(search: unknown): string | undefined {
  if (search === undefined || search === null) return undefined;
  if (typeof search !== 'string') throw new ConfigLogsApiError('検索文字列が正しくありません。', 'invalid');
  return search === '' ? undefined : search;
}

export function logsPath(profile: string, query: LogQuery = {}): string {
  const file = normalizeLogFile(query.file);
  const lines = normalizeLogLines(query.lines);
  const level = normalizeLogLevel(query.level);
  const search = normalizeSearch(query.search);
  const parts = [profileQuery(profile), `file=${file}`, `lines=${lines}`, `level=${level}`];
  if (search !== undefined) parts.push(`search=${encodeURIComponent(search)}`);
  return `/api/logs?${parts.join('&')}`;
}

// ---------------------------------------------------------------- config key / path decisions
const SECRET_WORD_EXCEPTIONS = new Set(['max', 'min', 'limit', 'count', 'length', 'budget', 'total', 'num', 'size', 'ttl', 'timeout', 'window']);

/** True when a config key's name says its value is a credential / token / secret (display masking only). */
export function isSecretConfigKey(key: string): boolean {
  if (typeof key !== 'string' || !key.trim()) return false;
  if (key.includes('.')) return key.split('.').some(isSecretConfigKey);
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (!words.length) return false;
  const joined = words.join('');
  if (joined === 'key' || joined === 'bearer' || joined === 'jwt') return true;
  if (joined.includes('apikey') || joined.includes('privatekey') || joined.includes('accesskey')
    || joined.includes('secretkey') || joined.includes('clientsecret') || joined.includes('passphrase')
    || joined.includes('password') || joined.includes('passwd') || joined.includes('authheader')) return true;
  if (words.some((word) => word === 'secret' || word === 'credential' || word === 'credentials'
    || word === 'authorization' || word === 'cookie' || word === 'cookies')) return true;
  if (words.some((word) => word === 'token' || word === 'tokens')) {
    return !words.some((word) => SECRET_WORD_EXCEPTIONS.has(word));
  }
  if (words.length > 1 && words.at(-1) === 'key'
    && !words.some((word) => ['env', 'name', 'path', 'id', 'binding', 'map', 'shortcut'].includes(word))) {
    return true;
  }
  return false;
}

/** Splits a schema dot-path into safe keys, or null when it could escape the config object / write an unsafe key. */
export function configPathSegments(path: string): string[] | null {
  if (typeof path !== 'string' || !path || path !== path.trim()) return null;
  const segments = path.split('.');
  if (!segments.length) return null;
  for (const segment of segments) {
    if (!segment || segment !== segment.trim()) return null;
    if (UNSAFE_SEGMENTS.has(segment)) return null;
    if (segment.startsWith('_')) return null;
    if (/[\s\u0000-\u001f\u007f[\]{}]/.test(segment)) return null;
  }
  return segments;
}

export function isSafeConfigPath(path: string): boolean {
  return configPathSegments(path) !== null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Reads a dot-path value from a nested config object (`undefined` when absent). */
export function configValueAt(config: ConfigValues, path: string): unknown {
  const segments = configPathSegments(path);
  if (!segments || !isPlainRecord(config)) return undefined;
  let node: unknown = config;
  for (const segment of segments) {
    if (!isPlainRecord(node) || !Object.prototype.hasOwnProperty.call(node, segment)) return undefined;
    node = node[segment];
  }
  return node;
}

// ---------------------------------------------------------------- display masking
export const SECRET_MASK = '••••';

export function isMaskedText(text: string): boolean {
  if (typeof text !== 'string' || !text) return false;
  if (text.includes(SECRET_MASK) || /«redacted/i.test(text)) return true;
  const trimmed = text.trim();
  return trimmed === '***' || /^[•*]+$/.test(trimmed) || /^.{4}\.\.\..{4}$/s.test(trimmed);
}

const PRIVATE_KEY_BLOCK = /(-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----)([\s\S]*?)(?=-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
const AUTH_HEADER = /\b((?:Proxy-)?Authorization\s*:\s*)[^\r\n]*/gi;
const COOKIE_HEADER = /\b((?:Set-)?Cookie\s*:\s*)[^\r\n]*/gi;
const BEARER = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi;
const BASIC = /\b(Basic)\s+[A-Za-z0-9+/=]{8,}/gi;
const URL_AUTH = /\b([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s@]+)@/g;
// Match the name first: a non-secret prefix like `INFO:` must not consume a later `password=`.
const ASSIGNMENT = /(["']?)\b([a-z_][\w.-]*)\1[ \t]*[:=][ \t]*|(--?[a-z_][\w.-]*)[ \t]+/gi;
const VALUE = /^(?:"(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)*'|[^\r\n]*)/;

function maskAssignments(text: string): string {
  let result = '', offset = 0;
  for (const match of text.matchAll(ASSIGNMENT)) {
    const name = match[2] ?? match[3];
    if (match.index < offset || !isSecretConfigKey(name)) continue;
    const start = match.index + match[0].length;
    const value = text.slice(start).match(VALUE)?.[0];
    if (!value) continue;
    const quote = value.startsWith('"') || value.startsWith("'") ? value[0] : '';
    result += text.slice(offset, start) + quote + SECRET_MASK + quote;
    offset = start + value.length;
  }
  return result + text.slice(offset);
}

const KNOWN_TOKENS = [
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{6,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{10,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{10,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAIza[0-9A-Za-z_-]{12,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bglpat-[A-Za-z0-9_-]{10,}\b/g,
  /\bhf_[A-Za-z0-9]{10,}\b/g,
  /\bnpm_[A-Za-z0-9]{10,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
];

/**
 * Masks credentials in free text (logs, config string values) for display only. Handles multiline PEM private keys,
 * bearer/basic credentials, URL userinfo, sensitive header lines, `key=value` / `key: value` / JSON pairs and
 * common API key shapes. Idempotent; never returns the matched secret. The UI must never write masked text back.
 */
export function maskSensitiveText(text: string): string {
  if (typeof text !== 'string' || !text) return text;
  let out = text;
  out = out.replace(PRIVATE_KEY_BLOCK, (match, begin: string, body: string) =>
    body.trim() === SECRET_MASK ? match : `${begin}\n${SECRET_MASK}\n`);
  out = out.replace(AUTH_HEADER, (_match, prefix: string) => `${prefix}${SECRET_MASK}`);
  out = out.replace(COOKIE_HEADER, (_match, prefix: string) => `${prefix}${SECRET_MASK}`);
  out = out.replace(BEARER, (_match, scheme: string) => `${scheme} ${SECRET_MASK}`);
  out = out.replace(BASIC, (_match, scheme: string) => `${scheme} ${SECRET_MASK}`);
  out = out.replace(URL_AUTH, (_match, scheme: string) => `${scheme}${SECRET_MASK}@`);
  out = maskAssignments(out);
  for (const token of KNOWN_TOKENS) out = out.replace(token, SECRET_MASK);
  return out;
}

/** File tails may start or end in the middle of a PEM block. Preserve the line count. */
export function maskLogLines(lines: readonly string[]): string[] {
  const boundary = /-----(BEGIN|END) [A-Z0-9 ]*PRIVATE KEY-----/g;
  // A server-side search can omit both PEM boundaries. Cover bare base64 rows and prefixed chunks.
  const pemBody = /(?:^|\s)(?:MII[A-Za-z0-9+/]+|[A-Za-z0-9+/]{32,})={0,2}(?:\s|$)|^\s*[A-Za-z0-9+/]{2,}={1,2}\s*$/;
  const first = lines.find(line => line.includes('PRIVATE KEY-----'));
  let inside = first?.match(/-----(BEGIN|END) [A-Z0-9 ]*PRIVATE KEY-----/)?.[1] === 'END';
  return lines.map(line => {
    const continued = inside;
    for (const marker of line.matchAll(boundary)) inside = marker[1] === 'BEGIN';
    return continued || inside || pemBody.test(line) ? SECRET_MASK + (line.endsWith('\n') ? '\n' : '') : maskSensitiveText(line);
  });
}

// Accept only individual scalar edits, never a config snapshot or an unvalidated subtree.
export function buildConfigPatch(changes: ConfigChanges, baseline: ConfigValues): ConfigValues {
  if (!Array.isArray(changes) || !isPlainRecord(baseline)) {
    throw new ConfigLogsApiError('変更項目と比較元の設定が必要です。', 'invalid');
  }
  const patch: ConfigValues = {};
  for (const change of changes) {
    const segments = configPathSegments(change?.path);
    if (!segments) throw new ConfigLogsApiError('安全でない設定のパスは保存できません。', 'invalid');
    const { path, value } = change;
    if ((typeof value !== 'boolean' && !Number.isFinite(value) && typeof value !== 'string')
      || (typeof value === 'string' && isMaskedText(value))
      || (path === 'model' && (typeof value !== 'string' || !value.trim()))) {
      throw new ConfigLogsApiError('設定値が正しくありません。', 'invalid');
    }
    if (Object.is(configValueAt(baseline, path), value)) continue;
    let node = patch;
    const leaf = segments.pop()!;
    for (const segment of segments) {
      if (!Object.hasOwn(node, segment)) node[segment] = {};
      const child = node[segment];
      if (!isPlainRecord(child)) throw new ConfigLogsApiError('設定のパスが重複しています。', 'invalid');
      node = child;
    }
    if (Object.hasOwn(node, leaf)) throw new ConfigLogsApiError('設定のパスが重複しています。', 'invalid');
    node[leaf] = value;
  }
  return patch;
}

// ---------------------------------------------------------------- response parsing
function requireConfigRecord(raw: unknown, message: string, kind: ConfigLogsErrorKind = 'request'): ConfigValues {
  if (!isPlainRecord(raw)) throw new ConfigLogsApiError(message, kind);
  return raw;
}

function parseSchema(raw: unknown): ConfigSchema {
  if (!isPlainRecord(raw) || !isPlainRecord(raw.fields) || !Array.isArray(raw.category_order)) {
    throw new ConfigLogsApiError('設定スキーマの応答を解釈できませんでした。', 'request');
  }
  if (!raw.category_order.every((item) => typeof item === 'string')) {
    throw new ConfigLogsApiError('設定スキーマの応答を解釈できませんでした。', 'request');
  }
  const fields: Record<string, ConfigField> = Object.create(null);
  for (const [key, value] of Object.entries(raw.fields)) {
    if (!isPlainRecord(value)) throw new ConfigLogsApiError('設定スキーマの応答を解釈できませんでした。', 'request');
    if (isSafeConfigPath(key)) fields[key] = value as ConfigField;
  }
  return { fields, category_order: raw.category_order as string[] };
}

function parseIssues(raw: unknown): ConfigIssue[] {
  if (!isPlainRecord(raw) || !Array.isArray(raw.issues)) {
    throw new ConfigLogsApiError('設定の警告を取得できませんでした。', 'request');
  }
  return raw.issues.map((item) => {
    if (!isPlainRecord(item) || typeof item.message !== 'string' || typeof item.severity !== 'string') {
      throw new ConfigLogsApiError('設定の警告を取得できませんでした。', 'request');
    }
    return {
      severity: item.severity,
      message: item.message,
      ...(typeof item.hint === 'string' ? { hint: item.hint } : {}),
    };
  });
}

function parseRaw(raw: unknown): RawConfig {
  if (!isPlainRecord(raw) || typeof raw.yaml !== 'string' || typeof raw.path !== 'string') {
    throw new ConfigLogsApiError('生の設定の応答を解釈できませんでした。', 'request');
  }
  return { yaml: raw.yaml, path: raw.path };
}

function rawWriteError(error: unknown): ConfigLogsApiError {
  const err = toConfigLogsError(error);
  if (err.kind === 'invalid' && err.status === 400) {
    return new ConfigLogsApiError('YAML の形式が正しくありません。マッピング（辞書）で記述してください。', 'invalid', 400);
  }
  return err;
}
function configWriteError(error: unknown): ConfigLogsApiError {
  const err = toConfigLogsError(error);
  if (err.kind === 'invalid' && err.status === 400) {
    return new ConfigLogsApiError('設定値がサーバーに受け付けられませんでした。', 'invalid', 400);
  }
  return err;
}

// ---------------------------------------------------------------- API
export interface ConfigLogsApiOptions {
  /** The screen's own liveness check (mounted/focused/profile still current). */
  isAlive?: () => boolean;
  /** Optional /api/status result the screen already has; nanoHermes is refused before any request. */
  serverStatus?: ServerSystemStatus | ServerStatus | null;
}

export interface ConfigLogsApi {
  readonly writesAllowed: boolean;
  fetchSupport(): Promise<ConfigLogsSupport>;
  fetchSchema(profile: string): Promise<ConfigSchema>;
  fetchConfig(profile: string): Promise<ConfigSnapshot>;
  fetchIssues(profile: string): Promise<ConfigIssue[]>;
  fetchRaw(profile: string, stepUp: boolean): Promise<RawConfig>;
  saveConfigPatch(profile: string, changes: ConfigChanges, options: { baseline: ConfigValues }): Promise<ConfigSaveResult>;
  saveRaw(profile: string, input: RawConfigSaveInput): Promise<{ ok: true }>;
  fetchLogs(profile: string, query?: LogQuery, stepUp?: boolean): Promise<LogResult>;
}

const jsonPut = (body: unknown): RequestInit => ({
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export function createConfigLogsApi(client: ConfigLogsClient, options: ConfigLogsApiOptions = {}): ConfigLogsApi {
  const owner = currentAccount();
  let cachedSupport: ConfigLogsSupport | null = null;

  const checkAlive = () => {
    if (currentAccount() !== owner || (options.isAlive && !options.isAlive())) {
      throw new ConfigLogsApiError(STALE_TEXT, 'stale');
    }
  };
  // runtime.describe can identify nanoHermes after an earlier status probe missed it.
  const supportNow = () => {
    const snap = client.getSnapshot?.();
    if (snap && isNanoHermes(snap)) return { nano: true, supported: false };
    return configLogsSupport(options.serverStatus ?? snap?.server);
  };
  const call = async <T>(path: string, init?: RequestInit, mapError: (error: unknown) => ConfigLogsApiError = toConfigLogsError): Promise<T> => {
    checkAlive();
    if (cachedSupport?.nano || supportNow().nano) throw new ConfigLogsApiError('nanoHermes では設定とログを利用できません。', 'unsupported');
    if (TEST_PROFILE_ONLY && init?.method === 'PUT') throw new ConfigLogsApiError(READ_ONLY_TEXT, 'read-only');
    try {
      const result = await client.requestJson<T>(path, init ?? { headers: { 'Cache-Control': 'no-cache, no-store' } });
      checkAlive();
      return result;
    } catch (error) {
      throw mapError(error);
    }
  };

  const fetchSupport = async (): Promise<ConfigLogsSupport> => {
    checkAlive();
    const current = supportNow();
    if (current.nano || options.serverStatus || client.getSnapshot?.().server) return current;
    if (cachedSupport) return cachedSupport;
    const raw = await call<unknown>('/api/status');
    cachedSupport = configLogsSupport(isPlainRecord(raw) ? (raw as ServerSystemStatus) : null);
    return cachedSupport;
  };

  const fetchSchema = async (profile: string): Promise<ConfigSchema> => {
    const path = configSchemaPath(profile);
    return parseSchema(await call<unknown>(path));
  };

  const fetchConfig = async (profile: string): Promise<ConfigSnapshot> => {
    const effectivePath = configEffectivePath(profile);
    const explicitPath = configExplicitPath(profile);
    const [effectiveRaw, explicitRaw] = await Promise.all([
      call<unknown>(effectivePath),
      call<unknown>(explicitPath),
    ]);
    return {
      effective: requireConfigRecord(effectiveRaw, '設定の応答を解釈できませんでした。'),
      explicit: requireConfigRecord(explicitRaw, '明示的な設定の応答を解釈できませんでした。'),
    };
  };

  const fetchIssues = async (profile: string): Promise<ConfigIssue[]> => {
    const path = configIssuesPath(profile);
    return parseIssues(await call<unknown>(path));
  };

  const fetchRaw = async (profile: string, stepUp: boolean): Promise<RawConfig> => {
    const path = configRawPath(profile);
    if (stepUp !== true) throw new ConfigLogsApiError('生の設定を表示するには本人確認が必要です。', 'confirmation');
    return parseRaw(await call<unknown>(path));
  };

  const saveConfigPatch = async (
    profile: string,
    changes: ConfigChanges,
    saveOptions: { baseline: ConfigValues },
  ): Promise<ConfigSaveResult> => {
    const path = configEffectivePath(profile);
    if (!saveOptions?.baseline) throw new ConfigLogsApiError('比較元の設定が必要です。', 'invalid');
    const patch = buildConfigPatch(changes, saveOptions.baseline);
    if (!Object.keys(patch).length) throw new ConfigLogsApiError('変更された設定がありません。', 'invalid');
    const rawResult = await call<unknown>(path, jsonPut({ config: patch }), configWriteError);
    if (!isPlainRecord(rawResult) || rawResult.ok !== true) {
      throw new ConfigLogsApiError('保存結果を確認できませんでした。', 'request');
    }
    const effective = requireConfigRecord(await call<unknown>(path), '保存後の設定を確認できませんでした。');
    // The server can silently drop managed keys despite returning {ok: true}.
    if (changes.some(({ path, value }) => configValueAt(patch, path) !== undefined && !Object.is(configValueAt(effective, path), value))) {
      throw new ConfigLogsApiError('設定がサーバーに反映されませんでした（管理者が固定している可能性があります）。', 'not-applied');
    }
    checkAlive();
    return { effective };
  };

  const saveRaw = async (profile: string, input: RawConfigSaveInput): Promise<{ ok: true }> => {
    const path = configRawPath(profile);
    if (!isPlainRecord(input) || input.stepUp !== true || input.confirmed !== true) {
      throw new ConfigLogsApiError('生の設定を保存するには本人確認と確認が必要です。', 'confirmation');
    }
    if (typeof input.yamlText !== 'string' || !isPlainRecord(input.expected)
      || typeof input.expected.yaml !== 'string' || typeof input.expected.path !== 'string') {
      throw new ConfigLogsApiError('生の設定の保存内容が正しくありません。', 'invalid');
    }
    if (isMaskedText(input.yamlText)) {
      throw new ConfigLogsApiError('伏せ字に置き換わった内容は保存できません。元の設定を読み込み直してください。', 'invalid');
    }
    const fresh = parseRaw(await call<unknown>(path));
    if (fresh.path !== input.expected.path || fresh.yaml !== input.expected.yaml) {
      throw new ConfigLogsApiError('別の場所で設定が変更されました。読み込み直してください。', 'conflict');
    }
    checkAlive();
    const rawResult = await call<unknown>(path, jsonPut({ yaml_text: input.yamlText }), rawWriteError);
    if (!isPlainRecord(rawResult) || rawResult.ok !== true) {
      throw new ConfigLogsApiError('保存結果を確認できませんでした。', 'request');
    }
    checkAlive();
    return { ok: true };
  };

  /** Log lines are masked unless `stepUp` is exactly true (the screen's step-up success for this profile). */
  const fetchLogs = async (profile: string, query: LogQuery = {}, stepUp = false): Promise<LogResult> => {
    if (typeof stepUp !== 'boolean') {
      throw new ConfigLogsApiError('ログの表示解除の指定が正しくありません。', 'invalid');
    }
    const file = normalizeLogFile(query.file);
    const path = logsPath(profile, query);
    const raw = await call<unknown>(path);
    if (!isPlainRecord(raw) || raw.file !== file || !Array.isArray(raw.lines) || !raw.lines.every(line => typeof line === 'string')) {
      throw new ConfigLogsApiError('ログの応答を解釈できませんでした。', 'request');
    }
    return { file, lines: stepUp ? raw.lines : maskLogLines(raw.lines) };
  };

  return {
    writesAllowed: !TEST_PROFILE_ONLY,
    fetchSupport,
    fetchSchema,
    fetchConfig,
    fetchIssues,
    fetchRaw,
    saveConfigPatch,
    saveRaw,
    fetchLogs,
  };
}
