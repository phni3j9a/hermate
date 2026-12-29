// Pure presentation logic for the Settings group (Settings, Server, About and Push): wording derived from the
// real snapshot / PushStatus, never invented values. No React Native imports, so `bun poc/test-settings-*.ts`
// can check every state without a device.
import type { BackendKind } from '../../storage/auth-record';
import { MIN_SERVER_VERSION } from './app-info';

export type NotifyKey = 'reply' | 'ask' | 'routine';

/** The three notification categories moved from Settings to the Push screen (synced to the relay). */
export const NOTIFY_ROWS: readonly { key: NotifyKey; label: string }[] = [
  { key: 'reply', label: '返信が届いたとき' },
  { key: 'ask', label: '承認や質問があるとき' },
  { key: 'routine', label: 'ルーティンの結果' },
];

export interface LockSummarySettings {
  enabled: boolean;
  grace: '0' | '1' | '5';
}

/** The Settings row value for app lock: オフ, or how long after leaving the app it locks. */
export function lockSummary(settings: LockSummarySettings | null): string | null {
  if (!settings) return null;
  if (!settings.enabled) return 'オフ';
  return { '0': 'すぐ', '1': '1分', '5': '5分' }[settings.grace];
}

/** "0.1.0 (26)" when Android gives a versionCode, else the version as is. */
export function versionLabel(appVersion: string, build?: string | number | null): string {
  return build == null ? appVersion : `${appVersion} (${build})`;
}

const minimumVersion = MIN_SERVER_VERSION.split('.').map(Number);

/** Compare /api/status with the stable baseline. Build metadata and the Hermes release date don't affect precedence. */
export function compareServerVersion(version: string | null | undefined): -1 | 0 | 1 | null {
  if (typeof version !== 'string') return null;
  const match = /^v?(\d+\.\d+\.\d+)(?:-([\da-z-]+(?:\.[\da-z-]+)*))?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?(?:\s*\(\d{4}\.\d{1,2}\.\d{1,2}\))?$/i.exec(version.trim());
  if (!match) return null;
  const core = match[1].split('.'), prerelease = match[2];
  // SemVer forbids leading zeroes in numeric release and prerelease identifiers.
  if (core.some(part => /^0\d/.test(part)) || prerelease?.split('.').some(part => /^0\d+$/.test(part))) return null;
  const parts = core.map(Number);
  if (!parts.every(Number.isSafeInteger)) return null;
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] !== minimumVersion[i]) return parts[i] < minimumVersion[i] ? -1 : 1;
  }
  return prerelease ? -1 : 0;
}

export type ServerNoticeInput =
  | string
  | null
  | undefined
  | {
      version?: string | null;
      kind?: BackendKind;
      backend?: BackendKind;
      server?: { version?: string | null; backend?: BackendKind } | null;
    };

/**
 * Update advice for older Hermes Agent versions only. A nanoHermes connection is never warned using Hermes Agent's
 * version floor; legacy inputs keep the exact previous behaviour.
 */
export function serverUpdateNotice(input: ServerNoticeInput, kind?: BackendKind): string | null {
  let version: string | null | undefined;
  let backend: BackendKind | undefined = kind;
  if (input && typeof input === 'object') {
    version = input.server?.version ?? input.version;
    backend = input.kind ?? input.backend ?? input.server?.backend ?? kind;
  } else {
    version = input;
  }
  if (backend === 'nanohermes') return null;
  return compareServerVersion(version) === -1
    ? `Hermes Agent v${MIN_SERVER_VERSION} 以上への更新をおすすめします。`
    : null;
}

export interface DiagnosticsInput {
  appVersion: string;
  serverVersion: string | null;
  os: string;
  osVersion: string | number;
  model?: string | null;
}

