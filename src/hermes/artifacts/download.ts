import { groupsApi } from '../groups/groups-api';
import type { HermesClient } from '../transport/client';
import { rasterImage, safeName, type GatewayFileRef, type GroupAttachmentRef } from './refs';

export const ARTIFACT_MAX_BYTES = 25 * 1024 * 1024;
const GROUP_MAX = Math.min(15_000_000, ARTIFACT_MAX_BYTES);
export interface Download { bytes: Uint8Array; name: string; mime: string; size: number }
const messages = {
  'no-http': '開発接続では HTTP が無いためファイルを取得できません',
  forbidden: 'このファイルへのアクセスが許可されていません', 'not-found': 'ファイルが見つかりません',
  'too-large': 'ファイルが大きすぎます', busy: '使用中のファイルは取得できません',
  unauthorized: '再ログインが必要です', network: '通信に失敗しました。接続を確認してください',
  aborted: 'ダウンロードをキャンセルしました', timeout: 'ダウンロードがタイムアウトしました',
  'bad-response': 'ファイルを取得できませんでした', integrity: 'ファイルが破損しているか、一致しません',
};
export class ArtifactError extends Error {
  constructor(readonly code: keyof typeof messages) { super(messages[code]); }
}
const statuses: Record<number, ArtifactError['code']> = {
  401: 'unauthorized', 403: 'forbidden', 404: 'not-found', 409: 'busy', 413: 'too-large',
};
function mapped(error: unknown) {
  if (error instanceof ArtifactError) return error;
  const e = error as { status?: number; message?: string; name?: string } | null;
  if (e?.status) return new ArtifactError(statuses[e.status] ?? 'bad-response');
  if (e?.message === 'No HTTP session') return new ArtifactError('no-http');
  if (e?.name === 'AbortError' || e?.message === 'Cancelled') return new ArtifactError('aborted');
  if (/timeout|timed out/i.test(`${e?.name} ${e?.message}`)) return new ArtifactError('timeout');
  return new ArtifactError(error instanceof SyntaxError ? 'bad-response' : 'network');
}

// Decode padded, canonical base64 without a file-sized binary string or a repeated-group regex on Hermes.
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function decode(data: string, limit: number, failure: 'integrity' | 'bad-response') {
  if (typeof data !== 'string' || data.length % 4) throw new ArtifactError(failure);
  const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  const size = data.length / 4 * 3 - pad;
  if (size > limit) throw new ArtifactError(failure === 'integrity' ? failure : 'too-large');
  const bytes = new Uint8Array(size);
  let acc = 0, bits = 0, n = 0;
  for (let i = 0; i < data.length - pad; i++) {
    const digit = alphabet.indexOf(data[i]);
    if (digit < 0) throw new ArtifactError(failure);
    acc = (acc << 6) | digit;
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes[n++] = acc >> bits; }
  }
  if (acc & ((1 << bits) - 1)) throw new ArtifactError(failure);
  return bytes;
}

async function gatewayBytes(client: Pick<HermesClient, 'requestHttp'>, ref: GatewayFileRef, signal: AbortSignal) {
  const path = encodeURIComponent(ref.path);
  if (rasterImage(ref.path)) {
    let media: Response | undefined;
    try { media = await client.requestHttp(`/api/media?path=${path}`, { signal }); }
    catch (err) {
      const status = (err as { status?: number })?.status;
      if (status !== 403 && status !== 415) throw err;
    }
    if (media) {
      if (/^text\/html\b/i.test(media.headers.get('content-type') ?? '')) throw new ArtifactError('bad-response');
      // JSON includes base64 expansion and the data URL envelope, not just the file bytes.
      if (Number(media.headers.get('content-length')) > Math.ceil(ARTIFACT_MAX_BYTES / 3) * 4 + 128)
        throw new ArtifactError('too-large');
      const url = (await media.json())?.data_url;
      const prefix = typeof url === 'string' && /^data:image\/[\w.+-]+;base64,/.exec(url);
      if (!prefix) throw new ArtifactError('bad-response');
      return decode(url.slice(prefix[0].length), ARTIFACT_MAX_BYTES, 'bad-response');
    }
  }
  const query = `path=${path}&profile=${encodeURIComponent(ref.profile)}&session_id=${encodeURIComponent(ref.sessionId)}`;
  const response = await client.requestHttp(`/api/fs/download?${query}`, { signal });
  if (Number(response.headers.get('content-length')) > ARTIFACT_MAX_BYTES) throw new ArtifactError('too-large');
  if (/^text\/html\b/i.test(response.headers.get('content-type') ?? '') && !/\.html?$/i.test(ref.path))
    throw new ArtifactError('bad-response');
  // shortcut: RN fetch cannot stream; without Content-Length we must read before enforcing the cap.
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > ARTIFACT_MAX_BYTES) throw new ArtifactError('too-large');
  return bytes;
}

export async function fetchGatewayFile(client: Pick<HermesClient, 'requestHttp' | 'getSnapshot'>, ref: GatewayFileRef,
  { signal, timeoutMs = 120_000 }: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<Download> {
  if (client.getSnapshot().devAttach) throw new ArtifactError('no-http');
  if (!ref.profile?.trim() || !ref.sessionId?.trim()) throw new ArtifactError('bad-response');
  if (signal?.aborted) throw new ArtifactError('aborted');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  const timer = setTimeout(abort, timeoutMs);
  try {
    const bytes = await gatewayBytes(client, ref, controller.signal);
    if (controller.signal.aborted) throw new ArtifactError('aborted');
    return { bytes, name: ref.name, mime: ref.mime, size: bytes.byteLength };
  } catch (err) {
    if (controller.signal.aborted) throw new ArtifactError(signal?.aborted ? 'aborted' : 'timeout');
    throw mapped(err);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function fetchGroupAttachment(client: Pick<HermesClient, 'readRpc' | 'writeRpc'>, ref: GroupAttachmentRef,
  { sha256, signal }: { sha256: (bytes: Uint8Array<ArrayBuffer>) => Promise<string> | string; signal?: AbortSignal }): Promise<Download> {
  if (ref.size > GROUP_MAX) throw new ArtifactError('too-large');
  if (signal?.aborted) throw new ArtifactError('aborted');
  try {
    const result = await groupsApi(client, ref.profile).attachmentDownload(ref.roomId, ref.eventId, ref.attachmentId);
    // RPC cannot be unsent: discard cancelled results before decoding or writing anything.
    if (signal?.aborted) throw new ArtifactError('aborted');
    if (!result || result.attachment_id !== ref.attachmentId || result.event_id !== ref.eventId || result.size !== ref.size
      || !Number.isSafeInteger(result.size) || result.size < 0 || !/^[0-9a-f]{64}$/.test(result.sha256))
      throw new ArtifactError('integrity');
    const bytes = decode(result.data_base64, result.size, 'integrity');
    if (bytes.length !== result.size || await sha256(bytes) !== result.sha256) throw new ArtifactError('integrity');
    const name = safeName(typeof result.name === 'string' && result.name || ref.name);
    const mime = [result.mime, ref.mime].find(m => typeof m === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(m));
    return { bytes, size: bytes.length, name, mime: mime?.toLowerCase() ?? 'application/octet-stream' };
  } catch (err) { throw mapped(err); }
}
