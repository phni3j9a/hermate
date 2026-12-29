// Demo backend config + logs state (#293): profile-scoped schema/values/issues, partial PUT config,
// raw YAML GET/PUT (js-yaml CORE_SCHEMA, cycle/unsafe-key rejection) and pseudo log filtering.
// Kept in-memory per DemoBackend instance; no files or network.
import * as yaml from 'js-yaml';
import type { ConfigField, ConfigIssue, ConfigSchema, ConfigValues, ConfigLogFile } from '../config/config-logs-api';

const httpError = (status: number, detail: string) => Object.assign(Error(`HTTP ${status}`), { status, detail });
const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};
const clone = <T>(value: T): T => {
  if (Array.isArray(value)) return value.map((item) => clone(item)) as T;
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) out[key] = clone(child);
    return out as T;
  }
  return value;
};

const DEMO_DEFAULT_CONFIG: ConfigValues = {
  model: 'Luna Mini',
  model_context_length: 0,
  agent: { reasoning_effort: 'medium' },
  approvals: { mode: 'smart' },
  bot_desktop: { auto_start: false },
  memory: {
    memory_enabled: true,
    user_profile_enabled: true,
    memory_char_limit: 2200,
    user_char_limit: 1375,
  },
  display: { language: 'ja', show_reasoning: true },
  logging: { level: 'INFO' },
};

const DEMO_CATEGORY_ORDER = [
  'general', 'agent', 'terminal', 'display', 'delegation', 'memory', 'compression',
  'security', 'browser', 'voice', 'tts', 'stt', 'logging', 'discord', 'auxiliary',
];
const DEMO_REASONING_OPTIONS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'];
const DEMO_APPROVAL_OPTIONS = ['manual', 'smart', 'off'];
const DEMO_LANGUAGE_OPTIONS = ['ja', 'en'];
const DEMO_LOGGING_OPTIONS = ['DEBUG', 'INFO', 'WARNING', 'ERROR'];
const DEMO_SECTIONS = ['agent', 'approvals', 'bot_desktop', 'memory', 'display', 'logging'];
const SKIP = Symbol('skip');

const knownString = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
const positiveInt = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value > 0 ? value : null;

function normalizeKnownValue(path: string, value: unknown): unknown {
  switch (path) {
    case 'model': return typeof value === 'string' && value.trim() ? value : SKIP;
    case 'model_context_length': return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : SKIP;
    case 'agent.reasoning_effort': {
      if (typeof value === 'string') return value.trim() ? value : SKIP;
      if (typeof value === 'boolean') return String(value);
      return SKIP;
    }
    case 'approvals.mode': {
      if (typeof value !== 'string') return SKIP;
      const mode = value.trim().toLowerCase();
      return DEMO_APPROVAL_OPTIONS.includes(mode) ? mode : SKIP;
    }
    case 'bot_desktop.auto_start':
    case 'memory.memory_enabled':
    case 'memory.user_profile_enabled':
    case 'display.show_reasoning': return typeof value === 'boolean' ? value : SKIP;
    case 'memory.memory_char_limit':
    case 'memory.user_char_limit': return positiveInt(value) ?? SKIP;
    case 'display.language': return typeof value === 'string' && DEMO_LANGUAGE_OPTIONS.includes(value) ? value : SKIP;
    case 'logging.level': {
      if (typeof value !== 'string') return SKIP;
      const level = value.trim().toUpperCase();
      return DEMO_LOGGING_OPTIONS.includes(level) ? level : SKIP;
    }
    default: return undefined;
  }
}

const KNOWN_FIELDS = new Set([
  'model', 'model_context_length', 'agent.reasoning_effort', 'approvals.mode', 'bot_desktop.auto_start',
  'memory.memory_enabled', 'memory.user_profile_enabled', 'memory.memory_char_limit', 'memory.user_char_limit',
  'display.language', 'display.show_reasoning', 'logging.level',
]);
const isKnownField = (path: string) => KNOWN_FIELDS.has(path);

