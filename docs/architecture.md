# hermate アーキテクチャ案（Phase 0 時点）

この文書は設計案です。[open-questions.md](open-questions.md) の決定事項（D-1〜D-5）を反映しています。それ以外の部分は、実装や検証に合わせて変更します。

- 根拠は [hermes-api.md](hermes-api.md) と [official-mobile.md](official-mobile.md) にまとめています。
- 基本方針は「Hermes の既存実装をそのまま使い、hermate 独自のサーバー・DB・スケジューラー・認証基盤は作らない」です。

## 1. 全体構成

```mermaid
flowchart LR
    RN[hermate RN アプリ] -->|HTTPS: /api/status, /auth/*, /api/auth/ws-ticket| TS[Tailscale serve :8444]
    RN <-->|WSS /api/ws JSON-RPC 2.0| TS
    RN <-.->|WSS /api/display/ws RFB（Phase 2）| TS
    TS --> WL[Gateway Webapp listener 127.0.0.1:9120]
    Desktop[公式 Desktop（SSH 経路）] --> WL
    WL --> SA[Session Authority gateway/session_controls.py]
    WL --> TG[tui_gateway methods（profiles/cron/connectors…）]
    SA --> Store[(HERMES_HOME: state.db / profiles / cron)]
    TG --> Store
    Cron[Gateway 内 cron ticker] --> Store
    Plugin[[公式プラグイン hermes-mobile-app-connector]] -.->|暗号化した通知| Relay[hermate リレー（自前・小規模）] -.-> FCM[FCM] -.-> RN
```

- **接続先**: hermate は、公式 Hermes Mobile（beta）や公式 Webapp と同じく **Gateway の Webapp listener** に接続する。
  - 新しいサーバーは追加しない。
  - 外部からの到達には既存の `tailscale serve`（tailnet 限定の HTTPS）を使う。Gateway を認証なしでインターネットに公開しない。
- **データの共有**: 公式 Desktop（SSH 経由）と同じ `HERMES_HOME` を使うと、Bot・会話・設定は自然に共有される（`desktop-ssh/*/backend.lock.json` の `hermesHome` で確認済み。例: `/home/alice/.hermes`）。
- **データの正**: 永続データの正は Hermes。端末側に持つのは、接続情報、認証トークン（OS の安全な保存領域）、削除可能な表示キャッシュだけにする。

## 2. 公式資産の再利用方針

| 層 | 方針 | 根拠・状態 |
|---|---|---|
| RPC クライアント（接続、要求と応答の対応付け、heartbeat、server request、再接続後の replay） | 公式 `apps/shared/src/json-rpc-gateway.ts` の `JsonRpcGatewayClient` を**無改造で使う** | bun で実機動作を確認済み（`poc/shared-client-probe.ts`）。RN でも `WebSocket(url, protocols)` は同じ API |
| 型・契約 | `apps/shared/src/gateway-contract.generated.ts`, `gateway-events.ts`, `gateway-types.ts` | 生成物なので手書きしない |
| 補助処理 | `gateway-canonical.ts`, `reconnect-backoff.ts`, `reasoning-effort.ts`, `model-search-text.ts` など | DOM・Node 非依存であることを確認した範囲のみ。`node/` 配下と `websocket-url.ts`（`window.location` を参照）は使わない |
| Bot ロジック | 公式の `canonical-chat.ts`、BotMeta の CAS 処理（`data.ts`）、`routinePrompt()`（`cron.tsx`） | React・DOM 部分と分けて**移植**する。shared には含まれていないため |
| UI | 移植しない（Electron/DOM 前提）。RN で新規に作る | — |

**取り込み方の案**（未確定）:

- `apps/shared/src` の必要なファイルを、**固定したタグ（v0.23.6）から同期スクリプトでコピー**し、MIT の著作権表示を同梱する。
- `@hermes/shared` は `private: true`（npm 未公開）で、pnpm workspace を前提にしている。そのため npm 依存として入れることはできない。
- 代替案は git submodule と、Metro の `watchFolders` 設定の組み合わせ。
- 未確認: Metro がソース中の `./x.js` という import を `.ts` ファイルに解決できるか。必要ならリゾルバー設定を追加する。

## 3. 接続・認証の設計

