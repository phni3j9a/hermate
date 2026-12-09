// How the connection reads on screen (Settings, Server, Offline, the drawer): host name, status words and dot.
import type { StatusTone } from '../components';
import type { HermesSnapshot } from '../hermes/transport/client';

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

export function serverName(snap: Pick<HermesSnapshot, 'server'>): string | null {
  return snap.server?.version ? `Hermes Agent ${snap.server.version}` : null;
}

export function connectionStatus(snap: Pick<HermesSnapshot, 'state' | 'server'>): { tone: StatusTone; label: string } {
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