function mergeValues(base: ConfigValues, override: ConfigValues): ConfigValues {
  const out = clone(base);
  for (const [key, value] of Object.entries(override)) {
    if (key.startsWith('_')) continue;
    if (value === null && isPlainRecord(out[key])) continue;
    if (isPlainRecord(value) && isPlainRecord(out[key])) out[key] = mergeValues(out[key] as ConfigValues, value);
    else if (isPlainRecord(value)) out[key] = mergeValues({}, value);
    else out[key] = clone(value);
  }
  return out;
}

/** Clone parsed YAML into plain JSON-ish data; rejects cycles, unsupported values and unsafe keys. */
function normalizeYamlValue(value: unknown, seen: Set<object>, depth: number): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw Error('YAML numbers must be finite');
    return value;
  }
  if (depth > 64) throw Error('YAML is nested too deeply');
  if (Array.isArray(value)) {
    if (seen.has(value)) throw Error('YAML must not contain recursive aliases');
    seen.add(value);
    const out = value.map((item) => normalizeYamlValue(item, seen, depth + 1));
    seen.delete(value);
    return out;
  }
  if (typeof value === 'object') {
    if (seen.has(value)) throw Error('YAML must not contain recursive aliases');
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw Error('YAML contains unsupported values');
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw Error('YAML contains an unsafe key');
      if (!key.trim()) throw Error('YAML contains an empty key');
      out[key] = normalizeYamlValue(child, seen, depth + 1);
    }
    seen.delete(value);
    return out;
  }
  throw Error('YAML contains unsupported values');
}

function normalizeYamlMapping(value: unknown): ConfigValues {
  if (!isPlainRecord(value)) throw Error('YAML must be a mapping');
  const out = normalizeYamlValue(value, new Set(), 0);
  if (!isPlainRecord(out)) throw Error('YAML must be a mapping');
  return out;
}

function sanitizeIncoming(value: unknown): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw httpError(400, 'config contains a non-finite number');
    return value;
  }
  if (Array.isArray(value)) return value.map(sanitizeIncoming);
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw httpError(400, 'config contains an unsafe key');
      if (!key.trim()) throw httpError(400, 'config contains an empty key');
      out[key] = sanitizeIncoming(child);
    }
    return out;
  }
  throw httpError(400, 'config contains an unsupported value');
}

function applyObjectPatch(target: ConfigValues, source: ConfigValues, prefix: string[]): void {
  for (const [key, raw] of Object.entries(source)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw httpError(400, 'config contains an unsafe key');
    if (!key.trim()) throw httpError(400, 'config contains an empty key');
    if (!prefix.length && key.startsWith('_')) continue;
    const path = [...prefix, key];
    const dot = path.join('.');
    if (isKnownField(dot)) {
      const normalized = normalizeKnownValue(dot, raw);
      if (normalized !== SKIP) target[key] = normalized;
      continue;
    }
    if (isPlainRecord(raw)) {
      const existing = target[key];
      if (!isPlainRecord(existing)) target[key] = {};
      applyObjectPatch(target[key] as ConfigValues, raw, path);
      continue;
    }
    if (raw === null && isPlainRecord(target[key])) continue;
    target[key] = sanitizeIncoming(raw);
  }
}

// ---------------------------------------------------------------- pseudo logs
const LOG_LEVEL_ORDER: Record<string, number> = { DEBUG: 0, INFO: 1, WARNING: 2, ERROR: 3, CRITICAL: 4 };
const LOG_LEVEL_RE = /\s(DEBUG|INFO|WARNING|ERROR|CRITICAL)\s/;
const LOG_TIMESTAMP_RE = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/;
const LOG_LEVEL_CYCLE = ['DEBUG', 'INFO', 'INFO', 'WARNING', 'INFO', 'ERROR', 'INFO'];

