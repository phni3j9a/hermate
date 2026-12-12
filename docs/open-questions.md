# 決定事項と未確定事項（Phase 0）

調査の根拠は [hermes-api.md](hermes-api.md) と [official-mobile.md](official-mobile.md)、設計案は [architecture.md](architecture.md) にまとめた。

技術的な判断、実装方法、ライブラリ選定、開発順序はエージェントの裁量で決める。ユーザーに相談するのは、プロダクトの基本思想を変える場合と、重要な費用・セキュリティの判断が必要な場合だけにする（要件書 `17f386a` と 2026-12-04 の指示）。OPEN-xx の ID は、要件書 v0.1 の未確定事項から引き継いだもの。

## 決定事項（2026-12-04、ユーザー確認済み）

D-1・D-3・D-4 は、今後の調査結果に応じて合理的に変更してよい。

| ID | 決定 | 補足 |
|---|---|---|
| D-1 対象バージョン | **Hermes v0.23.6 stable（`a6d60eda`）** を対象にする | 将来の更新に追従しやすくする工夫は下の補足を参照 |
| D-2 開発継続 | **継続する**。公式アプリとの差別化は現時点では重視せず、まず**ユーザー自身が Grok Bot の代替として使えること**を優先する | 公式アプリの状況は official-mobile.md を参照 |
| D-3 認証方式 | **パスワードログイン（hermes-api.md §3.2 の経路 C）を優先する**。公式 Mobile と同じ方式 | パスワードを端末に保存するかは、Phase 1 でエージェントが決める（OS の安全な保存領域を前提にする） |
| D-4 Push | **公式プラグイン `hermes-mobile-app-connector` を最大限活用する** | 具体案は official-mobile.md §3。自前で用意するのは小さなリレーだけにする。FCM の認証情報の運用は、費用・セキュリティの判断として相談する |
| D-5 書き込み検証 | 専用テスト Profile での書き込み、通常範囲のモデル利用、既存パスワードでの認証検証を**許可された** | 本番データへの影響、外部サービスへの意図しない操作、認証情報の漏洩に注意する |

D-1（将来の更新への追従）の補足:

- 公式コードは `scripts/sync-hermes-shared` で**固定したタグからコピー**し、手で改変しない。
- 機能が使えるかは、バージョン番号ではなく **`runtime.describe.capabilities` と `/api/status.auth_flows` で判定**する。
- Hermes を更新するときは、契約ファイル（`gateway-contract.openrpc.json`）の差分を確認し、PoC スクリプトを回帰テストとして実行する。

D-5 の実施状況:

- テスト Profile `hermate-test` を作成した。複製元なし、`auth.json` は default と共有、BotMeta は非表示。`.env` は Hermes の既定動作でミラーされる（hermes-api.md §5）。
- 通常 Chat、停止、再接続、正規 Bot Chat の検証は完了した（hermes-api.md §5）。
- **パスワードログイン経路（経路 C）を検証完了（Issue #4、2026-12-09）**。tailnet HTTPS と Pixel 3 実機（`adb reverse` 経由）でログイン・HTTP API・WS・Chat・`/auth/logout`・Android Cookie 非残留を確認した。Pixel 3 への Tailscale 導入後の直接 HTTPS 接続のみ残確認。
- **スコープ調整（2026-12-09、ユーザー合意）**: モックのうち **Bot ライブラリ画面（`D-Library`）** と **音声会話（`D-ChatVoice`）** は Phase 1〜2 の対象外とする（`Bot 詳細` のライブラリ行と音声入力の「声で会話する」導線は省き、マイクボタンは音声入力・文字起こし専用とする）。

## 技術的な未解決事項

