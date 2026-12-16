import { validateBrowserUrl } from './store';

export const PREVIEW_READ_MAX_CHARS = 24_000;
const TYPE = 'hermate.preview.read';
const MAX_TITLE = 4096, MAX_URL = 8192;
export interface ReadWindow { start?: number; count?: number }
export interface PageText {
  url: string;
  title: string;
  text: string;
  start: number;
  end: number;
  total: number;
}

function bounds({ start = 0, count = PREVIEW_READ_MAX_CHARS }: ReadWindow) {
  return {
    start: Number.isSafeInteger(start) ? Math.max(0, start) : 0,
    count: Number.isSafeInteger(count) ? Math.min(Math.max(1, count), PREVIEW_READ_MAX_CHARS) : PREVIEW_READ_MAX_CHARS,
  };
}

/** Slice in the page: never move the entire document across the native bridge. */
export function buildReadScript(token: string, range: ReadWindow = {}): string {
  const { start, count } = bounds(range);
  return String.raw`(function () {
    const header = { type: '${TYPE}', token: ${JSON.stringify(token)} };
    const send = data => window.ReactNativeWebView.postMessage(JSON.stringify({ ...header, ...data }));
    try {
      const body = (document.body?.innerText ?? '').replace(/\r\n?/g, '\n')
        .replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
      const total = body.length, start = Math.min(${start}, total), end = Math.min(start + ${count}, total);
      send({ url: location.href, title: document.title.slice(0, ${MAX_TITLE}), text: body.slice(start, end), start, end, total });
    } catch (_) { send({ error: true }); }
  })(); true;`;
}

/** null = unrelated or invalid (keep waiting); an explicit error ends this read. */
export function parseReadMessage(raw: string, token: string, range: ReadWindow = {}): PageText | { error: true } | null {
  if (typeof raw !== 'string' || raw.length > 225_000) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.type !== TYPE || data.token !== token) return null;
    const keys = Object.keys(data).length;
    if (data.error === true && keys === 3) return { error: true };
    const { url, title, text, start, end, total } = data;
    if (keys !== 8 || typeof url !== 'string' || url.length > MAX_URL || !('url' in validateBrowserUrl(url)) ||
        typeof title !== 'string' || title.length > MAX_TITLE || typeof text !== 'string' ||
        !Number.isSafeInteger(total) || total < 0) return null;
    const want = bounds(range);
    if (start !== Math.min(want.start, total) || end !== Math.min(start + want.count, total) || text.length !== end - start) return null;
    return { url, title, text, start, end, total };
  } catch { return null; }
}
