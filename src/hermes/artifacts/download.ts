import { groupsApi } from '../groups/groups-api';
import type { HermesClient } from '../transport/client';
import { JsonRpcGatewayError, jsonRpcErrorReason } from '../vendor/json-rpc-channel';
import { rasterImage, rasterMime, safeName, saveOnly, type GatewayFileRef, type GroupAttachmentRef } from './refs';

export const ARTIFACT_MAX_BYTES = 25 * 1024 * 1024;
const GROUP_MAX = Math.min(15_000_000, ARTIFACT_MAX_BYTES);
export interface Download { bytes: Uint8Array; name: string; mime: string; size: number; saveOnly: boolean }
const messages = {
  'no-http': '開発接続では HTTP が無いためファイルを取得できません',
  forbidden: 'このファイルへのアクセスが許可されていません', 'not-found': 'ファイルが見つかりません',
  'too-large': 'ファイルが大きすぎます', busy: '使用中のファイルは取得できません',
  unauthorized: '再ログインが必要です', network: '通信に失敗しました。接続を確認してください',
  aborted: 'ダウンロードをキャンセルしました', timeout: 'ダウンロードがタイムアウトしました',
  unavailable: 'このファイルは取得できません',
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
  if (error instanceof JsonRpcGatewayError) {
    const reason = String(jsonRpcErrorReason(error)).toLowerCase();
    if (reason === 'permission_denied') return new ArtifactError('forbidden');
    if (/(^|_)(not_found|missing|expired|gone)$/.test(reason) || error.code === 4004) return new ArtifactError('not-found');
    return new ArtifactError('unavailable');
  }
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

async function boundedBody(response: Response, limit: number) {
  if (Number(response.headers.get('content-length')) > limit) throw new ArtifactError('too-large');
  const reader = response.body?.getReader?.();
  if (!reader) {
    // shortcut: legacy RN fetch buffers before returning; prefer Expo's streaming global fetch.
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > limit) throw new ArtifactError('too-large');
    return bytes;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new ArtifactError('too-large');
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

const aliases: Record<string, string> = {
  'image/jpg': 'image/jpeg', 'image/x-ms-bmp': 'image/bmp', 'image/x-png': 'image/png',
  'audio/x-wav': 'audio/wav', 'audio/x-m4a': 'audio/mp4', 'audio/3gpp': 'video/3gpp',
  'text/x-markdown': 'text/markdown', 'application/x-yaml': 'application/yaml', 'application/x-zip-compressed': 'application/zip',
  'text/xml': 'application/xml', 'text/yaml': 'application/yaml', 'text/x-yaml': 'application/yaml', 'text/rtf': 'application/rtf',
};
function canonicalMime(type: string) {
  const mime = type.split(';', 1)[0].trim().toLowerCase();
  return Object.hasOwn(aliases, mime) ? aliases[mime] : mime;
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
      if (canonicalMime(media.headers.get('content-type') ?? '') === 'text/html') throw new ArtifactError('bad-response');
      // JSON includes base64 expansion and the data URL envelope, not just the file bytes.
      const json = await boundedBody(media, Math.ceil(ARTIFACT_MAX_BYTES / 3) * 4 + 128);
      const url = JSON.parse(new TextDecoder().decode(json))?.data_url;
      const prefix = typeof url === 'string' && /^data:(image\/[\w.+-]+);base64,/i.exec(url);
      if (!prefix) throw new ArtifactError('bad-response');
      const bytes = decode(url.slice(prefix[0].length), ARTIFACT_MAX_BYTES, 'bad-response');
      return { bytes, saveOnly: saveOnly(ref) || canonicalMime(prefix[1]) !== rasterMime(ref.path) };
    }
  }
  const query = `path=${path}&profile=${encodeURIComponent(ref.profile)}&session_id=${encodeURIComponent(ref.sessionId)}`;
  const response = await client.requestHttp(`/api/fs/download?${query}`, { signal });
  const mime = canonicalMime(response.headers.get('content-type') ?? '');
  if (mime === 'text/html' && !/\.html?$/i.test(ref.path)) throw new ArtifactError('bad-response');
  // Python mimetypes can report the inner type for compressed files (e.g. text/csv for .csv.gz).
  const mismatch = !!mime && mime !== 'application/octet-stream' && !/\.(gz|tgz|bz2|xz)$/i.test(ref.path)
    && mime !== canonicalMime(ref.mime);
  const bytes = await boundedBody(response, ARTIFACT_MAX_BYTES);
  return { bytes, saveOnly: saveOnly(ref) || saveOnly({ name: '', mime }) || mismatch };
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
    const data = await gatewayBytes(client, ref, controller.signal);
    if (controller.signal.aborted) throw new ArtifactError('aborted');
    return { ...data, name: ref.name, mime: ref.mime, size: data.bytes.byteLength };
  } catch (err) {
    if (controller.signal.aborted) throw new ArtifactError(signal?.aborted ? 'aborted' : 'timeout');
    // Stop native buffering on rejected headers as well as on a mid-stream overflow.
    controller.abort();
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
    const serverMime = typeof result.mime === 'string' ? canonicalMime(result.mime) : '';
    const expected = canonicalMime(ref.mime);
    const mime = [serverMime, expected].find(m => /^[\w.+-]+\/[\w.+-]+$/.test(m)) ?? 'application/octet-stream';
    const mismatch = name !== ref.name || serverMime !== expected || (rasterImage(name) && mime !== rasterMime(name));
    return { bytes, size: bytes.length, name, mime, saveOnly: saveOnly(ref) || saveOnly({ name, mime }) || mismatch };
  } catch (err) { throw mapped(err); }
}
