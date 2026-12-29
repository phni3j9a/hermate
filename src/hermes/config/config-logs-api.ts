// Bot config & logs data layer (#293): pure TS over the signed-in HermesClient HTTP API.
// - All URLs carry the target profile only in `?profile=` (never omitted, never in a body); empty / `current`
//   aliases are refused before any request by the shared profile guard. Writes stay behind HermesClient's own
//   TEST_PROFILE_ONLY guard (never loosened here).
// - Reads: /api/config/schema (flat dot-path fields + category_order), /api/config (effective values and the
//   explicit include_defaults=false values), /api/config/issues, /api/logs. A missing log file is `{lines: []}`,
//   not an error. Log lines are masked for display; nothing here persists config or log contents.
// - Writes: PUT /api/config sends only `{config: patch}` built from the changed dot-keys (never the whole GET),
//   and reads the effective config back to catch a key silently dropped as managed. Raw YAML GET/PUT require the
//   UI's step-up success; raw PUT also requires explicit confirmation and re-reads config.yaml first, aborting on
//   a path/yaml mismatch. A raw save never accepts masked (`••••` / redacted) text as the original.
// - nanoHermes is unsupported up front where known, 404/405 unsupported, 401/403 auth, 409 conflict (managed or
//   non-file backend), 400 invalid (YAML for raw), network/502/503/504 temporary. Server-supplied details are never copied
//   into errors: FastAPI/YAML details can quote secrets, paths or log text.
// - A screen passes `isAlive` (mounted/focused/profile still current). The API also captures currentAccount() at
//   creation; any account/epoch change or false isAlive aborts reads after their await and writes before they are
//   sent, so a stale screen cannot receive or save into the new account/profile.
import type { HermesClient, ServerStatus } from '../transport/client';
import { TEST_PROFILE_ONLY } from '../transport/client';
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
const CONFLICT_TEXT = 'この設定は管理されているか、保存できない形式のため変更できません。';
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
  const err = toConfigLogsError(error);
  switch (err.kind) {
    case 'auth': return AUTH_TEXT;
    case 'temporary': return TEMPORARY_TEXT;
    case 'stale': return STALE_TEXT;
    case 'read-only': return READ_ONLY_TEXT;
    case 'unsupported': return err.message;
    default: return err.message || '操作に失敗しました。';
  }
}

// ---------------------------------------------------------------- nanoHermes support
export interface ConfigLogsSupport { nano: boolean; supported: boolean }

/** nanoHermes has no dashboard config/logs routes; old Hermes is left to 404/405 detection. */
export function configLogsSupport(status: { version?: unknown; capabilities?: unknown } | null | undefined): ConfigLogsSupport {
  const nano = isNanoHermesStatus(status as unknown as ServerSystemStatus);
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
export type ConfigChanges = readonly ConfigChange[] | Record<string, unknown>;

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
  const leaf = key.split('.').filter(Boolean).at(-1) ?? key;
  const words = leaf
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (!words.length) return false;
  const joined = words.join('');
  if (joined.includes('apikey') || joined.includes('privatekey') || joined.includes('accesskey')
    || joined.includes('secretkey') || joined.includes('clientsecret') || joined.includes('passphrase')
    || joined.includes('password') || joined.includes('passwd') || joined.includes('authheader')) return true;
  if (words.some((word) => word === 'secret' || word === 'credential' || word === 'credentials'
    || word === 'authorization' || word === 'cookie' || word === 'cookies')) return true;
  if (words.some((word) => word === 'token')) {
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

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((item, index) => deepEqual(item, bb[index]));
  }
  const ar = a as Record<string, unknown>;
  const br = b as Record<string, unknown>;
  const keys = Object.keys(ar);
  if (keys.length !== Object.keys(br).length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(br, key) && deepEqual(ar[key], br[key]));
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

export function containsMaskedText(value: unknown): boolean {
  if (typeof value === 'string') return isMaskedText(value);
  if (Array.isArray(value)) return value.some(containsMaskedText);
  if (isPlainRecord(value)) return Object.values(value).some(containsMaskedText);
  return false;
}

const PRIVATE_KEY_BLOCK = /(-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----)([\s\S]*?)(?=-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
const AUTH_HEADER = /\b((?:Proxy-)?Authorization\s*:\s*)[^\r\n]*/gi;
const COOKIE_HEADER = /\b((?:Set-)?Cookie\s*:\s*)[^\r\n]*/gi;
const BEARER = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi;
const BASIC = /\b(Basic)\s+[A-Za-z0-9+/=]{8,}/gi;
const URL_AUTH = /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s@]+)@/g;
const KEY_VALUE = /(["']?)([A-Za-z_][A-Za-z0-9_.-]*)\1(\s*[:=]\s*)("(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)*'|[^\r\n]+)/g;
const CLI_SECRET = /(--?[A-Za-z][A-Za-z0-9_.-]*)(\s+)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s]+)/g;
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
  out = out.replace(CLI_SECRET, (match, flag: string, space: string, value: string) => {
    if (!isSecretConfigKey(flag.replace(/^-+/, ''))) return match;
    return `${flag}${space}${SECRET_MASK}`;
  });
  out = out.replace(KEY_VALUE, (match, quote: string, key: string, sep: string, rawValue: string) => {
    if (!isSecretConfigKey(key)) return match;
    const valueQuote = rawValue.startsWith('"') ? '"' : rawValue.startsWith("'") ? "'" : '';
    if (!valueQuote && !rawValue.trim()) return match;
    return `${quote}${key}${quote}${sep}${valueQuote}${SECRET_MASK}${valueQuote}`;
  });
  for (const token of KNOWN_TOKENS) out = out.replace(token, SECRET_MASK);
  return out;
}

