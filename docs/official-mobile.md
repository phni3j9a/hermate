# 公式 Hermes Mobile と公式プラグインの調査（2026-12-04）

hermate の方針決定（[open-questions.md](open-questions.md) の決定事項）に使った調査の記録。

確度の表記:

- **確認済み**: 一次情報（公式リポジトリ、issue、公式ページ）で確認した。
- **未確認**: 推測を含む、または未調査。

## 1. 公式 Hermes Mobile アプリ

| 項目 | 内容 | 確度 |
|---|---|---|
| 公開状況 | 2026-10-31 に NousCon で beta 公開。iOS は TestFlight、Android は Firebase App Distribution で配布。満員のためウェイトリスト制。2026-11-13 に build 44 | 確認済み（https://hermes-agent.nousresearch.com/mobile 、issue #147269 / #147556、Nous の告知） |
| パッケージ名 | `ai.nousresearch.hermes.mobile`（Android） | 確認済み |
| 実装 | Android 版の WS クライアントは `ktor-client`（Kotlin） | 確認済み（issue #147361 のリクエストログ） |
| ソース | **非公開**。NousResearch の公開リポジトリ 117 件に含まれない | 確認済み（`gh repo list NousResearch`。第三者コードにも "no public source" という記述あり） |
| 接続方式 | Gateway の Webapp に対して、パスワード（basic）またはブラウザでのサインインでログイン → `/api/auth/ws-ticket` → `/api/ws`。SSH / Mosh トンネルにも対応 | 確認済み（#147361）。第三者記事による補足あり |
| 機能 | ストリーミング Chat、承認、Bot とルーティン、音声、システム情報、Push | 告知・第三者記事 |
| 既知の不具合 | `deliver: bot-chat` の配信がユーザー発言として表示される（#147573）。`gui` 由来のセッションで idle reset が効かない（#147660）。長い応答が欠ける表示崩れ（#148446）など | 確認済み（issue） |
| 正式リリース | 年内という報道があるが、公式ロードマップでは確認できない | 未確認 |

hermate にとっての意味:

- 公式アプリと同じ接続経路（経路 C）を使えば、Gateway 側の変更は要らない。
- 公式アプリのコードは再利用できない。再利用できるのは Hermes 本体の `apps/shared` と公式プラグイン。

## 2. 公式プラグイン `hermes-mobile-app-connector`

- 場所: `NousResearch/hermes-official-plugins` の `hermes-mobile-app-connector`。調査時のコミットは `3324bf63`。
- ライセンスは **MIT**。旧 `hermes-mobile-push` と `hermes-mobile-device-access` を統合したもの。
- 公式カタログからインストールできる: `hermes plugins install hermes-mobile-app-connector`。
- 動作条件は `requires_hermes >=0.23.6` で、**稼働中の v0.23.6 で使える**。
- ペアリングもリレーも設定されていない間は、送信処理を行わない。
- ペアリング設定は送信のたびに読み直すため、変更しても Gateway の再起動は要らない。

### 2.1 Push の仕組み（確認済み、README と `push/*.py`）

**通知のきっかけ**: 12 個のライフサイクル hook。

| 種類 | タイミング |
|---|---|
| `reply` | ターン完了 |
| `approval` / `clarify` / `sudo` / `secret` / `input` | 承認・質問などでユーザーを待っているとき |
| `delivery` | cron または webhook の配信 |
| `system` | Gateway の再起動 |

- 送信専用の `push` プラットフォームが追加され、cron で `deliver: push` を指定できるようになる。
- Telegram など自前で通知するメッセージング経由のターン、Kanban、出力なしで終わった cron は通知しない。

**リレーへの送信**: すべて `Authorization: Bearer <install_key>` 付きの JSON。HTTPS が必須で、HTTP は localhost のみ許可される。

| API | 内容 |
|---|---|
| `POST {relay}/notify` | 本文は汎用の文面（例: "New activity…"）。中身は `sealed` に暗号化して入れる。`hermes.session_id` などの一部の識別子は平文で付く |
| `POST {relay}/activity` | 実行中のターンの状況（Live Activity 用）。識別子は install key を鍵にした HMAC |
| `POST {relay}/devices/{id}/wake` | Device Access 用に端末を起こす |

