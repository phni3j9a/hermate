// Pure extraction / filtering / URL-safety logic for the Artifacts hub (#184). No React or React
// Native imports so `bun poc/test-agent-artifacts.ts` can import it directly.
import { parseMediaRefs, rasterImage, type GatewayFileRef } from '../../hermes/artifacts/refs';
import { baseName, extOf } from '../chat/logic/attachments';
import { kanbanConnectionKey, type KanbanOwnerIdentity, type KanbanServerIdentity } from '../kanban/logic';
import type {
  ArtifactGroup, ArtifactItem, ArtifactKind, ExtractedArtifact,
} from './types';

export { createRequestGate } from '../kanban/logic';

// ---------------------------------------------------------------- user-facing messages

export const ARTIFACTS_UNAVAILABLE_MESSAGE = 'このサーバーでは成果物一覧に対応していません';
export const ARTIFACTS_OFFLINE_MESSAGE = 'サーバーに接続できませんでした';
export const ARTIFACTS_GENERIC_MESSAGE = '成果物を読み込めませんでした';
export const ARTIFACTS_CANCELLED_MESSAGE = '読み込みを中止しました';
export const ARTIFACTS_AUTH_MESSAGE = '再ログインが必要です';
export const ARTIFACTS_FORBIDDEN_MESSAGE = 'この操作を行う権限がありません';
export const ARTIFACTS_SERVER_ERROR_MESSAGE = 'サーバーでエラーが発生しました';

// ---------------------------------------------------------------- kinds / labels

/** Group/display order: Code, Data, Links, Images, Files. */
export const ARTIFACT_KINDS: readonly ArtifactKind[] = ['code', 'data', 'link', 'image', 'file'];

export const ARTIFACT_KIND_LABELS: Readonly<Record<ArtifactKind, string>> = {
  code: 'コード',
  data: 'データ',
  link: 'リンク',
  image: '画像',
  file: 'ファイル',
};

export const ARTIFACT_FILTER_ALL = 'all' as const;
export type ArtifactKindFilter = ArtifactKind | typeof ARTIFACT_FILTER_ALL;

const DATA_EXTS = new Set([
  'json', 'jsonl', 'ndjson', 'geojson', 'csv', 'tsv', 'yaml', 'yml', 'xml', 'xlsx', 'xls', 'xlsm',
  'ods', 'parquet', 'sql', 'sqlite', 'sqlite3', 'db',
]);
const DATA_LANGS = new Set([
  'json', 'jsonl', 'ndjson', 'geojson', 'csv', 'tsv', 'yaml', 'yml', 'xml', 'xlsx', 'sql', 'sqlite',
  'parquet', 'toml', 'ini',
]);
const CODE_LANGS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'python', 'py', 'rb', 'ruby', 'go', 'rust', 'rs', 'java', 'kotlin',
  'kt', 'swift', 'c', 'h', 'cpp', 'c++', 'cs', 'csharp', 'php', 'sh', 'bash', 'zsh', 'shell', 'sql', 'html',
  'css', 'scss', 'diff', 'patch', 'dockerfile', 'makefile',
]);

const normalizeLang = (raw: string): string =>
  raw.trim().toLowerCase().replace(/^language-/, '').replace(/^\{\.?/, '').replace(/\}$/, '');

