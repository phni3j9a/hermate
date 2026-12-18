// Pure logic for the Plugins screen (#184): Japanese error messages, filter/summary, connection
// key, and the optimistic toggle state machine (optimistic flip, per-key lock, rollback, sticky
// restart flag, stale profile/connection responses ignored). No React imports so bun can test it.
import { JSON_RPC_METHOD_NOT_FOUND } from '../../hermes/vendor/json-rpc-channel';
import { kanbanConnectionKey, type KanbanOwnerIdentity, type KanbanServerIdentity } from '../kanban/logic';
import type {
  PluginFilter, PluginItem, PluginSummary, PluginToggleError, PluginTogglePending, PluginToggleResult,
} from './types';

export { createRequestGate } from '../kanban/logic';

// ---------------------------------------------------------------- user-facing messages

export const PLUGINS_UNAVAILABLE_MESSAGE = 'このサーバーではプラグイン管理に対応していません';
export const PLUGINS_MALFORMED_MESSAGE = 'プラグイン情報を読み取れませんでした';
export const PLUGINS_OFFLINE_MESSAGE = 'サーバーに接続できませんでした';
export const PLUGINS_GENERIC_MESSAGE = 'プラグインの操作に失敗しました';
export const PLUGINS_UNKNOWN_PROFILE_MESSAGE = '指定されたプロフィールが見つかりません';
export const PLUGINS_TEST_PROFILE_MESSAGE = 'テスト中は hermate-test 以外を変更できません';
export const PLUGINS_KEY_REQUIRED_MESSAGE = 'プラグインを特定できませんでした';
export const PLUGINS_NOT_FOUND_MESSAGE = 'プラグインが見つかりませんでした';
export const PLUGINS_AUTH_MESSAGE = '再ログインが必要です';
export const PLUGINS_FORBIDDEN_MESSAGE = 'この操作を行う権限がありません';
export const PLUGINS_SERVER_MESSAGE_MAX = 200;

// ---------------------------------------------------------------- filters / summary

/** Filter by enabled state + case-insensitive query across name, key, description, source, version (input order kept). */
export function filterPlugins(
  items: readonly PluginItem[],
  query = '',
  filter: PluginFilter = 'all',
): PluginItem[] {
  const needle = (typeof query === 'string' ? query : '').trim().toLowerCase();
  return items.filter((item) => {
    if (filter === 'enabled' && !item.enabled) return false;
    if (filter === 'disabled' && item.enabled) return false;
    if (!needle) return true;
    return [item.name, item.key, item.description, item.source, item.version]
      .some((text) => text.toLowerCase().includes(needle));
  });
}

export function pluginSummary(items: readonly PluginItem[]): PluginSummary {
  let enabled = 0;
  for (const item of items) if (item.enabled) enabled += 1;
  return { total: items.length, enabled };
}

// ---------------------------------------------------------------- connection identity

/** Stable identity for profile-scoped plugin state: account/server identity + target profile. */
export function pluginsConnectionKey(
  auth: KanbanServerIdentity,
  owner: KanbanOwnerIdentity,
  profile: string,
): string {
  return [kanbanConnectionKey(auth, owner), typeof profile === 'string' ? profile : ''].join('\n');
}

// ---------------------------------------------------------------- error helpers

const errorMessageOf = (error: unknown): string => {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message.trim() : '';
};
const errorCodeOf = (error: unknown): number | undefined => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'number' && Number.isFinite(code) ? code : undefined;
};
const errorStatusOf = (error: unknown): number | undefined => {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && Number.isFinite(status)) return status;
  const match = /^(?:Gateway )?HTTP (\d{3})$/.exec(errorMessageOf(error));
  return match ? Number(match[1]) : undefined;
};
const nonEmpty = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

/** Single-line, ANSI/control-free, length-capped server text safe to show in the UI. */
export function sanitizeServerMessage(raw: unknown, max = PLUGINS_SERVER_MESSAGE_MAX): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const limit = Math.max(1, Math.floor(max));
  return cleaned.length <= limit ? cleaned : `${cleaned.slice(0, limit - 1).trimEnd()}…`;
}

