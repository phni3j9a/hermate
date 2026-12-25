// Pure safety rules for the in-app text preview of generated files (no React / RN imports).

export const ARTIFACT_PREVIEW_MAX_BYTES = 128 * 1024;

const TEXT_MIMES = new Set([
  'text/plain', 'text/markdown', 'text/x-markdown', 'text/csv', 'text/tab-separated-values',
  'text/xml', 'application/xml', 'application/json', 'application/yaml', 'application/x-yaml',
  'application/geo+json', 'application/gpx+xml', 'application/kml+xml',
]);

export type TextPreviewResult =
  | { ok: true; text: string }
  | { ok: false; code: 'mime' | 'size' | 'binary' | 'decode'; message: string };

const failure = (code: Extract<TextPreviewResult, { ok: false }>['code'], message: string): TextPreviewResult => ({ ok: false, code, message });
export const TEXT_PREVIEW_HINT = '「保存」または「他のアプリで開く」をお試しください';

export function previewableMime(mime: string): boolean {
  return TEXT_MIMES.has(mime.split(';', 1)[0].trim().toLowerCase());
}

/** Decode only bounded UTF-8 text with no binary/control characters; never executes or renders markup. */
export function textPreview(bytes: Uint8Array, mime: string): TextPreviewResult {
  if (!previewableMime(mime)) return failure('mime', 'この形式はこの画面では表示できません');
  if (bytes.byteLength > ARTIFACT_PREVIEW_MAX_BYTES) {
    return failure('size', `ファイルが大きすぎます（${ARTIFACT_PREVIEW_MAX_BYTES / 1024} KB までこの画面で表示できます）`);
  }
  // UTF-16 BOMs, NUL and C0 controls mean the file is not plain UTF-8 text.
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
    return failure('binary', 'テキストとして表示できないファイルです');
  }
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0 || (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) || b === 0x7f) {
      return failure('binary', 'テキストとして表示できないファイルです');
    }
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return failure('decode', '文字として読み取れませんでした');
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  // Strip bidi controls so right-to-left marks cannot reorder the preview, then normalise newlines.
  text = text.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\r\n?/g, '\n');
  return { ok: true, text };
}
