// Pure presentation, form-draft and log-request logic for the Bot Config & Logs screens (#293).
// Kept free of React Native imports so `poc/test-config-logs.ts` can exercise the safety rules directly.
import {
  configPathSegments, configValueAt, isMaskedText, isSecretConfigKey, maskSensitiveText, SECRET_MASK,
  type ConfigField, type ConfigIssue, type ConfigLogLevel, type ConfigSchema, type ConfigValues,
} from '../../hermes/config/config-logs-api';
import { needsOffConfirmation, normalizeApprovalMode } from '../chat/logic/model-controls';

export const CONFIG_CATEGORY_LABELS: Record<string, string> = {
  general: '一般',
  agent: 'エージェント',
  terminal: 'ターミナル',
  display: '表示',
  delegation: '委任',
  memory: 'メモリ',
  compression: '圧縮',
  security: 'セキュリティ',
  browser: 'ブラウザ',
  voice: '音声',
  tts: '読み上げ',
  stt: '音声入力',
  logging: 'ログ',
  discord: 'Discord',
  auxiliary: '補助',
  approvals: '承認',
  bot_desktop: 'デスクトップ',
  other: 'その他',
};

export type ConfigFieldKind = 'boolean' | 'number' | 'select' | 'string' | 'complex';

export interface ConfigFieldEntry {
  path: string;
  field: ConfigField;
  kind: ConfigFieldKind;
  secret: boolean;
  title: string;
}

export interface ConfigGroup {
  id: string;
  label: string;
  fields: ConfigFieldEntry[];
}

export interface ConfigDraftText { kind: 'text'; text: string }
export interface ConfigDraftBoolean { kind: 'boolean'; value: boolean }
export interface ConfigDraftSelect { kind: 'select'; value: unknown }
export type ConfigDraft = ConfigDraftText | ConfigDraftBoolean | ConfigDraftSelect;
export type ConfigDrafts = Record<string, ConfigDraft>;

export interface ConfigChangeView {
  path: string;
  title: string;
  before: string;
  after: string;
  secret: boolean;
}

export interface ConfigDraftResult {
  changes: { path: string; value: unknown }[];
  views: ConfigChangeView[];
  errors: Record<string, string>;
}

export interface ConfigOptionView {
  value: unknown;
  label: string;
}

export function configFieldKind(field: ConfigField): ConfigFieldKind {
  const type = typeof field.type === 'string' ? field.type.trim().toLowerCase() : '';
  if (type === 'list' || type === 'array' || type === 'object' || type === 'dict' || type === 'mapping' || type === 'map' || type === 'json') return 'complex';
  if (Array.isArray(field.options) && field.options.length > 0) return 'select';
  if (type === 'boolean' || type === 'bool') return 'boolean';
  if (type === 'number' || type === 'integer' || type === 'int' || type === 'float' || type === 'double') return 'number';
  if (type === 'string' || type === 'str' || type === 'text' || type === 'path' || type === 'select' || type === 'enum' || type === 'choice' || type === '') return 'string';
  return 'complex';
}

export function configFieldCategory(field: ConfigField): string {
  return typeof field.category === 'string' && field.category.trim() ? field.category.trim() : 'other';
}

export function configFieldTitle(path: string, field: ConfigField): string {
  const description = typeof field.description === 'string' ? field.description.trim() : '';
  return description ? maskSensitiveText(description) : path;
}

/** Fields grouped by `category_order`; unknown categories are kept after the known ones and 未分類 is last. */
export function groupConfigFields(schema: ConfigSchema): ConfigGroup[] {
  const byCategory = new Map<string, ConfigFieldEntry[]>();
  for (const [path, field] of Object.entries(schema.fields)) {
    const category = configFieldCategory(field);
    const entry: ConfigFieldEntry = {
      path,
      field,
      kind: configFieldKind(field),
      secret: isSecretConfigKey(path),
      title: configFieldTitle(path, field),
    };
    const list = byCategory.get(category);
    if (list) list.push(entry);
    else byCategory.set(category, [entry]);
  }
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const raw of schema.category_order) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id || seen.has(id) || !byCategory.has(id)) continue;
    seen.add(id);
    ordered.push(id);
  }
  for (const id of byCategory.keys()) {
    if (seen.has(id) || id === 'other') continue;
    seen.add(id);
    ordered.push(id);
  }
  if (byCategory.has('other')) ordered.push('other');
  return ordered.map((id) => ({
    id,
    label: CONFIG_CATEGORY_LABELS[id] ?? (id === 'other' ? 'その他' : maskSensitiveText(id)),
    fields: byCategory.get(id) ?? [],
  }));
}

