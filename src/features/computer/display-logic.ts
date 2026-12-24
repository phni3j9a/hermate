// Pure display-viewer logic shared by ComputerScreen and the chat live panel (no React / RN imports).
import { classifyClose, screenMode } from '../../hermes/computer/display-api';
import type { DisplayStatus } from '../../hermes/vendor/gateway-contract.generated';

export type DisplayMode = ReturnType<typeof screenMode>;
export type DisplaySource = { html: string; baseUrl: string } | null;

/** devTicket() validates this exact endpoint; adb reverse preserves Host and port. */
export function selectDisplayOrigin(origin: string | null | undefined, devAttach: boolean | undefined, dev: boolean) {
  return origin ?? (dev && devAttach ? 'http://127.0.0.1:9120' : null);
}
export function displayOrigin(origin: string | null | undefined, devAttach: boolean | undefined) {
  return selectDisplayOrigin(origin, devAttach, typeof __DEV__ !== 'undefined' && __DEV__);
}
export function displayMountKey(profile: string, base: string | null, username: string | null, state: unknown) {
  return JSON.stringify([profile, base, username, state]);
}

/** The server may deliver an older display.status after a newer lease; never regress the lease epoch. */
export function mergeStatus(prior: DisplayStatus | undefined, next: DisplayStatus): DisplayStatus {
  const priorLease = prior?.lease;
  return priorLease && priorLease.epoch > next.lease.epoch ? { ...next, lease: priorLease } : next;
}

export interface DisplayTexts {
  label: string;
  title: string;
  detail: string;
}
export function displayTexts(input: { botName: string; status?: DisplayStatus; mode?: DisplayMode; live: boolean; lost: string; restricted: boolean }): DisplayTexts {
  const { botName, status, mode, live, lost, restricted } = input;
  const unavailable = mode === 'unavailable', off = mode === 'off';
  const label = unavailable ? '画面を利用できません' : off ? '停止中' : restricted && status?.running ? '画面は起動中です' : lost ? '画面に接続できません' : !live ? '画面に接続中…' : `ライブ · ${mode === 'you' ? 'あなた' : mode === 'other-human' ? 'ほかの人' : botName}が操作中`;
  const title = unavailable ? 'コンピューターを利用できません' : lost ? '画面の中継が切れました' : mode === 'you' ? 'あなたが操作しています' : `${botName}のデスクトップ`;
  const blocker = status?.image_switch ? `デスクトップ対応のイメージ（${status.image_switch.target_image}）への切り替えが必要です。` : status?.missing.length ? `必要なソフトウェアがありません：${status.missing.join('、')}` : status?.blocker?.startsWith('Not enough free memory') ? `空きメモリが足りません（利用可能：${status.memory_available_mb} MB）。` : status?.blocker;
  const detail = unavailable ? blocker || (!status?.supported ? 'この環境には対応していません。' : 'デスクトップのセットアップが必要です。') : lost || (mode === 'you' ? `画面をタップするとクリックできます。その間、${botName}は画面を使えません。` : off ? `起動すると、${botName}の動きを見守り、必要なときに操作を引き継げます。` : '操作を引き継ぐと、画面に入力できます。');
  return { label, title, detail };
}
/** Only the first separator splits: a Bot name may contain ' · ' itself. */
export function splitLabel(label: string): { head: string; tail?: string } {
  const cut = label.indexOf(' · ');
  return cut < 0 ? { head: label } : { head: label.slice(0, cut), tail: label.slice(cut + 3) };
}

/** Short live headline used by the PIP card and the full-screen header. */
export function displayStatusLine(input: { botName: string; status?: DisplayStatus; mode?: string; live: boolean; lost: string; restricted: boolean }): string {
  const { botName, status, mode, live, lost, restricted } = input;
  if (mode === 'unavailable') return '画面を利用できません';
  if (lost) return '接続が切れています';
  if (restricted && status?.running) return '画面は起動中です';
  if (mode === 'off') return '画面はオフです';
  if (!live) return '接続しています…';
  if (mode === 'you') return '手動で操作中';
  if (mode === 'other-human') return 'ほかの人が操作中';
  return `${botName}が操作中`;
}

