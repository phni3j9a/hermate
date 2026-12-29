// Pure copy and accessibility labels for the shared saved-server list (SignIn and 接続先).
import type { ConnectionState } from '../../hermes/transport/client';
import type { SavedConnection } from '../../storage/auth-record';
import { backendKindLabel } from '../backend-features';

/** Host and explicit port from an origin ("my-pc.tailnet.ts.net:8444"), falling back to the saved name. */
export function connectionHost(connection: Pick<SavedConnection, 'origin' | 'name'>): string {
  const origin = connection.origin?.trim();
  if (origin) {
    const match = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]+@)?(\[[^\]]+\]|[^:/?#]+)(?::(\d+))?/i.exec(origin);
    if (match) return match[2] ? `${match[1]}:${match[2]}` : match[1];
  }
  return connection.name?.trim() || origin || '';
}

/** One-tap switch is available for every inactive row, and for an active row that is not currently connected. */
export function canSwitchToConnection(connection: Pick<SavedConnection, 'active'>, state: ConnectionState): boolean {
  return !connection.active || state !== 'connected';
}

export function savedServerAccessibilityLabel(connection: Pick<SavedConnection, 'origin' | 'name' | 'username' | 'kind' | 'active'>): string {
  return [
    connectionHost(connection),
    connection.username ? `ユーザー名 ${connection.username}` : 'ユーザー名なし',
    backendKindLabel(connection.kind),
    connection.active ? '使用中' : 'タップして切り替え',
  ].join('、');
}

export function savedServerDeleteLabel(connection: Pick<SavedConnection, 'origin' | 'name'>): string {
  return `${connectionHost(connection)} を削除`;
}

export interface DeleteConnectionCopy { title: string; body: string }

/** Target the exact server and spell out the local data loss before deleting it. */
export function deleteConnectionCopy(
  connection: Pick<SavedConnection, 'origin' | 'name' | 'username' | 'active'>,
): DeleteConnectionCopy {
  const host = connectionHost(connection);
  const who = connection.username ? `${host}（${connection.username}）` : host;
  const title = connection.active ? `${host} からサインアウトして削除しますか？` : `${host} を削除しますか？`;
  const body = [
    `この端末に保存した ${who} の接続情報とローカルデータ（下書き・検索履歴・通知の設定）を削除します。この操作は元に戻せません。`,
    connection.active ? '使用中の接続なので、サインアウトしてから削除します。' : '',
    'サーバー上の会話やエージェントは残り、ほかの保存したサーバーも消えません。',
  ].filter(Boolean).join('\n');
  return { title, body };
}

export const SAVED_SWITCH_ERROR = 'サーバーを切り替えられませんでした。もう一度お試しください。';
export const SAVED_DELETE_ERROR = 'サーバーを削除できませんでした。もう一度お試しください。';
export const SAVED_LOAD_ERROR = '保存したサーバーを読み込めませんでした。';
