// Notification taps: `hermate://push-open?install_id=&kind=&profile=&session_id=&request_id=` (built by the app and by the
// native HermateFirebaseMessagingService the same way) → a screen. Every value is untrusted: unknown or malformed
// values are dropped, never navigated with.
import { canonicalIds } from '../bots/roster';
import type { ProfileRow } from '../transport/client';

export const PUSH_OPEN_URL = 'hermate://push-open';

export interface PushOpenParams {
  install_id?: string;
  kind?: string;
  profile?: string;
  session_id?: string;
  request_id?: string;
}

export type PushTarget =
  | { screen: 'Inbox'; params?: { profile?: string; open?: InboxOpen } }
  | { screen: 'BotChat'; params: { profile: string; sessionId?: string } }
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
  install_id: /^[a-f0-9]{64}$/,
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
 * Where a tap goes: waiting kinds → Inbox; the test → Push settings; any Agent's (including the default profile)
 * routine delivery or canonical Agent Chat session → BotChat main; its other session → BotChat side chat; a session
 * without a profile → the default profile's session; a named profile without a session → BotChat main; else Inbox.
 * `profiles` (when known) tells an Agent's canonical Agent Chat session from a side chat.
 */
export function resolvePushTarget(params: PushOpenParams, profiles: ProfileRow[] = []): PushTarget {
  const { kind, profile, session_id } = clean(params);
  const open = inboxOpenOf(params);
  if (open) return { screen: 'Inbox', params: { ...(profile && { profile }), open } };
  if (kind === 'test') return { screen: 'Push' };
  const targetProfile = profile ?? (session_id ? 'default' : undefined);
  if (!targetProfile) return { screen: 'Inbox' };
  if (kind === 'delivery') return { screen: 'BotChat', params: { profile: targetProfile } };
  if (session_id) {
    const row = profiles.find((r) => r.name === targetProfile);
    if (row && canonicalIds(row).includes(session_id)) return { screen: 'BotChat', params: { profile: targetProfile } };
    return { screen: 'BotChat', params: { profile: targetProfile, sessionId: session_id } };
  }
  return { screen: 'BotChat', params: { profile: targetProfile } };
}
