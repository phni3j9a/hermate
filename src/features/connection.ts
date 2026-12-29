// How the connection reads on screen (Settings, Server, Offline, the drawer): host name, status words and dot.
import type { StatusTone } from '../components';
import type { HermesSnapshot } from '../hermes/transport/client';
import type { BackendKind } from '../storage/auth-record';
import { serverBackendName } from './backend-features';

/** "hermes.example.ts.net" from "https://hermes.example.ts.net:8444". */
export function hostOf(origin: string | null | undefined): string {
  return origin?.match(/^[a-z]+:\/\/(?:[^@/]+@)?([^:/?#]+)/i)?.[1] ?? origin ?? '';
}

export function displayHost(snap: Pick<HermesSnapshot, 'origin' | 'devAttach'>): string {
  return hostOf(snap.origin) || (snap.devAttach ? 'ローカル接続 (dev-attach)' : '');
}

export function displayUser(snap: Pick<HermesSnapshot, 'username' | 'devAttach'>): string {
  return snap.username || (snap.devAttach ? '開発チケット' : '');
}

export function drawerAccountLabel(snap: Pick<HermesSnapshot, 'username' | 'subject' | 'provider' | 'authMode' | 'devAttach' | 'demo'>): string {
  if (snap.demo) return 'デモモード';
  const user = displayUser(snap);
  const nasUser = user.startsWith('nas_user:');
  const machineId = nasUser || user === snap.subject || /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(user);
  if (!user || !machineId) return user;

  const { provider } = snap;
  if (nasUser || provider?.toLowerCase() === 'nous') return 'Nous アカウント';
  if (snap.authMode === 'session-token' || provider === 'session-token') return 'セッショントークン';
  return provider ? `${provider.charAt(0).toUpperCase()}${provider.slice(1)} アカウント` : '接続中のアカウント';
}

type Account = Pick<HermesSnapshot, 'authMode' | 'provider' | 'devAttach'>;

export function authMethod(snap: Account): string {
  if (snap.devAttach) return '開発用アタッチ';
  if (snap.authMode === 'native-bearer') return `${snap.provider} の外部ログイン`;
  if (snap.authMode === 'session-token') return 'セッショントークン';
  return snap.authMode === 'cookie' ? 'パスワード' : '';
}

export function signOutBody(snap: Account, switching = false): string {
  const next = switching ? 'サインインの画面に戻ります。' : '会話やエージェントはサーバーに残ります。';
  if (snap.authMode === 'native-bearer') {
    return `${authMethod(snap)}\nこの端末のサインイン情報を消します。対応する Gateway では、このログインの終了も試みます。外部サービスからはサインアウトしません。\n${next}`;
  }
  if (snap.authMode === 'session-token') {
    return `${authMethod(snap)}\nこの端末からのみサインイン情報を削除します。サーバー側のセッションの失効は認証元（IdP）または Gateway の管理者が行います。\n${next}`;
  }
  return (switching ? 'いまのサーバーからサインアウトして、' : 'この端末のサインイン情報を消します。') + '\n' + next;
}

export function serverName(snap: Pick<HermesSnapshot, 'server'> & { kind?: BackendKind }): string | null {
  if (!snap.server?.version) return null;
  const kind = snap.kind === 'nanohermes' || snap.server.backend === 'nanohermes' ? 'nanohermes' : 'hermes';
  return `${serverBackendName(kind)} ${snap.server.version}`;
}

export function connectionStatus(snap: Pick<HermesSnapshot, 'state' | 'server'> & { kind?: BackendKind }): { tone: StatusTone; label: string } {
  const server = serverName(snap);
  switch (snap.state) {
    case 'connected':
      return { tone: 'ok', label: server ? `接続中 · ${server}` : '接続中' };
    case 'connecting':
      return { tone: 'busy', label: '接続しています…' };
    case 'reconnecting':
      return { tone: 'busy', label: '再接続しています…' };
    case 'offline':
      return { tone: 'idle', label: 'つながっていません' };
    case 'auth_expired':
      return { tone: 'attention', label: 'サインインが必要' };
    case 'signed_out':
      return { tone: 'idle', label: 'サインインしていません' };
  }
}
