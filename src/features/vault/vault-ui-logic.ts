// Pure presentation logic for the Vault / Managers / API key screens (no React Native imports, so
// `bun poc/test-vault-ui.ts` can check it): kind labels, counts and
// add labels, the server-metadata-only detail fields (a secret is never read back), the local replace action label,
// manager state words with the server's CLI setup commands, and the top-search visibility / key-name filter rules of
// design/mock PAGES.vault and PAGES.keys.
import type { EnvKey } from '../../hermes/vault/providers-api';
import { VAULT_KINDS, type SourceState, type VaultEntry } from '../../hermes/vault/vault-api';
import type { VaultKind } from '../../hermes/vendor/gateway-contract.generated';

/** The mock's kind labels (ログイン / カード / 住所). */
export const VAULT_KIND_LABEL: Record<VaultKind, string> = { login: 'ログイン', payment: 'カード', address: '住所' };

/** The fixed bottom add action for the selected kind (ログインを追加 / カードを追加 / 住所を追加). */
export const vaultKindAddLabel = (kind: VaultKind): string => `${VAULT_KIND_LABEL[kind]}を追加`;

/** What each kind does, in the fill note under its list (mock VKIND[2]). */
export const VAULT_KIND_NOTES: Record<VaultKind, string> = {
  login: 'ログインするときに、ここから直接ページに入力します。\nパスワードはエージェントにもアプリにも\n見えません。',
  payment: 'カードを使うときは、毎回あなたに確認します。\n登録したサイトでだけ使われ、\n番号はこのアプリに表示されません。',
  address: '登録したサイトの届け先や申し込みフォームの\n入力に使います。確認はありません。',
};

/** A saved secret's name on the detail page (its value is never available to show). */
export const SECRET_NOUN: Record<VaultEntry['kind'], string> = {
  login: 'パスワード', payment: 'カード情報', address: '住所', other: '中身',
};

/** The mock shows the kind search once the owner has more than one item. */
export const vaultSearchVisible = (count: number) => count > 1;

/** The mock shows the API-key search once there are more than two keys. */
export const apiKeySearchVisible = (count: number) => count > 2;

/** ログイン 2 / カード 1 / 住所 (counts only when non-zero), in VAULT_KINDS order. */
export function vaultKindTabs(entries: readonly VaultEntry[]): { value: VaultKind; label: string }[] {
  return VAULT_KINDS.map((value) => {
    const count = entries.reduce((n, e) => n + (e.kind === value ? 1 : 0), 0);
    return { value, label: count ? `${VAULT_KIND_LABEL[value]} ${count}` : VAULT_KIND_LABEL[value] };
  });
}

/** Case-insensitive name filter (the query is trimmed and uppercased); keeps list order. */
export function filterApiKeys(keys: readonly EnvKey[], q: string): EnvKey[] {
  const needle = q.trim().toUpperCase();
  if (!needle) return [...keys];
  return keys.filter((k) => k.name.toUpperCase().includes(needle));
}

export interface VaultDetailField {
  label: string;
  value: string;
  mono?: boolean;
  /** A stored secret's status (保存済み), shown muted with a lock mark. */
  locked?: boolean;
}

/**
 * The metadata-only fields of one vault item: the server never returns a password, card number, expiry, CVC, postal
 * code or address, so only what is really present is listed (no placeholder digits or made-up dates).
 */
export function vaultItemFields(entry: VaultEntry): VaultDetailField[] {
  const fields: VaultDetailField[] = [];
  const site = entry.origin || entry.host;
  const siteField = site ? { label: '使うサイト', value: site, mono: true } : null;
  if (entry.kind === 'login' && siteField) fields.push(siteField);
  if (entry.kind === 'login' && entry.identifier) fields.push({ label: 'ユーザー名', value: entry.identifier, mono: true });
  fields.push({ label: SECRET_NOUN[entry.kind], value: '保存済み', locked: true });
  if (entry.kind === 'login' && entry.hasOtp) fields.push({ label: 'ワンタイムコード', value: '使えます' });
  if (entry.kind !== 'login' && siteField) fields.push(siteField);
  return fields;
}

/** The replace row's label for one kind (パスワード / カード情報 / 住所を入れ替える). */
export const vaultReplaceLabel = (entry: Pick<VaultEntry, 'kind'>): string =>
  entry.kind === 'other' ? '入れ替える' : `${SECRET_NOUN[entry.kind]}を入れ替える`;

/** The optional card billing postal code (Hermes PAYMENT_FIELDS.billing_postal_code). */
export const VAULT_BILLING_POSTAL_LABEL = '請求先郵便番号（任意）';

/** Replace never seeds secrets, so a card replacement must re-enter its secret payment fields. */
export const VAULT_REPLACE_PAYMENT_REENTER =
  'カード番号・有効期限・セキュリティコード・名義・請求先郵便番号などの秘密の情報は自動で引き継がれないため、再入力してください。';

/** Where an item is kept and how to change it: a manager item is changed there; a local secret cannot be shown. */
export function vaultItemNote(entry: VaultEntry, manager: string | null): string {
  if (manager) return `${manager} の項目です。\n変えるときは ${manager} で行います。`;
  if (entry.kind === 'other') return '保存した中身は表示できません。\nこの種類の項目は入れ替えられません。';
  return `保存した${SECRET_NOUN[entry.kind]}は表示できません。\n入れ替えるときは、新しい内容を保存してから\n元の項目を削除します。途中でやめると、\n両方の項目が残ることがあります。`;
}

/** Manager state words supported by the vault.sources contract (ロック / 解除中 / 未導入 / オフ). */
export function managerStatusText(state: SourceState): string {
  switch (state) {
    case 'unlocked': return '解除中';
    case 'locked': return 'ロックされています';
    case 'off': return '使いません';
    case 'missing': return 'サーバーに入っていません';
    default: return '使えます';
  }
}

/** The server-side CLI sign-in command shown when a supported manager is not installed yet. */
export const MANAGER_SETUP: Readonly<Record<string, string>> = { onepassword: 'op signin', bitwarden: 'bw login' };
export const managerSetupCommand = (name: string): string | null => MANAGER_SETUP[name] ?? null;
