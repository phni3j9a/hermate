// Notification taps: `hermate://push-open?kind=&profile=&session_id=&request_id=` (built by the app and by the
// native HermateFirebaseMessagingService the same way) → a screen. Every value is untrusted: unknown or malformed
// values are dropped, never navigated with.
import { canonicalIds } from '../bots/roster';
import type { ProfileRow } from '../transport/client';

export const PUSH_OPEN_URL = 'hermate://push-open';

export interface PushOpenParams {
  kind?: string;
  profile?: string;
  session_id?: string;
  request_id?: string;
}

export type PushTarget =
  | { screen: 'Inbox'; params?: { profile?: string } }
  | { screen: 'BotChat'; params: { profile: string; sessionId?: string } }
  | { screen: 'ChatThread'; params: { storedSessionId: string } }
  | { screen: 'Push' };

/** Kinds that wait on the user (answered from the Inbox). */
export const ASK_KINDS = ['approval', 'clarify', 'input', 'sudo', 'secret'] as const;

type AskKind = typeof ASK_KINDS[number];
export type InboxOpen = { kind: AskKind; session_id?: string; request_id?: string };

export function inboxOpenOf(params: PushOpenParams): InboxOpen | undefined {
  const { kind, session_id, request_id } = clean(params);
  const ask = ASK_KINDS.find(k => k === kind);
  if (!ask) return;
  return { kind: ask, ...(session_id && { session_id }), ...(request_id && { request_id }) };
}

const VALID: Record<keyof PushOpenParams, RegExp> = {
  kind: /^[a-z_]{1,32}$/,
  profile: /^[a-z0-9][a-z0-9_-]{0,63}$/, // Hermes' profile id rule (plugin pair_api.py)
  session_id: /^[A-Za-z0-9._:-]{1,256}$/,
  request_id: /^[A-Za-z0-9._:-]{1,256}$/,
};
const KEYS = Object.keys(VALID) as (keyof PushOpenParams)[];

function clean(raw: Partial<Record<keyof PushOpenParams, unknown>>): PushOpenParams {
  const out: PushOpenParams = {};
  for (const k of KEYS) {
    const v = raw[k];
    if (typeof v === 'string' && VALID[k].test(v)) out[k] = v;
  }
  return out;
}

export function buildPushOpenUrl(params: PushOpenParams): string {
  const p = clean(params);
  const query = KEYS.filter((k) => p[k]).map((k) => `${k}=${encodeURIComponent(p[k]!)}`).join('&');
  return query ? `${PUSH_OPEN_URL}?${query}` : PUSH_OPEN_URL;
}

/** The params of a push-open link; null for any other URL. */
export function parsePushOpenUrl(url: string | null | undefined): PushOpenParams | null {
  if (typeof url !== 'string') return null;
  const [base, query = '', ...rest] = url.split('#')[0].split('?');
  if (base !== PUSH_OPEN_URL || rest.length) return null;
  const raw: Record<string, string> = {};
  for (const pair of query.split('&')) {
    const i = pair.indexOf('=');
    if (i <= 0) continue;
    const key = pair.slice(0, i);
    if (!(KEYS as string[]).includes(key) || key in raw) continue; // first value wins
    try {
      raw[key] = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
    } catch {} // malformed escapes drop the value
  }
  return clean(raw);
}

/**
 * Where a tap goes: waiting kinds → Inbox; the test → Push settings; a Bot's routine delivery or its canonical Bot
 * Chat session → BotChat main; a Bot's other session → BotChat side chat; another session → ChatThread; a named Bot →
 * BotChat main; else Inbox. `profiles` (when known) tells a Bot's canonical Bot Chat session from a side chat.
 */
export function resolvePushTarget(params: PushOpenParams, profiles: ProfileRow[] = []): PushTarget {
  const { kind, profile, session_id } = clean(params);
  if (kind && (ASK_KINDS as readonly string[]).includes(kind)) return { screen: 'Inbox', params: profile ? { profile } : undefined };
  if (kind === 'test') return { screen: 'Push' };
  const bot = profile && profile !== 'default' ? profile : undefined;
  if (bot && kind === 'delivery') return { screen: 'BotChat', params: { profile: bot } };
  if (session_id) {
    if (bot) {
      const row = profiles.find((r) => r.name === bot);
      if (row && canonicalIds(row).includes(session_id)) return { screen: 'BotChat', params: { profile: bot } };
      return { screen: 'BotChat', params: { profile: bot, sessionId: session_id } };
    }
    return { screen: 'ChatThread', params: { storedSessionId: session_id } };
  }
  if (bot) return { screen: 'BotChat', params: { profile: bot } };
  return { screen: 'Inbox' };
}
