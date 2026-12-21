// The context window (#57): how full the session's prompt is, from the usage the gateway sends (session.usage,
// message.complete, session.info, the resume snapshot), and what fills it (session.context_breakdown).
import type { Wire } from './thread';

/** Current occupancy of the model's context window plus the session counters shown beside it. */
export interface ContextUsage {
  used: number;
  max: number;
  /** 0–100, as the server rounded it (else computed the same way). */
  percent: number;
  /** Not the provider's own count (`context_source` other than `provider_usage`): shown as `~XX%`. */
  estimated: boolean;
  source: string | null;
  input: number | null;
  output: number | null;
  cacheHitPct: number | null;
  costUsd: number | null;
}

const obj = (v: unknown): Wire => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Wire) : {});
const isObj = (v: unknown): v is Wire => !!v && typeof v === 'object' && !Array.isArray(v);
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/** `agent/context_breakdown.py::context_usage_fields` read back: no figure (or a zero one) is no usage, never 0 %. */
function contextOf(used: unknown, max: unknown, source: unknown, estimated?: unknown, percent?: unknown) {
  const u = count(used),
    m = count(max);
  if (!u || !m) return null;
  const src = typeof source === 'string' && source ? source : null;
  return {
    used: Math.min(u, m),
    max: m,
    percent: count(percent) !== null ? clamp(percent as number) : clamp((Math.min(u, m) / m) * 100),
    // tui_usage: an unnamed source is the provider's count
    estimated: typeof estimated === 'boolean' ? estimated : (src ?? 'provider_usage') !== 'provider_usage',
    source: src,
  };
}

function stats(u: Wire) {
  const pct = count(u.cache_hit_pct);
  return {
    input: count(u.input),
    output: count(u.output),
    cacheHitPct: pct === null ? null : clamp(pct),
    costUsd: count(u.cost_usd),
  };
}

/** A `Usage` object (`tui_gateway/server.py::_get_usage`): null when it says nothing about the context window. */
export function usageOf(raw: unknown): ContextUsage | null {
  const u = obj(raw);
  const c = contextOf(u.context_used, u.context_max, u.context_source, u.context_estimated, u.context_percent);
  return c && { ...c, ...stats(u) };
}

/** The first non-zero counter, else a zero one (`tui_usage`'s `a or b`). */
const first = (...v: unknown[]) => {
  const n = v.map(count);
  return n.find((x) => !!x) ?? n.find((x) => x !== null) ?? null;
};

/** A `session.usage` frame: `usage` (the status-bar view) first, else the deprecated top-level counters older
 *  gateways send alone (`gateway/session_usage.py::usage_frame`; read as `tui_usage` / Desktop's `usageFromTick` do:
 *  `last_prompt_tokens`, else the anchored `context_tokens`, against `context_length`). */
export function usageFromFrame(payload: unknown): ContextUsage | null {
  const p = obj(payload),
    u = obj(p.usage);
  const fromUsage = usageOf(u);
  if (fromUsage) return fromUsage;
  const c = contextOf(first(p.last_prompt_tokens, p.context_tokens), p.context_length, p.context_source);
  if (!c) return null;
  const s = stats(u);
  const input = s.input ?? first(p.input_tokens, p.prompt_tokens);
  const output = s.output ?? first(p.output_tokens, p.completion_tokens);
  const prompt = count(p.prompt_tokens),
    read = count(p.cache_read_tokens);
  const cacheHitPct = s.cacheHitPct ?? (prompt && read ? clamp((read / prompt) * 100) : null);
  return { ...c, input, output, cacheHitPct, costUsd: s.costUsd };
}

/** A carried `usage` object: `undefined` when there is none or it is empty (keep what is shown), else the new value
 *  (null clears it: no context figures, e.g. right after a compaction, until the next reading). */
export const carriedUsage = (u: unknown): ContextUsage | null | undefined =>
  isObj(u) && Object.keys(u).length ? usageOf(u) : undefined;
/** What an event says about the usage (see carriedUsage); a `session.usage` frame always answers. */
export function eventUsage(type: string, payload: unknown): ContextUsage | null | undefined {
  if (type === 'session.usage') return usageFromFrame(payload);
  return type === 'message.complete' || type === 'session.info' ? carriedUsage(obj(payload).usage) : undefined;
}

