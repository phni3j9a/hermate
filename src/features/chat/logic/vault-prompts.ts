// Server→client vault prompts (`vault.unlock_prompt` / `vault.save_login` / `vault.code`) for the one chat that
// is actually showing the session an agent turn is blocked on. Pure TS (no React Native / storage), so
// `bun poc/test-vault-prompts.ts` drives the whole lifecycle. Secret values never enter this store: the sheet
// sends them straight to the live ServerRequest and only keeps them in its own local state until send/cancel/unmount.
import { onAccountChange } from '../../../storage/account-data';
import type { HermesClient } from '../../../hermes/transport/client';
import type { ServerRequest } from '../../../hermes/vendor/json-rpc-channel';

export type VaultPromptMethod = 'vault.unlock_prompt' | 'vault.save_login' | 'vault.code';

function isVaultPromptMethod(method: string): method is VaultPromptMethod {
  return method === 'vault.unlock_prompt' || method === 'vault.save_login' || method === 'vault.code';
}

/** Hermes's own prompt deadlines (gateway/session_vault_prompt.py); the server cancels at the same time. */
const VAULT_PROMPT_TIMEOUTS: Readonly<Record<VaultPromptMethod, number>> = {
  'vault.unlock_prompt': 120_000,
  'vault.save_login': 180_000,
  'vault.code': 180_000,
};

/** Public context shown on the card/sheet. Never includes a typed answer. */
export interface VaultPromptInfo {
  id: string;
  method: VaultPromptMethod;
  sessionId: string;
  /** The profile of the chat viewing this session. */
  profile: string;
  backend: string;
  displayName: string;
  origin: string;
  site: string;
  hint: string;
  /** Opaque identity of the chat viewer that owns the prompt (the sheet compares it by identity). */
  viewer: object;
}

export interface VaultPromptSnapshot {
  readonly prompts: readonly VaultPromptInfo[];
}

/** `sent`: the frame left on the live request; `unsent`: no socket was bound (retry after reconnect);
 *  `gone`: the prompt was already resolved/closed. */
export type VaultAnswerResult = 'sent' | 'unsent' | 'gone';

type PromptContext = Omit<VaultPromptInfo, 'viewer' | 'profile'>;

interface ViewerState {
  profile: string;
  sessionId: string | null;
  focused: boolean;
  writable: boolean;
}

// The callback is deliberately kept separate from the render snapshot; never retain the full frame.
interface Pending {
  context: PromptContext;
  info?: VaultPromptInfo;
  reply: Pick<ServerRequest, 'respond' | 'decline'>;
  timer: ReturnType<typeof setTimeout>;
}

interface VaultPromptOptions {
  timeouts?: Partial<Record<VaultPromptMethod, number>>;
  /** An open_requests replay waits this long for the chat's resume to name its runtime session id. */
  parkedTimeoutMs?: number;
}

const text = (value: unknown, max: number): string =>
  typeof value === 'string' && value.length <= max ? value.trim() : '';

/** Only the contract's public context fields are kept; unexpected params never enter the store. */
function contextOf({ method, id, params }: ServerRequest): PromptContext | null {
  const sessionId = params?.session_id;
  if (!isVaultPromptMethod(method) || !id || typeof sessionId !== 'string' || !sessionId.trim()) return null;
  if (method === 'vault.unlock_prompt') {
    const backend = text(params.backend, 80);
    const displayName = text(params.display_name, 120) || backend;
    if (!backend || !displayName) return null;
    return { id, method, sessionId, backend, displayName, origin: '', site: '', hint: '' };
  }
  if (method === 'vault.save_login') {
    const origin = text(params.origin, 400);
    const site = text(params.site, 200);
    if (!origin || !site) return null;
    return { id, method, sessionId, backend: '', displayName: '', origin, site, hint: '' };
  }
  return {
    id, method, sessionId, backend: '', displayName: '', origin: '',
    site: text(params.site, 200), hint: text(params.hint, 600),
  };
}

export class VaultPromptStore {
  private readonly timeouts: Record<VaultPromptMethod, number>;
  private readonly parkedTimeoutMs: number;
  private readonly viewers = new Map<object, ViewerState>();
  private readonly pending = new Map<string, Pending>();
  private readonly attaches = new Map<object, object>();
  /** Request ids already answered/cancelled/timed out: a late replay must never resurrect them. */
  private readonly finished = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private snapshot: VaultPromptSnapshot = { prompts: [] };

