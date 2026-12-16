// D-ChatRich attachments without React Native: limits, labels, the Hermes v0.23.6 staging flow, and the
// attachments a stored user row carries in its text. Device access (pickers, file reads) is injected.
//
// The flow (Hermes Desktop parity, gateway/session_images.py + session_ancillary.py + session_ingress_media.py):
// - image: `image.attach_bytes` (WS) stages the bytes under the profile's cache/images and answers {path, mime};
//   `prompt.submit` then carries `attachments: [{path, mime}]` and the turn sees the image natively.
// - file: `POST /api/chat/file-upload?profile=` (multipart) stages it and answers a `staged_upload` receipt;
//   `file.attach {staged_upload, name}` copies it into the session and answers `ref_text` (`@file:<path>`),
//   which goes in front of the typed words. Without an HTTP session (dev-attach) `file.attach {data_url, name}`.
import { onAccountChange } from '../../../storage/account-data';
import { CHAT_UPLOAD_PATH, type HermesClient } from '../../../hermes/transport/client';

export type AttachKind = 'image' | 'file';
export interface Attachment {
  id: string;
  kind: AttachKind;
  /** A local file (picked) or a data: URL; '' when only the server has the bytes (a stored row's path). */
  uri: string;
  name: string;
  mime: string;
  size: number | null;
}
export type StageTransport = Pick<HermesClient, 'writeRpc' | 'requestHttp'>;
export interface AttachIO {
  bytes(uri: string): Promise<Uint8Array<ArrayBuffer>>;
  /** The file's bytes as bare base64 (no data: prefix). */
  base64(uri: string): Promise<string>;
}
export interface Staged {
  attachments: { path: string; mime: string }[];
  refs: string[];
}

/** session_ingress_media._ATTACHMENT_LIMIT: images per prompt. Files share the cap to keep the strip short. */
export const MAX_ATTACHMENTS = 10;
/** hermes_constants.WEBAPP_ATTACHMENT_MAX_BYTES: the upload route and the staged copy. */
export const FILE_MAX_BYTES = 16 * 1024 * 1024;
/** prompt_attachments._ATTACH_BYTES_MAX_BYTES: image.attach_bytes. */
export const IMAGE_MAX_BYTES = 25 * 1024 * 1024;
/** session_ingress_media._ATTACHMENT_MIMES: what prompt.submit's attachments accept. */
export const SENDABLE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
/** The words Hermes Desktop sends for an image with no caption; never shown as the person's words. */
export const IMAGE_ONLY_TEXT = 'What do you see in this image?';
const UPLOAD_TIMEOUT_MS = 120_000;

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic',
  pdf: 'application/pdf', txt: 'text/plain', log: 'text/plain', md: 'text/markdown', csv: 'text/csv',
  json: 'application/json', zip: 'application/zip', patch: 'text/x-diff', diff: 'text/x-diff',
};
const KIND_BY_EXT: Record<string, string> = {
  log: 'ログ', txt: 'テキスト', md: 'テキスト', pdf: 'PDF', csv: '表', json: 'データ', yaml: 'データ', yml: 'データ',
  zip: '圧縮ファイル', patch: '変更案', diff: '変更案', png: '画像', jpg: '画像', jpeg: '画像', gif: '画像', webp: '画像',
  ts: 'コード', tsx: 'コード', js: 'コード', py: 'コード', sh: 'コード', kt: 'コード', swift: 'コード',
};

export const extOf = (name: string) => (/\.([a-z0-9]{1,8})$/i.exec(name)?.[1] ?? '').toLowerCase();
export const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path;
export const guessMime = (name: string) => MIME_BY_EXT[extOf(name)] ?? 'application/octet-stream';
/** The badge on a file tile (LOG, PDF…). */
export const badgeOf = (name: string) => extOf(name).toUpperCase().slice(0, 4) || 'FILE';

