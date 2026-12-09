// Notification previews sealed by hermes-mobile-app-connector (push/privacy.py): AES-256-GCM,
// wire = base64(nonce[12] || ciphertext || tag[16]), AAD = "hermes-preview-v1:" + install_id (sha256(install_key) hex).
// Pure TS (no RN / Expo / node:crypto): Hermes has no WebCrypto, so AES comes from @noble/ciphers and the
// base64 / UTF-8 codecs below use only ES built-ins.
import { gcm } from '@noble/ciphers/aes.js';

export interface DecryptedPushPreview {
  title: string;
  subtitle?: string;
  body: string;
  thread_id?: string;
  hermes?: {
    profile?: string;
    profile_name?: string;
    session_id?: string;
    session_key?: string;
    kind?: string;
    request_id?: string;
    question_id?: string;
    answer_mode?: string;
    platform?: string;
    source?: string;
  };
  issued_at?: number;
}

const AAD_PREFIX = 'hermes-preview-v1:';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63]
      + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return out;
}

/** Standard, padded base64 only (what Python's base64.b64encode writes); anything else throws. */
export function fromBase64(text: string): Uint8Array {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text)) throw Error('Invalid base64');
  const digits = text.replace(/=+$/, '');
  const out = new Uint8Array((digits.length * 3) >> 2);
  let acc = 0;
  let bits = 0;
  let j = 0;
  for (const c of digits) {
    acc = ((acc << 6) | B64.indexOf(c)) & 0xffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[j++] = (acc >> bits) & 255;
    }
  }
  return out;
}

export function utf8Encode(text: string): Uint8Array {
  const escaped = encodeURIComponent(text); // throws on lone surrogates
  const out: number[] = [];
  for (let i = 0; i < escaped.length; i++) {
    if (escaped[i] === '%') {
      out.push(parseInt(escaped.slice(i + 1, i + 3), 16));
      i += 2;
    } else out.push(escaped.charCodeAt(i));
  }
  return Uint8Array.from(out);
}

/** Strict: malformed UTF-8 throws (URIError) instead of decoding to replacement characters. */
export function utf8Decode(bytes: Uint8Array): string {
  return decodeURIComponent(Array.from(bytes, (b) => '%' + b.toString(16).padStart(2, '0')).join(''));
}

function previewKey(previewKeyB64: string): Uint8Array {
  const key = fromBase64(previewKeyB64.trim());
  if (key.length !== 32) throw Error('Invalid preview key');
  return key;
}

function aad(installId: string): Uint8Array {
  if (!/^[0-9a-f]{64}$/.test(installId)) throw Error('Invalid install id');
  return utf8Encode(AAD_PREFIX + installId);
}

/** Opens `sealed.data`; throws on a wrong key / install id, tampering or a payload that is not a preview. */
export function decryptSealedPreview(sealedDataB64: string, previewKeyB64: string, installId: string): DecryptedPushPreview {
  const sealed = fromBase64(sealedDataB64);
  if (sealed.length < NONCE_BYTES + TAG_BYTES) throw Error('Invalid sealed preview');
  const plain = gcm(previewKey(previewKeyB64), sealed.subarray(0, NONCE_BYTES), aad(installId)).decrypt(sealed.subarray(NONCE_BYTES));
  const value: unknown = JSON.parse(utf8Decode(plain));
  const v = value as DecryptedPushPreview | null;
  if (!v || typeof v !== 'object' || typeof v.title !== 'string' || typeof v.body !== 'string') throw Error('Invalid preview');
  if (v.hermes !== undefined && (typeof v.hermes !== 'object' || v.hermes === null)) throw Error('Invalid preview');
  return v;
}

function defaultNonce(): Uint8Array {
  const crypto = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (typeof crypto?.getRandomValues !== 'function') throw Error('No secure random source');
  return crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
}

/**
 * Seals a preview the way privacy.py does (used for the app's own test notification). The nonce must be fresh
 * and secure-random for every call: React Native has no global `crypto`, so the app passes expo-crypto bytes.
 */
export function encryptSealedPreview(
  payload: DecryptedPushPreview, previewKeyB64: string, installId: string, nonce: Uint8Array = defaultNonce(),
): string {
  if (nonce.length !== NONCE_BYTES) throw Error('Invalid nonce');
  const sealed = gcm(previewKey(previewKeyB64), nonce, aad(installId)).encrypt(utf8Encode(JSON.stringify(payload)));
  const wire = new Uint8Array(NONCE_BYTES + sealed.length);
  wire.set(nonce);
  wire.set(sealed, NONCE_BYTES);
  return toBase64(wire);
}
