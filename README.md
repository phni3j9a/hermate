# hermate

Hermes Agent をスマートフォンから使うためのパーソナル AI アプリ（React Native / Expo）。

**Phase 0（接続・互換性の技術検証）と経路 C 認証検証（Issue #4）は完了**。現在のアプリは、検証用の 1 画面（パスワードログイン経路 C / `dev-attach` 接続、HTTP 履歴件数確認、テスト Chat、Bot Chat、サインアウト）だけ。次は Phase 1（基本クライアント）。

## ドキュメント

- [docs/requirements.md](docs/requirements.md): プロダクト要件
- [docs/open-questions.md](docs/open-questions.md): 決定事項（D-1〜D-5）と未確定事項
- [docs/hermes-api.md](docs/hermes-api.md): Hermes の API・認証・イベントの調査と実機検証の結果（対象: v0.23.6）
- [docs/official-mobile.md](docs/official-mobile.md): 公式 Hermes Mobile と公式プラグイン `hermes-mobile-app-connector` の調査
- [docs/architecture.md](docs/architecture.md): アーキテクチャ設計
- [design/mock/](design/mock/README.md): 画面モック（55 画面 × Light / Dark）のソース

## アプリ（Android 開発ビルド）

```sh
npm ci
export ANDROID_HOME=~/Android/Sdk
npx expo run:android            # Pixel 3 などの実機に開発ビルドを入れる
npm run typecheck
bun poc/test-chat-guard.ts      # 偽の Gateway で、テスト Profile 以外への書き込みが拒否されることを確認
bun poc/test-cookie-jar.ts      # CookieJar（Set-Cookie 分割・ローテーション・削除）と GatewaySession の単体テスト
bash scripts/dev-attach.sh      # 開発用: `adb reverse` + `hermate-test` 限定のチケットで接続（チケットはログに出さない）
```

- `src/hermes/vendor/` は Hermes 公式の `apps/shared` から無改造でコピーしたもの（MIT、`VERSION` に記録したコミット）。更新するときは `scripts/sync-hermes-shared.sh` を使う。手では編集しない。
- 書き込み（送信・停止など）は、接続先が `hermate-test` のときだけ許可している（`src/hermes/transport/chat.ts`）。

## Phase 0 PoC スクリプト

Hermes Gateway が稼働しているホストで実行する。書き込みを行うのは専用のテスト Profile `hermate-test` だけで、接続先がこの Profile であることを `poc/lib.ts` で検査している。

```sh
node poc/hermes-probe.mjs attach                  # 読み取りのみ。`hermes gateway attach` のチケットで /api/ws に接続
HERMATE_USERNAME=... HERMATE_PASSWORD=... \
  node poc/hermes-probe.mjs remote https://<gateway>   # 読み取りのみ。パスワードログイン経路（公式モバイルと同じ）
bun poc/shared-client-probe.ts                    # 読み取りのみ。公式の JsonRpcGatewayClient を無改造で利用
bun ./poc/create-test-profile.ts                  # テスト Profile を作成（冪等）
bun ./poc/verify-test-profile.ts                  # テスト Profile で Chat・停止・再接続・Bot Chat を検証（モデルを使用）
bun ./poc/verify-desktop-listing.ts               # 読み取りのみ。Desktop と同じ HTTP API で一覧と検索を確認
```

bun スクリプトは、Hermes のソースが `~/.cache/hermate/hermes-agent`（tag v0.23.6）にあることを前提とする。場所が違う場合は `HERMES_SRC` で指定する。