/** File/name classification for `MEDIA:` refs: raster image → `image`, data-ish extension → `data`, else `file`. */
export function classifyFile(name: string, mime?: string): 'image' | 'data' | 'file' {
  const value = typeof name === 'string' ? name : '';
  const ext = extOf(value);
  if (rasterImage(value) || /^image\//i.test(mime ?? '')) return 'image';
  if (DATA_EXTS.has(ext)) return 'data';
  return 'file';
}

/** Fence language classification: JSON/CSV/YAML/XML/… → `data`, any other fence → `code`. */
export function classifyFence(lang: string): 'data' | 'code' {
  return DATA_LANGS.has(normalizeLang(lang)) ? 'data' : 'code';
}

/** General name-or-language classifier (exported for callers that only have a label). */
export function classify(nameOrLang: string, mime?: string): ArtifactKind {
  const value = typeof nameOrLang === 'string' ? nameOrLang.trim() : '';
  if (!value) return 'file';
  if (extOf(value)) return classifyFile(value, mime);
  const lang = normalizeLang(value);
  if (DATA_LANGS.has(lang)) return 'data';
  if (CODE_LANGS.has(lang)) return 'code';
  return value.startsWith('http://') || value.startsWith('https://') ? 'link' : 'file';
}

// ---------------------------------------------------------------- extraction

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const truncate = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

function hashText(text: string): string {
  let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function firstMeaningfulLine(code: string): string {
  for (const line of code.split(/\r?\n/)) {
    const t = collapse(line);
    if (t) return truncate(t, 60);
  }
  return '';
}

function codeTitle(lang: string, code: string): string {
  const snippet = firstMeaningfulLine(code);
  const label = lang || 'コード';
  return truncate(snippet ? `${label} · ${snippet}` : label, 80);
}

interface FenceBlock { lang: string; code: string }
interface SourceLine { text: string; raw: number }

// Mirrors `parseMarkdown` (src/features/chat/logic/markdown.ts): fences are recognised at the top
// level, inside blockquotes (after stripping `>`), and inside list items (after stripping the item
// indentation), with CommonMark closing rules (≤3 spaces, same char, length ≥ opening).
const FENCE_OPEN_RE = /^\s{0,3}(`{3,}|~{3,})(.*)$/;
const LIST_LINE_RE = /^( *)([-+*]|\d+\.)\s+(.*)$/;
const BLOCKQUOTE_RE = /^\s*>/;
const BLOCKQUOTE_PREFIX_RE = /^\s*> ?/;

function scanFenceBlocks(lines: readonly SourceLine[], depth: number, fences: FenceBlock[], excluded: Set<number>): void {
  if (depth >= 32) return;
  let i = 0;
  while (i < lines.length) {
    const s = lines[i].text;
    if (!s.trim()) { i++; continue; }
    const open = FENCE_OPEN_RE.exec(s);
    if (open) {
      const char = open[1][0];
      const close = new RegExp(`^ {0,3}${char}{${open[1].length},}\\s*$`);
      const lang = normalizeLang(open[2].trim().split(/\s/)[0] ?? '');
      const content: string[] = [];
      excluded.add(lines[i].raw);
      i++;
      while (i < lines.length && !close.test(lines[i].text)) {
        excluded.add(lines[i].raw);
        content.push(lines[i].text);
        i++;
      }
      if (i < lines.length) {
        excluded.add(lines[i].raw);
        i++;
      }
      fences.push({ lang, code: content.join('\n') });
      continue;
    }
    if (BLOCKQUOTE_RE.test(s)) {
      const body: SourceLine[] = [];
      while (i < lines.length && BLOCKQUOTE_RE.test(lines[i].text)) {
        body.push({ text: lines[i].text.replace(BLOCKQUOTE_PREFIX_RE, ''), raw: lines[i].raw });
        i++;
      }
      scanFenceBlocks(body, depth + 1, fences, excluded);
      continue;
    }
    const listMatch = LIST_LINE_RE.exec(s);
    if (listMatch) {
      const ordered = /\d/.test(listMatch[2]);
      const baseIndent = listMatch[1];
      const scanItem = (marker: SourceLine, m: RegExpExecArray) => {
        const body: SourceLine[] = [{ text: m[3], raw: marker.raw }];
        const prefixWidth = m[1].length + m[2].length + 1;
        while (i < lines.length) {
          const indent = lines[i].text.match(/^ */)![0].length;
          if (indent <= m[1].length) break;
          body.push({ text: lines[i].text.slice(Math.min(prefixWidth, indent)), raw: lines[i].raw });
          i++;
        }
        scanFenceBlocks(body, depth + 1, fences, excluded);
      };
      scanItem(lines[i++], listMatch);
      while (i < lines.length) {
        const next = LIST_LINE_RE.exec(lines[i].text);
        if (!next || next[1] !== baseIndent || /\d/.test(next[2]) !== ordered) break;
        const marker = lines[i++];
        scanItem(marker, next);
      }
      continue;
    }
    i++;
  }
}

function splitFences(text: string): { fences: FenceBlock[]; prose: string } {
  const rawLines = text.replace(/\r\n?/g, '\n').split('\n');
  const fences: FenceBlock[] = [];
  const excluded = new Set<number>();
  scanFenceBlocks(rawLines.map((line, raw) => ({ text: line, raw })), 0, fences, excluded);
  const prose = rawLines.filter((_, index) => !excluded.has(index)).join('\n');
  return { fences: fences.filter((f) => f.code.trim()), prose };
}

const BARE_URL_RE = /https?:\/\/[^\s<>"'`]+/gi;
// Trailing punctuation is always stripped from a bare URL; ASCII `)` is handled separately so
// balanced parentheses (e.g. Wikipedia titles) survive.
const TRAILING_URL_PUNCT = /[.,;:!?。、，．；：！？\]}＞）』」】》]+$/u;

