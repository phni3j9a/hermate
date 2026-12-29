// Pure rules for the Plugins screen: canonical-key identity, summary/filtering, inspect review, settings
// coercion/diff, update outcome + explicit consent gating, scan findings and restart guidance. No React Native
// imports, so `bun poc/test-plugins.ts` exercises every decision against real API payload shapes.
import type {
  AgentPluginRow, PluginCapabilityConsent, PluginCheckRow, PluginScanFinding, PluginsManageResult,
  PluginSettingField,
} from '../../hermes/vendor/gateway-contract.generated';
import { PLUGIN_SHA_RE, type PluginFailure, type PluginInstallRequest, type PluginSource } from '../../hermes/plugins/plugins-api';

// ---------------------------------------------------------------- rows, key priority, summary & filters
export type PluginFilter = 'all' | 'enabled' | 'user' | 'updates';

export const PLUGIN_FILTERS: readonly { value: PluginFilter; label: string }[] = [
  { value: 'all', label: 'すべて' },
  { value: 'enabled', label: '有効' },
  { value: 'user', label: 'ユーザー追加' },
  { value: 'updates', label: '更新あり' },
];

export interface PluginRowView {
  /** Stable list identity; canonical key when present, else a legacy index tag. */
  id: string;
  name: string;
  /** Canonical registry key (`image_gen/fal`). Null on older gateways: the row is read-only. */
  key: string | null;
  version: string;
  description: string;
  /** `bundled` | `user` | `git` | `entrypoint` (or an unknown future source). */
  source: string;
  status: string;
  /** ON only when the gateway says `status === 'enabled'` (never inferred from a missing disable). */
  enabled: boolean;
  portable: boolean;
  hasDesktopHalf: boolean;
  catalogName: string | null;
  installedSource: string | null;
  installDir: string | null;
  installedSha: string | null;
  catalogSha: string | null;
  catalogVersion: string | null;
  updateAvailable: boolean;
  updateTarget: string | null;
  pinnedSha: string | null;
  settingsSchema: PluginSettingField[];
  raw: AgentPluginRow;
}

const nonEmpty = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const stringList = (value: unknown): string[] => (Array.isArray(value)
  ? value.flatMap((item) => (typeof item === 'string' && item.trim() ? [item.trim()] : []))
  : []);

/** The canonical key of one wire row (null when an old gateway did not send one). */
export function rawPluginKey(row: AgentPluginRow | null | undefined): string | null {
  const key = nonEmpty(row?.key);
  return key === row?.key ? key : null;
}

function settingFields(raw: unknown): PluginSettingField[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry): PluginSettingField[] => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const f = entry as Partial<PluginSettingField>;
    const key = nonEmpty(f.key);
    const type = f.type;
    if (!key || typeof type !== 'string') return [];
    if (!['string', 'number', 'boolean', 'enum', 'secret', 'json'].includes(type)) return [];
    return [{
      key,
      type,
      label: nonEmpty(f.label) ?? key,
      description: typeof f.description === 'string' ? f.description : '',
      required: f.required === true,
      ...(f.value !== undefined ? { value: f.value } : {}),
      ...(f.default !== undefined ? { default: f.default } : {}),
      ...(Array.isArray(f.choices) ? { choices: f.choices.filter((c): c is string => typeof c === 'string') } : {}),
      ...(typeof f.env === 'string' ? { env: f.env } : {}),
      ...(typeof f.has_value === 'boolean' ? { has_value: f.has_value } : {}),
    }];
  });
}

export function normalizePluginRow(row: AgentPluginRow, index = 0): PluginRowView {
  const key = rawPluginKey(row);
  const name = nonEmpty(row.name) ?? key ?? '名前なし';
  const version = nonEmpty(row.version) ?? '';
  const status = nonEmpty(row.status) ?? '';
  return {
    id: key ?? `legacy:${index}`,
    name,
    key,
    version,
    description: typeof row.description === 'string' ? row.description.trim() : '',
    source: nonEmpty(row.source) ?? 'unknown',
    status,
    enabled: status === 'enabled',
    portable: row.portable === true,
    hasDesktopHalf: row.has_desktop_half === true,
    catalogName: nonEmpty(row.catalog_name),
    installedSource: nonEmpty(row.installed_source),
    installDir: typeof row.install_dir === 'string' ? row.install_dir : null,
    installedSha: nonEmpty(row.installed_sha),
    catalogSha: nonEmpty(row.catalog_sha),
    catalogVersion: nonEmpty(row.catalog_version),
    updateAvailable: row.update_available === true,
    updateTarget: nonEmpty(row.update_target),
    pinnedSha: nonEmpty(row.pinned_sha),
    settingsSchema: settingFields(row.settings_schema),
    raw: row,
  };
}

