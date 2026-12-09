// Relay wire types and pure helpers: auth, dedupe, prefs filtering, FCM data mapping.
import { createHash } from 'node:crypto';

export interface DevicePrefs {
  reply: boolean;
  approval: boolean;
  routine: boolean;
}

export const DEFAULT_PREFS: DevicePrefs = { reply: true, approval: true, routine: true };

export interface Sealed {
  v: number;
  data: string;
}

// What hermes-mobile-app-connector posts to /notify (push/adapter.py + push/privacy.py).
export interface NotifyPayload {
  title?: string;
  body?: string;
  kind?: string;
  thread_id?: string;
  hermes?: {
    session_id?: string;
    source?: string;
    is_subagent?: boolean;
    desktop_active?: boolean;
    sealed?: Sealed;
    event_id?: string;
    private_preview_unavailable?: boolean;
  };
}

// Same rule as the plugin's push/pairing.py _INSTALL_KEY_RE.
const INSTALL_KEY_RE = /^[A-Za-z0-9_-]{32,256}$/;

/** The install key from `Authorization: Bearer <key>`, or null when absent or malformed. */
export function extractInstallKey(header: string | undefined): string | null {
  const match = /^Bearer ([^\s]+)$/.exec(header ?? '');
  return match && INSTALL_KEY_RE.test(match[1]) ? match[1] : null;
}

/** Lowercase hex sha256 of the install key (pairing.py install_id_for_key). */
export function installIdFor(installKey: string): string {
  return createHash('sha256').update(installKey, 'utf8').digest('hex');
}

export const DEDUPE_TTL_MS = 10 * 60 * 1000;
// shortcut: past 10k events per 10 minutes (all installs) the oldest are forgotten early; raise if that ever happens.
const DEDUPE_MAX_ENTRIES = 10_000;

/** Remembers (install_id, event_id) pairs for a TTL; insertion order equals expiry order. */
export class EventDeduper {
  private readonly seen = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(ttlMs = DEDUPE_TTL_MS, now: () => number = Date.now) {
    this.ttlMs = ttlMs;
    this.now = now;
  }

  /** True when the pair was already seen within the TTL; otherwise records it. */
  isDuplicate(installId: string, eventId: string): boolean {
    const now = this.now();
    for (const [key, expires] of this.seen) {
      if (expires > now && this.seen.size <= DEDUPE_MAX_ENTRIES) break;
      this.seen.delete(key);
    }
    const key = `${installId}:${eventId}`;
    if (this.seen.has(key)) return true;
    this.seen.set(key, now + this.ttlMs);
    return false;
  }
}

const APPROVAL_KINDS = new Set(['approval', 'clarify', 'input', 'sudo', 'secret']);
/** Kinds the plugin (push/privacy.py) and the relay itself emit; safe to name in logs. */
export const KNOWN_KINDS = new Set([...APPROVAL_KINDS, 'reply', 'turn_error', 'credits', 'delivery', 'system', 'test']);

/** Whether a device's prefs let a notification of `kind` through. Unknown kinds always pass. */
export function prefsAllow(kind: string, prefs: DevicePrefs): boolean {
  if (kind === 'reply') return prefs.reply;
  if (APPROVAL_KINDS.has(kind)) return prefs.approval;
  if (kind === 'delivery') return prefs.routine;
  return true;
}

export function effectiveKind(payload: NotifyPayload): string {
  return payload.kind || 'delivery';
}

export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const optString = (v: unknown) => v === undefined || typeof v === 'string';
const optBool = (v: unknown) => v === undefined || typeof v === 'boolean';

export function parseSealed(v: unknown): Sealed | null | undefined {
  if (v === undefined) return undefined;
  if (!isObject(v) || typeof v.v !== 'number' || !Number.isInteger(v.v) || typeof v.data !== 'string' || !v.data) {
    return null;
  }
  return { v: v.v, data: v.data };
}

/** Validates the /notify body shape; extra keys (subtitle, hermes.profile, …) are ignored. */
export function parseNotifyPayload(v: unknown): NotifyPayload | null {
  if (!isObject(v)) return null;
  if (![v.title, v.body, v.kind, v.thread_id].every(optString)) return null;
  if (v.hermes === undefined) return v as NotifyPayload;
  const h = v.hermes;
  if (!isObject(h)) return null;
  if (![h.session_id, h.source, h.event_id].every(optString)) return null;
  if (![h.is_subagent, h.desktop_active, h.private_preview_unavailable].every(optBool)) return null;
  if (parseSealed(h.sealed) === null) return null;
  return v as NotifyPayload;
}

export interface FcmDataInput {
  kind: string;
  title: string;
  body: string;
  installId: string;
  sealed?: Sealed;
  sessionId?: string;
  eventId?: string;
  threadId?: string;
}

/**
 * FCM `data` map (all string values). Empty optional keys are omitted to stay under FCM's 4 KB.
 * Title/body are capped: the plugin sends generic text and the real preview lives in `sealed`.
 */
export function buildFcmData(input: FcmDataInput): Record<string, string> {
  const data: Record<string, string> = {
    hermate_v: '1',
    kind: input.kind,
    title: input.title.slice(0, 100),
    body: input.body.slice(0, 400),
    install_id: input.installId,
  };
  if (input.sealed) {
    data.sealed_v = String(input.sealed.v);
    data.sealed_data = input.sealed.data;
  }
  if (input.sessionId) data.session_id = input.sessionId;
  if (input.eventId) data.event_id = input.eventId;
  if (input.threadId) data.thread_id = input.threadId;
  return data;
}

export function notifyData(payload: NotifyPayload, installId: string): Record<string, string> {
  return buildFcmData({
    kind: effectiveKind(payload),
    title: payload.title || 'Hermes Agent',
    body: payload.body || 'New activity. Open Hermes Agent to view.',
    installId,
    sealed: payload.hermes?.sealed,
    sessionId: payload.hermes?.session_id,
    eventId: payload.hermes?.event_id,
    threadId: payload.thread_id,
  });
}

export interface DeviceInput {
  device_id: string;
  fcm_token: string;
  label?: string;
  prefs?: Partial<DevicePrefs>;
}

export const DEVICE_ID_RE = /^[A-Za-z0-9._-]{4,128}$/;

/** Validates the /devices/register body; null when invalid. Unknown prefs keys are dropped. */
export function parseRegisterBody(v: unknown): DeviceInput | null {
  if (!isObject(v) || v.platform !== 'android') return null;
  const { device_id, fcm_token, label, prefs } = v;
  if (typeof device_id !== 'string' || !DEVICE_ID_RE.test(device_id)) return null;
  if (typeof fcm_token !== 'string' || !fcm_token || fcm_token.length > 4096) return null;
  if (label !== undefined && (typeof label !== 'string' || label.length > 128)) return null;
  const input: DeviceInput = { device_id, fcm_token, ...(label !== undefined ? { label } : {}) };
  if (prefs !== undefined) {
    if (!isObject(prefs)) return null;
    input.prefs = {};
    for (const key of ['reply', 'approval', 'routine'] as const) {
      if (prefs[key] === undefined) continue;
      if (typeof prefs[key] !== 'boolean') return null;
      input.prefs[key] = prefs[key];
    }
  }
  return input;
}
