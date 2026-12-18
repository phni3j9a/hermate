// Plugins management over the profile-scoped `plugins.manage` RPC (`tui_gateway/methods_tools.py`):
// `list` returns AgentPluginRow entries; `toggle` writes the profile's config.yaml plugins lists.
// `plugins.manage` does not match the read-only RPC allowlist, so both calls use writeRpc (like
// connectors). Never falls back to the profile-less `plugins.list`. No REST plugin management API.
import type { HermesClient } from '../../hermes/transport/client';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import {
  PLUGINS_GENERIC_MESSAGE, PLUGINS_KEY_REQUIRED_MESSAGE, PLUGINS_MALFORMED_MESSAGE,
  PLUGINS_OFFLINE_MESSAGE, PLUGINS_SERVER_MESSAGE_MAX, PLUGINS_TEST_PROFILE_MESSAGE,
  PLUGINS_UNAVAILABLE_MESSAGE, PLUGINS_UNKNOWN_PROFILE_MESSAGE, PLUGINS_AUTH_MESSAGE, PLUGINS_FORBIDDEN_MESSAGE,
  pluginsErrorMessage, sanitizeServerMessage, serverTextOf,
} from './logic';
import type { PluginItem, PluginToggleResult } from './types';

export type PluginsClient = Pick<HermesClient, 'writeRpc'>;

/** The profile a plugin call targets: the given one, else the test profile where guarded, else `default`. */
export function pluginsProfile(profile?: string | null): string {
  const value = typeof profile === 'string' ? profile.trim() : '';
  return value || (TEST_PROFILE_ONLY ? TEST_PROFILE : 'default');
}

/** The server does not expose `plugins.manage` (or answered with an unusable shape). */
export class PluginsUnavailableError extends Error {
  constructor(message = PLUGINS_UNAVAILABLE_MESSAGE) {
    super(message);
    this.name = 'PluginsUnavailableError';
  }
}

/** The response did not have the expected plugin list/toggle shape; treated like unavailable. */
export class PluginsMalformedError extends PluginsUnavailableError {
  constructor(message = PLUGINS_MALFORMED_MESSAGE) {
    super(message);
    this.name = 'PluginsMalformedError';
  }
}

/** A rejected plugin operation with a user-facing Japanese message (5026/4064/offline/…). */
export class PluginsRequestError extends Error {
  readonly code?: number;
  /** Raw server text when one was surfaced (already sanitized in `message`). */
  readonly serverMessage?: string;
  constructor(message: string, options: { code?: number; serverMessage?: string } = {}) {
    super(message);
    this.name = 'PluginsRequestError';
    if (options.code !== undefined) this.code = options.code;
    if (options.serverMessage !== undefined) this.serverMessage = options.serverMessage;
  }
}