経路 C・D・E に対応する。`HermesClient` が方式を判定し、`GatewaySession` が HTTP 認証と WS チケット取得を共通化する。[認証と端末保護](public-release-security.md)も参照。

| 案 | 内容 | 長所 | 短所 |
|---|---|---|---|
| **パスワードログイン + Cookie**（採用・検証済み） | 公式 Hermes Mobile と同じ。`/auth/password-login` → セッション Cookie → 接続のたびに WS チケット → `/api/ws`。同じ Cookie で HTTP API も利用可能 | 既存のまま使える。追加の仕組みが要らない。`basic` でも 12h AT + 30d RT で透過リフレッシュされるため、平文パスワードを端末に保存せずに済む | `hermes webapp --sign-out` で全セッションが失効する（再サインインで復旧）。RN では `credentials: 'omit'` を使って Android の非暗号化 `CookieManager` への残留を防ぐ必要がある |
| Native OAuth / PKCE（RFC 8252、経路 D） | Custom Tabs で認証。Android で認証中だけ `127.0.0.1` の一時ポートで受信し、`state` を確認してコードを交換する（S256） | `native-bearer` は要求時に残り 60 秒以下または 401 で更新。同時更新は 1 回にまとめる | `native_pkce` が必要。実機往復は未検証。ブラウザ表示中のプロセス凍結・終了に注意。iOS の受信は未実装 |
| デプロイ用トークン（経路 E） | 「詳細設定」で `session-token` を指定し `Authorization: Bearer` で送る | 実装が最も簡単 | Gateway の環境変数を変え、再起動する必要がある。refresh が無い。本番の設定変更になる |

**認証情報の扱い（#4・#106）**:

- SecureStore の `hermate.auth.v1` に `cookie`（方式なしの旧データも読める）・`native-bearer`・`session-token` のいずれかを保存する。Bearer は `/api/auth/me` が IdP の issuer を返さないため、origin・`provider:<名前>`・`user_id` でアカウントを区別する。更新時の `session_expired` では再サインインする。

- **パスワードは端末に保存しない**: `basic` プロバイダーは 12 時間 Access Token と **30 日間 Refresh Token** を発行し、AT 期限切れ時はサーバー側ミドルウェアが透過的にリフレッシュして新しい `Set-Cookie` を返す。ログイン送信直後にパスワード入力をメモリから破棄し、RT 失効や `hermes webapp --sign-out` 時は再サインイン画面へ誘導する。
- **Android の非暗号化 Cookie ストアを使わない**: RN Android の `fetch(..., { credentials: 'include' })` は WebView 共有の非暗号化 SQLite（`app_webview/Default/Cookies`）に `HttpOnly` Cookie を書き込む。これを避けるため、**すべての HTTP 通信で `credentials: 'omit'` を徹底**する（`NetworkingModule.kt` で `CookieJar.NO_COOKIES` になる）。
- **Cookie の保存・再利用・透過更新**: レスポンスの `Set-Cookie`（Android ではカンマ連結されるため `src/hermes/transport/cookies.ts` の `splitSetCookieHeader` で分割）をアプリ内の `CookieJar` で管理し、永続化には **OS の暗号化領域（`expo-secure-store`）のみ**を使う。保存した Cookie は HTTP API（`GET /api/sessions` 等）と WS チケット取得の両方で `Cookie` ヘッダーに付与して再利用し、レスポンスでローテーションされた `Set-Cookie` や削除指示（`Max-Age=0`）を都度反映する。
- **HTTP 書き込みの `Origin`**: 非ブラウザのネイティブクライアントとして HTTP の Cookie 付き書き込みには `Origin` ヘッダーを付けない（Hermes の `cookie_origin_is_allowed()` は `Origin`・Fetch Metadata なしのネイティブ書き込みを許可し、異オリジンのブラウザ書き込みを 403 で拒否する）。
- **サインアウト時の破棄**: 端末のサインイン情報を削除し、Cookie のみ `POST /auth/logout` も試みる。Gateway に Bearer 失効 API はなく、サーバー側の失効は IdP / Gateway 運用者が管理する。
- **機密の非出力**: パスワード・Cookie・トークン・チケットはログ・通知・クラッシュレポートに一切出力しない。