function demoLogFixture(profile: string, file: ConfigLogFile): string[] {
  const lines: string[] = [];
  for (let index = 0; index < 500; index += 1) {
    const level = LOG_LEVEL_CYCLE[index % LOG_LEVEL_CYCLE.length];
    const logger = file === 'gateway'
      ? (index % 5 === 0 ? 'gateway.run' : 'gateway.session')
      : (index % 3 === 0 ? 'agent.run' : 'agent.tools');
    const minute = String(Math.floor(index / 60) % 60).padStart(2, '0');
    const second = String(index % 60).padStart(2, '0');
    const marker = index % 37 === 0 ? 'LunaBeam sync' : 'heartbeat';
    lines.push(`2026-01-01 00:${minute}:${second} ${level} ${logger}: ${file} profile=${profile} ${marker} event=${index}\n`);
  }
  lines.push(
    `2026-01-01 01:00:00 INFO agent.run: ${file} profile=${profile} 月面図書館の索引を更新\n`,
    `2026-01-01 01:00:01 DEBUG agent.tools: 月面図書館 detail ${file} profile=${profile}\n`,
    `2026-01-01 01:00:02 WARNING tools.terminal: ${file} profile=${profile} 月面図書館の読み込みが遅い\n`,
    `2026-01-01 01:00:03 INFO gateway.run: ${file} profile=${profile} Authorization: Bearer demo-bearer-token-12345 api_key=demo-api-key-abcdef123456\n`,
    `2026-01-01 01:00:04 ERROR agent.run: ${file} profile=${profile} LunaBeam traceback demo\n`,
    'Traceback (most recent call last):\n',
    '  File "demo/agent.py", line 1, in run\n',
    'ValueError: demo failure password=demo-error-secret-999\n',
    `2026-01-01 01:00:05 CRITICAL gateway.run: ${file} profile=${profile} demo critical\n`,
  );
  return lines;
}

function filterDemoLogs(all: readonly string[], lines: number, level: string, search: string | undefined): string[] {
  if (lines <= 0) return [];
  const minLevel = level && level.toUpperCase() !== 'ALL' ? level.toUpperCase() : null;
  const minOrder = minLevel ? LOG_LEVEL_ORDER[minLevel] : undefined;
  const needle = search ? search.toLowerCase() : null;
  if (minOrder === undefined && !needle) return all.slice(-lines);
  let carry: boolean | null = null;
  const kept: string[] = [];
  for (const line of all) {
    if (minOrder !== undefined) {
      if (LOG_TIMESTAMP_RE.test(line)) {
        const match = LOG_LEVEL_RE.exec(line);
        carry = !match || (LOG_LEVEL_ORDER[match[1]] ?? 0) >= minOrder;
      } else if (carry === null) {
        carry = false;
      }
      if (!carry) continue;
    }
    if (needle && !line.toLowerCase().includes(needle)) continue;
    kept.push(line);
  }
  return kept.slice(-lines);
}

// ---------------------------------------------------------------- demo config state
export class DemoConfigLogs {
  private states = new Map<string, { explicit: ConfigValues }>();
  private readonly modelOptions: (profile: string) => string[];

  constructor(profiles: readonly { name: string; model: string }[], modelOptions?: (profile: string) => string[]) {
    this.modelOptions = modelOptions ?? (() => ['Luna Mini', 'Luna Plus']);
    for (const profile of profiles) this.ensure(profile.name, profile.model);
  }

  ensure(profile: string, initialModel = 'Luna Mini'): void {
    if (this.states.has(profile)) return;
    const base: ConfigValues = {
      model: knownString(initialModel) ?? 'Luna Mini',
      agent: { reasoning_effort: 'medium' },
    };
    if (profile === 'research-bot') base.display = { language: 'ja', show_reasoning: true };
    if (profile === 'daily-helper') base.approvals = { mode: 'smart' };
    this.states.set(profile, { explicit: base });
  }

  private state(profile: string) {
    const state = this.states.get(profile);
    if (!state) throw httpError(404, `Profile '${profile}' not found`);
    return state;
  }

  private static withoutInternal(config: ConfigValues): ConfigValues {
    const out: ConfigValues = {};
    for (const [key, value] of Object.entries(config)) if (!key.startsWith('_')) out[key] = clone(value);
    return out;
  }