function trimBareUrl(raw: string): string {
  let url = raw;
  for (;;) {
    const next = url.replace(TRAILING_URL_PUNCT, '');
    if (next !== url) { url = next; continue; }
    if (!url.endsWith(')')) return url;
    let open = 0;
    let close = 0;
    for (const ch of url) {
      if (ch === '(') open++;
      else if (ch === ')') close++;
    }
    if (close <= open) return url;
    url = url.slice(0, -1);
  }
}

/** Parse a Markdown inline-link/image destination from just after `](`, honouring balanced parens. */
function parseMarkdownDestination(text: string, start: number): { rawUrl: string; end: number } | null {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) i++;
  let rawUrl: string;
  if (text[i] === '<') {
    const close = text.indexOf('>', i + 1);
    if (close < 0 || /[\r\n]/.test(text.slice(i + 1, close))) return null;
    rawUrl = text.slice(i + 1, close);
    i = close + 1;
  } else {
    const urlStart = i;
    let depth = 0;
    while (i < text.length) {
      const ch = text[i];
      if (/\s/.test(ch)) break;
      if (ch === '(') depth++;
      else if (ch === ')') {
        if (depth === 0) break;
        depth--;
      }
      i++;
    }
    rawUrl = text.slice(urlStart, i);
  }
  let j = i;
  while (j < text.length && /\s/.test(text[j])) j++;
  if (text[j] === '"' || text[j] === "'") {
    const quote = text[j++];
    while (j < text.length && text[j] !== quote) {
      if (text[j] === '\\' && j + 1 < text.length) j += 2;
      else j++;
    }
    if (text[j] !== quote) return null;
    j++;
    while (j < text.length && /\s/.test(text[j])) j++;
  }
  if (text[j] !== ')') return null;
  return { rawUrl, end: j + 1 };
}

function linkLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    return truncate(`${parsed.hostname}${path}${parsed.search}`, 80);
  } catch {
    return truncate(url, 80);
  }
}

function blankMatch(match: string): string {
  return match.replace(/[^\n]/g, ' ');
}

/**
 * Best-effort external URL check: only normalized http(s) URLs with a host and no credentials.
 * When `gatewayBaseUrl` is supplied, URLs with the same origin as the gateway are rejected too
 * (opening them in a browser would hit the authenticated gateway through another app).
 */