export function normalizePluginRows(result: PluginsManageResult | null | undefined): PluginRowView[] {
  const rows = Array.isArray(result?.plugins) ? result!.plugins : [];
  return rows.flatMap((row, index) => (row && typeof row === 'object' ? [normalizePluginRow(row, index)] : []));
}

export function isUserPlugin(row: Pick<PluginRowView, 'source'>): boolean {
  return row.source === 'user' || row.source === 'git';
}

/** Canonical keys are a flat name or category/name, with no separators/traversal inside a segment. */
export function isRegularPluginKey(key: string | null | undefined): key is string {
  if (typeof key !== 'string' || !key || key !== key.trim()) return false;
  if (key.includes('\\') || key.includes('..') || key.includes(':') || /[\u0000-\u001f\u007f]/.test(key)) return false;
  const parts = key.split('/');
  return parts.length <= 2 && parts.every((part) => part.length > 0 && part !== '.');
}

/**
 * Update/remove resolve the `name` argument as a directory under plugins/ before falling back to lookup.
 * Only a canonical key that exactly matches install_dir's path below plugins/ (either separator style)
 * addresses the same install, so the app never sends a key that could target a different directory.
 */
export function pluginInstallDirMatchesKey(key: string | null | undefined, installDir: string | null | undefined): boolean {
  if (!isRegularPluginKey(key)) return false;
  if (!installDir || installDir !== installDir.trim()) return false;
  const normalized = installDir.replace(/\\/g, '/').replace(/\/+$/, '');
  return `/${normalized}`.endsWith(`/plugins/${key}`);
}

const PLUGIN_LOCATION_BLOCKED_MESSAGE =
  '識別子とインストール場所（plugins/ 以下の配置）が一致しないか確認できないため、この画面からは更新・削除できません。Hermes のコマンドで確認してください。';

export function pluginInstallLocationProblem(row: Pick<PluginRowView, 'key' | 'installDir'>): string | null {
  return pluginInstallDirMatchesKey(row.key, row.installDir) ? null : PLUGIN_LOCATION_BLOCKED_MESSAGE;
}

/** Server remove handles user installs (`user`/`git`) whose canonical key safely addresses install_dir. */
export function isRemovablePlugin(row: Pick<PluginRowView, 'source' | 'key' | 'installDir'>): boolean {
  return isUserPlugin(row) && pluginInstallLocationProblem(row) === null;
}

export interface PluginSummary {
  total: number;
  enabled: number;
  user: number;
  updates: number;
}

export function pluginSummary(rows: readonly Pick<PluginRowView, 'enabled' | 'source' | 'updateAvailable'>[]): PluginSummary {
  return {
    total: rows.length,
    enabled: rows.filter((row) => row.enabled).length,
    user: rows.filter((row) => isUserPlugin(row)).length,
    updates: rows.filter((row) => row.updateAvailable).length,
  };
}

export function pluginSourceLabel(source: string): string {
  switch (source) {
    case 'bundled': return '同梱';
    case 'user': return 'ユーザー追加';
    case 'git': return 'Git 追加';
    case 'entrypoint': return 'パッケージ';
    default: return source || '不明';
  }
}

export function pluginMetaLabel(row: Pick<PluginRowView, 'version' | 'source'>): string {
  const source = pluginSourceLabel(row.source);
  return row.version ? `${row.version} · ${source}` : source;
}

