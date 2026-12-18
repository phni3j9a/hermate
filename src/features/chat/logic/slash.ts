// Slash commands typed in the chat input (`/model`, `/compact`, `/status` …). Pure: the parser and the
// `command.dispatch` union follow Hermes' shared wire contract (apps/shared/src/slash.ts); which commands the
// app runs itself follows Desktop (apps/desktop/src/lib/desktop-slash-commands.ts), because the shared gateway
// refuses them as `slash.exec` (gateway/session_commands.py `command_verdict`, slash-exec-verdicts.json).
import type {
  CommandsCatalogResult, CompletionItem, ModelOptionsResult,
} from '../../../hermes/vendor/gateway-contract.generated';
import { usableModels } from './model-list';
import type { Wire } from './thread';

/** A command: `/` at position 0, a bare name, then whitespace or the end. `/usr/local` and `run /x` are prose. */
const SLASH_COMMAND_RE = /^\/[^\s/]*(?:\s|$)/;
export const looksLikeSlashCommand = (text: string) => SLASH_COMMAND_RE.test(text);

/** `/Name  arg…` → lower-cased name and the trimmed argument (its interior kept verbatim, newlines too). */
export function parseSlashCommand(line: string): { name: string; arg: string } {
  const m = /^(\S+)([\s\S]*)$/.exec(line.replace(/^\/+/, ''));
  return m ? { name: m[1].toLowerCase(), arg: m[2].trim() } : { name: '', arg: '' };
}

/** What the app does itself; everything else goes to the server (`slash.exec`). */
export type NativeAction = 'new' | 'stop' | 'model' | 'compact';
const NATIVE: Record<string, NativeAction> = {
  new: 'new', clear: 'new', reset: 'new',
  stop: 'stop',
  model: 'model',
  compact: 'compact', compress: 'compact',
};
export type SlashRoute =
  | { kind: 'native'; action: NativeAction; name: string; arg: string }
  | { kind: 'server'; name: string; arg: string };

/** null: not a command (send it as a message). */
export function routeSlash(line: string): SlashRoute | null {
  if (!looksLikeSlashCommand(line)) return null;
  const { name, arg } = parseSlashCommand(line);
  if (!name) return null;
  const action = NATIVE[name.replaceAll('_', '-')];
  // `/model --runtime …` is a server setting; every other /model form is the app's picker
  if (action && !(action === 'model' && /^--runtime\b/.test(arg))) return { kind: 'native', action, name, arg };
  return { kind: 'server', name, arg };
}

/** Chat's new-chat commands (`/new`, `/clear`, `/reset`); the old Chat screen still handles all three. */
export const chatOnly = (route: SlashRoute | null) => route?.kind === 'native' && route.action === 'new';
/** Bot chats allow `/new` (a new side-chat draft) but keep `/clear` and `/reset` blocked. */
export const botBlocked = (route: SlashRoute | null) =>
  route?.kind === 'native' && route.action === 'new' && route.name !== 'new';
/** How Bot Chat handles a slash route: `/new` starts a side-chat draft, `/model` opens the model flow, `/stop`
 *  is a no-op without a running turn, while `/compact` and server commands need an existing session. `/clear`
 *  and `/reset` stay blocked. null: not a command. */
export type BotSlashNeed = 'blocked' | 'new' | 'model' | 'stop' | 'session';
export function botSlashNeed(route: SlashRoute | null): BotSlashNeed | null {
  if (!route) return null;
  if (botBlocked(route)) return 'blocked';
  if (route.kind === 'native') {
    if (route.action === 'new') return 'new';
    if (route.action === 'model') return 'model';
    if (route.action === 'stop') return 'stop';
  }
  return 'session';
}
export function botCompletions(items: CompletionItem[], replaceFrom?: number | null) {
  return (replaceFrom ?? 1) > 1 ? items : items.filter((item) => !botBlocked(routeSlash(applyCompletion('', item))));
}

export type Directive =
  | { type: 'exec'; output: string }
  | { type: 'plugin'; output: string }
  | { type: 'alias'; target: string }
  | { type: 'send'; message: string; display?: string; notice?: string }
  | { type: 'skill'; name: string; message?: string; display?: string }
  | { type: 'prefill'; message: string; notice?: string };

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** A `slash.exec` / `command.dispatch` answer as one directive, or null when it is malformed. A `slash.exec`
 *  answer without `type` is plain worker text (`output`, `warning` first). */
export function parseDirective(raw: unknown): Directive | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Wire;
  switch (r.type) {
    case undefined:
    case null:
      return { type: 'exec', output: [str(r.warning), str(r.output)].filter(Boolean).join('\n') };
    case 'exec':
      return { type: 'exec', output: str(r.output) ?? '' };
    case 'plugin':
      return { type: 'plugin', output: str(r.output) ?? '' };
    case 'alias':
      return typeof r.target === 'string' ? { type: 'alias', target: r.target } : null;
    case 'send':
      return typeof r.message === 'string' ? { type: 'send', message: r.message, display: str(r.display), notice: str(r.notice) } : null;
    case 'skill':
      return typeof r.name === 'string' ? { type: 'skill', name: r.name, message: str(r.message), display: str(r.display) } : null;
    case 'prefill':
      return typeof r.message === 'string' ? { type: 'prefill', message: r.message, notice: str(r.notice) } : null;
    default:
      return null;
  }
}

