# Hermate 公開設計: セキュリティと認証

## Google Play v1 の方針

Hermate は **セルフホスト型の Android クライアント**。各利用者が自分の Hermes Gateway に接続する。
開発者は Gateway・認証基盤・中継サーバーを運用しない。会話・Bot・権限の正は接続先の Hermes にある。

- **Push は v1 で見送る**。Play ビルドには Firebase / FCM と Push リレーへの依存を入れない。
- 認証は `basic`、Native OAuth / PKCE、詳細設定の `session-token` を使い分ける。
- アプリロックと重要操作の生体認証は別の設定とし、どちらも既定 OFF。
- 審査では実サーバーの資格情報を配らず、内蔵のオフラインデモを使う。

配布用ビルドは分離済み。認証の拡張・審査用デモなどは後続の計画。
従来の [アーキテクチャ案](architecture.md)・[Push の検証記録](open-questions.md) と公開範囲が異なる。

## 信頼境界

| 境界 | 信頼するもの | 守るもの・責任 |
| --- | --- | --- |
| Hermate | 利用者が選んだ接続先と明示した操作 | 資格情報を別の接続先に渡さない。外部リンクや通知だけで操作を承認しない |
| 接続経路 | TLS による接続先の検証。必要なら Tailscale で到達範囲を限定 | Cookie・チケット・本文の盗聴と改ざんを防ぐ。tailnet 参加だけで本人とみなさない |
| Hermes Gateway | 利用者が管理する Gateway とそこで有効にした連携先 | 本文や実行要求を受け取る。公開範囲・TLS・認証・権限判定・更新は運用者の責任 |
| 端末ストレージ | OS のアプリ分離と Android Keystore | 鍵とセッションを保護し、別ユーザーの下書きや履歴を表示しない。端末自体にもロックが必要 |
| 任意のリレー / FCM | 自前リレーと Google の配送経路（Play v1 対象外） | 配送先トークンやイベント情報が経路に渡る。暗号化した通知本文の復号鍵は端末と Gateway に限定 |

アプリロックは端末を手にした第三者による閲覧を抑えるもの。Gateway の認可や端末の暗号化を代替しない。
利用者が選んだ Gateway 自体が不正な場合、そこへ送ったパスワードや本文は保護できない。

## 現状（実装済み）

### 接続と `basic`

同時に使う Gateway は 1 台。設定からのサーバー切り替えはサインアウトを経由する。
`src/features/auth/` が入力と接続確認、`src/features/connection.ts` が接続先・ユーザーの表示を担当する。
通信は `src/hermes/transport/` の `HermesClient` と `GatewaySession` に集めている。

1. スキーム省略時は HTTPS。接続先には origin（スキーム・ホスト・ポート）だけを受け付ける。
   両ビルドで `withLoopbackHttp` の基本設定は平文を拒否し、`127.0.0.1` と `localhost` のみ例外とする。
   端末内で完結する loopback を Termux などの端末内 Gateway、`adb reverse` の転送口、将来の RFC 8252 PKCE リダイレクトに使えるようにする。LAN などには広げない。
2. `GET /api/auth/providers` で最初の `supports_password` 対応プロバイダを選ぶ。
   `basic` という名前の固定指定や HTTP Basic 認証ではない。
3. `POST /auth/password-login` にプロバイダ名・ユーザー名・パスワードを送る。
   パスワードは画面で扱い、アプリの永続ストアには保存しない。
4. `Set-Cookie` をセッション専用の `CookieJar` に取り込む。
   `credentials: 'omit'` で OS の Cookie 管理に依存せず、HTTP 要求に自前で Cookie を付ける。
5. WebSocket 接続には Cookie で短命のチケットを取得する。接続し直すときも取り直す。
   通常は `/api/auth/ws-ticket`、Profile 指定時は `/api/webapp/socket-ticket` を使う。

`dev-attach` はデバッグ専用の別経路。loopback の WS チケットを一時ファイルから読み、ファイルを削除する。
Play 向けのログイン方法や審査用デモではない。通信の検証記録は [Hermes API](hermes-api.md) を参照。

### 端末の保存先と分離状況