/** Search over name, key, description, catalog name and installed source; trimmed + case-insensitive. */
export function filterPluginRows(
  rows: readonly PluginRowView[], query: string, filter: PluginFilter = 'all',
): PluginRowView[] {
  const needle = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (filter === 'enabled' && !row.enabled) return false;
    if (filter === 'user' && !isUserPlugin(row)) return false;
    if (filter === 'updates' && !row.updateAvailable) return false;
    if (!needle) return true;
    return [row.name, row.key ?? '', row.description, row.catalogName ?? '', row.installedSource ?? '']
      .some((text) => text.toLowerCase().includes(needle));
  });
}

/** Manifest names that appear more than once (e.g. image_gen/fal and video_gen/fal). */
export function duplicatePluginNames(rows: readonly Pick<PluginRowView, 'name'>[]): Set<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.name)) duplicates.add(row.name);
    seen.add(row.name);
  }
  return duplicates;
}

export function pluginRowAccessibilityLabel(row: PluginRowView): string {
  return [
    row.name,
    row.key ?? '識別キーなし',
    row.description,
    pluginMetaLabel(row),
    row.updateAvailable ? '更新あり' : '',
    row.enabled ? '有効' : '無効',
  ].filter(Boolean).join('、');
}

// ---------------------------------------------------------------- update source selection & guidance
export type PluginUpdatePlan =
  | { kind: 'source'; source: PluginSource }
  | { kind: 'blocked'; reason: 'legacy' | 'pinned' | 'not_user' | 'no_source' | 'location'; message: string };

/** Which source must be inspected before updating; pinned / sourced-less / mismatched rows are never sent to `update`. */
export function pluginUpdatePlan(
  row: Pick<PluginRowView, 'key' | 'source' | 'pinnedSha' | 'catalogName' | 'installedSource' | 'installDir'>,
): PluginUpdatePlan {
  if (!row.key) {
    return { kind: 'blocked', reason: 'legacy', message: 'このサーバーではプラグインの識別キーが返らないため、更新できません。' };
  }
  if (!isUserPlugin(row)) {
    return {
      kind: 'blocked', reason: 'not_user',
      message: '同梱・パッケージ提供のプラグインは、この画面からは更新できません。',
    };
  }
  const locationProblem = pluginInstallLocationProblem(row);
  if (locationProblem) {
    return { kind: 'blocked', reason: 'location', message: locationProblem };
  }
  // Catalog installs may also carry a --ref pin; re-pinning through the catalog inspect still applies,
  // while a pinned non-catalog install must stay refused.
  if (row.catalogName) return { kind: 'source', source: { kind: 'catalog', catalogName: row.catalogName } };
  if (row.pinnedSha) {
    return {
      kind: 'blocked', reason: 'pinned',
      message: '固定版（--ref）でインストールされているため、このアプリからは更新できません。新しい版にするには再インストールが必要です。',
    };
  }
  if (row.installedSource) return { kind: 'source', source: { kind: 'identifier', identifier: row.installedSource } };
  return {
    kind: 'blocked', reason: 'no_source',
    message: 'インストール元の情報がないため、このアプリからは更新できません。再インストールで更新してください。',
  };
}

// ---------------------------------------------------------------- input validation & catalog lookup
export const PLUGIN_CATALOG_NAME_RE = /^[a-z0-9_-]{1,64}$/;

export type AddMode = 'catalog' | 'identifier';

export function validatePluginSourceInput(
  mode: AddMode, raw: string,
): { source: PluginSource; error?: undefined } | { source?: undefined; error: string } {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (mode === 'catalog') {
    if (!value) return { error: 'カタログ名を入力してください。' };
    if (!PLUGIN_CATALOG_NAME_RE.test(value)) {
      return { error: 'カタログ名は半角小文字の英数字・ハイフン・アンダースコア（64文字以内）で入力してください。' };
    }
    return { source: { kind: 'catalog', catalogName: value } };
  }
  if (!value) return { error: '識別子を入力してください。' };
  if (/\s/.test(value)) return { error: '識別子に空白は含められません。' };
  return { source: { kind: 'identifier', identifier: value } };
}

export type CatalogLookupProblem = { kind: 'invalid_name' | 'unknown' | 'unavailable'; message: string };