/** Case-insensitive search over path, title, category label and description; category order is preserved. */
export function filterConfigGroups(groups: readonly ConfigGroup[], query: string): ConfigGroup[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...groups];
  const filtered: ConfigGroup[] = [];
  for (const group of groups) {
    const fields = group.fields.filter((entry) => {
      const description = typeof entry.field.description === 'string' ? entry.field.description : '';
      return `${entry.path} ${entry.title} ${description} ${group.label} ${group.id}`.toLowerCase().includes(needle);
    });
    if (fields.length) filtered.push({ ...group, fields });
  }
  return filtered;
}

export function hasConfigValue(config: ConfigValues, path: string): boolean {
  const segments = configPathSegments(path);
  if (!segments) return false;
  let node: unknown = config;
  for (const segment of segments) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
    if (!Object.prototype.hasOwnProperty.call(node, segment)) return false;
    node = (node as Record<string, unknown>)[segment];
  }
  return true;
}

/** Distinguishes an explicit config.yaml value from an effective default. */
export function configValueSource(effective: ConfigValues, explicit: ConfigValues, path: string): { explicit: boolean; text: string } {
  if (hasConfigValue(explicit, path)) return { explicit: true, text: '明示値' };
  if (hasConfigValue(effective, path)) return { explicit: false, text: '既定値' };
  return { explicit: false, text: '未設定' };
}

/** Display text for a row or a diff: secrets are always masked and embedded credentials are scrubbed. */
export function configValueText(value: unknown, secret = false): string {
  if (value === undefined) return '未設定';
  if (secret) return value === null || value === '' ? '未設定' : SECRET_MASK;
  if (value === null) return 'null';
  if (typeof value === 'string') return value === '' ? '（空）' : maskSensitiveText(value);
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '—';
  if (typeof value === 'boolean') return value ? 'オン' : 'オフ';
  if (Array.isArray(value)) return `リスト（${value.length}件）`;
  if (typeof value === 'object') return '複合値';
  return maskSensitiveText(String(value));
}

/** Text shown in a non-revealed input; secret fields start blank so the server value is never resent by accident. */
export function configInputText(entry: ConfigFieldEntry, value: unknown, revealed = false): string {
  if (entry.secret && entry.kind !== 'string') return '';
  if (entry.secret && !revealed) return '';
  if (entry.kind === 'number') {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value === 'string') return revealed && entry.secret ? value : maskSensitiveText(value);
    return '';
  }
  if (entry.kind === 'string') {
    if (typeof value === 'string') return revealed && entry.secret ? value : maskSensitiveText(value);
    if (value === undefined || value === null) return '';
    return maskSensitiveText(String(value));
  }
  return '';
}

export function configSelectOptions(field: ConfigField, secret = false): ConfigOptionView[] {
  if (!Array.isArray(field.options)) return [];
  return field.options.map((option) => {
    if (secret) return { value: option, label: SECRET_MASK };
    let label: string;
    if (typeof option === 'string') label = option === '' ? '（空）' : maskSensitiveText(option);
    else if (typeof option === 'boolean') label = option ? 'オン' : 'オフ';
    else if (option === null || option === undefined) label = '未設定';
    else label = maskSensitiveText(String(option));
    return { value: option, label };
  });
}