| データ | 保存先 | 現在の単位 |
| --- | --- | --- |
| origin・ユーザー名・Cookie | `expo-secure-store` の `hermate.auth.v1` | 1 接続分。Cookie の更新も保存 |
| 下書き・読書位置 | AsyncStorage の `hermate.drafts.v1` を AES-GCM で暗号化。鍵は SecureStore | origin + ユーザー名 + 会話で区別。暗号文と鍵は全件で共通 |
| 最近の検索語 | AsyncStorage の `hermate.chat.recentSearches.v1` | 端末内で共通 |
| モデル・通知などの設定 | AsyncStorage の `hermate.prefs.v1` | 端末内で共通 |
| Bot フォルダ・既読・ミュート・Bot 検索の履歴など | AsyncStorage の `hermate.bots.v1` | 端末内で共通 |
| 成果物の一時ファイル | アプリのキャッシュ `hermate-artifacts` | 共通ディレクトリ。処理後の削除と次回取得時の掃除 |
| アプリロック設定 | SecureStore の `hermate.lock.v1` | 端末単位。サインアウト後も維持 |
| 任意の Push 登録情報・鍵 | SecureStore の `hermate.push.v1` | origin・Profile を含む 1 件。ユーザー別ではない |

`src/storage/`、`src/hermes/client-context.tsx` と `transport/client.ts` の扱い:

- 起動時は保存した Cookie から復元する。認証失効時は Cookie を空にし、再入力用に origin とユーザー名を残す。
- 明示的なサインアウトでは `/auth/logout` を試み、下書き全件と鍵、保存済み認証情報の削除を試みる。
  通信に失敗するとサーバー側の失効は保証できない。端末側の削除失敗もエラーにしないため、ストレージ障害時は残り得る。
- Chat / Bot の検索語・設定・Bot のローカル状態・成果物キャッシュ・Push 登録はこの消去処理の対象外。
  **サインアウトだけで端末上の利用者データがすべて消えるわけではない**。

### アプリロック

`src/features/lock/` で実装。既定 OFF。有効時は起動時と、バックグラウンドからの復帰時に画面を保護する。
復帰までの猶予は「すぐ / 1 分 / 5 分」。解除には `expo-local-authentication` を使い、端末 PIN なども許可する。
重要操作のたびに生体認証を求める仕組みではない。
端末の画面ロック（PIN など）が外されている場合、解除操作時に認証なしでアプリロックを自動で OFF にする。

両ビルドで Push とは独立した `HermateRecents.protectRecents` が「最近使ったアプリ」の画面を保護する。
Android 13 以降は `setRecentsScreenshotEnabled`、それ以前は手動撮影も制限する `FLAG_SECURE` を使う。
`poc/test-app-lock.ts` は設定保存・復帰判定・PIN 画面遷移・通知の保留などをモックで検証する。

### Push と外部送信

現状の Push はソースビルドで任意に使う実験機能。利用者が Firebase と [リレー](push-relay.md) を用意する。

- 通常版の `app.config.js` は `HERMATE_GOOGLE_SERVICES_FILE` または既定パスの `google-services.json` があれば読み込む。
  設定ファイルがなくても `app.json` の `expo-notifications` と `plugins/withHermatePush.js` は残る。
- `src/hermes/push/` が Gateway とのペアリングとリレーへの端末登録を扱う。
  リレーは FCM トークンを使って配送し、通知本文の暗号文は復号せず転送する。
- Android はアプリ終了中にも受信できるよう、プレビュー鍵を Keystore で保護したコピーをネイティブ側にも持つ。
  登録を解除するにはサインアウト前に「この端末への通知を止める」を使う。
- **リレーはインターネットに直接公開しない**。`install_key` の形式検査だけでは登録者を制限できない。
  既定の loopback、またはアクセスを絞った tailnet 内だけで使う。`tailscale funnel` は使わない。

Hermate 本体に、利用統計やクラッシュ情報を開発者へ送るテレメトリは実装していない。
これは Gateway 側の設定、外部連携、Firebase / FCM の通信や Play の診断情報とは別の話である。

### Play ビルドの分離

