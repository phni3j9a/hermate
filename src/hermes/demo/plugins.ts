import { JsonRpcGatewayError } from '../vendor/json-rpc-channel';
import type {
  AgentPluginRow, PluginCapabilityDisclosure, PluginCatalogLookupResult, PluginCheckRow,
  PluginSettingField, PluginsManageResult, PluginUpdateAllRow, PluginUpdateAllSkip,
} from '../vendor/gateway-contract.generated';

type DemoPluginFieldType = 'string' | 'number' | 'boolean' | 'enum' | 'secret' | 'json';
interface DemoPluginField {
  key: string; type: DemoPluginFieldType; label: string; description: string;
  required?: boolean; default?: unknown; choices?: string[]; env?: string; hasValue?: boolean;
}
interface DemoPluginSeed {
  key: string; name: string; version: string; description: string;
  source: 'bundled' | 'user' | 'git'; enabled: boolean; needsRestart?: boolean;
  portable?: boolean; hasDesktopHalf?: boolean;
  catalogName?: string; catalogTier?: string; catalogDefault?: boolean;
  installedSource?: string; installedSha?: string; catalogSha?: string; catalogVersion?: string;
  updateAvailable?: boolean; updateTarget?: string; pinnedSha?: string;
  settings?: Record<string, unknown>; schema?: DemoPluginField[];
  installedCaps?: string[]; updateWidens?: boolean; updateScan?: boolean; updateRestart?: boolean;
  nextVersion?: string;
}
interface DemoPluginRecord extends DemoPluginSeed {
  schema: DemoPluginField[];
  settings: Record<string, unknown>;
}
interface DemoPluginState { autoApply: boolean; plugins: DemoPluginRecord[] }
interface DemoCatalogEntry {
  name: string; repo: string; sha: string; subdir: string; tier: string; version: string;
  description: string; capabilities: string[]; schema: DemoPluginField[];
}

const demoRpcError = (code: number, message: string, data?: unknown) =>
  new JsonRpcGatewayError(message, { code, ...(data !== undefined ? { data } : {}) });
const cloneJson = <T,>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)) as T);

// Demo-only values, not integrity checks. Real consent always uses the gateway's hash.
const DEMO_CAPABILITY_TEXT: Record<string, string> = {
  'tools.override': '組み込みツールを置き換えます。',
  'conversation.cards': '会話に表示専用のカードを挿入します。',
  'skills.catalog': 'スキルカタログを表示し、外部サービスへ接続します。',
  'gateway.platform_actions': '接続済みチャットプラットフォームで操作します。',
};

function demoCapabilityDisclosure(ids: readonly string[]): PluginCapabilityDisclosure {
  const declared = [...new Set(ids)];
  return {
    declared,
    hash: (declared.includes('skills.catalog') ? '1' : declared.includes('conversation.cards') ? '2' : '3').repeat(64),
    descriptions: Object.fromEntries(declared.map((id) => [id, DEMO_CAPABILITY_TEXT[id] ?? id])),
  };
}

function demoMoonNotesSchema(): DemoPluginField[] {
  return [
    { key: 'api_url', type: 'string', label: 'API URL', description: 'ノートサービスの接続先です。', default: 'https://lunar.example.invalid/api' },
    { key: 'retries', type: 'number', label: '再試行回数', description: '通信に失敗したときの再試行回数です。', default: 3 },
    { key: 'verbose', type: 'boolean', label: '詳細ログ', description: 'デバッグ用のログを出力します。', default: false },
    { key: 'mode', type: 'enum', label: '同期モード', description: 'ノートの同期方法を選びます。', choices: ['fast', 'careful'], default: 'fast' },
    { key: 'tags', type: 'json', label: 'タグ', description: 'ノートに付けるタグの配列（JSON）です。', default: ['moon', 'note'] },
    { key: 'api_key', type: 'secret', label: 'API キー', description: 'ノートサービスの認証キーです。', env: 'MOON_NOTES_API_KEY', hasValue: true },
  ];
}

function demoStarAtlasSchema(): DemoPluginField[] {
  return [
    { key: 'show_constellations', type: 'boolean', label: '星座を表示', description: '図鑑に星座の線を表示します。', default: true },
    { key: 'sort_order', type: 'enum', label: '並び順', description: '星の並び順を選びます。', choices: ['name', 'brightness'], default: 'name' },
    { key: 'catalog_key', type: 'secret', label: 'カタログキー', description: '図鑑サービスの認証キーです。', env: 'STAR_ATLAS_KEY', hasValue: false },
  ];
}