export function catalogLookupProblem(status: string): CatalogLookupProblem {
  if (status === 'invalid_name') {
    return { kind: 'invalid_name', message: 'カタログ名の形式が正しくありません。半角小文字の英数字・ハイフン・アンダースコアで入力してください。' };
  }
  if (status === 'unavailable') {
    return { kind: 'unavailable', message: 'カタログを取得できませんでした。通信を確認するか、識別子から指定してください。' };
  }
  return { kind: 'unknown', message: 'カタログにその名前は見つかりませんでした。名前を確認するか、識別子から指定してください。' };
}

// ---------------------------------------------------------------- inspect review & capability consent
export function normalizeFullSha(value: unknown): string | null {
  const raw = nonEmpty(value);
  return raw && PLUGIN_SHA_RE.test(raw) ? raw.toLowerCase() : null;
}

const CAPABILITY_TEXT: Record<string, string> = {
  'tools.override': '組み込みツール（shell_exec や write_file など）を置き換えます。ツール経由の処理を横取りできる権限です。',
  'llm.provider_override': '現在のプロバイダー以外で、ホストの LLM 呼び出しを実行します（認証情報を使用します）。',
  'llm.model_override': 'ホストの LLM 呼び出しに使うモデルを選びます（利用料金は選んだモデルに従います）。',
  'llm.agent_id_override': 'LLM 呼び出しを別のエージェント ID として記録します。',
  'llm.profile_override': '別の認証プロファイルで LLM 呼び出しを実行します。',
  'llm.task_override': 'ホストの補助タスク経路で LLM 呼び出しを行います。',
  'llm.side_question': '各ターンの後に短い質問をし、セッション全体（記憶を含む）を参照してモデルを消費します。',
  'llm.session_fork': 'ターン後にバックグラウンドでエージェントを複製し、セッション全体を参照してモデルを消費します。',
  'skills.catalog': 'スキルカタログを表示し、外部サービスへ接続します。インストール・更新・削除をこのプロファイルで実行します。',
  'conversation.cards': '会話に表示専用のカードを挿入します（モデル呼び出しは行いません）。',
  'gateway.platform_actions': '接続済みのチャットプラットフォームで操作（リアクション、スレッド名の変更など）を行います。',
};

export interface PluginCapabilityView {
  id: string;
  description: string;
}

export interface PluginInspectionView {
  ok: boolean;
  error: string | null;
  /** Full 40-hex commit SHA (lower-case), else null when missing/invalid. */
  sha: string | null;
  rawSha: string | null;
  agent: boolean;
  desktop: boolean;
  agentName: string | null;
  desktopName: string | null;
  targetName: string;
  warnings: string[];
  insecure: boolean;
  capabilities: PluginCapabilityView[] | null;
  capabilityHash: string | null;
}

export interface InspectionContext {
  catalogName?: string;
  identifier?: string;
}

export function describePluginInspection(
  result: PluginsManageResult | null | undefined, context: InspectionContext = {},
): PluginInspectionView {
  const ok = result?.ok === true;
  const rawSha = nonEmpty(result?.sha);
  const sha = rawSha ? normalizeFullSha(rawSha) : null;
  const agent = ok && result?.agent === true;
  const desktop = ok && result?.desktop === true;
  const agentName = nonEmpty(result?.agent_name);
  const desktopName = nonEmpty(result?.desktop_name);
  const warnings = stringList(result?.warnings);
  const insecure = result?.insecure === true;
  const disclosure = result?.capabilities;
  let capabilities: PluginCapabilityView[] | null = null;
  let capabilityHash: string | null = null;
  if (ok && disclosure && Array.isArray(disclosure.declared)) {
    const ids = [...new Set(stringList(disclosure.declared))];
    if (ids.length) {
      const descriptions = disclosure.descriptions && typeof disclosure.descriptions === 'object'
        ? disclosure.descriptions as Record<string, unknown> : {};
      capabilities = ids.map((id) => ({
        id,
        description: CAPABILITY_TEXT[id] ?? nonEmpty(descriptions[id]) ?? id,
      }));
      capabilityHash = nonEmpty(disclosure.hash);
    }
  }
  let error: string | null = null;
  if (!ok) error = nonEmpty(result?.error) ?? '内容を確認できませんでした。';
  else if (!agent && !desktop) error = 'インストールできるプラグインが見つかりませんでした。';
  return {
    ok,
    error,
    sha,
    rawSha,
    agent,
    desktop,
    agentName,
    desktopName,
    targetName: agentName ?? desktopName ?? nonEmpty(context.catalogName) ?? nonEmpty(context.identifier) ?? '不明',
    warnings,
    insecure,
    capabilities,
    capabilityHash,
  };
}