/** Prefer structured detail/serverMessage, falling back to the error's own message. */
export function serverTextOf(error: unknown): string {
  if (typeof error === 'string') return error;
  if (!error || typeof error !== 'object') return '';
  const e = error as { detail?: unknown; serverMessage?: unknown; data?: unknown; error?: unknown; message?: unknown };
  const direct = nonEmpty(e.detail) ?? nonEmpty(e.serverMessage);
  if (direct) return direct;
  if (e.data && typeof e.data === 'object') {
    const data = e.data as { detail?: unknown; message?: unknown };
    const nested = nonEmpty(data.detail) ?? nonEmpty(data.message);
    if (nested) return nested;
  }
  const serverError = nonEmpty(e.error);
  if (serverError) return serverError;
  return typeof e.message === 'string' ? e.message.trim() : '';
}

/** User-facing Japanese message for any Plugins API / transport error. */
export function pluginsErrorMessage(error: unknown): string {
  const name = (error as { name?: unknown } | null)?.name;
  const message = errorMessageOf(error);
  const code = errorCodeOf(error);
  const status = errorStatusOf(error);
  if (name === 'PluginsUnavailableError' || name === 'PluginsMalformedError') {
    return message || PLUGINS_UNAVAILABLE_MESSAGE;
  }
  if (name === 'PluginsRequestError' && message) return message;
  if (code === JSON_RPC_METHOD_NOT_FOUND || /method not found|-32601|no such method/i.test(message)) {
    return PLUGINS_UNAVAILABLE_MESSAGE;
  }
  if (status === 404 || status === 405 || status === 501) return PLUGINS_UNAVAILABLE_MESSAGE;
  if (code === 4064 || /unknown profile|profile not found/i.test(message)) return PLUGINS_UNKNOWN_PROFILE_MESSAGE;
  if (status === 401) return PLUGINS_AUTH_MESSAGE;
  if (status === 403) return PLUGINS_FORBIDDEN_MESSAGE;
  if (message === 'Test authority required') return PLUGINS_TEST_PROFILE_MESSAGE;
  if (code === 4019) return PLUGINS_KEY_REQUIRED_MESSAGE;
  if (code === 5026) {
    return sanitizeServerMessage(serverTextOf(error)) || PLUGINS_GENERIC_MESSAGE;
  }
  if (/^(?:Not connected|Cancelled|request timed out|timeout|Failed to fetch|Network request failed)$/i.test(message)
    || /websocket closed|disconnected/i.test(message)) return PLUGINS_OFFLINE_MESSAGE;
  if (status !== undefined && status >= 500) return PLUGINS_GENERIC_MESSAGE;
  const serverText = sanitizeServerMessage(serverTextOf(error));
  if (serverText && /[\u3040-\u30ff\u4e00-\u9fff]/.test(serverText)) return serverText;
  return PLUGINS_GENERIC_MESSAGE;
}

// ---------------------------------------------------------------- toggle state machine

/**
 * State for the Plugins screen. `connectionKey` scopes every action: a response for an old
 * account/profile (or after a reset) is ignored by the reducer, so optimistic flips and answers
 * can never leak across a switch.
 */
export interface PluginsState {
  connectionKey: string;
  items: PluginItem[];
  loaded: boolean;
  unavailable: boolean;
  error: string | null;
  refreshing: boolean;
  /** Sticky `restart_required` flag: set on a successful toggle, cleared by a list refresh/reset. */
  restartPending: boolean;
  pending: PluginTogglePending[];
  toggleError: PluginToggleError | null;
}

export function initialPluginsState(connectionKey: string): PluginsState {
  return {
    connectionKey,
    items: [],
    loaded: false,
    unavailable: false,
    error: null,
    refreshing: false,
    restartPending: false,
    pending: [],
    toggleError: null,
  };
}

export type PluginsStateAction =
  | { type: 'reset'; connectionKey: string }
  | { type: 'loadStart'; connectionKey: string }
  | { type: 'loadSuccess'; connectionKey: string; items: PluginItem[] }
  | { type: 'loadIgnored'; connectionKey: string }
  | { type: 'loadFailure'; connectionKey: string; message: string; unavailable?: boolean }
  | { type: 'offline'; connectionKey: string; message: string }
  | { type: 'toggleStart'; connectionKey: string; key: string; enable: boolean }
  | { type: 'toggleSuccess'; connectionKey: string; key: string; result: PluginToggleResult }
  | { type: 'toggleFailure'; connectionKey: string; key: string; message: string }
  | { type: 'clearToggleError'; connectionKey: string };