  effective(profile: string): ConfigValues {
    return DemoConfigLogs.withoutInternal(mergeValues(DEMO_DEFAULT_CONFIG, this.state(profile).explicit));
  }

  explicit(profile: string): ConfigValues {
    return DemoConfigLogs.withoutInternal(this.state(profile).explicit);
  }

  schema(profile: string): ConfigSchema {
    const modelOptions = this.modelOptions(profile);
    const fields: Record<string, ConfigField> = {
      model: { type: 'select', description: '使用するモデル', category: 'general', options: modelOptions },
      model_context_length: { type: 'number', description: 'モデルのコンテキスト長（0 は自動）', category: 'general', searchable: true, clearable: true },
      'agent.reasoning_effort': { type: 'select', description: '思考の深さ', category: 'agent', options: [...DEMO_REASONING_OPTIONS] },
      'approvals.mode': { type: 'select', description: '危険なコマンドの承認モード', category: 'agent', options: [...DEMO_APPROVAL_OPTIONS] },
      'bot_desktop.auto_start': { type: 'boolean', description: 'デスクトップアプリを自動起動する', category: 'agent' },
      'memory.memory_enabled': { type: 'boolean', description: 'MEMORY.md を有効にする', category: 'memory' },
      'memory.user_profile_enabled': { type: 'boolean', description: 'USER.md を有効にする', category: 'memory' },
      'memory.memory_char_limit': { type: 'number', description: 'MEMORY.md の文字数上限', category: 'memory' },
      'memory.user_char_limit': { type: 'number', description: 'USER.md の文字数上限', category: 'memory' },
      'display.language': { type: 'select', description: '表示言語', category: 'display', options: [...DEMO_LANGUAGE_OPTIONS] },
      'display.show_reasoning': { type: 'boolean', description: '思考の要約を表示する', category: 'display' },
      'logging.level': { type: 'select', description: 'agent.log のログレベル', category: 'logging', options: [...DEMO_LOGGING_OPTIONS] },
    };
    return { fields, category_order: [...DEMO_CATEGORY_ORDER] };
  }

  issues(profile: string): ConfigIssue[] {
    const issues: ConfigIssue[] = [];
    const explicit = this.state(profile).explicit;
    const config = this.effective(profile);
    for (const section of DEMO_SECTIONS) {
      if (Object.prototype.hasOwnProperty.call(explicit, section)
        && explicit[section] !== null && !isPlainRecord(explicit[section])) {
        issues.push({
          severity: 'warning',
          message: `'${section}' must be a mapping; the value is ignored.`,
          hint: `config.yaml の ${section} セクションをマッピングに直してください。`,
        });
      }
    }
    if (typeof config.model !== 'string' || !config.model.trim()) {
      issues.push({
        severity: 'warning',
        message: 'model is not configured',
        hint: 'config.yaml の model を設定するか、hermes model を実行してください。',
      });
    }
    const agent = isPlainRecord(config.agent) ? config.agent : null;
    if (agent && agent.reasoning_effort !== undefined
      && typeof agent.reasoning_effort !== 'string' && typeof agent.reasoning_effort !== 'boolean') {
      issues.push({ severity: 'warning', message: 'agent.reasoning_effort must be a string', hint: 'agent.reasoning_effort を見直してください。' });
    }
    const approvals = isPlainRecord(config.approvals) ? config.approvals : null;
    if (approvals && approvals.mode !== undefined
      && (typeof approvals.mode !== 'string' || !DEMO_APPROVAL_OPTIONS.includes(approvals.mode))) {
      issues.push({ severity: 'warning', message: 'approvals.mode must be one of manual, smart, off', hint: 'approvals.mode を manual / smart / off のいずれかにしてください。' });
    }
    const memory = isPlainRecord(config.memory) ? config.memory : null;
    if (memory && memory.memory_char_limit !== undefined && positiveInt(memory.memory_char_limit) === null) {
      issues.push({ severity: 'warning', message: 'memory.memory_char_limit must be a positive integer', hint: 'memory.memory_char_limit を正の整数にしてください。' });
    }
    if (memory && memory.user_char_limit !== undefined && positiveInt(memory.user_char_limit) === null) {
      issues.push({ severity: 'warning', message: 'memory.user_char_limit must be a positive integer', hint: 'memory.user_char_limit を正の整数にしてください。' });
    }
    const logging = isPlainRecord(config.logging) ? config.logging : null;
    if (logging && logging.level !== undefined
      && (typeof logging.level !== 'string' || !DEMO_LOGGING_OPTIONS.includes(logging.level))) {
      issues.push({ severity: 'warning', message: 'logging.level must be one of DEBUG, INFO, WARNING, ERROR', hint: 'logging.level を見直してください。' });
    }
    const display = isPlainRecord(config.display) ? config.display : null;
    if (display && display.language !== undefined
      && (typeof display.language !== 'string' || !DEMO_LANGUAGE_OPTIONS.includes(display.language))) {
      issues.push({ severity: 'warning', message: 'display.language must be ja or en', hint: 'display.language を ja / en のいずれかにしてください。' });
    }
    if (display && display.show_reasoning !== undefined && typeof display.show_reasoning !== 'boolean') {
      issues.push({ severity: 'warning', message: 'display.show_reasoning must be a boolean', hint: 'display.show_reasoning を true / false にしてください。' });
    }
    if (config.model_context_length !== undefined
      && (typeof config.model_context_length !== 'number' || !Number.isInteger(config.model_context_length)
        || config.model_context_length < 0)) {
      issues.push({ severity: 'warning', message: 'model_context_length must be a non-negative integer', hint: 'model_context_length を 0 以上の整数にしてください。' });
    }
    return issues;
  }