/** Why an inspected source cannot be installed safely; null when it can. */
export function pluginInstallProblem(inspection: PluginInspectionView): string | null {
  if (!inspection.ok) return inspection.error ?? '内容を確認できませんでした。';
  if (!inspection.agent) return 'エージェント用のプラグインが含まれていないため、このアプリからは追加できません。';
  if (!inspection.sha) return '確認した版（40桁の SHA）を取得できないため、安全のため追加できません。';
  if (inspection.capabilities?.length && !inspection.capabilityHash) {
    return '権限情報を確認できないため、安全のため追加できません。';
  }
  return null;
}

/** Why an inspected update source cannot be reviewed safely; null when it can. */
export function pluginUpdateInspectionProblem(inspection: PluginInspectionView): string | null {
  if (!inspection.ok) return inspection.error ?? '配布元の内容を確認できませんでした。';
  if (!inspection.agent) return '配布元にエージェント用のプラグインが見つかりませんでした。';
  if (!inspection.sha) return '確認した版（40桁の SHA）を取得できないため、更新できません。';
  return null;
}

const INSTALL_MAY_HAVE_PLACED_NOTE =
  '追加は完了し、有効化だけが失敗した可能性があります。一覧を更新して確認してください。';

/** After a server-side install refusal, the tree may already be placed; structured cases have their own flow. */
export function installUncertainNote(failure: Pick<PluginFailure, 'kind'>): string | null {
  return failure.kind === 'refused' || failure.kind === 'other' ? INSTALL_MAY_HAVE_PLACED_NOTE : null;
}

/** The exact consent the inspected source requires; absent when it declares no capabilities. */
export function capabilityConsentFromInspection(inspection: PluginInspectionView): PluginCapabilityConsent | null {
  if (!inspection.ok || !inspection.sha || !inspection.capabilityHash || !inspection.capabilities?.length) return null;
  return { sha: inspection.sha, hash: inspection.capabilityHash };
}

/** Builds the install call from the exact reviewed SHA/capability set; never synthesizes consent. */
export function installRequestFromInspection(
  inspection: PluginInspectionView, source: PluginSource, enable = true,
): PluginInstallRequest {
  const problem = pluginInstallProblem(inspection);
  if (problem || !inspection.sha) throw new Error(problem ?? '追加できません。');
  const consent = capabilityConsentFromInspection(inspection);
  return {
    source,
    inspectedSha: inspection.sha,
    ...(consent ? { capabilityConsent: consent } : {}),
    enable,
  };
}

// ---------------------------------------------------------------- update outcomes, consent, scan & delta
const DELTA_LABELS: Record<string, string> = {
  capabilities: '権限',
  tools: 'ツール',
  hooks: 'フック',
  middleware: 'ミドルウェア',
  model_providers: 'モデルプロバイダー',
  python_dependencies: 'Python 依存',
  desktop: 'デスクトップ UI',
  requires_auth: 'サインイン',
  oauth: 'OAuth サインイン',
};

export function deltaSurfaceLabel(key: string): string {
  return DELTA_LABELS[key] ?? key;
}

export function deltaLinesOf(result: Pick<PluginsManageResult, 'delta' | 'delta_lines'>): string[] {
  const lines = stringList(result.delta_lines);
  if (lines.length) return lines;
  if (!result.delta || typeof result.delta !== 'object' || Array.isArray(result.delta)) return [];
  return Object.entries(result.delta).flatMap(([surface, values]) => {
    const items = stringList(values);
    return items.length ? [`${deltaSurfaceLabel(surface)}: ${items.join(', ')}`] : [];
  });
}

const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const severityRank = (severity: string) => {
  const rank = SEVERITIES.indexOf(severity.toLowerCase());
  return rank === -1 ? SEVERITIES.length : rank;
};

