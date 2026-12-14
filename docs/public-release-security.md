# Hermate 公開設計: セキュリティと認証

## Google Play v1 の方針

Hermate は **セルフホスト型の Android クライアント**。各利用者が自分の Hermes Gateway に接続する。
開発者は Gateway・認証基盤・中継サーバーを運用しない。会話・Bot・権限の正は接続先の Hermes にある。

- **Push は v1 で見送る**。Play ビルドには Firebase / FCM と Push リレーへの依存を入れない。
- 認証は `basic`、Native OAuth / PKCE、詳細設定の `session-token` を使い分ける。
- アプリロックと重要操作の生体認証は別の設定とし、どちらも既定 OFF。
- 審査では実サーバーの資格情報を配らず、内蔵のオフラインデモを使う。

配布用ビルドの分離・審査用デモ・認証の拡張は実装済み。
従来の [アーキテクチャ案](architecture.md)・[Push の検証記録](open-questions.md) と公開範囲が異なる。

## 信頼境界

| 境界 | 信頼するもの | 守るもの・責任 |
| --- | --- | --- |
| Hermate | 利用者が選んだ接続先と明示した操作 | 資格情報を別の接続先に渡さない。外部リンクや通知だけで操作を承認しない |
| 接続経路 | TLS による接続先の検証。必要なら Tailscale で到達範囲を限定 | Cookie・トークン・チケット・本文の盗聴と改ざんを防ぐ。tailnet 参加だけで本人とみなさない |
| Hermes Gateway | 利用者が管理する Gateway とそこで有効にした連携先 | 本文や実行要求を受け取る。公開範囲・TLS・認証・権限判定・更新は運用者の責任 |
| 端末ストレージ | OS のアプリ分離と Android Keystore | 鍵とセッションを保護し、別ユーザーの下書きや履歴を表示しない。端末自体にもロックが必要 |
| 任意のリレー / FCM | 自前リレーと Google の配送経路（Play v1 対象外） | 配送先トークンやイベント情報が経路に渡る。暗号化した通知本文の復号鍵は端末と Gateway に限定 |

アプリロックは端末を手にした第三者による閲覧を抑えるもの。Gateway の認可や端末の暗号化を代替しない。
利用者が選んだ Gateway 自体が不正な場合、そこへ送ったパスワード・トークンや本文は保護できない。
サインイン画面ではユーザー名・パスワード・セッショントークン・会話の送信先、Vault 画面では秘密情報の送信・保存先が Gateway であることを示し、信頼できる自分のサーバーだけを使うよう案内する。

## 現状（実装済み）

### 接続と `basic`

同時に使う Gateway は 1 台。設定からのサーバー切り替えはサインアウトを経由する。
`src/features/auth/` が入力と接続確認、`src/features/connection.ts` が接続先・ユーザーの表示を担当する。
通信は `src/hermes/transport/` の `HermesClient` と `GatewaySession` に集めている。

1. スキーム省略時は HTTPS。接続先には origin（スキーム・ホスト・ポート）だけを受け付ける。
   両ビルドで `withLoopbackHttp` の基本設定は平文を拒否し、`127.0.0.1` と `localhost` のみ例外とする。
   端末内で完結する loopback を Termux などの端末内 Gateway、`adb reverse` の転送口、RFC 8252 PKCE リダイレクトに使う。LAN などには広げない。
2. `GET /api/status` の `auth_flows` と `GET /api/auth/providers` の `supports_password` で方式を判定する。コネクタ・AI プロバイダーの認可とは別の手続き。
   - **`cookie`**: パスワード対応のプロバイダーが複数なら選択し、`POST /auth/password-login` に名前・ユーザー名・パスワードを送る。HTTP Basic 認証ではない。パスワードは保存せず、`Set-Cookie` を専用の `CookieJar` に取り込む。
   - **`native-bearer`**: `native_pkce` 対応時は外部プロバイダー（Nous、OIDC、プラグインなど）を選び、システムブラウザ（Custom Tabs）で `/auth/native/authorize` を開く。Android では認証中だけ `127.0.0.1` の一時ポートで `/callback` を受け、`state` を照合して `/auth/native/token` でコードを交換する（PKCE S256）。`hermate://auth-complete` はアプリに戻るだけで、コードを渡さない。
   - **`session-token`**: 一覧に出ない運用者用トークンを「詳細設定」から入力する。自動更新はない。
