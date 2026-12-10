// The Credential Vault on the gateway: Hermes v0.23.6 `vault.*` (tui_gateway/methods_vault.py). Pure TS over
// HermesClient.readRpc/writeRpc, so `bun poc/test-vault-providers.ts` drives it with a fake. Every call names its profile;
// under TEST_PROFILE_ONLY writeRpc refuses any profile but the test one. vault.list / vault.sources return metadata only;
// passwords, card fields, addresses and master passwords go out once (vault.add / vault.unlock) and never come back.
import type { HermesClient } from '../transport/client';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../transport/client';
import type {
  VaultAddResult, VaultItem, VaultKind, VaultListResult, VaultLockResult, VaultRemoveResult, VaultSource,
  VaultSourceSetResult, VaultSourcesResult, VaultUnlockResult,
} from '../vendor/gateway-contract.generated';
import { guardSecrets } from './secrets';

export type VaultClient = Pick<HermesClient, 'readRpc' | 'writeRpc'>;

/** The profile a vault call targets: the given one, else the test profile (TEST_PROFILE_ONLY) or `default`. */
export function vaultProfile(profile?: string | null): string {
  return profile || (TEST_PROFILE_ONLY ? TEST_PROFILE : 'default');
}

const read = <T>(c: VaultClient, method: string, profile: string | null | undefined, params: Record<string, unknown> = {}) =>
  c.readRpc<T>(method, { ...params, profile: vaultProfile(profile) });
const write = <T>(c: VaultClient, method: string, profile: string | null | undefined, params: Record<string, unknown> = {}) =>
  c.writeRpc<T>(method, { ...params, profile: vaultProfile(profile) });

// ---------------------------------------------------------------- items (metadata only)
export const VAULT_KINDS = ['login', 'payment', 'address'] as const satisfies readonly VaultKind[];
export const KIND_LABEL: Record<VaultKind, string> = { login: 'ログイン', payment: '支払い', address: '住所' };

export interface VaultEntry {
  id: string;
  kind: VaultKind | 'other';
  label: string;
  origin: string | null;
  /** The origin's host (reserve.example.com), or '' without one. */
  host: string;
  /** A login's email / user name / phone (metadata by design; never the password). */
  identifier: string | null;
  createdAt: string | null;
  /** `local` (this vault) or a password manager (`onepassword`, `bitwarden`, …). */
  backend: string;
  /** Only local items can be removed (vault.remove acts on the local vault). */
  local: boolean;
  hasOtp: boolean;
}

export function hostOf(origin: string | null | undefined): string {
  if (!origin) return '';
  try {
    return new URL(origin).host || origin;
  } catch {
    return origin;
  }
}

export function toEntry(item: VaultItem): VaultEntry {
  const kind = (VAULT_KINDS as readonly string[]).includes(item.kind) ? (item.kind as VaultKind) : 'other';
  return {
    id: item.id, kind, label: item.label || hostOf(item.origin) || '名前なし', origin: item.origin ?? null, host: hostOf(item.origin),
    identifier: item.identifier ?? null, createdAt: item.created_at ?? null, backend: item.backend || 'local',
    local: (item.backend || 'local') === 'local', hasOtp: !!item.has_otp,
  };
}

export async function listVault(c: VaultClient, profile?: string): Promise<VaultEntry[]> {
  const { items = [] } = await read<VaultListResult>(c, 'vault.list', profile);
  return items.map(toEntry).sort((a, b) => a.label.localeCompare(b.label, 'ja'));
}

/** Items of one kind whose name, site or identifier contains `q` (case-insensitive). */
export function filterEntries(entries: readonly VaultEntry[], kind: VaultKind, q = ''): VaultEntry[] {
  const needle = q.trim().toLowerCase();
  return entries.filter((e) => e.kind === kind
    && (!needle || [e.label, e.host, e.identifier ?? ''].some((s) => s.toLowerCase().includes(needle))));
}