export function scanFindingLine(finding: PluginScanFinding): string {
  const where = finding.file ? `${finding.file}${finding.line ? `:${finding.line}` : ''}` : '';
  const what = nonEmpty(finding.description) ?? nonEmpty(finding.category) ?? finding.pattern_id;
  return [finding.severity ? finding.severity.toUpperCase() : null, where || null, what].filter(Boolean).join('  ');
}

/** Worst-first finding lines, capped so the sheet stays readable; `hidden` counts the lines left out. */
export function scanFindingLines(findings: readonly PluginScanFinding[], cap = 8): { lines: string[]; hidden: number } {
  const sorted = [...findings].sort((a, b) => severityRank(String(a.severity ?? '')) - severityRank(String(b.severity ?? '')));
  return {
    lines: sorted.slice(0, cap).map(scanFindingLine),
    hidden: Math.max(0, sorted.length - cap),
  };
}

export function samePluginSha(a: unknown, b: unknown): boolean {
  const left = normalizeFullSha(a), right = normalizeFullSha(b);
  return left !== null && right !== null && left === right;
}

export type PluginUpdateOutcome =
  | {
    kind: 'applied';
    unchanged: boolean;
    sha: string | null;
    restartRequired: boolean;
    warnings: string[];
    missingDependencies: string[];
    missingIn: string[];
  }
  | { kind: 'consent'; sha: string | null; deltaLines: string[]; canAccept: boolean }
  | { kind: 'scan'; verdict: string; findings: PluginScanFinding[]; canForce: false }
  | { kind: 'failed'; error: string | null };

/**
 * Reads a successful RPC answer of `plugins.manage update`.
 * `consent_required` is acceptable only when its SHA equals the SHA the user inspected and no consent retry
 * for that confirmation has been sent yet; `scan_blocked` never offers `force` (this app never sends it).
 */
export function interpretPluginUpdateResult(
  result: PluginsManageResult | null | undefined, confirmedSha: string | null, alreadyAccepted = false,
): PluginUpdateOutcome {
  if (result?.scan_blocked === true) {
    return {
      kind: 'scan',
      verdict: nonEmpty(result.scan_verdict) ?? 'dangerous',
      findings: Array.isArray(result.scan_findings) ? result.scan_findings : [],
      canForce: false,
    };
  }
  if (result?.consent_required === true) {
    const deltaLines = deltaLinesOf(result);
    return {
      kind: 'consent',
      sha: normalizeFullSha(result.sha) ?? nonEmpty(result.sha),
      deltaLines,
      canAccept: deltaLines.length > 0 && !alreadyAccepted && samePluginSha(confirmedSha, result.sha),
    };
  }
  if (result?.ok === true) {
    const activation = result.activation && typeof result.activation === 'object' ? result.activation : null;
    return {
      kind: 'applied',
      unchanged: result.unchanged === true,
      sha: normalizeFullSha(result.sha),
      restartRequired: result.restart_required === true,
      warnings: stringList(result.warnings),
      missingDependencies: stringList(activation?.missing_dependencies),
      missingIn: stringList(activation?.missing_in),
    };
  }
  return { kind: 'failed', error: nonEmpty(result?.error) };
}

// ---------------------------------------------------------------- settings (non-secret only, changed only)
export type EditableSettingType = 'string' | 'number' | 'boolean' | 'enum' | 'json';
export type SettingsDraft = Record<string, string | boolean>;

const EDITABLE_TYPES: readonly EditableSettingType[] = ['string', 'number', 'boolean', 'enum', 'json'];

export function isEditableSettingField(field: PluginSettingField): field is PluginSettingField & { type: EditableSettingType } {
  return EDITABLE_TYPES.includes(field.type as EditableSettingType);
}

/** Secret fields are never rendered, read for display, or written by this app. */
export function editableSettingFields(schema: readonly PluginSettingField[] | null | undefined): (PluginSettingField & { type: EditableSettingType })[] {
  return (schema ?? []).filter(isEditableSettingField);
}

export function secretSettingCount(schema: readonly PluginSettingField[] | null | undefined): number {
  return (schema ?? []).filter((field) => field.type === 'secret').length;
}

function originalValue(field: PluginSettingField): unknown {
  return field.value !== undefined ? field.value : field.default;
}