  constructor(options: VaultPromptOptions = {}) {
    this.timeouts = { ...VAULT_PROMPT_TIMEOUTS, ...options.timeouts };
    this.parkedTimeoutMs = options.parkedTimeoutMs ?? 10_000;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  getSnapshot = (): VaultPromptSnapshot => this.snapshot;

  private sync() {
    const prompts = [...this.pending.values()].flatMap((entry) => entry.info ?? []);
    if (prompts.length === this.snapshot.prompts.length
        && prompts.every((info, i) => info === this.snapshot.prompts[i])) return;
    this.snapshot = { prompts };
    for (const listener of [...this.listeners]) listener();
  }
  private rememberFinished(id: string) {
    this.finished.add(id);
    if (this.finished.size <= 200) return;
    const oldest = this.finished.values().next().value;
    if (oldest !== undefined) this.finished.delete(oldest);
  }
  private drop(id: string, reason: 'finished' | 'leave' | 'disconnect') {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    clearTimeout(entry.timer);
    if (reason === 'finished') this.rememberFinished(id);
    if (reason === 'leave') {
      // Only this viewer abstains. Empty value is reserved for an explicit user cancellation.
      try { entry.reply.decline?.('Hermate is not showing this session'); } catch { /* already disconnected */ }
    }
    if (entry.info) this.sync();
  }

  registerViewer(viewer: object, profile: string) {
    this.viewers.set(viewer, { profile, sessionId: null, focused: false, writable: false });
  }

  updateViewer(viewer: object, patch: Partial<ViewerState>) {
    const state = this.viewers.get(viewer);
    if (!state) return;
    Object.assign(state, patch);
    this.reconcile();
  }

  removeViewer(viewer: object) {
    this.viewers.delete(viewer);
    for (const [token, owner] of this.attaches) if (owner === viewer) this.attaches.delete(token);
    this.reconcile();
  }

  clearViewer(viewer: object) {
    for (const [id, entry] of this.pending) {
      if (entry.info?.viewer === viewer) this.drop(id, 'finished');
    }
  }

  // A request has no profile on the wire. Never guess when two profiles share a runtime session id.
  private matchViewer(sessionId: string) {
    const matches = [...this.viewers].filter(([, state]) => state.sessionId === sessionId);
    const active = matches.filter(([, state]) => state.focused && state.writable);
    if (active.length !== 1 || matches.some(([, state]) => state.profile !== active[0][1].profile)) return;
    return active[0][0];
  }

  // The RPC channel delivers open_requests *before* session.resume resolves with the runtime session id.
  beginAttach(viewer: object) {
    const token = {};
    this.attaches.set(token, viewer);
    const end = (sessionId?: string) => {
      if (!this.attaches.delete(token)) return;
      const state = this.viewers.get(viewer);
      if (state && sessionId) state.sessionId = sessionId;
      this.reconcile();
    };
    return { resolve: end, cancel: () => end() };
  }

  private reconcile() {
    for (const [id, entry] of this.pending) {
      const viewer = this.matchViewer(entry.context.sessionId);
      if (entry.info) {
        // Never move a live form (including its input) between viewers.
        if (entry.info.viewer !== viewer) this.drop(id, 'leave');
      } else if (viewer) {
        this.show(entry, viewer);
      } else if (!this.attaches.size) {
        this.drop(id, 'leave');
      }
    }
  }

  private show(entry: Pending, viewer: object) {
    const { context } = entry;
    entry.info = { ...context, viewer, profile: this.viewers.get(viewer)!.profile };
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => this.drop(context.id, 'finished'), this.timeouts[context.method]);
    this.sync();
  }

  handleRequest(request: ServerRequest): boolean {
    const context = contextOf(request);
    if (!context) return false;
    const { id, sessionId, method } = context;
    if (this.finished.has(id)) return true;
    const reply = { respond: request.respond, decline: request.decline };
    const existing = this.pending.get(id);
    if (existing) {
      if (existing.context.method === method && existing.context.sessionId === sessionId) existing.reply = reply;
      return true;
    }
    const viewer = this.matchViewer(sessionId);
    if (!viewer && !this.attaches.size) return false;
    const entry = { context, reply, timer: setTimeout(() => this.drop(id, 'leave'), this.parkedTimeoutMs) };
    this.pending.set(id, entry);
    if (viewer) this.show(entry, viewer);
    return true;
  }

  /** No answer, including a failed send, is recorded here. */
  respond(id: string, viewer: object, value: string): VaultAnswerResult {
    const entry = this.pending.get(id);
    if (!entry?.info || entry.info.viewer !== viewer) return 'gone';
    try {
      if (entry.reply.respond({ value }) === false) return 'unsent';
    } catch {
      return 'unsent';
    }
    this.drop(id, 'finished');
    return 'sent';
  }

  cancel(id: string, viewer: object): VaultAnswerResult {
    return this.respond(id, viewer, '');
  }

  onRequestCancel(payload?: { id: string; method: string; reason: string } | null) {
    if (!payload || typeof payload.id !== 'string') return;
    // Cancellation can race ahead of the snapshot that replays the request.
    if (isVaultPromptMethod(payload.method)) this.rememberFinished(payload.id);
    this.drop(payload.id, 'finished');
  }

  onDisconnected() {
    this.attaches.clear();
    for (const id of this.pending.keys()) this.drop(id, 'disconnect');
  }

  reset() {
    this.onDisconnected();
    this.viewers.clear();
    this.finished.clear();
  }
}

export const vaultPromptStore = new VaultPromptStore();

/** Wire the store to the app's one HermesClient (register in HermesClientProvider, detach on unmount). */
export function attachVaultPrompts(client: HermesClient, store: VaultPromptStore = vaultPromptStore): () => void {
  const off = [
    client.onServerRequest((request) => store.handleRequest(request)),
    client.on('request.cancel', ({ payload }) => store.onRequestCancel(payload)),
    client.subscribe(() => {
      const snapshot = client.getSnapshot();
      if (snapshot.state !== 'connected' || snapshot.demo) store.onDisconnected();
    }),
    onAccountChange(() => store.reset()),
  ];
  return () => {
    for (const unsubscribe of off) unsubscribe();
    store.reset();
  };
}

export interface VaultPromptFields {
  identifier?: string;
  password?: string;
  code?: string;
}

/** The `{value}` string for a submit, or null while required input is missing. Never logs or stores values. */
export function vaultPromptAnswer(method: VaultPromptMethod, fields: VaultPromptFields): string | null {
  if (method === 'vault.unlock_prompt') return fields.password ? fields.password : null;
  if (method === 'vault.save_login') {
    const identifier = (fields.identifier ?? '').trim();
    const password = fields.password ?? '';
    return identifier && password ? JSON.stringify({ identifier, password }) : null;
  }
  const code = fields.code ?? '';
  return code.replace(/[\s-]/g, '') ? code : null;
}