3. HTTP は `credentials: 'omit'` とし、Cookie または `Authorization: Bearer` を付ける。Bearer は `/api/auth/me` で利用者を確認する。Native OAuth は要求時に残り 60 秒以下なら事前に、または 401 を受けたら `/auth/native/refresh` で更新する。同時要求では更新を 1 回にまとめ、更新後のトークンを保存する。`session_expired`、更新結果の所有者不一致、更新成功時の応答破損では再サインインし、503 は一時障害として扱う。
4. WebSocket は毎回 `/api/auth/ws-ticket`（Profile 指定時は `/api/webapp/socket-ticket`）で取得した短命・使い切りのチケットだけをサブプロトコルで渡す。長期トークンは URL・ログ・通常設定に入れない。

Custom Tabs との往復は実機未検証。ブラウザが前面にある間に Android がアプリのプロセスを凍結・終了し、認証を完了できない場合がある。`NativeAuthPlatform` で OS 依存部を分けたが、iOS の loopback 受信は未実装。

`dev-attach` はデバッグ専用の別経路。loopback の WS チケットを一時ファイルから読み、ファイルを削除する。
Play 向けのログイン方法や審査用デモではない。通信の検証記録は [Hermes API](hermes-api.md) を参照。

### 端末の保存先と分離状況

| データ | 保存先 | 現在の単位 |
| --- | --- | --- |
| origin・アカウントと、Cookie / アクセス・更新トークン / セッショントークンのいずれか | `expo-secure-store` の `hermate.auth.v1` のみ | 1 接続分。方式を持たない旧 Cookie レコードも読める |
| 下書き・読書位置 | AsyncStorage の `hermate.drafts.v1` を AES-GCM で暗号化。鍵は SecureStore の `hermate.drafts.key.v1` | アカウント + 会話で区別。暗号文と鍵は全件で共通 |
| Chat の最近の検索語 | AsyncStorage の `hermate.chat.recentSearches.v2:<scope>` | アカウント別 |
| Bot のフォルダ・既読・ミュート・検索履歴など | AsyncStorage の `hermate.bots.v2:<scope>` | アカウント別 |
| 成果物の一時ファイル | アプリのキャッシュ `hermate-artifacts` | 共通ディレクトリ。処理後に削除し、次回取得時とアカウント変更時にも掃除 |
| 任意の Push 登録情報・鍵 | SecureStore の `hermate.push.v1` | アカウント・Profile が一致する 1 件だけを使用 |
| テーマ・モデル・通知などの設定 | AsyncStorage の `hermate.prefs.v1` | 端末共通。サインアウト後も維持 |
| アプリロック・重要操作の生体認証 | SecureStore の `hermate.lock.v1`・`hermate.stepUpAuth.v1` | 端末共通。サインアウト後も維持 |

### ローカルデータの分離

`src/storage/account-scope.ts` の `<scope>` は正規化した origin + 発行者 + ユーザー ID。Cookie は組み込みの `basic` プロバイダーと旧レコード（#106 以前は `basic` のみを想定）では従来どおり `gateway`、それ以外のパスワード対応プロバイダーでは一覧の順序によらず `provider:<プロバイダー名>` を発行者とし、ユーザー名（大文字・小文字を区別）と組み合わせる。Bearer は `/api/auth/me` が IdP の issuer を返さないため、`provider:<プロバイダー名>` を発行者の名前空間、`user_id` を subject とする。表示名は識別に使わない。

- 起動時は保存済み認証情報から復元したアカウントのデータだけを残す。認証情報がない場合（サインイン失敗後など）や読み取りエラー時は消去せず、次のサインイン確定を待つ。
- 接続先・ユーザーの切り替えは接続成功時（Bearer は本人確認後に WS 再接続に移った場合も含む）に確定する。認証失効時は Cookie・トークンを空にし、接続先・方式・アカウントと利用者データを残す。
- 明示的なサインアウトではオフラインでも端末の消去処理を始め、Cookie の場合のみ `POST /auth/logout` も試みる。Gateway に Bearer 失効 API はなく、端末から削除してもサーバー側の失効は IdP または Gateway 運用者が管理する。通信失敗時のサーバー側の失効や、ストレージ障害時の完全な消去は保証できない。
- `src/storage/account-data.ts` はアカウントの復元・切り替え確定・明示的なサインアウト時に、残すアカウント以外の検索語・Bot 状態・下書き・読書位置・Push 登録を消去し、成果物キャッシュを掃除する。サインアウト時は下書きの暗号文と鍵も削除する。所有者不明の旧キー `hermate.chat.recentSearches.v1`・`hermate.bots.v1` は引き継がず削除する。
- 下書きの読み取りに失敗した場合、次の起動まで保存済みデータに触れずメモリだけで扱う。ただし、直前の確定済みアカウントから別のアカウントに切り替わるときは暗号文と鍵を削除し、切り替え先の下書きだけを保存する。
- アカウントの世代（`epoch`）を進め、メモリ上の状態をリセットする。切り替え前の非同期処理の結果を破棄し、開始済みの書き込みの後に削除を行う。