**プレビューの暗号化**:

- AES-256-GCM。`sealed.data` は `nonce(12) + ciphertext + tag(16)`。
- AAD は `hermes-preview-v1:` + `sha256(install_key)`。
- 復号後の JSON には `title, subtitle, body, thread_id, hermes{profile, session_id, request_id, kind, …}` が入り、通知を開いたときの遷移先に使える。
- 鍵が無い場合は汎用通知に切り替わり、本文を平文で送ることはない。

**ペアリング**:

1. アプリが、認証済みのダッシュボード接続で `POST /api/plugins/hermes-mobile-app-connector/pair?profile=…` に `relay_url` を送る。
2. Gateway は `install_key, install_id, preview_key` を返し、`<profile>/plugin-data/hermes-mobile-push/pairing.json`（パーミッション 0600）に保存する。
3. 運用者が `config.yaml` の `platforms.push` や環境変数（`HERMES_MOBILE_PUSH_RELAY_URL` など）で設定した値は、ペアリングより優先される。

**リレー**: 確認できなかったこと（未確認）。

- 公式リレーの URL、運営者、ソース。
- 端末の FCM / APNs トークンをリレーへ登録する方法。
- プラグインから Gateway へ送るデータにはデバイストークンが含まれない。つまり **トークン登録はアプリとリレーの間の独自仕様**とみられる。

### 2.2 Device Access（確認済み）

- `mobile_device` ツールセット（16 ツール）: カレンダー、連絡先、位置情報、ヘルスケア、アラーム。Android ではリマインダーは使えない。
- 仕組み: Profile ごとの SQLite キューに要求が積まれ、アプリが取り出して OS の API で実行し、結果を返す。
- アプリが使う API: `/api/plugins/hermes-mobile-app-connector/{setup, pair, sessions/silent, devices/{id}, devices/{id}/pending, devices/{id}/results/{request_id}, requests/{request_id}}`。スキーマは `openapi.yaml` にある。

## 3. hermate の Push 方針（決定 D-4 の具体案）

公式プラグインは**改造せずにそのまま使い**、hermate 側で用意するのは小さなリレーだけにする。

1. **Gateway**: `hermes-mobile-app-connector` を入れる。
   - 本番 Gateway への導入になるため、事前にテスト Profile で確認する。
   - 既存の hook がすべてのターンで動く影響も確認する。
2. **アプリ**: `/pair` に自前リレーの URL を登録する。受け取った `preview_key` は端末の安全な保存領域に保管し、通知の復号と遷移に使う。
3. **リレー（hermate 独自部分）**: 端末トークンの登録 API と、`/notify` → FCM の転送だけを持つ。暗号化された中身は開けずにそのまま流す。
   - 置き場所: セルフホスト（同じサーバー上）を想定。
   - FCM の認証情報: リレーだけが持つ。
   - `/activity` と `/devices/{id}/wake` は、必要になるまで実装しない。プラグイン側に 404 / 405 を受けたときの後退処理がある。
4. **未確認・リスク**:
   - 公式リレーの応答仕様に合わせる必要がある。プラグインの `tests/test_push_delivery.py` を参照する。
   - FCM のプロジェクトと認証情報の運用は、費用・セキュリティの判断としてユーザーに相談する。
   - バックグラウンドでの復号と通知表示を実機で確認する必要がある。

## 4. 第三者クライアント（参考、品質は未確認）

- `Hy4ri/hermes-mobile`: Kotlin + Jetpack Compose、Apache-2.0、約 530 スター。
- `muhammad-shameel-ks/hermes-mobile`: Expo / React Native、MIT、小規模。
- `sremes/hermes-mobile`: Desktop の画面部分を PWA にしたもの、MIT。
- `hermes-agent` PR #52673: Desktop に「native mobile shell」を追加する提案。未マージで、採否は未決定。