**下書きと読書位置（A-5）**: `src/storage/drafts-store.ts` が接続先・ユーザー・会話ごとに入力本文と読書位置を管理し、まとめて AES-256-GCM で暗号化して AsyncStorage に保存する（鍵は `expo-secure-store`）。明示的なサインアウトで消去する。

**アプリロック（任意・既定オフ）**: 有効化・起動時とバックグラウンドからの復帰時（すぐ／1分／5分経過後）に OS の生体認証または端末認証を使う。設定は `expo-secure-store` の端末別キー `hermate.lock.v1` に保存し、サインアウト後も維持する。解除まで画面と通知タップによる遷移を保留する。通知本文の表示設定とは独立し、Android では有効中に履歴プレビューを隠す（API 33 以降は `setRecentsScreenshotEnabled(false)`、旧版は `FLAG_SECURE` で画面キャプチャも制限）。端末の画面ロックが削除された場合は解除時に通知してオフにする。

**WS の接続手順と Profile スコープ**:

1. Cookie または Bearer で 30 秒・1 回限りのチケットを取得する。長期トークンは WS の URL に入れない。
   - **通常（マルチ Profile）**: `POST /api/auth/ws-ticket`。接続した `/api/ws` は `profile_scope: 'host'` を持ち、1 本の接続から `params.profile` 指定で各 Bot Profile のセッション操作へルーティングできる。
   - **Profile 固定（テストガード中）**: `POST /api/webapp/socket-ticket?socket=gateway&profile=<name>`。サーバー側で接続先 Authority を指定 Profile にロックできる。
2. `socketFactory: url => new WebSocket(url, ['hermes-gateway-v1', 'hermes-gateway-ticket.' + ticket])` で接続する。経路 C では RN Android が付与する同オリジン `Origin` ヘッダーのまま通過する。
3. 再接続のたびに、チケットを新しく取得し直す。

## 4. 識別子と状態の扱い

- **Bot の識別**: `接続先 ID + profile 名` で識別する。表示名では識別しない。
- **会話の識別**:
  - 永続 ID は `stored_session_id`（一覧、ディープリンク、通知の遷移先に使う）。
  - 実行中の ID は `session_id`（送信・購読に使う）。
  - この 2 つを別の型にして混同を防ぐ。
- **排他・冪等性**: `revision`（`session.mutate`）、`execution_generation`（interrupt・approval・clarify）、`admission_id` と `submission_id`（送信）を保持する。
- **送信の成否が分からないとき**: 再接続時に `pending[].input_id` を照合し、見つからず `admission_id` が分かる場合は `prompt.receipt` で確認する。**自動で再送しない**。
- **再接続**: `JsonRpcGatewayClient` に任せる。
  - 内部で `gateway.ready.replay_epoch` と `session.events.since` を使う。
  - 差分で追いつけない場合（`snapshot_required` / `truncated`）は `session.resume` で状態を取り直す。
- **承認・質問**: サーバー要求の `request_id` / `prompt_id` と `execution_generation` を指定して回答する。
  - 古い要求への回答は `already_resolved` になる。
  - `approval.cancelled` / `request.cancel` を受けたら、該当するカードを閉じる。

## 5. 機能ごとの実現方針

| 機能 | 使う Hermes の機能 | hermate 独自に作るもの |
|---|---|---|
| 通常 Chat | 履歴は HTTP `GET /api/sessions`（Desktop と同じ）。会話は `session.create`（タイトルなし）/ `resume` / `transcript` / `mutate`、`prompt.submit`、イベントの反映 | 表示とローカルの表示状態だけ |
| Bot 一覧・Bot Chat | `profiles.list`。`canonical_session` があれば `session.resume`、無ければタイトル付き `session.create`（サーバー側で既存を返すか作成する。実機で確認済み）。`ui_meta["hermes-bots"]`。スラッシュコマンド・スキルは Bot の `profile` と正規 `session_id` を付けた `complete.slash`（失敗時 `commands.catalog`）/ `slash.exec`（→ `command.dispatch`）。`/new` `/clear` `/reset` は Bot Chat では実行しない | 空セクションと並び順の扱い（Desktop ではローカル保存。同期方法は未定。OPEN-07） |
| ルーティン | `cron.manage`、`[bot:<profile>]` の命名規約、`deliver: bot-chat / inbox`。編集・詳細設定は HTTP `PUT /api/cron/jobs/{id}` と `GET /api/cron/delivery-targets`、今すぐ実行・今回の中止は `POST …/{id}/trigger` / `…/{id}/cancel` | — |
| 未読・お知らせ | `inbox.list/read`（既読はクライアント間で共有）、`sessions.changed` / `cron.changed` | Bot Chat の未読の判定方法（未確認） |
| 通知（Push） | 下の補足を参照 | — |
| Computer Use | `display.observe` → `/api/display/ws`（RFB）、`display.lease.*` | RFB ビューア（WebView + noVNC 案）。Phase 2 |
| Connectors / MCP / Vault | 各 RPC | OAuth の戻り先の扱い（OPEN-03） |