`poc/test-local-data-isolation.ts` は同一 Gateway の別ユーザー・別 Gateway の同名ユーザー、旧データの削除、遅延書き込み、オフラインでのサインアウトと Push 停止の範囲を検証する。

### アプリロック

`src/features/lock/` で実装。既定 OFF。有効時は起動時と、バックグラウンドからの復帰時に画面を保護する。
復帰までの猶予は「すぐ / 1 分 / 5 分」。解除には `expo-local-authentication` を使い、端末 PIN なども許可する。
重要操作のたびに生体認証を求める仕組みではない。
端末の画面ロック（PIN など）が外されている場合、解除操作時に認証なしでアプリロックを自動で OFF にする。

両ビルドで Push とは独立した `HermateRecents.protectRecents` が「最近使ったアプリ」の画面を保護する。
Android 13 以降は `setRecentsScreenshotEnabled`、それ以前は手動撮影も制限する `FLAG_SECURE` を使う。
`poc/test-app-lock.ts` は設定保存・復帰判定・PIN 画面遷移・通知の保留などをモックで検証する。

### 重要操作のステップアップ生体認証

設定 → プライバシーの「重要操作の生体認証」はアプリロックとは独立し、既定 OFF（SecureStore の `hermate.stepUpAuth.v1`）。
ON の間はアプリロック解除済みでも、次の操作の直前と、この設定を OFF にするときに端末認証を求める。

- Vault のロック解除、項目の追加・編集・削除、パスワード管理サービスの連携変更。
- API キー・環境変数の保存・削除、AI プロバイダーの API キー確認・保存、接続・認証コード送信・接続解除。
- MCP サーバーの追加・認証・API キー保存・削除、Bot ごとの MCP の有効・無効の切り替え、コネクタの接続・再接続・解除・呼び名や操作権限の変更。
- Computer Use の開始・操作の引き継ぎ。
- 通常 Chat・Bot Chat・受信トレイでのツール承認の「常に許可」。受信トレイでは Gateway が選択肢に `always` を含めたときだけ表示する。

`expo-local-authentication` で生体認証または端末 PIN などを使う。画面ロック未設定時は確認ダイアログ（`Alert`）の「実行」で代替する。これは本人確認にはならない。
認証失敗・キャンセル・設定の読み取りエラー、認証中のアカウント・画面・操作対象の変更やアプリのロック時は実行しない。Android の PIN 認証に成功した場合は再ロックしない。認証中にバックグラウンドに移り、認証に失敗またはキャンセルした場合は、最初に移った時点からアプリロックの猶予を数える。

今回のみの許可や拒否、Gateway の切り替え、`secret` / `sudo` への応答は対象外。受信トレイでは `secret` / `sudo` に回答せず、Vault の秘密値は入力専用。
`poc/test-step-up-auth.ts` は設定の切り替え、認証結果と対象変更、画面ロック未設定時の確認、アプリロックとの併用、連続した Bot の MCP 変更をモックで検証する。

### Push と外部送信

現状の Push はソースビルドで任意に使う実験機能。利用者が Firebase と [リレー](push-relay.md) を用意する。

- 通常版の `app.config.js` は `HERMATE_GOOGLE_SERVICES_FILE` または既定パスの `google-services.json` があれば読み込む。
  設定ファイルがなくても `app.json` の `expo-notifications` と `plugins/withHermatePush.js` は残る。
- `src/hermes/push/` が Gateway とのペアリングとリレーへの端末登録を扱う。
  リレーは FCM トークンを使って配送し、通知本文の暗号文は復号せず転送する。
- Android はアプリ終了中にも受信できるよう、プレビュー鍵を Keystore で保護したコピーをネイティブ側にも持つ。
- 「この端末への通知を止める」はリレーの自端末登録を解除し、端末の資格情報・ネイティブ側の鍵とミュート情報を消す。Gateway のペアリングは残す。
  サインアウト時も自端末のみ停止する。自動停止はリレーの応答を待たず、通信失敗時は登録が残り得る。ユーザー名のない旧登録は解除にのみ使う。
- 「Gateway の通知ペアリングをすべて解除」は確認後、自端末の停止に加えて `DELETE /pair` を送り、対象 Profile の全端末への通知を止める。
- **リレーはインターネットに直接公開しない**。`install_key` の形式検査だけでは登録者を制限できない。
  既定の loopback、またはアクセスを絞った tailnet 内だけで使う。`tailscale funnel` は使わない。

