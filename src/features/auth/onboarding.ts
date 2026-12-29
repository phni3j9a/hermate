import { normalizeOrigin, type ConnectionState } from '../../hermes/transport/client';
import { MIN_SERVER_VERSION } from '../settings/app-info';

export interface OnboardingInput {
  state: ConnectionState;
  origin: string | null;
  onboardingSeen: boolean;
  prefsLoaded: boolean;
  /** 別のサーバーを追加: always open the sign-in form, never onboarding or welcome. */
  addingServer?: boolean;
}

export function shouldShowOnboarding({ state, origin, onboardingSeen, prefsLoaded, addingServer }: OnboardingInput): boolean {
  return !addingServer && prefsLoaded && state === 'signed_out' && !origin && !onboardingSeen;
}

/** Revisit (onboarding already seen): Welcome leads, while an expired session keeps its direct sign-in. */
export function shouldShowWelcomeRevisit({ state, origin, onboardingSeen, prefsLoaded, addingServer }: OnboardingInput): boolean {
  return !addingServer && prefsLoaded && state === 'signed_out' && !origin && onboardingSeen;
}

/** Which first auth screen to mount whenever the auth gate is (re)entered. */
export function authEntry(input: OnboardingInput): 'intro' | 'welcome' | 'signin' {
  return shouldShowOnboarding(input) ? 'intro' : shouldShowWelcomeRevisit(input) ? 'welcome' : 'signin';
}

export type Entry = 'intro' | 'welcome' | 'signin' | 'pending' | 'ready' | 'main';

/** A verified first login may have to reconnect before its first profiles.list succeeds. */
export function appEntry(previous: Entry | null, session: { state: ConnectionState; demo: boolean; devAttach: boolean }): Entry {
  if (session.demo || session.devAttach) return 'main';
  if (previous === 'intro' || previous === 'pending') return session.state === 'connected' ? 'ready' : 'pending';
  return previous === 'ready' ? 'ready' : 'main';
}

export function classifyServerInput(text: string): 'empty' | 'ok' | 'http' | 'format' {
  const value = text.trim();
  if (!value) return 'empty';
  try {
    normalizeOrigin(value);
    return 'ok';
  } catch {
    if (/^http:\/\//i.test(value)) {
      try {
        const { hostname } = new URL(value);
        if (hostname !== 'localhost' && hostname !== '127.0.0.1') return 'http';
      } catch { /* malformed URL */ }
    }
    return 'format';
  }
}

export type SetupMode = 'fresh' | 'existing';

export function setupPrompt(mode: SetupMode): string {
  const target = `v${MIN_SERVER_VERSION}`;
  const task = mode === 'fresh'
    ? `この PC に Hermes Agent ${target} 以上をインストールし、スマホの Hermate から接続できるようにしてください。`
    : `既存の Hermes Agent の設定や動作を壊さずに、スマホの Hermate から接続できるようにしてください。Hermes Agent が ${target} より古い場合は、${target} 以上への更新を提案してください。`;
  return `${task}

まず OS、Hermes のバージョンと導入状況、既存設定、Tailscale の利用可否を読み取り専用で確認してください。インストールやファイル・サービスの変更前に、作業内容を説明して私の承認を得てください。

Hermes Gateway の Webapp listener を有効にしてください（webapp.enabled: true、例: host: 127.0.0.1、port: 9120、public_url は最終的な接続 URL）。旧スタンドアロン Dashboard（hermes dashboard、ポート 9119）は使いません。Gateway の認証（basic のパスワードまたは対応する認証プロバイダー）を必ず有効にしてください。認証なしの公開は禁止です。特に未認証での tailscale funnel や 0.0.0.0 での外部公開はしないでください。

Hermate は localhost と 127.0.0.1 以外では HTTPS が必須です。LAN 内や Tailscale の IP への平文 HTTP は使えません。URL はオリジンのみ（パス・クエリ・フラグメント・ユーザー情報なし）。例: https://my-pc.tailnet.ts.net または https://my-pc.example.com:8444

次の優先順で接続方法を提案してください。
1. Tailscale Serve: tailscale serve --bg 9120 で tailnet 内限定の https://<host>.<tailnet>.ts.net を使います。http://100.x.y.z:9120 は使えません。
2. Cloudflare Tunnel または Caddy/Nginx の HTTPS リバースプロキシ。/api/* と /auth/* の前に Cloudflare Access などのブラウザへリダイレクトするログイン画面を置かず、Gateway 自身の認証を使ってください。
3. USB でのローカルテスト限定: adb reverse tcp:9120 tcp:9120 を実行し、http://127.0.0.1:9120 を使います。

最終 URL 経由で GET /api/status と GET /api/auth/providers を curl 等で確認し、正常な応答と認証の有効化を確かめてください。完了したら次の 3 点だけを出力してください。
1. サーバー URL（オリジンのみ）
2. ログイン方法とユーザー名（パスワードは出力しない）
3. スマホ側の準備（例: Tailscale アプリをインストールし、同じ tailnet にサインイン）`;
}
