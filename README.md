# hermate

Hermes Agent をスマートフォンから使うためのパーソナル AI アプリ（React Native）。現在は **Phase 0（接続・互換性の技術検証）** の段階。

## ドキュメント

- [docs/requirements.md](docs/requirements.md): プロダクト要件
- [docs/open-questions.md](docs/open-questions.md): 決定事項（D-1〜D-5）と未確定事項
- [docs/hermes-api.md](docs/hermes-api.md): Hermes の API・認証・イベントの調査と実機検証の結果（対象: v0.23.6）
- [docs/official-mobile.md](docs/official-mobile.md): 公式 Hermes Mobile と公式プラグイン `hermes-mobile-app-connector` の調査
- [docs/architecture.md](docs/architecture.md): アーキテクチャ設計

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