export function safeExternalUrl(raw: unknown, gatewayBaseUrl?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const input = raw.trim();
  if (!input || input.length > 2048) return null;
  if (/[\s\x00-\x1f\x7f\\]/.test(input)) return null;
  if (!/^https?:\/\//i.test(input)) return null;
  if (/^https?:\/\/[^/?#]*@/i.test(input)) return null;
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return null;
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) return null;
  if (parsed.username || parsed.password) return null;
  if (typeof gatewayBaseUrl === 'string' && gatewayBaseUrl.trim()) {
    try {
      const base = new URL(gatewayBaseUrl.trim());
      let baseOrigin: string | null = null;
      if (base.protocol === 'http:' || base.protocol === 'https:') baseOrigin = base.origin;
      else if (base.protocol === 'ws:' || base.protocol === 'wss:') {
        const httpish = new URL(base.href);
        httpish.protocol = base.protocol === 'wss:' ? 'https:' : 'http:';
        baseOrigin = httpish.origin;
      }
      if (baseOrigin && parsed.origin === baseOrigin) return null;
    } catch {
      /* ignore an invalid gateway base; the URL itself is still validated */
    }
  }
  return parsed.href;
}

function draftKey(draft: Pick<ExtractedArtifact, 'kind' | 'ref' | 'url' | 'code'>): string {
  if (draft.ref) return `${draft.kind}:path:${draft.ref.path}`;
  if (draft.url) return `${draft.kind}:url:${draft.url}`;
  if (draft.code !== undefined) return `${draft.kind}:code:${hashText(draft.code)}`;
  return draft.kind;
}

/**
 * Extract artifacts from one assistant message: `MEDIA:` refs (file/image/data), fenced code/data
 * blocks, Markdown images, Markdown links and bare http(s) URLs. Links inside code fences are
 * ignored; duplicate refs/URLs/code within the message are collapsed (first occurrence wins).
 */
export function extractArtifacts(text: string): ExtractedArtifact[] {
  if (typeof text !== 'string' || !text.trim()) return [];
  const drafts: ExtractedArtifact[] = [];
  const seen = new Set<string>();
  const push = (draft: ExtractedArtifact) => {
    const key = draftKey(draft);
    if (seen.has(key)) return;
    seen.add(key);
    drafts.push(draft);
  };

  const { fences, prose } = splitFences(text);
  for (const fence of fences) {
    const kind = classifyFence(fence.lang);
    push({ kind, title: codeTitle(fence.lang, fence.code), code: fence.code, ...(fence.lang ? { lang: fence.lang } : {}) });
  }

  const media = parseMediaRefs(prose, { complete: true });
  for (const ref of media.refs) {
    push({ kind: classifyFile(ref.name, ref.mime), title: ref.name, ref });
  }

  let rest = media.text;
  const opener = /!?\[([^\]\n]*)\]\(/g;
  const chunks: string[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = opener.exec(rest))) {
    const image = match[0].startsWith('!');
    const label = match[1];
    if (!image && label.length === 0) continue;
    const parsed = parseMarkdownDestination(rest, opener.lastIndex);
    if (!parsed) continue;
    opener.lastIndex = parsed.end;
    const matched = rest.slice(match.index, parsed.end);
    const url = safeExternalUrl(parsed.rawUrl);
    if (url) {
      if (image) {
        let fallback = '';
        try {
          const path = new URL(url).pathname;
          fallback = baseName(path) || new URL(url).hostname;
        } catch { /* ignore */ }
        const title = truncate(collapse(label) || fallback || linkLabel(url), 80);
        push({ kind: 'image', title, url });
      } else {
        push({ kind: 'link', title: truncate(collapse(label) || linkLabel(url), 80), url });
      }
    }
    chunks.push(rest.slice(lastIndex, match.index), blankMatch(matched));
    lastIndex = parsed.end;
  }
  if (chunks.length) {
    chunks.push(rest.slice(lastIndex));
    rest = chunks.join('');
  }
  rest.replace(BARE_URL_RE, (rawUrl) => {
    const url = safeExternalUrl(trimBareUrl(rawUrl));
    if (url) push({ kind: 'link', title: linkLabel(url), url });
    return rawUrl;
  });
  return drafts;
}

/** Stable dedupe identity for an artifact: kind + path / url / code hash. */
export function artifactIdentity(item: {
  kind: ArtifactKind;
  ref?: { path: string } | null;
  url?: string | null;
  code?: string | null;
}): string {
  if (item.ref) return `${item.kind}:path:${item.ref.path}`;
  if (item.url) return `${item.kind}:url:${item.url}`;
  if (typeof item.code === 'string') return `${item.kind}:code:${hashText(item.code)}`;
  return item.kind;
}

/** Newest first, then fixed kind order, title, id. Never mutates the input. */
export function sortArtifacts<T extends Pick<ArtifactItem, 'kind' | 'title' | 'at' | 'id'>>(items: readonly T[]): T[] {
  const rank = (kind: ArtifactKind) => ARTIFACT_KINDS.indexOf(kind);
  return [...items].sort((a, b) =>
    (Number.isFinite(b.at) ? b.at : 0) - (Number.isFinite(a.at) ? a.at : 0)
    || rank(a.kind) - rank(b.kind)
    || a.title.localeCompare(b.title, 'ja')
    || a.id.localeCompare(b.id));
}

/** Drop duplicate artifacts (kind + path/url/code hash), keeping the newest occurrence. */
export function dedupeArtifacts(items: readonly ArtifactItem[]): ArtifactItem[] {
  const byIdentity = new Map<string, ArtifactItem>();
  for (const item of items) {
    const identity = artifactIdentity(item);
    const current = byIdentity.get(identity);
    const itemAt = Number.isFinite(item.at) ? item.at : 0;
    const currentAt = current && Number.isFinite(current.at) ? current.at : 0;
    if (!current || itemAt >= currentAt) byIdentity.set(identity, item);
  }
  return sortArtifacts([...byIdentity.values()]);
}

// ---------------------------------------------------------------- filtering / grouping

/** Case-insensitive substring match across title, sessionTitle, lang, url and MEDIA path. */
export function matchesArtifactQuery(item: ArtifactItem, query: string): boolean {
  const needle = (typeof query === 'string' ? query : '').trim().toLowerCase();
  if (!needle) return true;
  return [
    item.title, item.sessionTitle, item.lang ?? '', item.url ?? '', item.ref?.path ?? '',
  ].some((text) => text.toLowerCase().includes(needle));
}

/** Filter by kind tab + query and return newest-first (input untouched). */
export function filterArtifacts(
  items: readonly ArtifactItem[],
  query = '',
  kind: ArtifactKindFilter = ARTIFACT_FILTER_ALL,
): ArtifactItem[] {
  return sortArtifacts(items.filter((item) =>
    (kind === ARTIFACT_FILTER_ALL || item.kind === kind) && matchesArtifactQuery(item, query)));
}

/** Non-empty groups in fixed Code / Data / Links / Images / Files order, newest first within each. */
export function groupByKind(items: readonly ArtifactItem[]): ArtifactGroup[] {
  const buckets = new Map<ArtifactKind, ArtifactItem[]>();
  for (const item of items) {
    const bucket = buckets.get(item.kind);
    if (bucket) bucket.push(item);
    else buckets.set(item.kind, [item]);
  }
  return ARTIFACT_KINDS.flatMap((kind) => {
    const bucket = buckets.get(kind);
    if (!bucket?.length) return [];
    return [{ kind, label: ARTIFACT_KIND_LABELS[kind], items: sortArtifacts(bucket) }];
  });
}

/** Parameters for navigating to the originating BotChat. Main-chat items omit `sessionId` so
 *  BotChat opens the canonical main chat, matching BotSearchScreen's main-chat hits. */
export function chatJumpParams(
  item: Pick<ArtifactItem, 'profile' | 'sessionId' | 'isMain'>,
): { profile: string; sessionId?: string } {
  return item.isMain ? { profile: item.profile } : { profile: item.profile, sessionId: item.sessionId };
}

/** The gateway file ref for a `MEDIA:` artifact (ready for `fetchGatewayFile` / the Artifact sheet). */
export function artifactFileRef(item: Pick<ArtifactItem, 'ref'>): GatewayFileRef | null {
  return item.ref ?? null;
}

// ---------------------------------------------------------------- error helpers

const errorMessageOf = (error: unknown): string => {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message.trim() : '';
};
const errorCodeOf = (error: unknown): number | undefined => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'number' && Number.isFinite(code) ? code : undefined;
};
const errorStatusOf = (error: unknown): number | undefined => {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && Number.isFinite(status)) return status;
  const match = /^(?:Gateway )?HTTP (\d{3})$/.exec(errorMessageOf(error));
  return match ? Number(match[1]) : undefined;
};

