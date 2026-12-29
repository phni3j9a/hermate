// Interpretation of `DELETE /api/profiles/{name}` (Hermes v1.1.2 web_routers/profiles.py). A delete whose
// directory is gone but whose identity/routing settlement is still pending answers 200 with
// `{ok: true, path, identity_settled: false, settlement_pending: true, retry_command}`. That is a completed
// delete with post-processing pending — the UI must not ask to retry the delete; it may show the retry command
// (never run it) so the user can finish the settlement on the server.
export type ProfileDeleteOutcome = {
  /** True when `identity_settled: false` or `settlement_pending: true`. */
  settlementPending: boolean;
  /** Server-provided `retry_command` for the pending post-processing, or null. */
  retryCommand: string | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function parseProfileDeleteResponse(raw: unknown): ProfileDeleteOutcome {
  const rec = isRecord(raw) ? raw : {};
  const pending = rec.identity_settled === false || rec.settlement_pending === true;
  const retry = typeof rec.retry_command === 'string' && rec.retry_command.trim() ? rec.retry_command.trim() : null;
  return {
    settlementPending: pending,
    retryCommand: retry,
  };
}

export type ProfileDeleteHttpClient = {
  requestHttp(path: string, init?: RequestInit): Promise<Response>;
};

/** DELETE the profile; older gateways/mocks without a JSON body still count as a clean delete. */
export async function deleteProfileViaHttp(
  client: ProfileDeleteHttpClient, profile: string,
): Promise<ProfileDeleteOutcome> {
  const response = await client.requestHttp('/api/profiles/' + encodeURIComponent(profile), { method: 'DELETE' });
  if (!response.ok) throw Error('Delete failed');
  let raw: unknown = null;
  try { raw = await response.json(); } catch { raw = null; }
  return parseProfileDeleteResponse(raw);
}