- `HERMATE_PLAY_RELEASE=1` では `google-services.json` を無視し、Push のネイティブ実装、`expo-notifications` の自動リンクと（prebuild が自動適用する分も含む）Config Plugin を除外する。Firebase / FCM、受信サービス、Push 設定、トークン取得・再登録、リレー通信は使わない。Gateway から直接読む受信トレイは両版で使える。
- [ビルド手順](../README.md#google-play-用の-aab) のとおり切り替え時は clean prebuild が必要。Play 署名は `HERMATE_UPLOAD_STORE_FILE`、`HERMATE_UPLOAD_STORE_PASSWORD`、`HERMATE_UPLOAD_KEY_ALIAS`、`HERMATE_UPLOAD_KEY_PASSWORD` を環境から取得し、不足時は停止する。デバッグ鍵にフォールバックしない。
- 両版とも `allowBackup=false` とし SecureStore のバックアップ除外規則も維持する。重ね合わせ表示、外部ストレージ読み取り、バックグラウンド再生・録音用のサービス権限を使わない。
  写真・ファイルはシステムの選択画面を使う。Android 9 以前のカメラ起動時だけ `expo-image-picker` が書き込み権限を要求するため `WRITE_EXTERNAL_STORAGE` は API 28 までに制限する。
- サインイン画面と設定から[プライバシーポリシー（日英）](privacy-policy.html)を開く。公開前に GitHub Pages の `main` / `/docs` を有効にして配信を確認する。

## 計画（後続 Issue）

### Google Play 審査用オフラインデモ

- サインイン前に選べる内蔵デモとし、架空の会話・Bot・承認待ちなどの固定データを使う。
- デモ中であることを画面に明示する。ネットワーク不要で、実 Gateway への接続確認・自動復帰も行わない。
- 操作結果はデモ内で完結させる。実アカウントの資格情報・下書き・キャッシュを読み書きしない。

### 認証層の拡張

画面・OS 固有の保存処理と認証手順を分け、将来の iOS / PC デスクトップでも同じ契約を使う。

| 役割 | 責務 |
| --- | --- |
| 認証プロバイダ | Gateway の対応方式を判定し、ログイン開始から資格情報の取得までを担当 |
| 資格情報ストア | 接続先とユーザーごとの保存・復元・削除。Android は SecureStore、他 OS は専用実装に差し替える |
| セッション | HTTP 認証情報の付与、WS チケット取得、更新・失効・サインアウトを扱う |

- `basic`: 既存のパスワードログインと Cookie セッションをこの境界に合わせる。
- Native OAuth / PKCE: `nous`、`self-hosted` OIDC、プラグイン系を共通の認可コードフローで扱う。
  システムブラウザを使い、`state` と戻り先を照合し、PKCE（S256）でコードを交換する。
  固定のクライアント秘密鍵をアプリに埋め込まない。対応する Gateway の契約は実装前に確認する。
- `session-token`: 運用者向けに詳細設定からのみ指定する。トークンを URL・ログ・通常設定には入れない。

既存のコネクタや AI プロバイダーへのブラウザ認可は、Gateway 自体へのログインとは別である。

### 重要操作のステップアップ生体認証

既定 OFF。アプリロック解除済みでも、対象操作を確定する直前に改めて生体認証を求める。
失敗・キャンセル時は実行しない。認証中に接続先や対象の要求が変わった場合も中止する。

対象候補:

- 危険なコマンドなどの実行承認（チャット・受信トレイ）。
- Vault のロック解除・項目の追加や削除、API キーの登録・変更。
- コネクタの接続変更、MCP サーバーの追加・削除、Gateway の切り替え。

`secret` / `sudo` への応答、保存済み秘密値の表示、接続先の削除は、対応を追加する際に対象に含める。
現状の受信トレイでは `secret` / `sudo` に回答せず、Vault の秘密値は入力専用。

### ローカルデータの分離

- 正規化した origin + ユーザーを共通キーとし、下書きに加えて検索語・Bot 状態・キャッシュ・接続先固有の設定を分ける。
  外部認証では表示名だけでなく発行者とユーザー ID を区別する。
- サインアウト・接続先削除で対象の資格情報、データ、鍵、メモリ上の状態を消去する。
  切り替え前に始めた非同期処理が古いデータを書き戻さないようにする。
- 所有者を特定できない旧データは次の利用者に引き継がない。端末共通のロック設定は維持する。
- 同じサーバーの別ユーザー、別サーバーの同名ユーザー、オフラインでのサインアウトを検証する。

## 公開までの段階

従来のアプリ開発フェーズとは別の区分。配布物と審査経路を先に分け、認証で確定した利用者を端末保護の単位にする。

| 段階 | 範囲 |
| --- | --- |
| Phase 0（#98） | 公開設計、追跡ファイルの匿名化、ライセンス、報告窓口の案内、秘密情報の除外 |
| Phase 1 | Play ビルドから Push を除外、オフラインデモを追加 |
| Phase 2 | 認証層の分離、Native OAuth / PKCE、`session-token` |
| Phase 3 | ステップアップ生体認証、ローカルデータの分離と消去 |
| 将来 | Push 再導入時の配送・登録制限・プライバシーの再設計、iOS / デスクトップ対応 |

Git 履歴は書き換えないため、過去のコミットには匿名化前の環境情報が残る。
脆弱性の報告は [SECURITY.md](../SECURITY.md) を参照。