function demoStarlightSchema(): DemoPluginField[] {
  return [
    { key: 'show_badge', type: 'boolean', label: 'バッジを表示', description: '記憶の整理中にバッジを表示します。', default: true },
    { key: 'badge_label', type: 'string', label: 'バッジの文字', description: '表示する短い文字です。', default: '観測中' },
  ];
}

function demoCatalog(): DemoCatalogEntry[] {
  return [
    {
      name: 'moon-notes', repo: 'https://example.invalid/moon-notes', sha: 'b'.repeat(40), subdir: '', tier: 'community',
      version: '1.1.0', description: '観測メモを月面図書館のノートにまとめる架空のプラグインです。',
      capabilities: ['tools.override', 'conversation.cards'], schema: demoMoonNotesSchema(),
    },
    {
      name: 'star-atlas', repo: 'https://example.invalid/star-atlas', sha: 'e'.repeat(40), subdir: '', tier: 'official',
      version: '1.0.0', description: '見つけた星を図鑑に書き留める架空のプラグインです。',
      capabilities: ['skills.catalog'], schema: demoStarAtlasSchema(),
    },
  ];
}

function demoInitialSettings(schema: DemoPluginField[], overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const spec of schema) {
    if (spec.type === 'secret') continue;
    if (spec.default !== undefined) out[spec.key] = cloneJson(spec.default);
  }
  for (const [key, value] of Object.entries(overrides)) out[key] = cloneJson(value);
  return out;
}

function demoSeedRecord(seed: DemoPluginSeed): DemoPluginRecord {
  const schema = cloneJson(seed.schema ?? []);
  return { ...seed, schema, settings: demoInitialSettings(schema, seed.settings ?? {}), ...(seed.installedCaps ? { installedCaps: [...seed.installedCaps] } : {}) };
}

function demoBundledSeeds(enabled: Record<string, boolean> = {}): DemoPluginSeed[] {
  return [
    {
      key: 'image_gen/moon-art', name: 'moon-art', version: '1.2.0', source: 'bundled',
      description: '月の光から画像を生成する架空のプラグインです。',
      enabled: enabled['image_gen/moon-art'] ?? true, needsRestart: false,
    },
    {
      key: 'video_gen/moon-art', name: 'moon-art', version: '0.9.0', source: 'bundled',
      description: '月面映像の生成を支援する架空のプラグインです。',
      enabled: enabled['video_gen/moon-art'] ?? false, needsRestart: false,
    },
    {
      key: 'memory/starlight', name: 'starlight-memory', version: '2.0.0', source: 'bundled',
      description: '観測メモを星空の記憶として整理する架空のプラグインです。',
      enabled: enabled['memory/starlight'] ?? true, needsRestart: false, schema: demoStarlightSchema(),
    },
  ];
}

