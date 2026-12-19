// A profile's SOUL.md over the gateway's HTTP routes (`GET` / `PUT /api/profiles/{name}/soul`). Pure TS over the
// client's `requestJson` and snapshot, so `bun poc/test-soul-api.ts` drives it with a fake. Writes go through the
// HermesClient guard like every other HTTP write; this module only maps old gateways and missing HTTP to one answer.
export type SoulDocument = { content: string; exists: boolean };

/** A gateway without these routes, or a connection with no HTTP session (dev-attach). */
export class SoulUnavailable extends Error {}

export type SoulClient = {
  getSnapshot(): { devAttach: boolean };
  requestJson<T>(path: string, init?: RequestInit): Promise<T>;
};

export function soulPath(profile: string): string {
  return `/api/profiles/${encodeURIComponent(profile)}/soul`;
}

const noHttp = (e: unknown) => (e as Error | null)?.message === 'No HTTP session';
const statusOf = (e: unknown) => (e as { status?: number } | null)?.status;
const unavailable = (e: unknown) => {
  const status = statusOf(e);
  return noHttp(e) || status === 404 || status === 405 || status === 501;
};

async function call<T>(client: SoulClient, path: string, init?: RequestInit): Promise<T> {
  if (client.getSnapshot().devAttach) throw new SoulUnavailable();
  try {
    return await client.requestJson<T>(path, init);
  } catch (e) {
    if (unavailable(e)) throw new SoulUnavailable();
    throw e;
  }
}

export async function fetchSoul(client: SoulClient, profile: string): Promise<SoulDocument> {
  const raw = await call<unknown>(client, soulPath(profile));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Invalid SOUL.md response');
  const { content, exists } = raw as { content?: unknown; exists?: unknown };
  if (typeof content !== 'string') throw Error('Invalid SOUL.md response');
  return { content, exists: typeof exists === 'boolean' ? exists : content !== '' };
}

export async function saveSoul(client: SoulClient, profile: string, content: string): Promise<void> {
  const raw = await call<unknown>(client, soulPath(profile), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content }),
  });
  if (!raw || typeof raw !== 'object' || (raw as { ok?: unknown }).ok !== true) throw Error('SOUL.md was not saved');
}

/** The document screen's load contract: an unsupported gateway is a value, every other failure rejects. */
export type SoulDocumentLoad = { exists: boolean; text: string } | { unsupported: true };

export async function loadSoulDocument(client: SoulClient, profile: string): Promise<SoulDocumentLoad> {
  try {
    const doc = await fetchSoul(client, profile);
    return { exists: doc.exists, text: doc.content };
  } catch (e) {
    if (e instanceof SoulUnavailable) return { unsupported: true };
    throw e;
  }
}

/** The gateway confirms with `{ok: true}` and sends no body back, so the text just sent is the saved one. */
export async function saveSoulDocument(client: SoulClient, profile: string, text: string): Promise<{ exists: boolean; text: string }> {
  await saveSoul(client, profile, text);
  return { exists: true, text };
}