/** True when an error means the server does not expose session listing or transcript RPC. */
export function isArtifactsUnsupportedError(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  if (name === 'ArtifactsUnavailableError') return true;
  if (name === 'ArtifactsRequestError') return false;
  const code = errorCodeOf(error);
  if (code === -32601) return true;
  const message = errorMessageOf(error);
  if (/method not found|-32601|no such method/i.test(message)) return true;
  if (message === 'No HTTP session') return true;
  const status = errorStatusOf(error);
  return status === 404 || status === 405 || status === 501;
}

/** True for a transcript method-not-found (unsupported server) rather than a failed session. */
export function isArtifactsMethodNotFound(error: unknown): boolean {
  const code = errorCodeOf(error);
  if (code === -32601) return true;
  return /method not found|-32601|no such method/i.test(errorMessageOf(error));
}

/** User-facing Japanese message for an artifacts failure. */
export function artifactsErrorMessage(error: unknown): string {
  const name = (error as { name?: unknown } | null)?.name;
  const message = errorMessageOf(error);
  if (name === 'ArtifactsUnavailableError') return ARTIFACTS_UNAVAILABLE_MESSAGE;
  if (isArtifactsUnsupportedError(error)) return ARTIFACTS_UNAVAILABLE_MESSAGE;
  if (name === 'ArtifactsRequestError' && message) return message;
  const status = errorStatusOf(error);
  if (status === 401) return ARTIFACTS_AUTH_MESSAGE;
  if (status === 403) return ARTIFACTS_FORBIDDEN_MESSAGE;
  if (status !== undefined && status >= 500) return ARTIFACTS_SERVER_ERROR_MESSAGE;
  if (/^(?:Failed to fetch|Network request failed|Not connected|Cancelled|request timed out|timeout)$/i.test(message)
    || /websocket closed|disconnected/i.test(message)) return ARTIFACTS_OFFLINE_MESSAGE;
  return ARTIFACTS_GENERIC_MESSAGE;
}

// ---------------------------------------------------------------- offline transition

export interface ArtifactsOfflineState {
  loaded: boolean;
  unavailable: boolean;
  error: string | null;
  refreshing: boolean;
}

/** Connection-loss transition: loaded data is kept and `refreshing` is cleared; otherwise surface `message`. */
export function artifactsOfflineUpdate<T extends ArtifactsOfflineState>(base: T, message: string): T {
  if (base.loaded || base.unavailable) {
    return base.refreshing ? ({ ...base, refreshing: false } as T) : base;
  }
  if (base.error === message && !base.refreshing) return base;
  return { ...base, error: message, refreshing: false } as T;
}

// ---------------------------------------------------------------- connection identity

/** Stable identity for artifacts state: account/server identity + target profile. */
export function artifactsConnectionKey(
  auth: KanbanServerIdentity,
  owner: KanbanOwnerIdentity,
  profile: string,
): string {
  return [kanbanConnectionKey(auth, owner), typeof profile === 'string' ? profile : ''].join('\n');
}