function demoPluginSeeds(profile: string): DemoPluginSeed[] {
  if (profile === 'research-bot') {
    return [
      ...demoBundledSeeds({ 'video_gen/moon-art': true, 'memory/starlight': false }),
      {
        key: 'star-atlas', name: 'star-atlas', version: '1.0.0', source: 'user', enabled: true, needsRestart: true,
        description: '見つけた星を図鑑に書き留める架空のプラグインです。',
        catalogName: 'star-atlas', catalogTier: 'official', installedSource: 'https://example.invalid/star-atlas',
        installedSha: 'e'.repeat(40), catalogSha: 'e'.repeat(40), catalogVersion: '1.0.0',
        updateAvailable: false, updateRestart: false, installedCaps: ['skills.catalog'], schema: demoStarAtlasSchema(),
      },
      {
        key: 'field-journal', name: 'field-journal', version: '1.1.0', source: 'git', enabled: true, needsRestart: true,
        description: '観測記録を時系列のフィールドノートにまとめる架空のプラグインです。',
        installedSource: 'https://example.invalid/field-journal', installedSha: 'd'.repeat(40),
        updateAvailable: false, updateRestart: false,
      },
    ];
  }
  if (profile !== 'default') return demoBundledSeeds();
  return [
    ...demoBundledSeeds(),
    {
      key: 'moon-notes', name: 'moon-notes', version: '1.0.0', source: 'user', enabled: true, needsRestart: true,
      description: '観測メモを月面図書館のノートにまとめる架空のプラグインです。',
      catalogName: 'moon-notes', catalogTier: 'community', installedSource: 'https://example.invalid/moon-notes',
      installedSha: 'a'.repeat(40), catalogSha: 'b'.repeat(40), catalogVersion: '1.1.0',
      updateAvailable: true, updateTarget: 'b'.repeat(40), updateWidens: true, updateRestart: true,
      installedCaps: ['tools.override'], schema: demoMoonNotesSchema(),
      settings: { retries: 2, mode: 'careful' },
    },
    {
      key: 'field-journal', name: 'field-journal', version: '1.0.0', source: 'git', enabled: false, needsRestart: true,
      description: '観測記録を時系列のフィールドノートにまとめる架空のプラグインです。',
      installedSource: 'https://example.invalid/field-journal', installedSha: 'c'.repeat(40),
      updateAvailable: true, updateTarget: 'd'.repeat(40), updateRestart: false, nextVersion: '1.1.0',
    },
    {
      key: 'orbit-notes', name: 'orbit-notes', version: '1.0.0', source: 'user', enabled: true, needsRestart: true,
      description: '周回メモを衛星軌道ごとに整理する架空のプラグインです。',
      installedSource: 'https://example.invalid/orbit-notes', installedSha: '5'.repeat(40),
      updateAvailable: true, updateTarget: 'f'.repeat(40), updateScan: true, updateRestart: true,
    },
    {
      key: 'lunar-pin', name: 'lunar-pin', version: '1.0.0', source: 'git', enabled: true, needsRestart: true,
      description: '月面基地の固定版ツール（架空）です。',
      installedSource: 'https://example.invalid/lunar-pin', installedSha: '1'.repeat(40), pinnedSha: '1'.repeat(40),
      updateAvailable: true, updateTarget: '2'.repeat(40), updateRestart: true,
    },
  ];
}

function demoPluginRow(record: DemoPluginRecord, profile: string): AgentPluginRow {
  const fields: PluginSettingField[] = (record.schema ?? []).map((spec) => {
    if (spec.type === 'secret') {
      return {
        key: spec.key, type: 'secret', label: spec.label, description: spec.description, required: spec.required === true,
        env: spec.env ?? `DEMO_${spec.key.toUpperCase()}`, has_value: spec.hasValue === true,
      };
    }
    const value = record.settings[spec.key] !== undefined ? record.settings[spec.key] : cloneJson(spec.default);
    return {
      key: spec.key, type: spec.type, label: spec.label, description: spec.description, required: spec.required === true,
      ...(value !== undefined ? { value: cloneJson(value) } : {}),
      ...(spec.default !== undefined ? { default: cloneJson(spec.default) } : {}),
      ...(spec.choices ? { choices: [...spec.choices] } : {}),
    };
  });
  const row: AgentPluginRow = {
    name: record.name, key: record.key, version: record.version, description: record.description,
    source: record.source, status: record.enabled ? 'enabled' : 'disabled',
    portable: record.portable === true, install_dir: `demo/profiles/${profile}/plugins/${record.key}`,
    has_desktop_half: record.hasDesktopHalf === true, servers: [], settings_schema: fields, tools: [],
  };
  if (record.catalogName) {
    row.catalog_name = record.catalogName;
    row.catalog_tier = record.catalogTier ?? 'community';
    row.catalog_default = record.catalogDefault === true;
  }
  if (record.installedSource && record.installedSha) {
    row.installed_source = record.installedSource;
    row.installed_sha = record.installedSha;
  }
  if (record.catalogSha) row.catalog_sha = record.catalogSha;
  if (record.catalogVersion) row.catalog_version = record.catalogVersion;
  if (record.updateAvailable) {
    row.update_available = true;
    row.update_target = record.updateTarget ?? record.catalogSha ?? record.installedSha ?? record.version;
  }
  if (record.pinnedSha) row.pinned_sha = record.pinnedSha;
  return row;
}

function demoResolvePlugin(plugins: DemoPluginRecord[], target: string): DemoPluginRecord | null {
  const value = target.trim();
  if (!value) return null;
  const exact = plugins.find((plugin) => plugin.key === value);
  if (exact) return exact;
  const byName = plugins.filter((plugin) => plugin.name === value);
  return byName.length === 1 ? byName[0] : null;
}

