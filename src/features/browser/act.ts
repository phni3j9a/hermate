import { PREVIEW_ACT_MAX_ELEMENTS, PREVIEW_ACT_MESSAGE, type PreviewActAction, type PreviewActDelta,
  type PreviewActKind, type PreviewActResult, type PreviewElement, type PreviewElementChange } from './act-engine';
import { validateBrowserUrl } from './store';

type Nav = 'back' | 'forward' | 'reload';
export const actLabels: Record<PreviewActKind | Nav, string> = {
  elements: 'ページを確認中', click: 'クリック中', type: '入力中', press: 'キー操作中', hover: 'ホバー中',
  scroll: 'スクロール中', back: '前のページへ', forward: '次のページへ', reload: '再読み込み中',
  strobe: 'ハイライト表示中', pin: 'ピン留め中', hold: 'ハイライト固定中', unpin: 'ハイライト解除中',
};

type Fields = Record<string, unknown>;
export function toActAction(params: Fields): { action: PreviewActAction } | { nav: Nav } | { error: string } {
  const { action: kind, to, amount, max, submit, full, allow_shortcut } = params;
  if (kind === 'vault' || params.vault != null) return { error: 'Preview vault operations are not supported on mobile.' };
  if (typeof kind !== 'string' || !Object.hasOwn(actLabels, kind)) {
    return { error: `Unsupported action. Use one of: ${Object.keys(actLabels).join(', ')}.` };
  }
  const action: PreviewActAction = { kind: kind as PreviewActKind };
  const limits = { ref: 200, selector: 1000, text: 10000, key: 64 };
  for (const field of ['ref', 'selector', 'text', 'key'] as const) {
    const value = params[field];
    if (value == null) continue;
    if (typeof value !== 'string' || value.length > limits[field]) return { error: `Invalid ${field}.` };
    if ((field === 'ref' || field === 'selector') && (kind === 'hold' || kind === 'strobe' || !value.trim())) continue;
    action[field] = value;
  }
  if (['click', 'hover', 'type', 'press', 'pin'].includes(kind) && !action.ref && !action.selector) {
    return { error: `${kind} needs a ref or CSS selector.` };
  }
  if (kind === 'type' && action.text === undefined) return { error: 'type needs text.' };
  if (kind === 'press' && !action.key) return { error: 'press needs a key.' };
  if (to != null && to !== 'top' && to !== 'bottom') return { error: 'Invalid scroll destination.' };
  if (amount != null && (typeof amount !== 'number' || !Number.isFinite(amount) || Math.abs(amount) > 1_000_000)) {
    return { error: 'Invalid scroll amount.' };
  }
  if (max != null && (typeof max !== 'number' || !Number.isInteger(max))) return { error: 'Invalid max.' };
  if ((submit != null && typeof submit !== 'boolean') || (full != null && typeof full !== 'boolean') ||
      (allow_shortcut != null && typeof allow_shortcut !== 'boolean')) return { error: 'Expected a boolean flag.' };
  if (kind === 'back' || kind === 'forward' || kind === 'reload') return { nav: kind };
  if (to != null) action.to = to;
  if (amount != null) action.amount = amount;
  if (max != null) action.max = Math.min(PREVIEW_ACT_MAX_ELEMENTS, Math.max(1, max));
  if (submit != null) action.submit = submit;
  if (full != null) action.full = full;
  if (allow_shortcut != null) action.allowShortcut = allow_shortcut;
  return { action };
}

function valid(condition: unknown): asserts condition {
  if (!condition) throw Error('Invalid preview result');
}
function object(value: unknown): asserts value is Fields {
  valid(value && typeof value === 'object' && !Array.isArray(value));
}
function string(value: unknown, limit: number) {
  valid(typeof value === 'string' && value.length <= limit);
  return value;
}
function list<T>(value: unknown, limit: number, parse: (item: unknown) => T) {
  valid(Array.isArray(value) && value.length <= limit);
  return value.map(parse);
}
function change(value: unknown): PreviewElementChange {
  object(value);
  const out: PreviewElementChange = { ref: string(value.ref, 100) };
  for (const key of ['label', 'value'] as const) if (key in value) out[key] = string(value[key], 200);
  if ('disabled' in value) {
    valid(typeof value.disabled === 'boolean');
    out.disabled = value.disabled;
  }
  return out;
}
function element(value: unknown): PreviewElement {
  object(value);
  const out = { ...change(value), role: string(value.role, 64), label: string(value.label, 200) };
  return 'selector' in value ? { ...out, selector: string(value.selector, 1000) } : out;
}
function delta(value: unknown): PreviewActDelta {
  object(value);
  const out: PreviewActDelta = {};
  if ('added' in value) out.added = list(value.added, PREVIEW_ACT_MAX_ELEMENTS, element);
  if ('changed' in value) out.changed = list(value.changed, 500, change);
  for (const key of ['removed', 'rebound'] as const) {
    if (key in value) out[key] = list(value[key], 1000, ref => string(ref, 100));
  }
  if ('same' in value) {
    valid(typeof value.same === 'number' && Number.isSafeInteger(value.same) && value.same >= 0);
    out.same = value.same;
  }
  return out;
}

function envelope(raw: unknown, token: string) {
  const limit = 256 * 1024;
  if (typeof raw !== 'string' || raw.length > limit ||
      (raw.length > limit / 3 && new TextEncoder().encode(raw).length > limit)) return null;
  try {
    const data: unknown = JSON.parse(raw);
    object(data);
    return data.type === PREVIEW_ACT_MESSAGE && data.token === token ? data : null;
  } catch { return null; }
}

export function parseTapRequest(raw: unknown, token: string) {
  const data = envelope(raw, token);
  if (!data || 'result' in data || !data.tap || typeof data.tap !== 'object' || Array.isArray(data.tap)) return null;
  const { x, y } = data.tap as Fields;
  const ratio = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
  return ratio(x) && ratio(y) ? { x, y } : null;
}

/** Ignore unrelated messages; a malformed answer to this request must never be forwarded as-is. */
export function parseActMessage(raw: unknown, token: string): PreviewActResult | null {
  const data = envelope(raw, token);
  if (!data || 'tap' in data) return null;
  const value = data.result;
  try {
    object(value);
    valid(typeof value.success === 'boolean');
    const out: PreviewActResult = { success: value.success };
    const caps = { acted: 300, error: 1000, note: 1000, title: 4096, tag: 64 };
    for (const key of ['acted', 'error', 'note', 'title', 'tag'] as const) {
      if (key in value) out[key] = string(value[key], caps[key]);
    }
    if ('url' in value) {
      const url = string(value.url, 8192);
      if ('url' in validateBrowserUrl(url)) out.url = url;
    }
    if ('typable' in value) {
      valid(typeof value.typable === 'boolean');
      out.typable = value.typable;
    }
    if ('point' in value) {
      object(value.point);
      const { x, y } = value.point;
      valid(typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y));
      out.point = { x, y };
    }
    if ('elements' in value) out.elements = list(value.elements, PREVIEW_ACT_MAX_ELEMENTS, element);
    if ('delta' in value) out.delta = delta(value.delta);
    return out;
  } catch { return { success: false, error: 'The page answered with an invalid result.' }; }
}