| ID | 論点 | Phase 0 の結果 | 次の確認 |
|---|---|---|---|
| OPEN-01 | 初期セットアップ | 既存 Gateway の Webapp と tailscale serve がすでに使える状態 | 不要（SSH による自動セットアップは範囲外のまま） |
| OPEN-02 | リモート認証 | **検証済み（Issue #4）**: 経路 C の tailnet HTTPS・HTTP API・Origin・loopback 扱い・マルチ Profile WS・Cookie 分離（`credentials: 'omit'`）・`/auth/logout`・平文パスワード非保存を確定（architecture.md §3） | Phase 1A で `CookieJar` の `expo-secure-store` への永続化を実装（`src/storage/auth-store.ts`、`HermesClient`）。Pixel 3 へ Tailscale 導入後に直接 HTTPS 接続を最終確認 |
| OPEN-03 | Nous コネクタ | RPC は存在する。OAuth の戻り先、契約、無料枠は未確認 | テスト Profile で `connectors.catalog/list` を読み取り確認 |
| OPEN-04 | Push | 方針は D-4 で決定。公式プラグインは v0.23.6 で使える。**Phase 2A 完了**: Firebase プロジェクト（Spark）と `app.hermate` を確定し、自前リレー（#17・Mac mini `systemd --user` + `tailscale serve :8445` 常駐化）とアプリ側（#18）を実装。Pixel 3 実機で実 FCM 送信・アプリ終了中の AES-256-GCM 復号・`hermate://push-open` 遷移を検証済み。Issue #31 で `TEST_PROFILE_ONLY = false` を解禁 | Pixel 3 に Tailscale 導入後、USB なし直接 HTTPS（`:8444` / `:8445`）での実運用を確認 |
| OPEN-05 | Vault / Computer Use | Vault の秘密値は入力専用。`preview.fill` はクライアント側ブラウザが前提。画面中継は RFB over WS（30 秒チケット、lease 制） | display のリモート到達性と、noVNC が WebView で動くかを確認 |
| OPEN-06 | ライブラリ・成果物 | 添付は base64 / data URL で送れる。**Issue #80**: 会話の `MEDIA:` 参照は `/api/media` → `/api/fs/download`、グループ添付は `groups.attachment.download` で取得し、閲覧・保存（SAF）・他のアプリで開く（`File.preview`）を実装（hermes-api.md §4.4） | 実機で SAF 保存・外部ビューアを確認。Android は共有シートではなく外部ビューアを使う。ほかの OS は `Share.share`。横断ライブラリは対象外 |
| OPEN-07 | Desktop 互換 | Bot Chat、BotMeta、Inbox の既読はサーバーで共有される。**空セクションと並び順は Desktop のローカル保存** | **Phase 1C で決定**: フォルダの所属は BotMeta（`sectionId` / `sectionName`）で共有し、空のフォルダと並び順は Desktop と同じく端末に保存する（一覧には中身のあるフォルダだけを出す）。Bot Chat の未読は端末だけで、開いた時点の `canonical_session.message_count` との差で数える（初めて見た Bot は既読から始める） |
| OPEN-08 | API バージョン | `runtime.describe.capabilities` と `/api/status.auth_flows` で機能を検出できる | 対応する capability の一覧を実装側で定義する |
| OPEN-09 | RN 構成 | **解決**: Expo 58.1.1 / RN 0.88.1 の開発ビルドで、公式クライアントが無改造のまま Pixel 3 上で動いた（hermes-api.md §5） | — |
| OPEN-10 | 公式モバイルアプリ | beta が存在し、ソースは非公開。開発継続を決定（D-2） | 解決 |
| OPEN-11 | 公開形態 | 個人利用を優先する（D-2） | ストア公開は必要になってから検討 |
| OPEN-12 | 複数サーバー | 識別子の設計だけ用意した（接続先 ID + profile + stored ID） | Phase 3 |

OPEN-02 の検証結果（Issue #4）:

- tailscale serve 経由の loopback peer 扱い、`Origin` ヘッダー（HTTP 書き込みは非ブラウザとして省略、WS は RN Android 既定の同オリジン `Origin` で通過）、Cookie 寿命（12h AT + 30d RT 透過リフレッシュ）、`POST /auth/logout` での即失効を実機確認した。
- 独立レビューの指摘（不要 Cookie 残留）に対し、全 HTTP リクエストで `credentials: 'omit'` を使い、Android の非暗号化 `CookieManager` を一切使わず `CookieJar` + OS 暗号化領域（`expo-secure-store`）のみで管理する方針に確定した（architecture.md §3）。平文パスワードは端末に保存しない。

Phase 0 で新たに見つかった事項:

- **N-1**: Session Authority と tui_gateway で、同じ名前のメソッドの仕様が異なる。
  - 実機で確認できたこと: `session.title` は使えない（-32601）。
  - 残る確認: Chat 履歴の一覧・検索・ピン留め・リネーム・削除を、HTTP（`hermes_cli/web_routers/sessions.py`）と `session.mutate` のどちらで行うかを、Desktop の実装に合わせて確定する。`session.mutate` の各 operation の payload 形式も確認する。
- **N-5**: Chat 履歴の一覧は WS の `session.list` ではなく、HTTP の `GET /api/sessions` を使う（Desktop と同じ）。
  - 経路 C の同じ Cookie で `GET /api/sessions` / `GET /api/sessions/search` / `GET /api/profiles` / `GET /api/cron/jobs` が使えることを実機確認済み（Issue #4）。
  - Phase 1B 着手時に HTTP API（sessions・files・uploads・cron・profiles・models）の詳細 payload を確定する。
- **N-2 解決（S-1・S-2・A-8）**: `cron.manage` にない編集・詳細設定は HTTP `PUT /api/cron/jobs/{id}` と `GET /api/cron/delivery-targets`、今すぐ実行・今回の中止は `POST …/{id}/trigger` / `…/{id}/cancel` で実装した（`src/hermes/routines/routines-api.ts`）。
- **N-3**: `deliver: bot-chat` で配信した cron の結果が、公式 Mobile では「ユーザーが入力したメッセージ」として表示される不具合が報告されている（#147573）。hermate ではメッセージの種別を正しく判定する必要がある。
  - **Phase 1C で対応**: 結果の行は `role: user`・`display_kind: internal_notification`・本文が `[Cronjob "<ジョブ名>" output — …]` で始まる（hermes-api.md §4.5）。`src/hermes/bots/canonical-chat.ts` がこれをルーティンの配信と判定し、Bot Chat では利用者の発言ではなく、ルーティン名のバッジ付きの Bot の返答として表示する。実機での配信の確認は残っている。
- **N-4**: `gui` 由来のセッションでは idle reset が効かないという報告がある（#147660）。長期の Bot Chat で圧縮が繰り返されるリスクがある。