export function formatSize(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** The pill's second line: "ログ · 48 KB". */
export function describe(a: Pick<Attachment, 'name' | 'size' | 'kind'>): string {
  const kind = a.kind === 'image' ? '画像' : (KIND_BY_EXT[extOf(a.name)] ?? 'ファイル');
  const size = formatSize(a.size);
  return size ? `${kind} · ${size}` : kind;
}

/** Adds what was picked to what is staged, in order, up to the limits; `error` names the first refusal. */
export function admit(current: Attachment[], picked: Attachment[]): { items: Attachment[]; error: string | null } {
  const items = [...current];
  let error: string | null = null;
  for (const a of picked) {
    const max = a.kind === 'image' ? IMAGE_MAX_BYTES : FILE_MAX_BYTES;
    if (items.length >= MAX_ATTACHMENTS) error ??= `一度に添付できるのは ${MAX_ATTACHMENTS} 件までです`;
    else if (a.size != null && a.size > max) error ??= `${a.name} は大きすぎます（${max / 1024 / 1024} MB まで）`;
    else if (a.kind === 'image' && !SENDABLE_IMAGE_MIMES.has(a.mime)) error ??= `${a.name} はこの形式では送れません`;
    else items.push(a);
  }
  return { items, error };
}

const noHttp = (e: unknown) => String(e).includes('No HTTP session');
const statusOf = (e: unknown) => (e as { status?: number })?.status;

async function uploadFile(t: StageTransport, profile: string, a: Attachment, io: AttachIO) {
  const form = new FormData();
  // Expo fetch reads bytes(), not a URI; keep the picked name instead of the cache file's name.
  const part: Pick<File, 'name' | 'type' | 'bytes'> = { name: a.name, type: a.mime, bytes: () => io.bytes(a.uri) };
  form.append('file', part as File);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
  try {
    const res = await t.requestHttp(`${CHAT_UPLOAD_PATH}?profile=${encodeURIComponent(profile)}`, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    const v = (await res.json()) as { staged_upload?: unknown };
    if (!v?.staged_upload || typeof v.staged_upload !== 'object') throw Error('ファイルを送れませんでした');
    return v.staged_upload;
  } finally {
    clearTimeout(timer);
  }
}

/** Stages each attachment on session `sessionId` (already resumed by this connection) of `profile`. */
export async function stageAttachments(
  t: StageTransport,
  profile: string,
  sessionId: string,
  list: Attachment[],
  io: AttachIO,
): Promise<Staged> {
  const out: Staged = { attachments: [], refs: [] };
  for (const a of list) {
    try {
      if (a.kind === 'image') {
        const r = await t.writeRpc<{ path?: string; mime?: string }>('image.attach_bytes', {
          session_id: sessionId,
          profile,
          content_base64: await io.base64(a.uri),
          filename: a.name,
        });
        if (!r?.path || !r.mime) throw Error('画像を送れませんでした');
        out.attachments.push({ path: r.path, mime: r.mime });
        continue;
      }
      let source: Record<string, unknown>;
      try {
        source = { staged_upload: await uploadFile(t, profile, a, io) };
      } catch (e) {
        if (!noHttp(e)) throw e;
        // dev-attach has no HTTP session: the same RPC takes the bytes inline
        source = { data_url: `data:${a.mime || 'application/octet-stream'};base64,${await io.base64(a.uri)}` };
      }
      const r = await t.writeRpc<{ ref_text?: string }>('file.attach', {
        session_id: sessionId,
        profile,
        name: a.name,
        ...source,
      });
      if (!r?.ref_text) throw Error('ファイルを送れませんでした');
      out.refs.push(r.ref_text);
    } catch (e) {
      throw attachError(e, a);
    }
  }
  return out;
}

function attachError(e: unknown, a: Attachment): Error {
  const msg = String((e as Error)?.message ?? e);
  if (/test authority required/i.test(msg)) return e as Error; // the guard's own words are mapped by the screens
  if (statusOf(e) === 413) return Error(`${a.name} は大きすぎてサーバーが受け付けませんでした`);
  if (/[\u3040-\u30ff\u3400-\u9fff]/.test(msg)) return e as Error;
  return Error(`${a.name} を送れませんでした`);
}

/** The prompt text: file refs first (as Hermes Desktop sends them), then the typed words. */
export function promptText(text: string, staged: Staged): string {
  return [staged.refs.join('\n'), text.trim()].filter(Boolean).join('\n\n') || (staged.attachments.length ? IMAGE_ONLY_TEXT : '');
}

// The ref forms Hermes writes into a stored user row (tui_gateway/session_history.py, agent/image_routing.py):
// `@image:<ref>` / `@file:<ref>` lines (a ref may be quoted with ` " '), `[Image attached at: <path>]` hints,
// an inline image URL line, and `[image]` when the transcript was read without image bytes.
const REF = /^@(image|file):(`[^`\n]+`|"[^"\n]+"|'[^'\n]+'|\S+)$/;
const HINT = /^\[Image attached(?: at)?: ([^\n\]]+)\]$/;
const DATA_IMAGE = /^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+$/;
const unquote = (v: string) => (/^[`"']/.test(v) ? v.slice(1, -1) : v);

/** A stored user row's words and the attachments its text names. An image part (its URL, or `[image]` when read
 *  without bytes) follows the hints in order and belongs to the first hint still without one. */
export function splitAttachments(raw: string): { text: string; attachments: Attachment[] } {
  const attachments: Attachment[] = [];
  const waiting: Attachment[] = [];
  const keep: string[] = [];
  const add = (kind: AttachKind, path: string, uri = '') => {
    const name = path ? baseName(path) : '画像';
    const a: Attachment = { id: `${kind}:${attachments.length}`, kind, uri, name, mime: guessMime(name), size: null };
    attachments.push(a);
    return a;
  };
  for (const line of raw.split('\n')) {
    const t = line.trim();
    const ref = REF.exec(t);
    const hint = HINT.exec(t);
    if (ref) {
      const a = add(ref[1] as AttachKind, unquote(ref[2]));
      if (a.kind === 'image') waiting.push(a);
    } else if (hint) waiting.push(add('image', hint[1]));
    else if (DATA_IMAGE.test(t)) {
      const w = waiting.shift();
      if (w) w.uri = t;
      else add('image', '', t);
    } else if (t === '[image]' || t === '[screenshot]') {
      if (!waiting.shift()) add('image', '');
    } else keep.push(line);
  }
  if (!attachments.length) return { text: raw, attachments };
  let text = keep.join('\n').trim();
  if (text === IMAGE_ONLY_TEXT && attachments.some((a) => a.kind === 'image')) text = '';
  return { text, attachments };
}

// --- D-Home → D-Chat handoff: the attachments picked on Home go with the first prompt, without a route param ---
let handoff: { text: string; attachments: Attachment[] } | null = null;
onAccountChange(() => { handoff = null; });
export function setHandoff(text: string, attachments: Attachment[]) {
  handoff = attachments.length ? { text, attachments } : null;
}
/** Takes the attachments Home left for this first prompt (none when the words differ: another way in). */
export function takeHandoff(text: string | undefined): Attachment[] {
  const v = text !== undefined && handoff?.text === text ? handoff.attachments : [];
  handoff = null;
  return v;
}