/** Masks log lines for display; an empty array stays empty. */
export function maskLogLines(lines: readonly string[]): string[] {
  return lines.map((line) => (typeof line === 'string' ? maskSensitiveText(line) : line));
}

function maskDisplayValue(key: string, value: unknown, seen: WeakSet<object>): unknown {
  if (isSecretConfigKey(key)) {
    return value === '' || value === null || value === undefined ? value : SECRET_MASK;
  }
  if (typeof value === 'string') return maskSensitiveText(value);
  if (Array.isArray(value)) {
    if (seen.has(value)) return value;
    seen.add(value);
    const out = value.map((item) => maskDisplayValue('', item, seen));
    seen.delete(value);
    return out;
  }
  if (isPlainRecord(value)) {
    if (seen.has(value)) return value;
    seen.add(value);
    const out: ConfigValues = {};
    for (const [childKey, child] of Object.entries(value)) out[childKey] = maskDisplayValue(childKey, child, seen);
    seen.delete(value);
    return out;
  }
  return value;
}

/** Deep display copy of config values: secret-named keys become `••••`, free text is credential-masked. Display only. */
export function maskConfigForDisplay(config: ConfigValues): ConfigValues {
  if (!isPlainRecord(config)) return {};
  return maskDisplayValue('', config, new WeakSet()) as ConfigValues;
}

// ---------------------------------------------------------------- config patch construction
function validatePatchValue(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    if (typeof value === 'string' && isMaskedText(value)) {
      throw new ConfigLogsApiError('伏せ字の値は保存できません。元の値を入力してください。', 'invalid');
    }
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new ConfigLogsApiError('数値の設定値が正しくありません。', 'invalid');
    return value;
  }
  if (depth > 64) throw new ConfigLogsApiError('設定値の入れ子が深すぎます。', 'invalid');
  if (Array.isArray(value)) {
    if (seen.has(value)) throw new ConfigLogsApiError('設定値に循環があります。', 'invalid');
    seen.add(value);
    const out = value.map((item) => validatePatchValue(item, seen, depth + 1));
    seen.delete(value);
    return out;
  }
  if (isPlainRecord(value)) {
    if (seen.has(value)) throw new ConfigLogsApiError('設定値に循環があります。', 'invalid');
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      if (UNSAFE_SEGMENTS.has(key) || key.startsWith('_') || !key.trim() || /[\s\u0000-\u001f\u007f[\]{}]/.test(key)) {
        throw new ConfigLogsApiError('設定値に安全でないキーが含まれています。', 'invalid');
      }
      out[key] = validatePatchValue(child, seen, depth + 1);
    }
    seen.delete(value);
    return out;
  }
  throw new ConfigLogsApiError('設定値に保存できない型が含まれています。', 'invalid');
}

function changeEntries(changes: ConfigChanges): ConfigChange[] {
  if (Array.isArray(changes)) {
    return changes.map((change) => {
      if (!isPlainRecord(change) || typeof change.path !== 'string' || !Object.prototype.hasOwnProperty.call(change, 'value')) {
        throw new ConfigLogsApiError('設定の変更内容が正しくありません。', 'invalid');
      }
      return { path: change.path, value: change.value };
    });
  }
  if (isPlainRecord(changes)) {
    return Object.entries(changes).map(([path, value]) => ({ path, value }));
  }
  throw new ConfigLogsApiError('設定の変更内容が正しくありません。', 'invalid');
}