function initialDraftForField(field: PluginSettingField & { type: EditableSettingType }): string | boolean {
  const value = originalValue(field);
  switch (field.type) {
    case 'boolean': return value === true;
    case 'number': return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
    case 'string':
    case 'enum': return typeof value === 'string' ? value : value == null ? '' : String(value);
    case 'json': {
      if (value === undefined || value === null) return '';
      try { return JSON.stringify(value, null, 2); } catch { return ''; }
    }
  }
}

export function initialSettingsDraft(schema: readonly PluginSettingField[] | null | undefined): SettingsDraft {
  const draft: SettingsDraft = {};
  for (const field of editableSettingFields(schema)) draft[field.key] = initialDraftForField(field);
  return draft;
}

function deepEqualJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => deepEqualJson(item, b[i]));
  }
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>;
  const keys = Object.keys(ao);
  if (keys.length !== Object.keys(bo).length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(bo, key) && deepEqualJson(ao[key], bo[key]));
}

function originalComparable(field: PluginSettingField & { type: EditableSettingType }): unknown {
  const value = originalValue(field);
  switch (field.type) {
    case 'boolean': return value === true;
    case 'number': return typeof value === 'number' && Number.isFinite(value) ? value : null;
    case 'string':
    case 'enum': return typeof value === 'string' ? value : value == null ? '' : String(value);
    case 'json': return value !== null && typeof value === 'object' ? value : null;
  }
}

type Coerced = { ok: true; value: unknown } | { ok: false; error: string };

function coerceSettingField(field: PluginSettingField & { type: EditableSettingType }, raw: string | boolean): Coerced {
  switch (field.type) {
    case 'boolean':
      return typeof raw === 'boolean' ? { ok: true, value: raw } : { ok: false, error: '真偽値を選んでください。' };
    case 'string':
      return typeof raw === 'string' ? { ok: true, value: raw } : { ok: false, error: '文字列を入力してください。' };
    case 'enum': {
      const choices = field.choices ?? [];
      if (typeof raw !== 'string' || !choices.includes(raw)) return { ok: false, error: '選択肢から選んでください。' };
      return { ok: true, value: raw };
    }
    case 'number': {
      if (typeof raw !== 'string') return { ok: false, error: '数値を入力してください。' };
      const trimmed = raw.trim();
      if (!trimmed) return { ok: false, error: '数値を入力してください。' };
      const value = Number(trimmed);
      if (!Number.isFinite(value)) return { ok: false, error: '数値を入力してください。' };
      return { ok: true, value };
    }
    case 'json': {
      if (typeof raw !== 'string') return { ok: false, error: 'JSON を入力してください。' };
      const trimmed = raw.trim();
      if (!trimmed) return { ok: false, error: 'JSON を入力してください。' };
      let parsed: unknown;
      try { parsed = JSON.parse(trimmed); } catch { return { ok: false, error: 'JSON として解釈できません。' }; }
      if (parsed === null || typeof parsed !== 'object') {
        return { ok: false, error: 'JSON オブジェクトまたは配列を入力してください。' };
      }
      return { ok: true, value: parsed };
    }
  }
}

function sameSettingValue(kind: EditableSettingType, a: unknown, b: unknown): boolean {
  if (kind === 'json') return deepEqualJson(a, b);
  return a === b;
}

export interface SettingsValidation {
  /** Coerced wire values for changed fields only. */
  values: Record<string, unknown>;
  changedKeys: string[];
  errors: Record<string, string>;
  ok: boolean;
  changed: boolean;
}

/**
 * Coerces the draft to wire types and sends only fields whose value actually changed (number formatting and
 * JSON whitespace are normalized away). Secret keys are skipped entirely; nothing is written on any error.
 */
export function validateSettingsDraft(
  schema: readonly PluginSettingField[] | null | undefined, draft: SettingsDraft,
): SettingsValidation {
  const values: Record<string, unknown> = {};
  const changedKeys: string[] = [];
  const errors: Record<string, string> = {};
  for (const field of editableSettingFields(schema)) {
    if (!Object.hasOwn(draft, field.key)) continue;
    const raw = draft[field.key];
    const initial = initialDraftForField(field);
    if (raw === undefined || raw === initial) continue;
    const coerced = coerceSettingField(field, raw);
    if (!coerced.ok) { errors[field.key] = coerced.error; continue; }
    if (field.required) {
      if ((field.type === 'string' || field.type === 'enum') && typeof coerced.value === 'string' && !coerced.value.trim()) {
        errors[field.key] = '必須項目です。';
        continue;
      }
    }
    if (sameSettingValue(field.type, coerced.value, originalComparable(field))) continue;
    values[field.key] = coerced.value;
    changedKeys.push(field.key);
  }
  const ok = Object.keys(errors).length === 0;
  return { values, changedKeys, errors, ok, changed: changedKeys.length > 0 };
}