通知（Push）の方針（D-4）:

- アプリを開いている間は、イベントと Inbox からアプリ内で通知する。
- アプリを閉じている間は、公式プラグイン `hermes-mobile-app-connector` を改造せずに使う。仕組みは次のとおり。
  1. アプリが `/pair` で自前リレーを登録する。
  2. プラグインが、暗号化した通知を自前リレーに送る。
  3. リレーが FCM 経由で端末に届ける。
  4. アプリが `preview_key` で復号し、該当する画面へ遷移する。
- 詳細は [official-mobile.md](official-mobile.md) §3。

アプリ側の実装（Phase 2A-2、Issue #18）:

- **ペアリング**: D-Push の「受け取りを始める」で、通知の許可 → FCM トークン → Gateway `POST /api/plugins/hermes-mobile-app-connector/pair?profile=` (`{relay_url, install_key?}`) → リレー `POST /devices/register`（`Authorization: Bearer <install_key>`、`{device_id, fcm_token, platform, label, prefs}`）の順に進める。Gateway が `config.yaml` / 環境変数で別のリレーを使う設定なら、トークンを送らずに止める。保存済みの `install_key` は、同じ Gateway（origin）とプロファイルのときだけ再送する（409 なら Gateway 側の鍵を採用し、勝手に作り直さない）。
- **鍵の保存**: `install_key` / `install_id` / `preview_key` / リレー URL / `device_id` は `expo-secure-store`（`src/hermes/push/store.ts`）。復号用の `preview_key` と `install_id`、「内容を表示」の設定は、ネイティブの `HermatePushNative` 経由で Android Keystore の AES-GCM 鍵で暗号化して SharedPreferences にも置く（アプリ終了中の復号用）。リレー URL と「内容を表示」は AsyncStorage の設定。
- **受信（アプリ終了中も）**: Config Plugin（`plugins/withHermatePush.js`）が prebuild で `HermateFirebaseMessagingService`（Expo の `ExpoFirebaseMessagingService` を継承し、Expo のサービス宣言は manifest から外す）を入れる。`hermate_v == "1"` の data-only メッセージだけを自分で扱い、それ以外は Expo に渡す。`sealed_data` を AES-256-GCM（AAD `hermes-preview-v1:<install_id>`）で復号して通知を出す。鍵が無い・内容を隠す設定・復号失敗のときは「Hermate / 新しい動きがあります」とだけ出す（リレーが付ける英語の平文は使わない）。チャンネルは `hermate_default` と `hermate_urgent`（承認・質問・テスト）。
- **リレーとの data 契約**（Issue #17）: `hermate_v`, `kind`, `title`, `body`, `install_id`, `sealed_v`, `sealed_data`, `session_id`, `event_id`, `thread_id`（すべて文字列）。`prefs` は `{reply, approval, routine}`（アプリの「返信 / 承認や質問 / ルーティン」に対応し、切り替えるたびに再登録する）。
- **タップ**: 通知は `hermate://push-open?kind=&profile=&session_id=&request_id=` を開く。`src/hermes/push/deep-link.ts` が値を検証してから遷移先を決める（承認・質問 → 受信トレイ、テスト → D-Push、Bot のルーティン配信や正規 Bot Chat のセッション → Bot Chat、その他のセッション → Chat、それ以外 → 受信トレイ）。通知や検索から会話を開くときは `featureLink` が現在のピン留めを確認し、固定中なら `Main → Chat` / `Main → Bots`、未固定なら `Main → Hub → HubChat` / `Main → Hub → HubBots` 配下の会話に遷移する。固定状態が変わると旧スタックを先頭に戻し、同じ会話の二重起動を防ぐ。
- **書き込みガード**: `TEST_PROFILE_ONLY` の間に通る HTTP の書き込みは、`?profile=hermate-test` を付けた `/api/plugins/hermes-mobile-app-connector/pair` の `POST` / `DELETE`、`/api/chat/file-upload` と `/api/audio/transcribe` の `POST`、`PUT /api/config`（本文に `profile` なし）、`PUT /api/cron/jobs/{id}`（本文は `{"updates":{…}}` のみ）とその `/trigger`・`/cancel` の `POST`（本文なし）。`isTestHttpWrite` でパスとクエリを文字どおり比較し、cron は `requestHttp` でテスト用ジョブ一覧に ID があることも確かめる。

