// Inline preview cards for Bot replies: a turn's desktop_preview (action "open") / open_preview tool calls
// become one card per URL (domain + title), opening the full-screen in-app browser when tapped.
import { validateBrowserUrl, type BrowserSnapshot } from './store';

export interface PreviewRef {
  readonly url: string;
  readonly label?: string;
}

export interface PreviewCard {
  readonly url: string;
  readonly host: string;
  readonly title: string;
  readonly label?: string;
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const HOST_PORT = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+:\d+(?:[/?#]|$)/i;

function parseToolArgs(args: unknown): unknown {
  if (typeof args !== 'string') return args;
  const trimmed = args.trim();
  if (!trimmed) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === 'string') {
      try { return JSON.parse(parsed); } catch { return parsed; }
    }
    return parsed;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** A single tool call → its preview URL + optional label, or null when it does not open a preview. */
export function previewRefFromCall(name: unknown, args: unknown): PreviewRef | null {
  if (typeof name !== 'string') return null;
  const tool = name.trim();
  if (tool !== 'desktop_preview' && tool !== 'open_preview') return null;
  const data = parseToolArgs(args);
  if (!isRecord(data)) return null;
  if (tool === 'desktop_preview') {
    const action = typeof data.action === 'string' ? data.action.trim().toLowerCase() : '';
    if (action !== 'open') return null;
  }
  const url = typeof data.url === 'string' ? data.url.trim() : '';
  if (!url) return null;
  const label = typeof data.label === 'string' && data.label.trim() ? data.label.trim() : undefined;
  return label !== undefined ? { url, label } : { url };
}

// Nested deferred-tools bridges (`tool_call` inside `tool_call`) beyond this depth are ignored.
const MAX_TOOL_CALL_DEPTH = 3;

function collectPreviewRefs(name: unknown, args: unknown, depth: number): PreviewRef[] {
  if (typeof name !== 'string') return [];
  if (name.trim() !== 'tool_call') {
    const ref = previewRefFromCall(name, args);
    return ref ? [ref] : [];
  }
  if (depth <= 0) return [];
  const data = parseToolArgs(args);
  if (!isRecord(data)) return [];
  let calls: unknown = data.calls;
  if (typeof calls === 'string') calls = parseToolArgs(calls);
  if (calls !== undefined) {
    if (!Array.isArray(calls)) return [];
    const refs: PreviewRef[] = [];
    for (const call of calls) {
      if (!isRecord(call)) continue;
      refs.push(...collectPreviewRefs(call.name, call.arguments ?? call.args, depth - 1));
    }
    return refs;
  }
  if (typeof data.name === 'string') {
    return collectPreviewRefs(data.name, data.arguments ?? data.args, depth - 1);
  }
  return [];
}

/** A tool call (including Gateway's deferred-tools `tool_call` wrapper) → preview refs in call order. */
export function previewRefsFromCall(name: unknown, args: unknown): PreviewRef[] {
  return collectPreviewRefs(name, args, MAX_TOOL_CALL_DEPTH);
}

/** Assistant `tool_calls` (object/array/stringified arguments) → preview refs in call order. */
export function previewRefsFromToolCalls(calls: unknown): PreviewRef[] {
  let list: unknown = calls;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch { return []; }
  }
  if (!Array.isArray(list)) return [];
  const refs: PreviewRef[] = [];
  for (const call of list) {
    if (!isRecord(call)) continue;
    const fn = isRecord(call.function) ? call.function : call;
    const name = fn.name ?? call.name;
    const args = fn.arguments ?? fn.args ?? call.arguments ?? call.args;
    refs.push(...previewRefsFromCall(name, args));
  }
  return refs;
}

/** One stored transcript row (assistant tool_calls, or a tool row with args) → preview refs. */
export function previewRefsFromHistoryRow(row: unknown): PreviewRef[] {
  if (!isRecord(row)) return [];
  const refs = previewRefsFromToolCalls(row.tool_calls);
  if (row.role === 'tool') {
    const name = row.name ?? row.tool_name;
    let fromRow = previewRefsFromCall(name, row.args ?? row.arguments);
    if (!fromRow.length) fromRow = previewRefsFromCall(name, row.args_text);
    refs.push(...fromRow);
  }
  return refs;
}

/** Trim, assume https for bare domains, then apply the app browser policy (http/https, no Gateway/local). */
export function normalizePreviewUrl(input: unknown, blockedHost = ''): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  const candidate = SCHEME.test(trimmed) && !HOST_PORT.test(trimmed) ? trimmed : `https://${trimmed}`;
  const result = validateBrowserUrl(candidate, blockedHost);
  return 'url' in result ? result.url : null;
}

/** A tab's latest non-empty page title in this session with the same URL, else the tool label, else the host. */
export function previewTitle(
  card: Pick<PreviewCard, 'url' | 'host' | 'label'>,
  sessionId: string | null | undefined,
  snapshot: Pick<BrowserSnapshot, 'tabs'> | null | undefined,
): string {
  if (sessionId && snapshot) {
    // Same rule as BrowserStore.open(): the first tab in array order for this session and URL.
    const tab = snapshot.tabs.find(tab => tab.sessionId === sessionId && tab.url === card.url);
    const title = tab?.title?.trim();
    if (title) return title;
  }
  return card.label || card.host;
}

export interface PreviewCardContext {
  blockedHost?: string;
  sessionId?: string | null;
  snapshot?: Pick<BrowserSnapshot, 'tabs'> | null;
}

/** Normalize, validate and dedupe (first URL wins) a turn's preview refs into display cards. */
export function previewCards(refs: readonly PreviewRef[], context: PreviewCardContext = {}): PreviewCard[] {
  const blockedHost = context.blockedHost ?? '';
  const sessionId = context.sessionId ?? null;
  const snapshot = context.snapshot ?? null;
  const cards: PreviewCard[] = [];
  const seen = new Set<string>();
  for (const ref of refs ?? []) {
    if (!isRecord(ref) || typeof ref.url !== 'string') continue;
    const url = normalizePreviewUrl(ref.url, blockedHost);
    if (!url || seen.has(url)) continue;
    let host: string;
    try { host = new URL(url).host; } catch { continue; }
    seen.add(url);
    const label = typeof ref.label === 'string' && ref.label.trim() ? ref.label.trim() : undefined;
    const card = { url, host, ...(label !== undefined ? { label } : {}) };
    cards.push({ ...card, title: previewTitle(card, sessionId, snapshot) });
  }
  return cards;
}

export interface PreviewCardTap {
  open(sessionId: string, url: string, label?: string): string | null;
  show(sessionId: string): void;
}

/** Tap a preview card: open through the injected (ownership-gated) opener, then show full screen if a tab opened. */
export function tapPreviewCard(
  tap: PreviewCardTap,
  sessionId: string | null | undefined,
  card: Pick<PreviewCard, 'url'> & { label?: string },
): boolean {
  if (!sessionId) return false;
  const id = tap.open(sessionId, card.url, card.label);
  if (!id) return false;
  tap.show(sessionId);
  return true;
}