/**
 * Builds the PUT /api/config `{config: patch}` payload from changed dot-keys only. When `baseline` is given,
 * values equal to `baseline` at that path are dropped. Unsafe paths, duplicate paths, undefined/non-finite
 * values and masked/redacted strings are refused; the full GET object is never accepted here.
 */
function expandChange(path: string, segments: string[], value: unknown, out: ConfigChange[]): void {
  if (isPlainRecord(value)) {
    const entries = Object.entries(value);
    if (entries.length) {
      for (const [key, child] of entries) {
        expandChange(`${path}.${key}`, [...segments, key], child, out);
      }
      return;
    }
  }
  out.push({ path, value });
}

export function buildConfigPatch(changes: ConfigChanges, baseline?: ConfigValues): ConfigValues {
  if (baseline !== undefined && !isPlainRecord(baseline)) {
    throw new ConfigLogsApiError('比較元の設定が正しくありません。', 'invalid');
  }
  const expanded: ConfigChange[] = [];
  for (const entry of changeEntries(changes)) {
    const segments = configPathSegments(entry.path);
    if (!segments) throw new ConfigLogsApiError('安全でない設定のパスは保存できません。', 'invalid');
    const clean = validatePatchValue(entry.value, new WeakSet(), 0);
    expandChange(entry.path, segments, clean, expanded);
  }
  const patch: ConfigValues = {};
  const seenPaths = new Set<string>();
  for (const entry of expanded) {
    const segments = configPathSegments(entry.path);
    if (!segments) throw new ConfigLogsApiError('安全でない設定のパスは保存できません。', 'invalid');
    if (seenPaths.has(entry.path)) throw new ConfigLogsApiError('同じ設定の変更が重複しています。', 'invalid');
    seenPaths.add(entry.path);
    const clean = validatePatchValue(entry.value, new WeakSet(), 0);
    if (baseline && deepEqual(configValueAt(baseline, entry.path), clean)) continue;
    let node = patch;
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index];
      if (index === segments.length - 1) {
        node[segment] = clean;
      } else {
        const existing = node[segment];
        if (!isPlainRecord(existing)) node[segment] = {};
        node = node[segment] as ConfigValues;
      }
    }
  }
  return patch;
}

function flattenPatch(patch: ConfigValues, prefix: string, out: ConfigChange[]): void {
  const entries = Object.entries(patch);
  if (!entries.length && prefix) {
    out.push({ path: prefix, value: {} });
    return;
  }
  for (const [key, value] of entries) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isPlainRecord(value)) flattenPatch(value, path, out);
    else out.push({ path, value });
  }
}

