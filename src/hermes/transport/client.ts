// HermesClient: the one connection owner the app shares (sign-in, cookies, WS tickets, reconnects, RPC).
// Pure TS: no React Native / Expo imports, so `bun poc/test-client-lifecycle.ts` runs it against a fake gateway.
// Storage, fetch and the WebSocket constructor come in through HermesClientOptions.
import type { GatewayEvent, GatewayEventName } from '../vendor/json-rpc-gateway';
import type { CanonicalProfileRow, RuntimeDescribeResult } from '../vendor/gateway-contract.generated';
import type { SocketTicket } from './session';

/**
 * Test-profile safety guard — the single switch. While true, the WS ticket is minted for TEST_PROFILE only
 * (the server locks the authority to it) and every write is refused unless it targets TEST_PROFILE.
 */
export const TEST_PROFILE_ONLY = true;
export const TEST_PROFILE = 'hermate-test';

export type ConnectionState = 'signed_out' | 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'auth_expired';

/** What auth-store keeps in the OS secure store. Never a password. */
export interface StoredAuth {
  origin: string;
  username: string;
  cookies: Record<string, string>;
}

export interface AuthStorage {
  load(): Promise<StoredAuth | null>;
  save(auth: StoredAuth): Promise<void>;
  clear(): Promise<void>;
}

/** `GET /api/status` (unauthenticated). */
export interface ServerStatus {
  version: string;
  authRequired: boolean;
  authProviders: string[];
  authFlows: string[];
  latencyMs: number;
}

export type ProfileRow = CanonicalProfileRow;

export interface HermesSnapshot {
  state: ConnectionState;
  /** Kept through 'offline' and 'auth_expired' so Offline / SignIn can show and prefill them. */
  origin: string | null;
  username: string | null;
  /** Last /api/status result for `origin` (signIn, restoreSession, probeServer or ping refresh it). */
  server: ServerStatus | null;
  runtime: RuntimeDescribeResult | null;
  profiles: ProfileRow[];
  /** True when the connected authority is TEST_PROFILE, i.e. writeRpc is allowed. */
  writable: boolean;
  devAttach: boolean;
  /** Short, non-secret reason for the last failure (never a password, cookie or ticket). */
  error: string | null;
}

export interface HermesClientOptions {
  storage: AuthStorage;
  fetchImpl?: typeof fetch;
  /** Defaults to the global WebSocket; nativeAttach is the __DEV__ dev-attach path (see chat.ts). */
  createSocket?: (url: string, protocols: string[], nativeAttach: boolean) => WebSocket;
  /** Reconnect delays in ms; after the last one the state becomes 'offline'. */
  reconnectDelaysMs?: number[];
}

/** Adds https:// when the scheme is missing and returns a validated origin (see validateGatewayOrigin). */
export function normalizeOrigin(input: string): string {
  throw Error('not implemented');
}

export class HermesClient {
  constructor(options: HermesClientOptions) {}

  getSnapshot(): HermesSnapshot {
    throw Error('not implemented');
  }
  /** For useSyncExternalStore; the snapshot object changes identity on every update. */
  subscribe(listener: () => void): () => void {
    throw Error('not implemented');
  }

  probeServer(origin: string): Promise<ServerStatus> {
    throw Error('not implemented');
  }
  /** Rejects with Error('auth') for a wrong user name / password, Error('unreachable') when the server is down. */
  signIn(origin: string, username: string, password: string): Promise<void> {
    throw Error('not implemented');
  }
  /** Resolves false when nothing is stored (state stays 'signed_out'). */
  restoreSession(): Promise<boolean> {
    throw Error('not implemented');
  }
  connectDevAttach(ticket: SocketTicket): Promise<void> {
    throw Error('not implemented');
  }
  /** Drops the socket and dials again with a fresh ticket (Offline "再接続"). */
  reconnect(): Promise<void> {
    throw Error('not implemented');
  }
  /** Stops a pending reconnect (Offline "やめる"); the state becomes 'offline'. */
  cancelReconnect(): void {
    throw Error('not implemented');
  }
  /** POST /auth/logout, then clears cookies and storage whatever the network says. */
  signOut(): Promise<void> {
    throw Error('not implemented');
  }
  /** GET /api/status against the current origin; refreshes snapshot.server. */
  ping(): Promise<ServerStatus> {
    throw Error('not implemented');
  }

  requestHttp(path: string, init?: RequestInit): Promise<Response> {
    throw Error('not implemented');
  }
  requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    throw Error('not implemented');
  }
  readRpc<T>(method: string, params?: Record<string, unknown>): Promise<T> {
    throw Error('not implemented');
  }
  writeRpc<T>(method: string, params?: Record<string, unknown>): Promise<T> {
    throw Error('not implemented');
  }
  /** Reloads profiles.list into the snapshot. */
  refreshProfiles(): Promise<ProfileRow[]> {
    throw Error('not implemented');
  }
  onEvent(handler: (event: GatewayEvent) => void): () => void {
    throw Error('not implemented');
  }
  on<K extends GatewayEventName>(type: K, handler: (event: GatewayEvent<K>) => void): () => void {
    throw Error('not implemented');
  }
  /** Closes the socket and timers without touching storage (app teardown, tests). */
  dispose(): void {
    throw Error('not implemented');
  }
}