function demoPluginNameFromIdentifier(identifier: string): string {
  const clean = identifier.replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\.git$/i, '');
  const last = clean.split(/[\\/]/).filter(Boolean).pop() ?? 'demo-plugin';
  const safe = last.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return safe || 'demo-plugin';
}

function demoInspectSource(identifier: string, catalogName: string | null): PluginsManageResult {
  if (catalogName) {
    const entry = demoCatalog().find((candidate) => candidate.name === catalogName);
    if (!entry) {
      return { ok: false, agent: false, desktop: false, warnings: [], insecure: false,
        error: `カタログに「${catalogName}」は登録されていません。` };
    }
    const disclosure = demoCapabilityDisclosure(entry.capabilities);
    return {
      ok: true, agent: true, desktop: false, agent_name: entry.name, desktop_name: null, sha: entry.sha,
      warnings: [], insecure: false,
      ...(entry.capabilities.length ? { capabilities: disclosure } : {}),
    };
  }
  const raw = identifier.trim();
  if (!raw) return { ok: false, agent: false, desktop: false, warnings: [], insecure: false, error: '識別子を入力してください。' };
  if (/\s/.test(raw)) return { ok: false, agent: false, desktop: false, warnings: [], insecure: false, error: '識別子の形式が正しくありません。' };
  const byRepo = demoCatalog().find((entry) => entry.repo === raw);
  if (byRepo) {
    const disclosure = demoCapabilityDisclosure(byRepo.capabilities);
    return {
      ok: true, agent: true, desktop: false, agent_name: byRepo.name, desktop_name: null, sha: byRepo.sha,
      warnings: [], insecure: false,
      ...(byRepo.capabilities.length ? { capabilities: disclosure } : {}),
    };
  }
  const known: Record<string, { name: string; sha: string; capabilities?: string[] }> = {
    'https://example.invalid/field-journal': { name: 'field-journal', sha: 'd'.repeat(40) },
    'https://example.invalid/orbit-notes': { name: 'orbit-notes', sha: 'f'.repeat(40) },
    'https://example.invalid/lunar-pin': { name: 'lunar-pin', sha: '2'.repeat(40) },
    'https://example.invalid/toolbox': { name: 'toolbox', sha: '9'.repeat(40), capabilities: ['tools.override', 'gateway.platform_actions'] },
  };
  const found = known[raw];
  const insecure = /^(http:\/\/|file:\/\/)/i.test(raw);
  const name = found?.name ?? demoPluginNameFromIdentifier(raw);
  const sha = found?.sha ?? '8'.repeat(40);
  const capabilities = found?.capabilities ?? (/toolbox/i.test(raw) ? ['tools.override', 'gateway.platform_actions'] : []);
  const warnings = ['カスタム（未審査）の配布元です。'];
  if (insecure) warnings.push('安全でない接続方式（HTTP / file）です。HTTPS を推奨します。');
  return {
    ok: true, agent: true, desktop: false, agent_name: name, desktop_name: null, sha, warnings, insecure,
    ...(capabilities.length ? { capabilities: demoCapabilityDisclosure(capabilities) } : {}),
  };
}