/** Dot-paths in `patch` whose value is missing or different in the effective config after a save. */
export function configPatchMismatches(effective: ConfigValues, patch: ConfigValues): string[] {
  if (!isPlainRecord(effective) || !isPlainRecord(patch)) return [];
  const changes: ConfigChange[] = [];
  flattenPatch(patch, '', changes);
  const mismatches: string[] = [];
  for (const change of changes) {
    const segments = configPathSegments(change.path);
    if (!segments) continue;
    let node: unknown = effective;
    let present = true;
    for (const segment of segments) {
      if (!isPlainRecord(node) || !Object.prototype.hasOwnProperty.call(node, segment)) {
        present = false;
        break;
      }
      node = node[segment];
    }
    if (!present || !deepEqual(node, change.value)) mismatches.push(change.path);
  }
  return mismatches;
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
  const fields: Record<string, ConfigField> = {};
  for (const [key, value] of Object.entries(raw.fields)) {
    if (!isPlainRecord(value)) throw new ConfigLogsApiError('設定スキーマの応答を解釈できませんでした。', 'request');
    fields[key] = value as ConfigField;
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

  const stale = () => new ConfigLogsApiError(STALE_TEXT, 'stale');
  const screenAlive = (): boolean => {
    if (!options.isAlive) return true;
    try { return options.isAlive() !== false; } catch { return false; }
  };
  const checkAlive = () => {
    if (currentAccount() !== owner) throw stale();
    if (!screenAlive()) throw stale();
  };
  const supportNow = (): ConfigLogsSupport => {
    if (cachedSupport) return cachedSupport;
    if (options.serverStatus) {
      const support = configLogsSupport(options.serverStatus);
      if (support.nano) return support;
    }
    const snap = typeof client.getSnapshot === 'function' ? client.getSnapshot() : null;
    if (snap?.server) {
      const support = configLogsSupport(snap.server as unknown as ServerSystemStatus);
      if (support.nano) return support;
    }
    return { nano: false, supported: true };
  };
  const assertSupported = () => {
    const support = supportNow();
    if (!support.supported) throw new ConfigLogsApiError('nanoHermes では設定とログを利用できません。', 'unsupported');
  };
  const call = async <T>(path: string, init?: RequestInit, mapError: (error: unknown) => ConfigLogsApiError = toConfigLogsError): Promise<T> => {
    checkAlive();
    assertSupported();
    try {
      const result = await client.requestJson<T>(path, init);
      checkAlive();
      return result;
    } catch (error) {
      throw mapError(error);
    }
  };

  const fetchSupport = async (): Promise<ConfigLogsSupport> => {
    checkAlive();
    if (cachedSupport) return cachedSupport;
    const snap = typeof client.getSnapshot === 'function' ? client.getSnapshot() : null;
    if (options.serverStatus || snap?.server) {
      cachedSupport = supportNow();
      return cachedSupport;
    }
    const raw = await call<unknown>('/api/status');
    cachedSupport = configLogsSupport(isPlainRecord(raw) ? (raw as ServerSystemStatus) : null);
    return cachedSupport;
  };

  const assertProfile = (profile: string) => { profileQuery(profile); };

  const fetchSchema = async (profile: string): Promise<ConfigSchema> => {
    assertProfile(profile);
    const path = configSchemaPath(profile);
    return parseSchema(await call<unknown>(path));
  };

  const fetchConfig = async (profile: string): Promise<ConfigSnapshot> => {
    assertProfile(profile);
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
    assertProfile(profile);
    const path = configIssuesPath(profile);
    return parseIssues(await call<unknown>(path));
  };

  const fetchRaw = async (profile: string, stepUp: boolean): Promise<RawConfig> => {
    assertProfile(profile);
    if (stepUp !== true) throw new ConfigLogsApiError('生の設定を表示するには本人確認が必要です。', 'confirmation');
    const path = configRawPath(profile);
    return parseRaw(await call<unknown>(path));
  };

  const saveConfigPatch = async (
    profile: string,
    changes: ConfigChanges,
    saveOptions: { baseline?: ConfigValues } = {},
  ): Promise<ConfigSaveResult> => {
    assertProfile(profile);
    if (!isPlainRecord(saveOptions.baseline)) {
      throw new ConfigLogsApiError('比較元の設定が必要です。保存前に設定を読み込んでください。', 'invalid');
    }
    const patch = buildConfigPatch(changes, saveOptions.baseline);
    if (!Object.keys(patch).length) throw new ConfigLogsApiError('変更された設定がありません。', 'invalid');
    const path = configEffectivePath(profile);
    const rawResult = await call<unknown>(path, jsonPut({ config: patch }), configWriteError);
    if (!isPlainRecord(rawResult) || rawResult.ok !== true) {
      throw new ConfigLogsApiError('保存結果を確認できませんでした。', 'request');
    }
    const effective = requireConfigRecord(await call<unknown>(path), '保存後の設定を確認できませんでした。');
    const mismatches = configPatchMismatches(effective, patch);
    if (mismatches.length) {
      throw new ConfigLogsApiError('設定がサーバーに反映されませんでした（管理者が固定している可能性があります）。', 'not-applied');
    }
    checkAlive();
    return { effective };
  };

  const saveRaw = async (profile: string, input: RawConfigSaveInput): Promise<{ ok: true }> => {
    assertProfile(profile);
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
    const path = configRawPath(profile);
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
    assertProfile(profile);
    if (typeof stepUp !== 'boolean') {
      throw new ConfigLogsApiError('ログの表示解除の指定が正しくありません。', 'invalid');
    }
    const file = normalizeLogFile(query.file);
    const path = logsPath(profile, query);
    const raw = await call<unknown>(path);
    if (!isPlainRecord(raw) || !Array.isArray(raw.lines)) {
      throw new ConfigLogsApiError('ログの応答を解釈できませんでした。', 'request');
    }
    const lines = raw.lines.map((line) => {
      if (typeof line !== 'string') throw new ConfigLogsApiError('ログの応答を解釈できませんでした。', 'request');
      return line;
    });
    return { file, lines: stepUp ? lines : maskLogLines(lines) };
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