Hermate 本体に、利用統計やクラッシュ情報を開発者へ送るテレメトリは実装していない。
これは Gateway 側の設定、外部連携、Firebase / FCM の通信や Play の診断情報とは別の話である。

### Play ビルドの分離

- `HERMATE_PLAY_RELEASE=1` では `google-services.json` を無視し、Push のネイティブ実装、`expo-notifications` の自動リンクと（prebuild が自動適用する分も含む）Config Plugin を除外する。Firebase / FCM、受信サービス、Push 設定、トークン取得・再登録、リレー通信は使わない。Gateway から直接読む受信トレイは両版で使える。
- [ビルド手順](../README.md#google-play-用の-aab) のとおり切り替え時は clean prebuild が必要。Play 署名は `HERMATE_UPLOAD_STORE_FILE`、`HERMATE_UPLOAD_STORE_PASSWORD`、`HERMATE_UPLOAD_KEY_ALIAS`、`HERMATE_UPLOAD_KEY_PASSWORD` を環境から取得し、不足時は停止する。デバッグ鍵にフォールバックしない。
- 両版とも `allowBackup=false` とし SecureStore のバックアップ除外規則も維持する。重ね合わせ表示、外部ストレージ読み取り、バックグラウンド再生・録音用のサービス権限を使わない。
  写真・ファイルはシステムの選択画面を使う。Android 9 以前のカメラ起動時だけ `expo-image-picker` が書き込み権限を要求するため `WRITE_EXTERNAL_STORAGE` は API 28 までに制限する。
- デモ中を除き、サインイン画面と設定から[プライバシーポリシー（日英）](privacy-policy.html)を開く。公開前に GitHub Pages の `main` / `/docs` を有効にして配信を確認する。

### Google Play 審査用オフラインデモ

サインアウト中または認証失効時のサインイン画面から起動する。上部にデモ中であることを明示し、実アカウントへのサインインとは扱わない。[審査手順と機能制限](play-review-notes.md)を参照。

- **通信**: `HermesClient.startDemo` は進行中の接続確認を中断し、架空の origin `https://demo.hermate.invalid` を持つ接続状態を作る。HTTP と RPC は毎回新しい `src/hermes/demo/` の `DemoBackend` で処理し、未対応の要求も実 Gateway に転送しない。デモ操作では `fetch`・WebSocket を使わず、接続確認や復帰時の再接続も行わない。
- **アカウント**: 先行する認証情報の保存・削除とアカウント清掃の完了を待ち、`src/storage/account-data.ts` の `enterDemoAccount` で `demo: true`・`scope: null` にする。出入りのたびに `epoch` を進めるが、`switchAccount` による消去は行わない。`stopDemo` は返信タイマーを止めてデモを破棄し、直前の scope とクライアントのスナップショットを復元する。
- **端末データ**: SecureStore の認証情報、下書き・読書位置、最近の検索語、Bot のローカル状態、成果物キャッシュを読み書き・削除しない。設定は現在のテーマだけを引き継いだ既定値のコピーをメモリ内で使う。アプリロックとステップアップ認証の設定変更は受け付けない。既存のアプリロックの解除は引き続き可能。
- **任意の Push**: 登録情報ストア、ネイティブ設定・ミュート情報の変更、通知からの遷移、リレー通信をデモから使わない。開始前の再登録がデモ中に完了した場合は `outsideDemo` で終了を待ち、登録解除の要否を判定する。停止処理がなく同じアカウントに戻った場合は登録を維持する。

`poc/test-demo-mode.ts` はデモの操作・終了時の復元と通信・端末ストアの分離を、`poc/test-push-client.ts` は遅れて完了した再登録の解除を検証する。

## 公開までの段階

従来のアプリ開発フェーズとは別の区分。配布物と審査経路を先に分け、認証で確定した利用者を端末保護の単位にする。

| 段階 | 範囲 |
| --- | --- |
| Phase 0（#98） | 公開設計、追跡ファイルの匿名化、ライセンス、報告窓口の案内、秘密情報の除外 |
| Phase 1（実装済み） | Play ビルドから Push を除外、オフラインデモを追加 |
| Phase 2（#106 で実装済み） | 認証層の分離、Native OAuth / PKCE、`session-token` |
| Phase 3（#102 で実装済み） | ステップアップ生体認証、ローカルデータの分離と消去 |
| 将来 | Push 再導入時の配送・登録制限・プライバシーの再設計、iOS / デスクトップ対応 |

Git 履歴は書き換えないため、過去のコミットには匿名化前の環境情報が残る。
脆弱性の報告は [SECURITY.md](../SECURITY.md) を参照。