// ---------------------------------------------------------------- raw list patches (keyed by canonical key)
export function replaceRawPlugin(
  result: PluginsManageResult, key: string, plugin: AgentPluginRow,
): PluginsManageResult {
  const rows = Array.isArray(result.plugins) ? result.plugins : [];
  return { ...result, plugins: rows.map((row) => (rawPluginKey(row) === key ? plugin : row)) };
}

export function patchRawPluginEnabled(
  result: PluginsManageResult, key: string, enabled: boolean,
): PluginsManageResult {
  const rows = Array.isArray(result.plugins) ? result.plugins : [];
  return {
    ...result,
    plugins: rows.map((row) => (rawPluginKey(row) === key ? { ...row, status: enabled ? 'enabled' : 'disabled' } : row)),
  };
}

export function removeRawPlugin(result: PluginsManageResult, key: string): PluginsManageResult {
  const rows = Array.isArray(result.plugins) ? result.plugins : [];
  const removed = rows.find((row) => rawPluginKey(row) === key);
  if (!removed) return result;
  const plugins = rows.filter((row) => rawPluginKey(row) !== key);
  const userCount = plugins.filter((row) => row.source !== 'bundled').length;
  return {
    ...result,
    plugins,
    ...(result.user_count != null ? { user_count: userCount } : {}),
    ...(result.bundled_count != null ? { bundled_count: plugins.length - userCount } : {}),
  };
}

// ---------------------------------------------------------------- restart guidance (separate from switch state)
export type PluginRestartMap = Record<string, string>;

export interface PluginRestartChange {
  key: string;
  name: string;
  restartRequired: boolean;
  /** Toggle answers clear a prior pending key when the server says no restart is needed; install/update keep it. */
  clearWhenNotRequired?: boolean;
  removed?: boolean;
}

export function updatePluginRestart(current: PluginRestartMap, change: PluginRestartChange): PluginRestartMap {
  const next = { ...current };
  if (change.removed || (!change.restartRequired && change.clearWhenNotRequired !== false)) {
    delete next[change.key];
    return next;
  }
  if (change.restartRequired) next[change.key] = change.name;
  return next;
}

export interface PluginRestartNotice {
  keys: string[];
  names: string[];
  text: string;
  actionLabel: string;
  target: 'ServerSystem';
}

export function restartNoticeFor(map: PluginRestartMap): PluginRestartNotice | null {
  const keys = Object.keys(map);
  if (!keys.length) return null;
  const names = [...new Set(keys.map((key) => map[key]).filter(Boolean))];
  return {
    keys,
    names,
    text: `再起動が必要なプラグインがあります: ${names.join('、') || keys.join('、')}。変更を反映するには再起動してください。`,
    actionLabel: 'システム管理',
    target: 'ServerSystem',
  };
}

// ---------------------------------------------------------------- check summary
export interface PluginCheckSummary {
  available: number;
  unknown: number;
  text: string;
}

export function checkSummary(
  rows: readonly Pick<PluginRowView, 'updateAvailable'>[], results: readonly PluginCheckRow[] | null | undefined,
): PluginCheckSummary {
  const listed = Array.isArray(results) ? results : [];
  const available = rows.length
    ? rows.filter((row) => row.updateAvailable).length
    : listed.filter((row) => row.update_available === true).length;
  const unknown = listed.filter((row) => row.update_available == null).length;
  let text: string;
  if (available > 0) text = `更新を確認しました。更新あり ${available} 件。`;
  else if (unknown > 0) text = `更新を確認しました。確認できない項目が ${unknown} 件あります。`;
  else text = '更新を確認しました。更新は見つかりませんでした。';
  return { available, unknown, text };
}