/** JS injected into the RFB page: 2× at the viewport centre (existing global `window.zoom`), or reset to 1×. */
export function displayZoomScript(zoomed: boolean): string {
  if (!zoomed) return 'screenZoomReset?.()';
  const center = '{x:window.innerWidth/2,y:window.innerHeight/2}';
  return `zoom?.(2,${center},${center})`;
}

export type RfbEvent =
  | { kind: 'zoom'; scale: number }
  | { kind: 'modifiers'; ctrl: boolean; alt: boolean }
  | { kind: 'connected' }
  | { kind: 'keyboard' }
  | { kind: 'closed'; code?: number }
  | { kind: 'error'; reason: string };

export function parseRfbEvent(raw: string): RfbEvent | null {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const m = parsed as Record<string, unknown>;
  if (m.type === 'zoom') {
    const scale = m.scale;
    return typeof scale === 'number' && Number.isFinite(scale) && scale >= 1 && scale <= 5 ? { kind: 'zoom', scale } : null;
  }
  if (m.type === 'modifiers') return { kind: 'modifiers', ctrl: !!m.ctrl, alt: !!m.alt };
  if (m.type === 'keyboard') return { kind: 'keyboard' };
  if (m.type === 'connected') return { kind: 'connected' };
  if (m.type === 'closed') return { kind: 'closed', ...(typeof m.code === 'number' ? { code: m.code } : {}) };
  if (m.type === 'error') return { kind: 'error', reason: String(m.reason) };
  return null;
}

export type CloseDecision =
  | { kind: 'stopped' }
  | { kind: 'retry'; retries: number }
  | { kind: 'lost'; text: string; retries?: number };

export function closeDecision(event: Extract<RfbEvent, { kind: 'closed' | 'error' }>, retries: number, hasStatus: boolean): CloseDecision {
  const reason = classifyClose(event.kind === 'closed' && event.code !== undefined ? event.code : NaN);
  if (reason === 'stopped' && hasStatus) return { kind: 'stopped' };
  if (reason === 'reobserve' || reason === 'control-taken') {
    const next = retries + 1;
    return next <= 2 ? { kind: 'retry', retries: next } : { kind: 'lost', text: 'もう一度つなぐと続きを見られます。', retries: next };
  }
  return { kind: 'lost', text: reason === 'forbidden' ? 'この画面への接続は許可されていません。' : event.kind === 'error' ? event.reason : 'もう一度つなぐと続きを見られます。' };
}

/**
 * observe: open the RFB stream. pause: keep the WebView + human lease while closing RFB with a non-clean
 * code (server hands back only on 1000/1001); re-show observes again with the same viewer id.
 * stop: drop the stream; no lease of ours survives.
 */
export type StreamPlan = 'observe' | 'pause' | 'stop';
export function streamPlan(input: { engaged: boolean; visible: boolean; running: boolean; restricted: boolean; holding: boolean }): StreamPlan {
  if (!input.engaged || !input.running || input.restricted) return 'stop';
  if (input.visible) return 'observe';
  return input.holding ? 'pause' : 'stop';
}

/**
 * After display.lease.acquire resolves, keep the lease while this viewer is still engaged with the same viewer id.
 * Minimizing / switching the chat panel (visible=false, session cleared) pauses the stream but keeps both; leaving
 * the host (blur / unmount) or observing as a different viewer still releases the acquired lease.
 */
export type TakeOverOutcome = 'keep' | 'release';
export function takeOverOutcome(input: { alive: boolean; engaged: boolean; viewerId: string; acquiredViewerId: string }): TakeOverOutcome {
  return input.alive && input.engaged && input.viewerId === input.acquiredViewerId ? 'keep' : 'release';
}