/** A field whose displayed/edited value is unsafe in the typed form; the UI keeps it read-only and points to Raw. */
export function configFieldRawOnly(entry: ConfigFieldEntry, effective: ConfigValues, explicit: ConfigValues): boolean {
  if (entry.kind === 'complex') return true;
  const effectiveValue = configValueAt(effective, entry.path);
  if (entry.secret) {
    if (entry.kind !== 'string') return true;
    if (hasConfigValue(explicit, entry.path)) {
      return !Object.is(configValueAt(explicit, entry.path), effectiveValue);
    }
    return false;
  }
  if (hasConfigValue(explicit, entry.path)) {
    if (!Object.is(configValueAt(explicit, entry.path), effectiveValue)) return true;
  }
  if (typeof effectiveValue === 'string') {
    return maskSensitiveText(effectiveValue) !== effectiveValue || isMaskedText(effectiveValue);
  }
  return effectiveValue !== undefined && effectiveValue !== null
    && typeof effectiveValue !== 'number' && typeof effectiveValue !== 'boolean';
}

/** Safe summary for a Raw-only row: compound values keep their shape, everything else never shows the effective value. */
export function configRawOnlyText(entry: ConfigFieldEntry, value: unknown): string {
  if (entry.kind === 'complex') return configValueText(value, entry.secret);
  return value === undefined || value === null ? '未設定' : SECRET_MASK;
}

export function isBlankModelValue(path: string, value: unknown): boolean {
  return path === 'model' && (value === null || value === undefined
    || (typeof value === 'string' && value.trim() === ''));
}

/** Whether saving these form changes turns approvals.mode off and therefore needs ApprovalRow's confirmation. */
export function configNeedsApprovalOffConfirmation(
  effective: ConfigValues,
  changes: readonly { path: string; value: unknown }[],
): boolean {
  const change = changes.find((item) => item.path === 'approvals.mode');
  if (!change || normalizeApprovalMode(change.value) !== 'off') return false;
  return needsOffConfirmation(normalizeApprovalMode(configValueAt(effective, 'approvals.mode')), 'off');
}

export const RAW_SAVE_APPROVAL_RISK = 'コマンドの承認設定も置き換わります。確認なしで危険なコマンドが実行される可能性があります。';

export function isMaskedInput(value: string): boolean {
  return isMaskedText(value);
}

/** Builds the PUT payload and a safe diff from drafts; unchanged, masked and invalid entries never become changes. */
export function configDraftChanges(
  groups: readonly ConfigGroup[],
  effective: ConfigValues,
  drafts: ConfigDrafts,
  explicit: ConfigValues = {},
): ConfigDraftResult {
  const changes: { path: string; value: unknown }[] = [];
  const views: ConfigChangeView[] = [];
  const errors: Record<string, string> = {};
  for (const group of groups) {
    for (const entry of group.fields) {
      if (!Object.prototype.hasOwnProperty.call(drafts, entry.path)) continue;
      const draft = drafts[entry.path];
      if (!draft) continue;
      const before = configValueAt(effective, entry.path);
      const fail = (message: string) => { errors[entry.path] = message; };
      const push = (value: unknown) => {
        changes.push({ path: entry.path, value });
        views.push({
          path: entry.path,
          title: entry.title,
          before: configValueText(before, entry.secret),
          after: configValueText(value, entry.secret),
          secret: entry.secret,
        });
      };
      if (configFieldRawOnly(entry, effective, explicit)) {
        fail(entry.kind === 'complex'
          ? '複合値は Raw YAML から編集してください。'
          : 'この項目は Raw YAML から編集してください。');
        continue;
      }
      if (entry.kind === 'boolean') {
        if (draft.kind !== 'boolean') { fail('入力内容が正しくありません。'); continue; }
        if (Object.is(before, draft.value)) continue;
        push(draft.value);
        continue;
      }
      if (entry.kind === 'select') {
        if (draft.kind !== 'select') { fail('入力内容が正しくありません。'); continue; }
        if (isBlankModelValue(entry.path, draft.value)) {
          fail('モデル名を入力してください。');
          continue;
        }
        const options = Array.isArray(entry.field.options) ? entry.field.options : [];
        if (options.length > 0 && !options.some((option) => Object.is(option, draft.value))) {
          fail('選択肢にない値です。');
          continue;
        }
        if (Object.is(before, draft.value)) continue;
        push(draft.value);
        continue;
      }
      if (draft.kind !== 'text') { fail('入力内容が正しくありません。'); continue; }
      const text = draft.text;
      if (isBlankModelValue(entry.path, text)) {
        fail('モデル名を入力してください。');
        continue;
      }
      if (isMaskedInput(text)) {
        fail('伏せ字の値は保存できません。元の値を入力してください。');
        continue;
      }
      if (entry.kind === 'number') {
        const raw = text.trim();
        if (!raw) { fail('数値を入力してください。'); continue; }
        const type = typeof entry.field.type === 'string' ? entry.field.type.trim().toLowerCase() : '';
        if ((type === 'integer' || type === 'int') && !/^-?\d+$/.test(raw)) {
          fail('整数で入力してください。');
          continue;
        }
        const value = Number(raw);
        if (!Number.isFinite(value)) { fail('数値を入力してください。'); continue; }
        if (typeof before === 'number' && Object.is(before, value)) continue;
        push(value);
        continue;
      }
      if (entry.secret && text === '') {
        fail('秘密の値が空です。');
        continue;
      }
      if (typeof before === 'string' && before === text) continue;
      if (before === undefined && text === '') continue;
      push(text);
    }
  }
  return { changes, views, errors };
}