export type SlashStep =
  | { kind: 'show'; text: string; tone: 'ok' | 'error' }
  | { kind: 'alias'; line: string }
  | { kind: 'prefill'; text: string; notice?: string }
  | { kind: 'send'; display: string; message: string; notice?: string };

/** What the thread does with a command's answer to `line` (`arg`: its argument, which an alias passes on). A skill's
 *  `message` is the model-facing skill body: it is sent, and the bubble shows `display` (else the typed line). */
export function directiveStep(d: Directive, line: string, arg: string): SlashStep {
  switch (d.type) {
    case 'exec':
    case 'plugin':
      return { kind: 'show', text: d.output.trim() || '（出力はありません）', tone: 'ok' };
    case 'alias':
      return { kind: 'alias', line: '/' + d.target.replace(/^\/+/, '') + (arg ? ' ' + arg : '') };
    case 'prefill':
      return { kind: 'prefill', text: d.message, notice: d.notice };
    case 'send':
    case 'skill':
      return d.message
        ? { kind: 'send', display: d.display || line, message: d.message, notice: d.type === 'send' ? d.notice : undefined }
        : { kind: 'show', text: '送る内容を受け取れませんでした', tone: 'error' };
  }
}

/** A refused or failed command as one line for the thread (`data.detail` carries the server's hint). */
export function slashErrorText(e: unknown): string {
  const { message, data } = (e ?? {}) as { message?: unknown; data?: { reason?: unknown; detail?: unknown } };
  const reason = String(data?.reason ?? message ?? e ?? '').replace(/^\s*(?:[A-Za-z]*Error|Exception):\s*/, '').trim();
  const detail = typeof data?.detail === 'string' ? data.detail : '';
  const head =
    reason === 'unsupported_command' ? 'このコマンドはアプリからは実行できません'
    : reason === 'permission_denied' ? 'このコマンドを実行する権限がありません'
    : reason === 'profile_mismatch' ? 'このチャットのプロファイルでは実行できません'
    : /test authority required/i.test(reason) ? 'テスト用のプロファイル以外には書き込めません'
    : /not connected/i.test(reason) ? '接続していません'
    : /timed? ?out/i.test(reason) ? 'サーバーから時間内に応答がありませんでした'
    : /revision[ _]conflict/i.test(reason) ? 'ほかの端末で会話が更新されました。もう一度試してください'
    : reason || 'コマンドを実行できませんでした';
  return detail && detail !== head ? `${head}\n${detail}` : head;
}

// --- completion ---

/** The line the completion popover is for: a single-line `/…` token, else null (no popover). */
export const completionQuery = (text: string) => (/^\/[^\n]*$/.test(text) && !text.startsWith('//') ? text : null);

/** The input after accepting `item`. An argument stub (`replace_from` > 1) replaces from that column; a command
 *  name replaces the whole token and gets a space so its argument can be typed (and completed) next. */
export function applyCompletion(text: string, item: Pick<CompletionItem, 'text'>, replaceFrom?: number | null): string {
  if (replaceFrom != null && replaceFrom > 1) return text.slice(0, replaceFrom) + item.text;
  const t = item.text.startsWith('/') ? item.text : '/' + item.text;
  return /\s$/.test(t) ? t : t + ' ';
}

/** `commands.catalog` as completion rows for a `/token` (the fallback when `complete.slash` is unavailable). */
export function catalogCompletions(catalog: Pick<CommandsCatalogResult, 'pairs'>, text: string, limit = 30): CompletionItem[] {
  if (/\s/.test(text)) return [];
  const q = text.slice(1).toLowerCase();
  const seen = new Set<string>();
  return (catalog.pairs ?? []).flatMap(([key, meta]) => {
    if (typeof key !== 'string') return [];
    const name = key.startsWith('/') ? key : '/' + key;
    if (!name.slice(1).toLowerCase().startsWith(q) || seen.has(name)) return [];
    seen.add(name);
    return [{ text: name, display: name, meta: typeof meta === 'string' ? meta : '' }];
  }).slice(0, limit);
}

// --- /model <name> ---

/** The usable model `/model <arg>` names: its id, else its short name (case-insensitive), on the provider in use first. */
export function findModel(o: Pick<ModelOptionsResult, 'providers' | 'provider'>, arg: string, current?: string | null) {
  const q = arg.trim().toLowerCase();
  if (!q) return null;
  const mine = current ?? o.provider;
  const providers = [...o.providers].sort((a, b) => Number(b.slug === mine) - Number(a.slug === mine));
  for (const p of providers) {
    if (p.authenticated === false) continue;
    const models = usableModels(p);
    const hit = models.find((m) => m.toLowerCase() === q) ?? models.find((m) => (m.split('/').pop() ?? m).toLowerCase() === q);
    if (hit) return { model: hit, provider: p.slug };
  }
  return null;
}