export function pluginsReducer(state: PluginsState, action: PluginsStateAction): PluginsState {
  if (action.type === 'reset') return initialPluginsState(action.connectionKey);
  // Stale profile/account responses (or actions racing a reset) are ignored.
  if (action.connectionKey !== state.connectionKey) return state;

  switch (action.type) {
    case 'loadStart':
      return { ...state, refreshing: true, error: null, unavailable: false };

    case 'loadSuccess': {
      // A list snapshot that resolves while toggles are pending must not undo the optimistic rows
      // or clear a sticky restart flag; re-apply pending overrides on top of the loaded list.
      let items = action.items;
      if (state.pending.length) {
        const overrides = new Map(state.pending.map((entry) => [entry.key, entry.next]));
        items = action.items.map((item) => overrides.get(item.key) ?? item);
        const known = new Set(items.map((item) => item.key));
        for (const entry of state.pending) {
          if (!known.has(entry.key)) {
            items = [...items, entry.next];
            known.add(entry.key);
          }
        }
      }
      return {
        ...state,
        items,
        loaded: true,
        unavailable: false,
        error: null,
        refreshing: false,
        restartPending: state.pending.length > 0 ? state.restartPending : false,
      };
    }

    case 'loadIgnored':
      // A stale list result (a toggle started or settled while the list was in flight) was dropped:
      // only stop the refresh spinner, leaving present rows, pending locks and restartPending intact.
      return state.refreshing ? { ...state, refreshing: false } : state;

    case 'loadFailure':
      if (action.unavailable) {
        // Never wipe optimistic/committed toggle state while a toggle is still pending.
        if (state.pending.length > 0) return { ...state, error: action.message, refreshing: false };
        return {
          ...state,
          items: [],
          loaded: false,
          unavailable: true,
          error: action.message,
          refreshing: false,
          restartPending: false,
          pending: [],
          toggleError: null,
        };
      }
      return { ...state, error: action.message, unavailable: false, refreshing: false };

    case 'offline':
      if (state.loaded || state.unavailable) {
        return state.refreshing ? { ...state, refreshing: false } : state;
      }
      if (state.error === action.message && !state.refreshing) return state;
      return { ...state, error: action.message, refreshing: false };

    case 'toggleStart': {
      if (state.pending.some((entry) => entry.key === action.key)) return state;
      const current = state.items.find((item) => item.key === action.key);
      if (!current) return state;
      const nextEnabled = action.enable === true;
      const next: PluginItem = {
        ...current,
        enabled: nextEnabled,
        status: nextEnabled ? 'enabled' : 'disabled',
      };
      return {
        ...state,
        items: state.items.map((item) => (item.key === action.key ? next : item)),
        pending: [...state.pending, { key: action.key, previous: current, next }],
        toggleError: null,
      };
    }

    case 'toggleSuccess': {
      const remaining = state.pending.filter((entry) => entry.key !== action.key);
      let items = state.items;
      const replacement = action.result.plugin;
      if (replacement) {
        // Match by canonical key only: different categories may share a plugin `name`.
        let index = items.findIndex((item) => item.key === action.key);
        if (index < 0 && replacement.key && replacement.key !== action.key) {
          index = items.findIndex((item) => item.key === replacement.key);
        }
        if (index >= 0) {
          items = items.map((item, i) => (i === index ? replacement : item));
        } else {
          items = [...items, replacement];
        }
      }
      return {
        ...state,
        items,
        pending: remaining,
        restartPending: state.restartPending || action.result.restartRequired === true,
        toggleError: state.toggleError?.key === action.key ? null : state.toggleError,
      };
    }

    case 'toggleFailure': {
      const entry = state.pending.find((pending) => pending.key === action.key);
      const remaining = state.pending.filter((pending) => pending.key !== action.key);
      const items = entry
        ? state.items.map((item) => (item.key === entry.previous.key ? entry.previous : item))
        : state.items;
      return {
        ...state,
        items,
        pending: remaining,
        toggleError: { key: action.key, message: action.message },
      };
    }

    case 'clearToggleError':
      return state.toggleError ? { ...state, toggleError: null } : state;

    default:
      return state;
  }
}

export function pluginPendingKeys(pending: readonly PluginTogglePending[]): ReadonlySet<string> {
  return new Set(pending.map((entry) => entry.key));
}

// Re-exported for tests that build normalized rows.
export type { PluginItem, PluginToggleResult };