function demoSettingValueValid(spec: DemoPluginField, value: unknown): boolean {
  switch (spec.type) {
    case 'string': return typeof value === 'string';
    case 'enum': return typeof value === 'string' && (spec.choices ?? []).includes(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'json': return value !== null && typeof value === 'object';
    case 'secret': return false;
  }
}

export class DemoPlugins {
  private pluginStates = new Map<string, DemoPluginState>();
  constructor(private readonly hasProfile: (profile: string) => boolean) {}

  private demoPluginState(profile: string): DemoPluginState {
    if (!this.hasProfile(profile)) throw demoRpcError(4064, `Profile '${profile}' not found.`);
    let state = this.pluginStates.get(profile);
    if (!state) {
      state = { autoApply: false, plugins: demoPluginSeeds(profile).map(demoSeedRecord) };
      this.pluginStates.set(profile, state);
    }
    return state;
  }

  manage(p: Record<string, unknown>): unknown {
    const profileName = typeof p.profile === 'string' && p.profile.trim() ? p.profile.trim() : 'default';
    const state = this.demoPluginState(profileName);
    const action = typeof p.action === 'string' && p.action ? p.action : 'list';
    const sorted = () => [...state.plugins].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    const rows = () => sorted().map((record) => demoPluginRow(record, profileName));
    switch (action) {
      case 'list': {
        const list = rows();
        const userCount = list.filter((row) => row.source !== 'bundled').length;
        return { plugins: list, user_count: userCount, bundled_count: list.length - userCount };
      }
      case 'toggle': {
        const ident = (typeof p.key === 'string' && p.key.trim()) || (typeof p.name === 'string' && p.name.trim()) || '';
        if (!ident) throw demoRpcError(4019, "plugins.toggle requires a 'key' or 'name'");
        const record = demoResolvePlugin(state.plugins, ident);
        if (!record) throw demoRpcError(5026, `Plugin '${ident}' is not installed or bundled.`);
        const enable = p.enable === true;
        const unchanged = record.enabled === enable;
        if (!unchanged) record.enabled = enable;
        const restartRequired = !unchanged && record.needsRestart !== false;
        const reloaded = !unchanged && !restartRequired;
        return {
          ok: true, unchanged, restart_required: restartRequired, gateway_reloaded: reloaded,
          activation: unchanged ? null : restartRequired
            ? { name: record.name, key: record.key, deferred: { tools: ['demo_tool'] }, missing_dependencies: ['demo-extra'], missing_in: ['gateway'] }
            : { name: record.name, key: record.key, activated_now: { hooks: ['demo_hook'] } },
          name: record.key, plugin: demoPluginRow(record, profileName),
        };
      }
      case 'inspect': {
        const ident = typeof p.identifier === 'string' ? p.identifier : typeof p.repo === 'string' ? p.repo : '';
        const catalogName = typeof p.catalog_name === 'string' ? p.catalog_name.trim() : '';
        if (!ident.trim() && !catalogName) throw demoRpcError(4019, "plugins.inspect requires 'identifier', 'repo', or 'catalog_name'");
        return demoInspectSource(ident, catalogName || null);
      }
      case 'install': {
        const ident = (typeof p.identifier === 'string' ? p.identifier : typeof p.repo === 'string' ? p.repo : '').trim();
        const catalogName = typeof p.catalog_name === 'string' ? p.catalog_name.trim() : '';
        if (!ident && !catalogName) throw demoRpcError(4019, "plugins.install requires 'identifier', 'repo', or 'catalog_name'");
        const entry = catalogName ? demoCatalog().find((candidate) => candidate.name === catalogName) : undefined;
        if (catalogName && !entry) throw demoRpcError(5026, `'${catalogName}' is not in the Hermes plugin catalog.`);
        const inspected = entry ? null : demoInspectSource(ident, null);
        if (inspected && !inspected.ok) throw demoRpcError(5026, inspected.error ?? 'inspect failed');
        const name = entry?.name ?? inspected?.agent_name ?? demoPluginNameFromIdentifier(ident);
        const expectedSha = (entry?.sha ?? String(inspected?.sha ?? '8'.repeat(40))).toLowerCase();
        const capabilities = entry?.capabilities ?? inspected?.capabilities?.declared ?? [];
        const schema = entry?.schema ?? [];
        const warnings = entry ? [] : [...(inspected?.warnings ?? [])];
        const requested = typeof p.inspected_sha === 'string' ? p.inspected_sha.trim().toLowerCase() : '';
        if (requested && requested !== expectedSha) {
          throw demoRpcError(5026, 'The source changed since you reviewed it.', { reason: 'source_moved' });
        }
        const consent = p.capability_consent;
        if (consent != null) {
          const c = consent as { sha?: unknown; hash?: unknown };
          const disclosure = demoCapabilityDisclosure(capabilities);
          if (typeof c.sha !== 'string' || typeof c.hash !== 'string' || c.sha.toLowerCase() !== expectedSha || c.hash !== disclosure.hash) {
            throw demoRpcError(5026, 'The source or capability review changed.', { reason: 'source_moved' });
          }
        }
        if (state.plugins.some((record) => record.name === name || record.key === name)) {
          throw demoRpcError(5026, `Plugin '${name}' already exists. Use force reinstall or run hermes plugins update.`, { reason: 'exists' });
        }
        const record = demoSeedRecord({
          key: name, name, version: entry?.version ?? '1.0.0',
          description: entry?.description ?? 'カスタムの架空プラグインです。',
          source: catalogName ? 'user' : 'git', enabled: p.enable !== false, needsRestart: true,
          ...(entry
            ? {
              catalogName: entry.name, catalogTier: entry.tier, installedSource: entry.repo,
              installedSha: expectedSha, catalogSha: expectedSha, catalogVersion: entry.version,
            }
            : { installedSource: ident, installedSha: expectedSha }),
          updateAvailable: false, updateRestart: false, schema, settings: {}, installedCaps: capabilities,
        });
        state.plugins.push(record);
        return {
          ok: true, plugin_name: name, enabled: record.enabled, warnings, python_dependencies: [], missing_env: [],
          after_install_path: null, gateway_reloaded: true, restart_required: false,
          activation: { name, key: name, activated_now: { hooks: ['demo_hook'] } },
        };
      }
      case 'update': {
        const name = typeof p.name === 'string' ? p.name.trim() : '';
        if (!name) throw demoRpcError(4019, "plugins.update requires a 'name'");
        const record = demoResolvePlugin(state.plugins, name);
        if (!record || (record.source !== 'user' && record.source !== 'git')) {
          throw demoRpcError(4021, `Plugin '${name}' was not found under demo/profiles/${profileName}/plugins/.`);
        }
        if (!record.catalogName && record.pinnedSha) {
          throw demoRpcError(4021, `Plugin '${name}' is pinned to ${record.pinnedSha}; reinstall with --ref <40-character commit SHA> to move it.`);
        }
        if (record.updateScan) {
          return {
            ok: false, name: record.key, scan_blocked: true, scan_verdict: 'caution',
            scan_findings: [{
              pattern_id: 'demo-network-egress', severity: 'medium', category: 'network', file: 'orbit_notes.py', line: 42,
              description: '外部への送信を含む処理が見つかりました（デモ）。',
            }],
          };
        }
        if (record.catalogName) {
          const entry = demoCatalog().find((candidate) => candidate.name === record.catalogName);
          if (!entry) throw demoRpcError(4021, `Plugin '${record.catalogName}' is no longer in the catalog.`);
          if (record.installedSha?.toLowerCase() === entry.sha.toLowerCase()) {
            return { ok: true, unchanged: true, name: record.key, warnings: [] };
          }
          const oldCaps = record.installedCaps ?? [];
          const addedCaps = entry.capabilities.filter((cap) => !oldCaps.includes(cap));
          if (record.updateWidens && addedCaps.length && p.accept_capabilities !== true) {
            return {
              ok: false, name: record.key, sha: entry.sha, consent_required: true,
              delta: { capabilities: addedCaps }, delta_lines: [`権限: ${addedCaps.join(', ')}`],
            };
          }
          record.installedSha = entry.sha;
          record.catalogSha = entry.sha;
          record.catalogVersion = entry.version;
          record.version = entry.version;
          record.updateAvailable = false;
          delete record.updateTarget;
          record.installedCaps = [...entry.capabilities];
        } else {
          if (!record.installedSource) throw demoRpcError(4021, `Plugin '${name}' is not a git checkout; cannot pull updates.`);
          const inspected = demoInspectSource(record.installedSource, null);
          if (!inspected.ok || !inspected.sha) throw demoRpcError(4021, inspected.error ?? 'Update source unavailable.');
          const targetSha = inspected.sha.toLowerCase();
          if (record.installedSha?.toLowerCase() === targetSha) {
            return { ok: true, unchanged: true, name: record.key, warnings: [] };
          }
          record.installedSha = targetSha;
          record.version = record.nextVersion ?? record.version;
          record.updateAvailable = false;
          delete record.updateTarget;
        }
        const restartRequired = record.updateRestart === true;
        return {
          ok: true, name: record.key, sha: record.installedSha, unchanged: false, warnings: [], python_dependencies: [],
          gateway_reloaded: !restartRequired, restart_required: restartRequired,
          activation: restartRequired
            ? { name: record.name, key: record.key, deferred: { tools: ['demo_tool'] }, missing_dependencies: ['demo-extra'], missing_in: ['gateway'] }
            : { name: record.name, key: record.key, activated_now: { hooks: ['demo_hook'] } },
        };
      }
      case 'remove': {
        const name = typeof p.name === 'string' ? p.name.trim() : '';
        if (!name) throw demoRpcError(4019, "plugins.remove requires a 'name'");
        const record = demoResolvePlugin(state.plugins, name);
        if (!record) throw demoRpcError(5026, `Plugin '${name}' was not found under demo/profiles/${profileName}/plugins/.`);
        if (record.source !== 'user' && record.source !== 'git') {
          throw demoRpcError(5026, 'Bundled plugins cannot be removed from the dashboard.');
        }
        state.plugins = state.plugins.filter((plugin) => plugin.key !== record.key);
        return { ok: true, name: record.key };
      }
      case 'settings': {
        const key = (typeof p.key === 'string' && p.key.trim()) || (typeof p.name === 'string' && p.name.trim()) || '';
        const values = p.values;
        if (!key || !values || typeof values !== 'object' || Array.isArray(values)) {
          throw demoRpcError(4019, "plugins.settings requires a 'key' and a 'values' mapping");
        }
        const record = demoResolvePlugin(state.plugins, key);
        if (!record) throw demoRpcError(4020, `plugin '${key}' not found`);
        const plan: [string, unknown][] = [];
        for (const [settingKey, value] of Object.entries(values as Record<string, unknown>)) {
          const spec = (record.schema ?? []).find((candidate) => candidate.key === settingKey);
          if (!spec) throw demoRpcError(4021, `${settingKey} is not declared in the plugin's config_schema`);
          if (spec.type === 'secret') throw demoRpcError(4021, `${settingKey} is a secret; it is stored in .env, not config.yaml`);
          if (!demoSettingValueValid(spec, value)) throw demoRpcError(4021, `${settingKey} should be ${spec.type}`);
          plan.push([settingKey, value]);
        }
        for (const [settingKey, value] of plan) record.settings[settingKey] = cloneJson(value);
        return { ok: true, name: record.key, written: plan.map(([settingKey]) => settingKey), plugin: demoPluginRow(record, profileName) };
      }
      case 'check': {
        const list = rows();
        const checkResults: PluginCheckRow[] = list.map((row) => ({
          name: row.name,
          class: row.catalog_name ? 'catalog' : row.source === 'bundled' ? 'bundled' : 'git',
          current: row.version,
          latest: row.update_available ? (row.catalog_version ?? row.update_target ?? row.version) : row.version,
          update_available: row.update_available === true,
          needs_fixing: null,
        }));
        return { check_results: checkResults, plugins: list };
      }
      case 'auto_update': {
        if (p.enable === undefined || p.enable === null) return { auto_apply: state.autoApply, check_hours: 6 };
        if (typeof p.enable !== 'boolean') throw demoRpcError(4019, "plugins.auto_update 'enable' must be a boolean");
        state.autoApply = p.enable;
        return { auto_apply: state.autoApply, check_hours: 6 };
      }
      case 'update_all': {
        const results: PluginUpdateAllRow[] = [];
        const skipped: PluginUpdateAllSkip[] = [];
        let current = 0;
        for (const record of sorted()) {
          if (record.source === 'bundled') { current++; continue; }
          if (!record.updateAvailable) { current++; continue; }
          if (record.pinnedSha) {
            skipped.push({ name: record.key, reason: '固定版のため個別確認が必要です（デモ）' });
            continue;
          }
          try {
            const response = this.manage({ action: 'update', name: record.key, profile: profileName }) as PluginsManageResult;
            results.push({ name: record.key, status: response.ok ? 'updated' : 'needs_review' });
          } catch (error) {
            results.push({ name: record.key, status: 'failed', detail: String(error) });
          }
        }
        return { results, skipped, current };
      }
      default:
        throw demoRpcError(4017, `unknown plugins action '${action}'`);
    }
  }

  lookup(p: Record<string, unknown>): PluginCatalogLookupResult {
    const profileName = typeof p.profile === 'string' && p.profile.trim() ? p.profile.trim() : 'default';
    if (!this.hasProfile(profileName)) throw demoRpcError(4064, `Profile '${profileName}' not found.`);
    const name = typeof p.name === 'string' ? p.name.trim() : '';
    if (!/^[a-z0-9_-]{1,64}$/.test(name)) return { status: 'invalid_name' };
    const entry = demoCatalog().find((candidate) => candidate.name === name);
    if (!entry) return { status: 'unknown' };
    return {
      status: 'found',
      entry: { name: entry.name, repo: entry.repo, sha: entry.sha, subdir: entry.subdir, tier: entry.tier },
    };
  }
}
