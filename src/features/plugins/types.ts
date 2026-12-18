// Types for the Plugins screen (#184): normalized rows from `plugins.manage {action:'list'}`
// and the result of a per-profile `toggle`.
export interface PluginItem {
  /** Canonical plugin key (`key` from the server, else `name`). */
  key: string;
  name: string;
  version: string;
  description: string;
  /** Raw source (`bundled`, `user`, `entrypoint`, `git`, or `unknown`). */
  source: string;
  /** Raw server status (`enabled`, `disabled`, `not enabled`, …). */
  status: string;
  /** Derived from `status === 'enabled'`. */
  enabled: boolean;
  /** Number of tools the plugin exposes (absent when the server row carries no tool list). */
  toolsCount?: number;
  updateAvailable?: boolean;
}

export interface PluginToggleResult {
  ok: boolean;
  unchanged: boolean;
  /** True when the change only takes effect after a gateway restart (disable always sets it). */
  restartRequired: boolean;
  /** True when the running gateway reloaded and picked up the plugin immediately. */
  gatewayReloaded: boolean;
  /** Canonical key the server wrote. */
  name: string;
  /** Updated row, when the server returned one. */
  plugin?: PluginItem;
}

export type PluginsStatus = 'loading' | 'ready' | 'unavailable' | 'error';

export type PluginFilter = 'all' | 'enabled' | 'disabled';

export interface PluginSummary {
  total: number;
  enabled: number;
}

export interface PluginToggleError {
  key: string;
  message: string;
}

export interface PluginTogglePending {
  key: string;
  /** Row before the optimistic flip, restored on failure. */
  previous: PluginItem;
  /** Optimistic row shown while the toggle RPC is in flight. */
  next: PluginItem;
}