/** True for unsupported-server / malformed-shape errors (hook status 'unavailable'). */
export function isPluginsUnavailable(error: unknown): boolean {
  if (error instanceof PluginsUnavailableError) return true;
  const name = (error as { name?: unknown } | null)?.name;
  return name === 'PluginsUnavailableError' || name === 'PluginsMalformedError';
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const nonEmpty = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : null;

/** Normalize one `AgentPluginRow` (status string → enabled boolean). Null for unusable rows. */
export function normalizePluginRow(raw: unknown): PluginItem | null {
  if (!isRecord(raw)) return null;
  const rawName = nonEmpty(raw.name);
  const rawKey = nonEmpty(raw.key);
  const name = rawName ?? rawKey;
  const key = rawKey ?? rawName;
  if (!name || !key) return null;

  const rawStatus = nonEmpty(raw.status);
  const boolEnabled = typeof raw.enabled === 'boolean' ? raw.enabled : null;
  const status = rawStatus ?? (boolEnabled === null ? 'unknown' : boolEnabled ? 'enabled' : 'disabled');
  const enabled = rawStatus ? rawStatus.toLowerCase() === 'enabled' : boolEnabled === true;
  const source = (nonEmpty(raw.source) ?? 'unknown').toLowerCase();
  const version = nonEmpty(raw.version) ?? '';
  const description = typeof raw.description === 'string' ? raw.description.trim() : '';

  let toolsCount: number | undefined;
  if (Array.isArray(raw.tools)) toolsCount = raw.tools.length;
  else if (typeof raw.tools === 'number' && Number.isFinite(raw.tools) && raw.tools >= 0) toolsCount = Math.trunc(raw.tools);
  else if (typeof raw.tools_count === 'number' && Number.isFinite(raw.tools_count) && raw.tools_count >= 0) {
    toolsCount = Math.trunc(raw.tools_count);
  }
  const updateAvailable = typeof raw.update_available === 'boolean' ? raw.update_available : undefined;

  return {
    key,
    name,
    version,
    description,
    source,
    status,
    enabled,
    ...(toolsCount !== undefined ? { toolsCount } : {}),
    ...(updateAvailable !== undefined ? { updateAvailable } : {}),
  };
}

/** Normalize `plugins.manage list`; stable name order. Throws PluginsMalformedError on a bad envelope. */
export function normalizePlugins(raw: unknown): PluginItem[] {
  if (!isRecord(raw) || !Array.isArray(raw.plugins)) throw new PluginsMalformedError();
  const items: PluginItem[] = [];
  for (const entry of raw.plugins) {
    const row = normalizePluginRow(entry);
    if (row) items.push(row);
  }
  if (raw.plugins.length > 0 && items.length === 0) throw new PluginsMalformedError();
  return items.sort((a, b) => a.name.localeCompare(b.name, 'ja') || a.key.localeCompare(b.key));
}

function mapRpcError(error: unknown): Error {
  if (error instanceof PluginsUnavailableError || error instanceof PluginsRequestError) return error;
  const e = error as { code?: unknown; message?: unknown; status?: unknown } | null;
  const code = typeof e?.code === 'number' && Number.isFinite(e.code) ? e.code : undefined;
  const message = typeof e?.message === 'string' ? e.message.trim() : '';
  const status = typeof e?.status === 'number' ? e.status : undefined;

  if (code === -32601 || /method not found|-32601|no such method/i.test(message)) {
    return new PluginsUnavailableError();
  }
  if (code === 4064 || /unknown profile|profile not found/i.test(message)) {
    return new PluginsRequestError(PLUGINS_UNKNOWN_PROFILE_MESSAGE, optionsOf(code, message));
  }
  if (code === 5026) {
    const rawText = serverTextOf(error);
    const text = sanitizeServerMessage(rawText) || PLUGINS_GENERIC_MESSAGE;
    return new PluginsRequestError(text, optionsOf(code, rawText));
  }
  if (message === 'Test authority required') {
    return new PluginsRequestError(PLUGINS_TEST_PROFILE_MESSAGE, optionsOf(code, message));
  }
  if (status === 404 || status === 405 || status === 501) return new PluginsUnavailableError();
  if (status === 401) return new PluginsRequestError(PLUGINS_AUTH_MESSAGE, optionsOf(code, message));
  if (status === 403) return new PluginsRequestError(PLUGINS_FORBIDDEN_MESSAGE, optionsOf(code, message));
  if (/^(?:Not connected|Cancelled|request timed out|timeout|Failed to fetch|Network request failed)$/i.test(message)
    || /websocket closed|disconnected/i.test(message)) {
    return new PluginsRequestError(PLUGINS_OFFLINE_MESSAGE, optionsOf(code, message));
  }
  // Never pass an unknown raw transport message through unless it is already Japanese.
  const text = pluginsErrorMessage(error);
  return new PluginsRequestError(text, optionsOf(code, message));
}

function optionsOf(code: number | undefined, message: string): { code?: number; serverMessage?: string } {
  return {
    ...(code !== undefined ? { code } : {}),
    ...(message ? { serverMessage: sanitizeServerMessage(message, PLUGINS_SERVER_MESSAGE_MAX) } : {}),
  };
}

/** Normalize a `plugins.manage toggle` result; `ok:false` becomes a PluginsRequestError. */
export function normalizePluginToggleResult(raw: unknown, fallbackKey: string): PluginToggleResult {
  if (!isRecord(raw)) throw new PluginsMalformedError();
  if (raw.ok === false) {
    const serverText = sanitizeServerMessage(serverTextOf(raw));
    throw new PluginsRequestError(serverText || PLUGINS_GENERIC_MESSAGE, {
      ...(serverText ? { serverMessage: serverText } : {}),
    });
  }
  let plugin: PluginItem | undefined;
  if (raw.plugin !== undefined && raw.plugin !== null) {
    const normalized = normalizePluginRow(raw.plugin);
    if (!normalized) throw new PluginsMalformedError();
    plugin = normalized;
  } else if (raw.ok !== true && raw.name === undefined) {
    throw new PluginsMalformedError();
  }
  const name = nonEmpty(raw.name) ?? plugin?.key ?? fallbackKey;
  return {
    ok: raw.ok !== false,
    unchanged: raw.unchanged === true,
    restartRequired: raw.restart_required === true,
    gatewayReloaded: raw.gateway_reloaded === true,
    name,
    ...(plugin ? { plugin } : {}),
  };
}

/** `plugins.manage { profile, action:'list' }` → normalized rows (sorted by name). */
export async function fetchPlugins(client: PluginsClient, profile?: string): Promise<PluginItem[]> {
  const target = pluginsProfile(profile);
  let raw: unknown;
  try {
    raw = await client.writeRpc<unknown>('plugins.manage', { profile: target, action: 'list' });
  } catch (error) {
    throw mapRpcError(error);
  }
  return normalizePlugins(raw);
}

/**
 * `plugins.manage { profile, action:'toggle', key, enable }`. Writes the profile's config.yaml:
 * enabling loads/activates immediately when possible (`gateway_reloaded`), disabling only writes
 * config and answers `restart_required: true` when it changed.
 */
export async function setPluginEnabled(
  client: PluginsClient,
  profile: string | undefined,
  key: string,
  enable: boolean,
): Promise<PluginToggleResult> {
  const target = pluginsProfile(profile);
  const pluginKey = typeof key === 'string' ? key.trim() : '';
  if (!pluginKey) throw new PluginsRequestError(PLUGINS_KEY_REQUIRED_MESSAGE);
  let raw: unknown;
  try {
    raw = await client.writeRpc<unknown>('plugins.manage', {
      profile: target, action: 'toggle', key: pluginKey, enable: enable === true,
    });
  } catch (error) {
    throw mapRpcError(error);
  }
  return normalizePluginToggleResult(raw, pluginKey);
}