export type ContextTier = 'normal' | 'warning' | 'critical';
export const WARNING_PERCENT = 70;
export const CRITICAL_PERCENT = 90;
export const contextTier = (percent: number): ContextTier =>
  percent >= CRITICAL_PERCENT ? 'critical' : percent >= WARNING_PERCENT ? 'warning' : 'normal';
/** `42%`, or `~42%` for an estimate. */
export const percentLabel = (u: Pick<ContextUsage, 'percent' | 'estimated'>) => `${u.estimated ? '~' : ''}${u.percent}%`;

/** Compact token counts: 950, 1.2K, 45K, 1M, 1.05M. */
export function formatTokens(n: number): string {
  const v = Math.max(0, Math.round(n));
  const short = (x: number, unit: string) => {
    const digits = x < 10 ? 2 : x < 100 ? 1 : 0;
    return `${Number(x.toFixed(digits))}${unit}`;
  };
  if (v < 1000) return String(v);
  if (v < 999_500) return short(v / 1000, 'K');
  return short(v / 1_000_000, 'M');
}
export const formatUsd = (n: number) => (n > 0 && n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`);

/** A compaction's answer (session.mutate compress, not `--preview`) as the line the chat shows: the server's summary,
 *  else the outcome. `ok` false: nothing was compressed (a failed summary keeps the history as it was: noop + aborted). */
export function compactNote(r: Wire): { text: string; ok: boolean } {
  const m = obj(r.summary);
  const summary = [m.headline, m.token_line, m.note].filter((x) => typeof x === 'string' && x).join('\n');
  const kept = typeof r.message_count === 'number' ? r.message_count : null;
  const aborted = m.aborted === true || r.status === 'aborted';
  return {
    ok: !aborted,
    text: summary || (aborted ? '会話を圧縮できませんでした' : r.status === 'noop' ? '圧縮するものはありませんでした'
      : kept !== null ? `会話を圧縮しました（${kept} 件のメッセージを保持）` : '会話を圧縮しました'),
  };
}

// --- session.context_breakdown ---
export interface BreakdownCategory {
  id: string;
  label: string;
  tokens: number;
  /** Share of the context window (0–100, one decimal). */
  percent: number;
}
export interface ContextBreakdown {
  categories: BreakdownCategory[];
  /** What the bar is measured against: the window, or the categories' total when they overflow it. */
  scale: number;
  estimatedTotal: number;
  files: { count: number; loaded: number; tokens: number };
  /** Epoch seconds the cached prompt prefix stays warm until, when known. */
  cacheUntil: number | null;
}

// the ids agent/context_breakdown.py::_CATEGORIES reports; any other keeps the server's label
const LABELS: Record<string, string> = {
  system_prompt: 'システムプロンプト',
  tool_definitions: 'ツール定義',
  rules: 'ルール',
  skills: 'スキル',
  mcp: 'MCP',
  subagent_definitions: 'サブエージェント',
  memory: 'メモリー',
  conversation: '会話',
};

/** A `SessionContextBreakdownResult` for the sheet; null when it has nothing to show (older gateways, no agent yet). */
export function parseBreakdown(raw: unknown, fallbackMax = 0): ContextBreakdown | null {
  const r = obj(raw);
  const rows = (Array.isArray(r.categories) ? r.categories : []).flatMap((c) => {
    const v = obj(c),
      id = typeof v.id === 'string' ? v.id : '',
      tokens = count(v.tokens);
    if (!id || tokens === null) return [];
    return [{ id, label: LABELS[id] ?? (typeof v.label === 'string' && v.label ? v.label : id), tokens }];
  });
  if (!rows.some((c) => c.tokens > 0)) return null;
  const total = rows.reduce((n, c) => n + c.tokens, 0);
  const scale = Math.max(count(r.context_max) || fallbackMax, total);
  const files = Array.isArray(r.context_files) ? r.context_files.map(obj) : [];
  const cache = obj(r.prompt_cache);
  const until = count(cache.guaranteed_until) ?? count(cache.estimated_until);
  return {
    categories: rows.map((c) => ({ ...c, percent: Math.round((c.tokens / scale) * 1000) / 10 })),
    scale,
    estimatedTotal: count(r.estimated_total) ?? total,
    files: {
      count: files.length,
      loaded: files.filter((f) => f.loaded === true).length,
      tokens: files.reduce((n, f) => n + (f.loaded === true ? count(f.est_tokens) ?? 0 : 0), 0),
    },
    cacheUntil: until || null,
  };
}