  applyPatch(profile: string, incoming: ConfigValues): void {
    if (!isPlainRecord(incoming)) throw httpError(400, 'config must be a mapping');
    const state = this.state(profile);
    const next = clone(state.explicit);
    applyObjectPatch(next, incoming, []);
    state.explicit = next;
  }

  setPath(profile: string, path: string, value: unknown): void {
    const state = this.state(profile);
    const normalized = normalizeKnownValue(path, value);
    if (normalized === SKIP) return;
    const segments = path.split('.');
    let node = state.explicit;
    for (let index = 0; index < segments.length - 1; index += 1) {
      const segment = segments[index];
      if (!isPlainRecord(node[segment])) node[segment] = {};
      node = node[segment] as ConfigValues;
    }
    node[segments.at(-1)!] = normalized;
  }

  memoryLimit(profile: string, source: 'memory' | 'profile'): number {
    const effective = this.effective(profile);
    const memory = isPlainRecord(effective.memory) ? effective.memory : null;
    const key = source === 'memory' ? 'memory_char_limit' : 'user_char_limit';
    return positiveInt(memory?.[key]) ?? (source === 'memory' ? 2200 : 1375);
  }

  raw(profile: string): { yaml: string; path: string } {
    const state = this.state(profile);
    return {
      yaml: yaml.dump(state.explicit, { schema: yaml.CORE_SCHEMA, sortKeys: false, lineWidth: -1, noRefs: true }),
      path: `demo/profiles/${profile}/config.yaml`,
    };
  }

  replaceRaw(profile: string, yamlText: string): void {
    const state = this.state(profile);
    let parsed: unknown;
    try {
      parsed = yaml.load(yamlText, { schema: yaml.CORE_SCHEMA });
    } catch (error) {
      throw httpError(400, `Invalid YAML: ${error instanceof Error ? error.message : String(error)}`);
    }
    let clean: ConfigValues;
    try {
      clean = normalizeYamlMapping(parsed);
    } catch (error) {
      throw httpError(400, error instanceof Error ? error.message : 'YAML must be a mapping');
    }
    state.explicit = clean;
  }

  logs(profile: string, file: ConfigLogFile, lines: number, level: string, search: string | undefined): string[] {
    this.state(profile);
    return filterDemoLogs(demoLogFixture(profile, file), lines, level, search);
  }
}