/** The second line of a row: `hana@example.com · reserve.example.com`, plus the manager it comes from. */
export function entrySub(e: VaultEntry, sourceName?: (backend: string) => string): string {
  const parts = e.kind === 'login' ? [e.identifier, e.host] : [e.host || KIND_LABEL[e.kind as VaultKind] || null];
  if (!e.local) parts.push(sourceName?.(e.backend) ?? e.backend);
  return parts.filter(Boolean).join(' · ');
}

/** `2026-12-09T…` → `12/9 (水)` (the year when it is not this year). */
export function dateLabel(iso: string | null | undefined, now = new Date()): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const year = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}/`;
  return `${year}${d.getMonth() + 1}/${d.getDate()} (${'日月火水木金土'[d.getDay()]})`;
}

// ---------------------------------------------------------------- sources (local vault + password managers)
/** ready: the local vault. locked / unlocked: an enabled manager. off: turned off here. missing: not on the server. */
export type SourceState = 'ready' | 'locked' | 'unlocked' | 'off' | 'missing';

export interface VaultSourceRow {
  name: string;
  displayName: string;
  state: SourceState;
  /** A password manager (anything but the local vault). */
  external: boolean;
}

export function sourceState(s: VaultSource): SourceState {
  if (!s.needs_unlock) return 'ready';
  if (!s.installed) return 'missing';
  if (!s.enabled) return 'off';
  return s.unlocked ? 'unlocked' : 'locked';
}

export function toSourceRow(s: VaultSource): VaultSourceRow {
  const external = s.name !== 'local';
  return { name: s.name, displayName: external ? s.display_name || s.name : 'この保管庫', state: sourceState(s), external };
}

export async function vaultSources(c: VaultClient, profile?: string): Promise<VaultSourceRow[]> {
  const { sources = [] } = await read<VaultSourcesResult>(c, 'vault.sources', profile);
  return sources.map(toSourceRow);
}

export const SOURCE_STATE_LABEL: Record<SourceState, string> = {
  ready: '使えます', locked: 'ロック中', unlocked: '解除済み', off: '使いません', missing: 'サーバーに見つかりません',
};

/** Turns a password manager on or off for this profile (off also locks it). */
export const setSourceEnabled = (c: VaultClient, name: string, enabled: boolean, profile?: string) =>
  write<VaultSourceSetResult>(c, 'vault.source.set', profile, { name, enabled });

/** Unlocks a password manager. The master password goes to the server once and is scrubbed from any error. */
export async function unlockSource(c: VaultClient, name: string, password: string, profile?: string): Promise<VaultUnlockResult> {
  if (!password) throw Error('マスターパスワードを入れてください');
  return guardSecrets(write<VaultUnlockResult>(c, 'vault.unlock', profile, { name, password }), [password]);
}

/** Locks one manager, or every one without a name. */
export const lockSource = (c: VaultClient, name?: string | null, profile?: string) =>
  write<VaultLockResult>(c, 'vault.lock', profile, name ? { name } : {});

export const removeVaultItem = (c: VaultClient, id: string, profile?: string) =>
  write<VaultRemoveResult>(c, 'vault.remove', profile, { id });

// ---------------------------------------------------------------- adding an item (input-only secrets)
export interface LoginDraft { kind: 'login'; label: string; site: string; identifier: string; password: string }
export interface PaymentDraft {
  kind: 'payment'; label: string; site: string; cardNumber: string; expiry: string; cvc: string; holder?: string;
}
export interface AddressDraft {
  kind: 'address'; label: string; site: string; postalCode: string; region?: string; city: string; line1: string;
  line2?: string; country: string;
}
export type VaultDraft = LoginDraft | PaymentDraft | AddressDraft;

/** `reserve.example.com` or `https://…` → the origin (`https://reserve.example.com`); null when it is not a web address. */
export function normalizeSite(input: string): string | null {
  const v = input.trim();
  if (!v) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`);
    if (!/^https?:$/.test(url.protocol) || !url.hostname || /\s/.test(v)) return null;
    if (!url.hostname.includes('.') && url.hostname !== 'localhost') return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function identifierType(identifier: string): 'email' | 'phone' | 'username' {
  const v = identifier.trim();
  if (v.includes('@')) return 'email';
  return /^\+?[\d\s()-]{6,}$/.test(v) ? 'phone' : 'username';
}

/** `12/27`, `12 / 2027` → { month: '12', year: '2027' }; null when it is not a month and a year. */
export function parseExpiry(input: string): { month: string; year: string } | null {
  const m = /^\s*(\d{1,2})\s*\/\s*(\d{2}|\d{4})\s*$/.exec(input);
  if (!m) return null;
  const month = Number(m[1]);
  if (month < 1 || month > 12) return null;
  return { month: String(month).padStart(2, '0'), year: m[2].length === 2 ? `20${m[2]}` : m[2] };
}

const digits = (s: string) => s.replace(/\D/g, '');

/** Why the draft cannot be saved yet (Japanese), or null. Never quotes a value. */
export function draftProblem(d: VaultDraft): string | null {
  if (!d.label.trim()) return '名前を入れてください';
  // every kind is filled only on its saved origin (tools/browser_vault_tool.py _bound_page_origin), so it is required
  if (!d.site.trim()) return '使うサイトを入れてください';
  if (!normalizeSite(d.site)) return 'サイトのアドレスを確かめてください';
  if (d.kind === 'login') {
    if (!d.identifier.trim()) return 'ユーザー名を入れてください';
    if (!d.password) return 'パスワードを入れてください';
  } else if (d.kind === 'payment') {
    const n = digits(d.cardNumber).length;
    if (n < 12 || n > 19) return 'カード番号を確かめてください';
    if (!parseExpiry(d.expiry)) return '有効期限を「月 / 年」で入れてください';
    if (!/^\d{3,4}$/.test(d.cvc.trim())) return 'セキュリティコードを確かめてください';
  } else {
    if (!d.postalCode.trim()) return '郵便番号を入れてください';
    if (!d.city.trim()) return '市区町村を入れてください';
    if (!d.line1.trim()) return '番地を入れてください';
    if (!d.country.trim()) return '国を入れてください';
  }
  return null;
}

/** The vault.add params (Hermes's canonical field names, agent/vault_store.py PAYMENT_FIELDS / ADDRESS_FIELDS). */
export function draftParams(d: VaultDraft): { kind: VaultKind; label: string; origin?: string; secret: Record<string, string> } {
  const origin = normalizeSite(d.site) ?? undefined;
  const base = { kind: d.kind, label: d.label.trim(), ...(origin ? { origin } : {}) };
  if (d.kind === 'login') {
    const identifier = d.identifier.trim();
    return { ...base, secret: { identifier_type: identifierType(identifier), identifier, password: d.password } };
  }
  const drop = (o: Record<string, string | undefined>) =>
    Object.fromEntries(Object.entries(o).filter((e): e is [string, string] => !!e[1]?.trim()).map(([k, v]) => [k, v.trim()]));
  if (d.kind === 'payment') {
    const exp = parseExpiry(d.expiry);
    return { ...base, secret: drop({ card_number: digits(d.cardNumber), exp_month: exp?.month, exp_year: exp?.year, cvc: d.cvc, cardholder_name: d.holder }) };
  }
  return { ...base, secret: drop({
    postal_code: d.postalCode, state: d.region, city: d.city, address_line1: d.line1, address_line2: d.line2, country: d.country,
  }) };
}

/** Adds an item; the secret payload is sent once and scrubbed (every value) from any error. Resolves to the new id. */
export async function addVaultItem(c: VaultClient, d: VaultDraft, profile?: string): Promise<VaultAddResult> {
  const problem = draftProblem(d);
  if (problem) throw Error(problem);
  const params = draftParams(d);
  const { identifier_type: _type, ...secret } = params.secret;
  const secrets = [...Object.values(secret), d.kind === 'payment' ? d.cardNumber : null];
  return guardSecrets(write<VaultAddResult>(c, 'vault.add', profile, params), secrets);
}