/** Only versions and the device model: no address, user name, cookie, conversation or password. */
export function diagnosticsText(input: DiagnosticsInput): string {
  return [
    `Hermate ${input.appVersion}`,
    `サーバー: ${input.serverVersion ?? '不明'}`,
    `OS: ${input.os} ${input.osVersion}`,
    input.model ? `機種: ${input.model}` : null,
  ].filter((line): line is string => line !== null).join('\n');
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const;

/** "12月3日（木）8:14" from a registration ISO string, or null when it is missing / unreadable. */
export function formatRegisteredAt(iso?: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getMonth() + 1}月${date.getDate()}日（${WEEKDAYS[date.getDay()]}）${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export type PushPhaseView = 'ok' | 'perm' | 'plugin' | 'off' | 'busy' | 'signin';

export interface PushViewInput {
  phase: PushPhaseView;
  creds: { registeredAt?: string | null } | null;
  error?: string;
  server?: { pluginVersion: string | null; paired: number; total: number } | null;
  stopped: boolean;
  deviceName: string;
  testProfileOnly?: boolean;
}

export interface PushStatusView {
  title: string;
  sub: string;
  /** Warning red / alert mark (permission, missing plugin, sign-in, broken pairing). */
  warn: boolean;
  tone: 'ok' | 'warn' | 'idle' | 'busy';
}

/** The card at the top of the Push screen for every PushStatus phase (incl. stored-but-not-receiving). */
export function pushStatusView(input: PushViewInput): PushStatusView {
  const { phase, creds, stopped, deviceName } = input;
  switch (phase) {
    case 'ok': {
      const registered = formatRegisteredAt(creds?.registeredAt);
      return {
        title: 'この端末で受け取れます',
        sub: registered ? `${deviceName}・${registered} に登録` : deviceName,
        warn: false,
        tone: 'ok',
      };
    }
    case 'perm':
      return { title: '通知が許可されていません', sub: 'この端末の設定で止められています', warn: true, tone: 'warn' };
    case 'plugin':
      return { title: 'サーバーの準備が必要です', sub: '通知用のプラグインが見つかりません', warn: true, tone: 'warn' };
    case 'signin':
      return { title: 'サインインが必要です', sub: '開発用の接続では登録できません', warn: true, tone: 'warn' };
    case 'busy':
      return { title: '確認しています…', sub: 'サーバーに問い合わせ中', warn: false, tone: 'busy' };
    case 'off':
      if (stopped && !input.error) return { title: 'この端末では受け取りません', sub: '登録を消しました', warn: false, tone: 'idle' };
      if (creds) return { title: '通知が届いていない可能性があります', sub: '「修復」で登録し直せます', warn: true, tone: 'warn' };
      return { title: 'この端末では受け取りません', sub: '登録されていません', warn: false, tone: 'idle' };
  }
}

export interface PushKvRow {
  label: string;
  value: string;
}

/** 配信状況: current device, registration, plugin, route and target from real credentials / server data. */
export function pushDeliveryRows(input: PushViewInput): PushKvRow[] {
  const { phase, creds, stopped, deviceName, server } = input;
  const registered = formatRegisteredAt(creds?.registeredAt);
  const registration =
    phase === 'ok' ? (registered ?? '—')
      : phase === 'perm' ? '許可されていません'
        : phase === 'plugin' ? '登録していません'
          : phase === 'signin' ? 'サインインが必要'
            : phase === 'busy' ? '確認しています…'
              : stopped ? (input.error ? '登録を確認できません' : '登録を消しました')
                : creds ? '登録を確認できません'
                  : '登録していません';
  const plugin = server
    ? (server.pluginVersion ? `v${server.pluginVersion}` : '導入済み')
    : phase === 'plugin' ? '見つかりません'
      : phase === 'busy' ? '確認しています…'
        : '確認できません';
  const incomplete = !!server && server.paired < server.total;
  const target = server
    ? (incomplete ? `${server.paired} / ${server.total} プロファイル`
      : input.testProfileOnly ? 'テスト用プロファイルのみ' : `すべてのプロファイル（${server.total}）`)
    : input.testProfileOnly ? 'テスト用プロファイルのみ' : '—';
  return [
    { label: '端末', value: deviceName },
    { label: '登録', value: registration },
    { label: 'サーバーのプラグイン', value: plugin },
    { label: '配信経路', value: 'サーバー → リレー → 端末' },
    { label: '対象', value: target },
  ];
}

/** The note under 配信状況 when the server reports plugin / profile coverage; null when unknown. */
export function pushServerNote(server: PushViewInput['server'], testProfileOnly = false): string | null {
  if (!server) return null;
  if (server.paired < server.total) {
    return '「修復」で残りのプロファイルも設定します。\nサーバー側で固定されている設定は変わりません。';
  }
  return testProfileOnly ? 'テスト用プロファイルだけに適用されます。' : 'サーバーのすべてのプロファイルに\n適用されます。';
}
