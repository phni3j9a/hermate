// Shared contract between the in-page preview.act engine (built here) and the RN bridge (act.ts).
// Mirrors Hermes Desktop apps/desktop/src/lib/preview-act/types.ts (MIT, Nous Research).

/** Wire tag of the single message the injected script posts back. */
export const PREVIEW_ACT_MESSAGE = 'hermate.preview.act';
export const PREVIEW_ACT_MAX_ELEMENTS = 120;

export type PreviewActKind = 'elements' | 'click' | 'type' | 'press' | 'hover' | 'scroll' | 'strobe' | 'pin' | 'hold' | 'unpin';

export interface PreviewElement {
  ref: string;
  role: string;
  label: string;
  selector?: string;
  value?: string;
  disabled?: boolean;
}

export interface PreviewElementChange {
  ref: string;
  label?: string;
  value?: string;
  disabled?: boolean;
}

export interface PreviewActDelta {
  added?: PreviewElement[];
  changed?: PreviewElementChange[];
  removed?: string[];
  rebound?: string[];
  same?: number;
}

export interface PreviewActAction {
  kind: PreviewActKind;
  ref?: string;
  selector?: string;
  text?: string;
  key?: string;
  submit?: boolean;
  full?: boolean;
  to?: 'top' | 'bottom';
  amount?: number;
  max?: number;
  allowShortcut?: boolean;
}

export interface PreviewActResult {
  success: boolean;
  acted?: string;
  error?: string;
  note?: string;
  url?: string;
  title?: string;
  tag?: string;
  typable?: boolean;
  point?: { x: number; y: number };
  elements?: PreviewElement[];
  delta?: PreviewActDelta;
}

/**
 * One self-contained script for WebView.injectJavaScript. It runs `action` in the page and posts exactly one
 * `JSON.stringify({ type: PREVIEW_ACT_MESSAGE, token, result })` through window.ReactNativeWebView.postMessage,
 * where `result` is a PreviewActResult (engine exceptions become `{ success: false, error }`). Ends with `true;`.
 */
export function buildActScript(token: string, action: PreviewActAction): string {
  void action; // Placeholder until the engine port lands: posts nothing.
  return `/* hermate preview.act engine pending ${JSON.stringify(token)} */ true;`;
}