export interface ConfigIssueView {
  label: string;
  message: string;
  hint?: string;
  tone: 'error' | 'warning' | 'info';
}

/** Issue text is scrubbed too: a server diagnostic can quote a key or path containing a credential. */
export function formatConfigIssue(issue: ConfigIssue): ConfigIssueView {
  const severity = issue.severity.trim().toLowerCase();
  const tone: ConfigIssueView['tone'] = severity === 'error' ? 'error' : severity === 'info' ? 'info' : 'warning';
  const label = severity === 'error' ? 'エラー'
    : severity === 'warning' || severity === 'warn' ? '警告'
      : severity === 'info' ? '情報' : maskSensitiveText(issue.severity);
  return {
    label,
    message: maskSensitiveText(issue.message),
    ...(issue.hint ? { hint: maskSensitiveText(issue.hint) } : {}),
    tone,
  };
}

// ---------------------------------------------------------------- logs

export const LOG_FILE_OPTIONS = [
  { value: 'agent', label: 'Agent' },
  { value: 'gateway', label: 'Gateway' },
] as const;

export const LOG_LINE_OPTIONS = [
  { value: 100, label: '100行' },
  { value: 200, label: '200行' },
  { value: 500, label: '500行' },
] as const;

export const LOG_LEVEL_OPTIONS: readonly { value: ConfigLogLevel; label: string }[] = [
  { value: 'ALL', label: 'すべて' },
  { value: 'ERROR', label: 'ERROR' },
  { value: 'WARNING', label: 'WARNING' },
  { value: 'INFO', label: 'INFO' },
  { value: 'DEBUG', label: 'DEBUG' },
  { value: 'CRITICAL', label: 'CRITICAL' },
];

export const LOG_AUTO_REFRESH_MS = 5000;
export const LOG_SEARCH_DEBOUNCE_MS = 400;

export function normalizeLogSearch(input: string): string | undefined {
  const trimmed = input.trim();
  return trimmed ? trimmed : undefined;
}

/** Joins API lines without doubling trailing newlines when lines already carry them. */
export function joinLogLines(lines: readonly string[]): string {
  return lines.map((line) => line.replace(/\r?\n$/, '')).join('\n');
}

export function formatLogClock(timestamp: number | null): string {
  if (timestamp === null || !Number.isFinite(timestamp)) return '';
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function logsAutoRefreshActive(state: { autoRefresh: boolean; appActive: boolean; focused: boolean }): boolean {
  return state.autoRefresh && state.appActive && state.focused;
}

/** A tiny generation gate: only the newest request may write state; invalidation also drops in-flight results. */
export interface LatestGate {
  next(): number;
  isCurrent(token: number): boolean;
  invalidate(): void;
}

export function createLatestGate(): LatestGate {
  let latest = 0;
  return {
    next: () => ++latest,
    isCurrent: (token: number) => token === latest,
    invalidate: () => { latest += 1; },
  };
}