## 6. RN 技術スタック

Phase 0 で採用して実機で確認した項目と、Phase 1 での案をまとめる。

| 項目 | 内容 |
|---|---|
| 実行環境 | **採用: Expo SDK 58.1.1 / React Native 0.88.1 / React 19.3 の development build + CNG（prebuild）**。`android/` と `ios/` は生成物としてコミットしない。Expo Go だけでは完結しない（Push・ネイティブモジュール）。native PKCE に切り替える場合は、loopback 受信のためにネイティブモジュールが要る |
| 言語 | TypeScript（strict） |
| ナビゲーション | React Navigation（native-stack + bottom-tabs）。`Main` に `Chat` / `Bots` / `Connectors` / `RateLimitsTab` / `SettingsTab` / `Hub` を常時登録し、`Prefs.pinnedTabs` の順に 1〜4 タブと右端の `Hub` を表示。設定読込後に左端で起動し、受信監視用の `Bots` は未固定でも読み込む。 |
| ハブ | `HubStack` は `HubHome` と未固定機能用の `HubChat` / `HubBots` / `HubConnectors` / `HubRateLimits` / `HubSettings`。カード順 `Prefs.hubCardOrder` と固定タブ順は `hermate.prefs.v1` に独立して保存。ドラッグは Gesture Handler と Reanimated で処理する。 |
| 保存 | `expo-secure-store`（接続先・アカウント・Cookie またはトークン。パスワードは保存しない。Push の鍵）、AsyncStorage（テーマ・既定のモデル・通知などの設定） |
| Push | `expo-notifications`（許可・FCM トークン）、`expo-device`（端末名）、`expo-crypto`（テスト通知のノンス）、`@noble/ciphers`（純 JS の AES-256-GCM。Hermes に WebCrypto が無いため）、Config Plugin `plugins/withHermatePush.js`（終了中の復号と通知表示） |
| 外部ブラウザ | `expo-web-browser`（OAuth・Connectors） |
| 画面中継 | WebView + noVNC |
| 公式コードの取り込み | **採用**: `scripts/sync-hermes-shared.sh` が v0.23.6 から 4 ファイル（`json-rpc-gateway`, `json-rpc-channel`, `gateway-events`, `gateway-contract.generated`）を、LICENSE と VERSION と一緒に `src/hermes/vendor/` へ**無改造で**コピーする。import の `./x.js` は `metro.config.js` のリゾルバーで、vendor 内に限って `.ts` に読み替える。グローバルの polyfill は不要だった |
| 検証端末 | Android 実機（Android 11 / API 30）を adb で接続。Android SDK は `~/Android/Sdk` に配置 |

## 7. モジュール構成（案）

要件書 v0.1 で提案されていた構成を基本にし、`hermes/transport` と `hermes/contracts` は**公式コードのコピーと薄い接着層**だけにする。

```text
src/
  hermes/
    vendor/        # apps/shared から固定タグで同期（MIT 表記つき、改変しない）
    transport/     # チケット取得 + socketFactory + 接続状態（数十行程度の見込み）
    bots/          # canonical-chat / BotMeta CAS / routinePrompt の移植
  features/{chat,bots,connectors,routines,computer-use,settings,notifications}/
  components/
  storage/
```
