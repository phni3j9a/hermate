# hermate

Hermes Agent をスマートフォンから使うためのパーソナル AI アプリ（React Native / Expo）。

**Phase 0〜Phase 2 と Wave 1〜5（S-1〜S-7・A-1〜A-8）を実装。本番プロファイル（`default` および全 Bot）を解禁済み**（`TEST_PROFILE_ONLY = false`）。

- ボトムバーは右端のハブを含めて 2〜5 タブ。既定はチャット / ボット / ハブで、起動時は左端を開く。ハブにはチャット・ボット・コネクタ・レート制限・設定の 5 枚のカードがあり、長押しでタブのピン留め・解除・満枠時の置き換えができる。カードとタブはそれぞれ長押し →「並べ替え」で独立にドラッグでき、カードの編集画面から両方を初期設定に戻せる。
- ハブ下部の「検索」から、チャットの履歴、ボットとグループ、コネクタ、機能・設定をまとめて探せる。マイクで検索語を話し、上部の「チャット」「ボット」「コネクタ」で絞り込める。本文の抜粋は改行や Markdown 記号を除き、全角・半角を区別せず一致箇所を中心に強調する。× で検索語を消し、← でカード一覧に戻る。
- 通常 Chat（履歴の追加読み込み・検索は最大 100 件・会話内検索・アーカイブ・会話の分岐と入力修正）、Bot 一覧（クイック送信）・詳細/編集・アバター・スキル/ツール/MCP、正規 Bot Chat（応答中だけの 1 行進捗・二重送信防止・再接続時の状態復元）。
- 通常 Chat と Bot Chat でストリーミング・Markdown・承認/質問・モデル選択・画像/ファイル添付・音声入力・コンテキスト内訳と圧縮・スラッシュコマンドとスキル・実行中の補足と送信予約・成果物の閲覧/保存/共有。ツール詳細・推論表示は通常 Chat のみ。グループチャットは添付の送信と再取得・会話内検索に対応。下書きと読書位置は会話ごとに復元する。
- ルーティン（一覧・作成・編集・詳細設定・今すぐ実行・今回の実行を中止・実行履歴）、受信トレイ（既読共有・承認待ち）、任意の Android Push（ソースビルドのみ・`app.hermate`・自前 FCM HTTP v1 リレー・アプリ終了中の E2E 復号・Bot 別ミュート・通知から該当する承認/質問へ移動）。
- サインイン（パスワード・外部ログイン・セッショントークン）、アプリロック・重要操作の生体認証、コネクタ・MCP サーバーの追加、資格情報保管庫（Vault）・パスワード管理・AI プロバイダー・API キー、Computer Use 画面ビューア、設定・オフライン画面。Bot ライブラリ（`D-Library`）と音声会話（`D-ChatVoice`）は対象外。

## 公開方針

Hermate は各利用者が自分の Hermes Gateway に接続するセルフホスト型クライアントです。開発者はサーバーを運用しません。
[Google Play 用ビルド](#google-play-用の-aab) は Firebase / FCM と Push リレーを使いません。通常のソースビルドでは任意で Push を利用できます。

初回の Welcome 画面では「PC で Hermes をセットアップする」「まずはデモで試す（オフライン）」「すでにサーバーがある・サインイン」を選べます。セットアップガイドでは、新規導入か既存環境かを選び、PC の AI エージェント向けの手順をコピー・共有できます。サインイン画面のサーバー欄からもガイドを開けます。

デモはサインイン画面下部の「接続せずにデモを試す」からも利用でき、サーバーやアカウントなしで架空の会話や Bot を試せます。デモ中は画面上部に「デモ中・架空データ」と表示されます。右上の「終了」または設定の「デモを終了」で変更を破棄します。[審査手順とデモの制限](docs/play-review-notes.md)を参照してください。

脆弱性の報告は [SECURITY.md](SECURITY.md) を参照してください。ライセンスは [MIT](LICENSE) です。

## Gateway へのサインイン

信頼できる自分の Gateway の URL を入力すると、利用できる方法が表示されます。入力するのは `https://my-pc.tailnet.ts.net` のようなオリジンのみです（パス・クエリ・フラグメント・ユーザー情報は不要）。スキームを省略すると HTTPS になります。平文 HTTP は `localhost` と `127.0.0.1` のみ利用できます。LAN や Tailscale の IP への HTTP 接続はできないため、Tailscale Serve などで HTTPS を設定してください。

- **パスワード**（`cookie`）: 対応プロバイダーが複数ある場合は選択します。パスワードは保存しません。
- **外部ログイン**（`native-bearer`）: `native_pkce` 対応の Gateway と Android の受信モジュールが必要です。プロバイダーを選び、システムブラウザ（Custom Tabs）で認証します。実機での往復は未検証です。認証後はブラウザからアプリへ自動で戻ります（戻らない場合はブラウザを閉じてアプリへ戻ってください）。前回のログイン画面が開いたままだと新しいログインを始められないため、閉じてからやり直してください。ブラウザの表示中に Android がアプリを停止・終了した場合はやり直してください。iOS は受信処理が未実装です。
- **セッショントークン**（`session-token`）: 運用者向けです。「詳細設定」に入力し、`Authorization: Bearer` で接続します。対話型の認証方法がない場合は最初から入力欄が開きます。

サインアウト時は端末の認証情報を削除し、Cookie の場合のみ Gateway にもログアウトを要求します。Bearer の失効は認証元または Gateway の管理者が行います。[認証と保存の詳細](docs/public-release-security.md)を参照してください。

## ドキュメント

- [docs/public-release-security.md](docs/public-release-security.md): 公開方針・信頼境界・認証と端末保護の現状と計画
- [docs/requirements.md](docs/requirements.md): プロダクト要件
- [docs/open-questions.md](docs/open-questions.md): 決定事項（D-1〜D-5）と未確定事項
- [docs/hermes-api.md](docs/hermes-api.md): Hermes の API・認証・イベントの調査と実機検証の結果（対象: v0.23.6）
- [docs/official-mobile.md](docs/official-mobile.md): 公式 Hermes Mobile と公式プラグイン `hermes-mobile-app-connector` の調査
- [design/mock/](design/mock/README.md): 画面モック（55 画面 × Light / Dark）のソース

## アプリ（Android ビルドとテスト）

```sh
npm ci
export ANDROID_HOME=~/Android/Sdk
npx expo run:android            # Android 実機に開発ビルドを入れる（app.hermate。Firebase の設定は下の「Push」）
# スタンドアロン Release APK（Metro / USB 不要）:
# npx expo prebuild --platform android --clean
# JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 ./android/gradlew -p android assembleRelease -Dorg.gradle.java.installations.auto-detect=false
npm run typecheck
npx tsc -p relay/tsconfig.json
bun poc/test-chat-guard.ts      # 偽の Gateway で、PoC スクリプトのテスト Profile ガードを確認
bun poc/test-native-auth.ts    # 認証方式の取得・PKCE・Bearer の更新と失効・保存・WS チケット
bun poc/test-loopback-auth-plugin.ts  # Android の loopback 受信モジュールの登録
bun poc/test-native-auth-platform.ts # Android の外部ログイン: ブラウザの多重起動ガードと受信エラーの分類
bun poc/test-cookie-jar.ts      # CookieJar（Set-Cookie 分割・ローテーション・削除）と GatewaySession の単体テスト
bun poc/test-loopback-config.ts # Android の平文 HTTP 許可先と Manifest 属性を一時ディレクトリで検証
bun poc/test-release-config.ts  # Play / 通常版の分離、署名、権限、最近使ったアプリの保護、Push 無効時の初期化
bun poc/test-hub-layout.ts      # タブのピン留め・ハブの並べ替え・設定の保存と初期化・タブバーの寸法（広い画面の最大幅を含む）
bun poc/test-hub-search.ts      # 横断検索の絞り込み・強調表示・抜粋の整形・状態表示の集約・並列制御・コネクタの読み込み条件
bun poc/test-onboarding.ts      # 初回表示、デモとの設定分離、セットアップ案内、URL 判定
bun poc/test-demo-mode.ts       # オフラインデモの送受信・検索・承認・初期化、通信と端末ストアからの分離
bun poc/test-offline-screens.ts # Bot 一覧と履歴検索の未接続・取得失敗・0 件の表示と再試行
bun poc/test-client-lifecycle.ts  # 偽の Gateway で HermesClient を検証（本番モード＋testProfileOnly ガード・Cookie 保存・再接続ごとの新チケット・401・サインアウト）
bun poc/test-app-lock.ts  # アプリロックの設定保存・復帰時の猶予・通知タップの保留
bun poc/test-local-data-isolation.ts  # アカウント別の保存・旧データの削除・遅延書き込み・オフラインサインアウト・Push 停止の範囲
bun poc/test-step-up-auth.ts  # 重要操作の端末認証・対象変更時の中止・画面ロック未設定時の確認・Bot の MCP 切り替え
bun poc/test-reconnect-events.ts # フォアグラウンド復帰、グループと実行履歴の再読込・購読解除（疑似イベント）
bun poc/test-theme-contrast.ts  # One Half トークンが build.py と一致し、文字の組み合わせが 4.5:1 以上か
bun poc/test-brand-motion.ts    # ブランドマーク: legible() が build.py と一致し、Light / Dark の fill / fill2 タイル上で 3:1 以上か、別名解決、Bot 顔の既定プール
bun poc/test-routines-inbox.ts  # ルーティンの命名・スケジュール・実行履歴と、受信トレイの既読・承認
bun poc/test-routines-management.ts  # ルーティンの編集・今すぐ実行/中止・詳細設定・配信先と HTTP 書き込みガード
bun poc/test-bots-logic.ts      # BotMeta の CAS 再試行、一覧のセクション分け・絞り込み・未読、正規 Bot Chat の開き方、ルーティン配信の判定（N-3）
bun poc/test-bot-chat-parity.ts  # Bot Chat の送信照合・同一 ID での再試行・履歴復元・コンテキスト・圧縮
bun poc/test-bot-live-status.ts  # Bot Chat の進捗文（ツール分類・ファイル名/ホスト名の安全化・連携アプリ・進捗率・サブエージェント）・表示時間・途中コメントの重複防止・完了時と履歴の表示
bun poc/test-bot-avatar-motion.ts  # 実行中アバターの動き（振幅・ループの継ぎ目・まばたき・顔ごとの目の中心）
bun poc/test-bot-slash.ts  # Bot Chat のコマンド補完・正規セッションへの振り分け・スキル実行と履歴の照合
bun poc/test-chat-logic.ts      # 通常 Chat の Markdown 解析・履歴グループ分け・スレッド状態・承認/質問・再接続・submission 冪等性
bun poc/test-busy-queue.ts  # 実行中の補足・予約の編集/昇格/取消・拒否と再接続時の照合
bun poc/test-chat-branch.ts  # 会話の分岐・入力修正の境界と応答不明時の request_id の再利用
bun poc/test-history-search.ts  # 履歴のページング・ピン留め・検索上限・会話内検索と前後の取得
bun poc/test-drafts-scroll.ts  # 下書きの暗号化・期限/件数・サインアウト時の消去・読書位置の復元条件
bun poc/test-slash-commands.ts  # スラッシュコマンド: 解析・振り分け（アプリ側 / サーバー）・応答（exec / alias / send / skill / prefill）・補完・RPC の形と書き込みガード・コマンド行の保持
bun poc/test-rate-limits.ts     # プロバイダーの残量・均等ペース・複数アカウント・配色と再取得
bun poc/test-context-window.ts  # コンテキスト表示: 使用量の正規化（payload.usage / 旧 context_tokens・context_length）・ThreadState への反映（snapshot / session.info / session.usage / message.complete / 切り替え）・段階と表記・内訳の解析・再開時の復元
bun poc/test-projects.ts        # プロジェクト: パス→プロジェクト解決（project_for_path）・履歴のバッジと絞り込み・フォルダピッカーのパス入力連動・projects.* / fs API と session.create の cwd
bun poc/test-model-list.ts      # モデルの並び（新しい順・プロバイダー順）、吹き出しの ★ / 既定の 4 件（選んでも並びが変わらない）、ピッカーの「ほかの N 件」への振り分け
bun poc/test-effort.ts  # モデルごとの思考レベルと対応範囲への丸め
bun poc/test-model-config.ts  # 既定モデル・Bot モデル・思考の設定経路（RPC / HTTP）と拒否時の扱い
bun poc/test-bot-model-selection.ts # Bot 詳細・編集・モデル選択の表示、同名モデルの切り替え、保存後の再取得失敗と再表示
bun poc/test-push-relay.ts      # 自前 Push リレー（/devices/*・/notify・トークン検証・FCM HTTP v1 送信・event_id の重複排除）
bun poc/test-push-client.ts     # Push: privacy.py と同じ暗号ベクトル・改ざん検出、push-open リンク、/pair 書き込みガード、/pair とリレー API、D-Push の流れ
bun poc/test-push-bot-inbox.ts  # Bot 別ミュートの端末同期と通知に対応する承認/質問の特定・回答
bun poc/test-attachments-dictation.ts  # 添付（image.attach_bytes / /api/chat/file-upload / file.attach）と音声入力（/api/audio/transcribe）
bun poc/test-artifacts-download.ts  # MEDIA: 参照の解析・取得上限と MIME 判定・グループ添付の SHA-256 検証
bun poc/test-connectors-mcp.ts  # Connectors / MCP: RPC の形と書き込みガード、ブラウザ認可のポーリング（完了・取り消し・時間切れ）、API キーの伏せ字、絞り込み・表示
bun poc/test-connector-oauth.ts  # ブラウザ認可中の WS 切断と 4004 UNKNOWN_OPERATION の扱い
bun poc/test-vault-providers.ts # 保管庫（vault.*）・AI プロバイダー（model.options / OAuth）・API キー（/api/env）と秘密値マスキング
bun poc/test-groups-computer.ts  # グループ / Computer Use: groups.* と display.* の RPC の形・書き込みガード、タイムライン・対応待ちの解釈、中継 URL と切断コードの分類、RFB クライアント
npx expo export --platform android --output-dir /tmp/hermate-export-check && rm -rf /tmp/hermate-export-check  # JS バンドルの確認
bash scripts/dev-attach.sh      # 開発用: `adb reverse`（9120 と、リレー用の 9125）+ `hermate-test` 限定のチケットで接続（チケットはログに出さない）
```

- USB 経由で通常のサインインを試すには、PC で `adb reverse tcp:9120 tcp:9120` を実行し、アプリのサーバー欄に `http://127.0.0.1:9120` または `http://localhost:9120` を入力する。Android の Debug・Release ともに、Gateway への平文 HTTP はこの 2 ホストだけに許可する。LAN 内の IP アドレスを含むほかの接続先には HTTPS が必要。スキームを省略すると HTTPS になる。`dev-attach` は引き続き開発ビルド専用。
- `assets/` はモックの `inv` タイル＋`face-fill` から作ったアプリアイコン（adaptive・Android 13 のテーマアイコン用 monochrome）、通知の small icon（白一色）、スプラッシュ（Light `#FAFAFA` / Dark `#282C34`、テーマの bg と同じ）と Geist フォント。ダーク時は `expo-system-ui` で下地を、`Appearance.setColorScheme` でシステムのダイアログ・キーボードをアプリのテーマに合わせる。
- `src/hermes/vendor/` は Hermes 公式の `apps/shared` から無改造でコピーしたもの（MIT、`VERSION` に記録したコミット）。更新するときは `scripts/sync-hermes-shared.sh` を使う。手では編集しない。
- `src/hermes/transport/client.ts` の `TEST_PROFILE_ONLY` は現在 `false`（本番プロファイル `default` および全 Bot を解禁済み）。テスト専用ガードへ戻したい場合は `true` にすると、`hermate-test` 以外への書き込みがブロックされる。PoC の `poc/chat.ts` / `poc/lib.ts` は常に `hermate-test` 限定のまま。
  - テスト専用ガード中の HTTP 書き込みは `isTestHttpWrite` で `?profile=hermate-test` の次の経路だけを通す。`/api/plugins/hermes-mobile-app-connector/pair` の `POST` / `DELETE`、`/api/chat/file-upload` と `/api/audio/transcribe` の `POST`、`PUT /api/config`（本文に `profile` が無い場合）、`PUT /api/cron/jobs/{id}`（本文は `{"updates":{…}}` のみ）とその `/trigger`・`/cancel` の `POST`（本文なし）。cron は `requestHttp` でテスト用ジョブ一覧に ID があることも確かめる。

### Google Play 用の AAB

通常の Release APK は個人用です。Play 用は外部のアップロード鍵を使います。`npm ci` と Android SDK の準備後、
`HERMATE_UPLOAD_STORE_PASSWORD`・`HERMATE_UPLOAD_KEY_ALIAS`・`HERMATE_UPLOAD_KEY_PASSWORD` を秘密管理ツールなどから環境変数に設定し、次を実行します。鍵や秘密値はリポジトリに置かないでください。

```sh
(
  export HERMATE_PLAY_RELEASE=1
  export HERMATE_UPLOAD_STORE_FILE="$HOME/.config/hermate/upload.jks"  # 実際の鍵の絶対パス
  npx expo prebuild --platform android --clean &&
    cd android && ./gradlew bundleRelease
)
```

出力は `android/app/build/outputs/bundle/release/app-release.aab`。モードと署名用の環境変数は Gradle 実行時にも必要です。
切り替え時は必ず `--clean` で `android/` を再生成します（通常版に戻すときは `HERMATE_PLAY_RELEASE` を未設定にして再生成）。
公開前に GitHub Pages を `main` の `/docs` で有効にし、[プライバシーポリシー](https://phni3j9a.github.io/hermate/privacy-policy.html) がサインイン画面と設定から開けることを確認してください。

## アプリの構成（Phase 1A）

| 場所 | 中身 |
| --- | --- |
| `src/theme/` | One Half Light / Dark のトークン（`design/mock/build.py` から移植）。テーマはシステム / ライト / ダークを選べる（`useTheme()`） |
| `src/components/` | 共通部品（`AppIcon`、`BotFace`、`BrandTile`、`ScreenHeader`、`Card`、`ListRow`、`AppSwitch`、`SegmentedControl`、各ボタン・`CopyButton`、`BottomSheet`、`ConfirmDialog`、`FloatingPopover`、`EmptyState`、`FloatingTabBar` など）。色はテーマのトークンだけを使う。動きは Reanimated の UI スレッドのスプリング（`motion.ts` の `SPRING_*`）とハプティクス（`haptic*`）で、端末の「アニメーションを減らす」に従う |
| `src/theme/tokens.ts` の `FONT` / `fontStyle()` | 文字は Geist / Geist Mono（SIL OFL 1.1、`assets/fonts/`、起動時に読み込み、スプラッシュは読み込み完了か 2.5 秒で閉じる）。`fontWeight` の代わりに `fontStyle('600')` を使う（Android の余白 `includeFontPadding: false` 込み） |
| `src/theme/brand-icons.ts` | 接続先サービスのブランドマーク（Simple Icons CC0 / Tabler MIT のパスを転記）と `legible()`（build.py の移植）。React Native に依存しない |
| `src/hermes/transport/client.ts` | `HermesClient`。サインイン・Cookie / Bearer の保存・再接続（毎回新しいチケット）・認証失効時の `auth_expired`・サインアウト・RPC / HTTP をまとめる。React Native に依存しない |
| `src/hermes/client-context.tsx` | `HermesClientProvider`、`useHermesClient()`、`useAuthState()`、`useProfiles()`。フォアグラウンド復帰時は切断・再試行中のセッションを自動再接続する（手動で中止した場合と開発用 `hermate://dev-attach` は対象外） |
| `src/storage/` | `auth-store.ts`（接続先・アカウント・Cookie またはトークンを SecureStore の `hermate.auth.v1` に保存。パスワードは保存しない）、`prefs-store.ts`（テーマ・既定のモデルの控え・思考・通知の設定と、★ のモデル・非表示のモデル / プロバイダーを AsyncStorage に保存。モデルは `model-ref.ts` の `{provider, model}` で区別する） |
| `src/storage/drafts-logic.ts`・`drafts-store.ts`・`use-drafts.tsx` | 会話ごとの下書きと読書位置の保存・復元（A-5）。暗号鍵は SecureStore、暗号文は AsyncStorage |
| `src/navigation/` | `types.ts`（`RootStackParamList` / `MainTabParamList`、タブ内の `ChatStackParamList` / `BotsStackParamList` / `HubStackParamList`）、`AppNavigator.tsx`（接続状態で画面を切り替え、Phase 1〜2 全ルートを実装画面へ接続。`ChatThread` と `BotChat` / `Group` はタブ内のスタックに置き、ボトムバーを出したまま開く） |
| `src/features/` | `auth/`（SignIn・Offline）、`settings/`（Settings・Server・About・Providers・ApiKeys）、`chat/`（Phase 1B・2B）、`bots/`（Phase 1C）、`routines/`・`notifications/`（Phase 1D・2A）、`connectors/`（Phase 2C-1）、`vault/`（Phase 2C-2）、`groups/`・`computer/`（Phase 2D）、`artifacts/`（成果物とグループ添付の閲覧・保存）、`lock/`（アプリロック・重要操作の生体認証） |

- サインイン画面と Vault 画面で、資格情報・会話や秘密情報の送信先が接続先の Gateway であることを案内する。
- 設定 → プライバシーの「アプリロック」（A-7）と「重要操作の生体認証」は独立し、どちらも既定オフ。アプリロックは起動時と復帰時（すぐ / 1 分 / 5 分）に端末認証で解除する。
- 「重要操作の生体認証」は Vault の解除・変更、API キー・環境変数・MCP・コネクタの変更、Computer Use の開始・引き継ぎ、ツールの「常に許可」と、この設定をオフにするときに端末認証を求める。画面ロック未設定なら確認ダイアログを使う。
- `src/storage/account-scope.ts`・`account-data.ts` で Chat の検索履歴・Bot のローカル状態・下書きと読書位置を Gateway とユーザー別に管理する。アカウント復元・切り替え確定時は他のアカウント分、明示的なサインアウト時は全件を消し、成果物キャッシュも掃除する。起動時に認証情報がない場合や読み取りに失敗した場合は消さない。端末共通の設定（テーマ・通知・両方の認証設定など）は残す。[保存先と保護範囲](docs/public-release-security.md) を参照。

Bot ライブラリ（`D-Library`）と音声会話（`D-ChatVoice`）は対象外のため、ルートも入口も作っていない。

## 内蔵ブラウザ（`desktop_preview`・`drive_preview`・`annotate_preview`）

| パス | 内容 |
| --- | --- |
| `src/features/browser/` | `store.ts`（セッション別タブ・URL 検証）、`navigation.ts`（遷移制限・履歴・ダウンロード拒否時の表示・表示名）、`bridge.ts`（Gateway 連携）、`reader.ts`（本文抽出）、`act.ts`（操作・応答の検証）、`act-engine.ts`（ページ内操作）、`BrowserHost.tsx`（常駐 WebView）、`BrowserChrome.tsx`（全画面の操作・タブ一覧）、`PreviewMiniBar.tsx`（チャット上部のピル・操作状況・通知） |

- `preview.open` で実行中のセッションにタブを開き、`preview.close` で指定 URL の1タブ（現在の URL を優先し、なければ開いたときの URL で照合）を閉じます。URL が空または省略された場合は同セッションの全タブを閉じます。
- 通常 Chat / Bot Chat のヘッダー下にあるページ名のピルをタップして全画面で開きます。左上の「⌄」はタブを閉じずにチャットへ戻ります。画面を移動しても、開いているタブは WebView を維持します。
- 上部の URL をタップするとコピーできます。下部には「戻る」「進む」「再読み込み／停止」と、タブを切り替える「タブ一覧」があります。タブを閉じるには一覧の各行の「×」か、右上の「⋯」→「このタブを閉じる」を使います。「⋯」から外部ブラウザで開くことや、確認後にブラウザデータを消去することもできます。
- `preview.read` は対象の通常 Chat / Bot Chat を表示中（ブラウザ全画面を含む）に限り、選択中のタブから URL・タイトル・本文を返します。チャットを離れたとき、アプリが非アクティブになったとき、アプリロックで画面が隠れたときは進行中の要求も辞退します。本文は `start` / `count` で範囲指定でき、既定・上限は 24,000 文字です。Gateway に `clientIdentity` の `kind: 'mobile'` を通知し、対象タブがない場合や未対応の要求は `4404` で辞退します。
- `preview.act` も `preview.read` と同じ表示条件で受け付けます。対象外なら `4404` で辞退し、操作を送った後は二重実行を避けるため、画面が隠れても辞退せずエラーを返します。再接続などで同じ要求が再送された場合、直近100件の実行済み ID については再実行せず、前回の応答または実行結果が不明な旨を返します。`drive_preview` は `elements`（最大120件・差分対応）、`click` / `type` / `press` / `hover` / `scroll` / `back` / `forward` / `reload`、`annotate_preview` は `strobe` / `pin` / `hold` / `unpin` に対応します。
- 更新版 `HermateBrowser` を組み込んで再ビルドした Android アプリでは、リンク遷移後も「戻る」が使えるよう、`click` にネイティブタップを使います。旧 APK、`<select>`、テキスト入力欄、要素の中心が隠れている場合や表示範囲外の場合は JavaScript の `click()` を使います。
- エージェントの操作状況はチャットのピルと全画面のページ上部に表示します。ページ上部の「停止」で実行中の応答待ちと待機中の操作を中止し、タブを開き直しても同じセッションでは「再開」まで操作を拒否します。すでにページに送った操作は取り消せません。
- 要素一覧・差分にパスワードなどの機密入力値を含めません。操作の実行直前にページのオリジンを照合し、ページからの応答はタブ・トークン・送信元オリジン・型・サイズを検証します。`vault` による自動入力・任意スクリプトの実行は非対応です。
- URL は HTTP / HTTPS のみ受け付け、localhost は拒否します。Android のネットワーク設定が平文 HTTP を制限するため、公開ページには HTTPS を使ってください。Gateway の認証情報（`credentials: 'omit'` と SecureStore）は WebView に渡しません。localhost・ローカルファイルのプレビューは非対応です。
- Android ではサイトへのマイク・カメラ・位置情報の許可を拒否し、ダウンロードはブロックして通知します。タブで最初に開いた URL がダウンロードの場合は、エラー画面から外部ブラウザで開くか再読み込みできます。閲覧中のリンクがダウンロードの場合は元のページに留まります。別アカウントへの切替時・サインアウト時・ブラウザデータの所有者が不明な場合に Cookie・サイトデータ・HTTP キャッシュを消去します。同じアカウントでの再起動や再認証では保持します。消去中の `preview.open` は通知して破棄するため、完了後に再度開いてください。

### 既知の制限

- 操作対象はトップ文書のみで、iframe 内は対象外です。ネイティブタップ以外の操作は DOM イベントを使うため、`isTrusted` を確認するサイトでは無視される場合があります。
- Android アプリを再ビルドしてインストールすると、Gateway の WebSocket 接続に WebView の Cookie を送信しません。旧ビルドにはこの保護がありません。接続先 Gateway と同じホストのページはポートを問わず引き続きブロックするため、外部ブラウザで開いてください。
- このブロックは内蔵ブラウザ専用です。コンピューター画面（`ComputerScreen`）の Gateway 用 WebView は独自の遷移制限を使うため対象外です。
- 他のチャットイベントと同様、タブ・読み取り・操作は実行時のセッション ID のみで管理します。Gateway の ID はプロファイル内でのみ一意のため、異なるプロファイルの同一 ID を区別できません。
- URL 制限は `onShouldStartLoadWithRequest` と遷移開始後の停止に依存し、ネイティブ側で送信前に遮断していません。Android で判定を通らないフォームの POST やライブラリの JS 判定タイムアウト（250 ms）では、停止前に禁止ホストへ通信が届く場合があります。
- 権限拒否・ダウンロードのブロック・データ消去には `HermateBrowser` を含むアプリの再ビルドが必要です。モジュールのない旧版では消去はキャッシュとストレージに限られ、権限とダウンロードはライブラリの既定動作になります。

## 通常 Chat（Phase 1B）

| 場所 | 中身 |
| --- | --- |
| `src/features/chat/logic/` | React Native に依存しない通常 Chat のロジック。`api.ts`（HTTP 履歴・検索、WS `session.create/resume/transcript/detach/mutate`、`prompt.submit` 冪等再送、`approval.respond`、`clarify.respond`、`model.options`、`profiles.configure`）、`history.ts`（ピン留め・日付グループ分け）、`markdown.ts`（軽量 Markdown パーサー）、`thread.ts`（スレッド状態 reducer・再接続計画・停止世代管理）、`effort.ts`（Hermes v0.23.6 のモデル別の思考レベルと丸め）、`model-list.ts`（モデル ID の版による新しい順の並び・プロバイダー順・吹き出しの項目・ピッカーの表示 / 「ほかの N 件」の振り分け）、`projects.ts`（パス→プロジェクト解決・履歴のバッジと絞り込み・フォルダピッカーのパス入力連動） |
| `src/features/chat/logic/` | `slash.ts`（コマンド）、`context.ts`（使用量）、`submission.ts`（送信内容と受付状態の照合）、`queue.ts`（補足と予約）、`branch.ts`（分岐の境界）、`thread-search.ts`（会話内検索） |
| `src/features/chat/thread/` | `BusyQueue.tsx`（補足と予約の操作）、`ThreadSearch.tsx`（一致行と前後の表示）、`ContextSheet.tsx`（使用量の内訳・圧縮） |
| `src/features/chat/` | `HomeScreen`、`HistoryDrawer`、`ChatThreadScreen`（`thread/` 配下に Markdown・ツール詳細シート・承認/質問カード・エラーバナー・入力バー）、`ChatSearchScreen`、`ArchiveScreen`、`ModelPickerScreen`（アプリ既定・Bot 個別・開いているチャットの 3 用途）、`ProjectPicker`（挨拶のプロジェクト切替・選択シート・リモートフォルダピッカー）、`default-model.ts`（既定モデル・思考のサーバー保存）、`session-model-handoff.ts`（チャットの「ほかのモデル」からピッカーへ渡すモデル切り替え）。設定の `settings/ModelManageScreen`（モデルの表示とお気に入り） |

- 履歴一覧・検索は HTTP `GET /api/sessions` / `/api/sessions/search`。一覧は `order=recent&exclude_sources=cron` で `offset` を進めて追加読み込みし、検索は最大 100 件（A-4）。設定のアーカイブ件数も cron を除く。dev-attach 時は `session.list` に切り替え、アーカイブ状態がわからない場合は空と断定せずその旨を表示する。行の「実行中」は HTTP の `is_active`（最終活動から 300 秒以内）ではなく、`session.list {scope: live, include_hidden}` の `running` を ID で突き合わせて決める。一覧は `sessions.changed` / `session.title` / `message.complete` で読み直し、実行中の行がある間は 5 秒ごとにも読み直す。リネーム・ピン留め・アーカイブ・削除・モデル/思考変更は `session.mutate`（`revision_conflict` リトライ・`expected_generation` フェンス付き）。
- 会話内検索は読み込み済みの行に加え、以前の依頼を `GET /api/sessions/{id}/timeline` のプレビューから探し、`messages/around?row_id=` で前後を開ける。dev-attach 時の履歴検索は `session.list` のタイトル・プレビューに限る。
- 通常 Chat と Bot Chat では、応答中にテキストを「今の実行へ補足する」（`session.steer`）か、次の依頼として「順番待ちに予約する」（`prompt.submit`）かを選べる。予約は編集（末尾へ移動）・補足への切り替え・取消ができる（A-2）。
- 通常 Chat では応答が終わった後に「この回答までで分岐」または「入力を修正して別案を試す」を選べる（A-3）。`session.mutate` の `branch` で指定した回答まで、修正なら元の入力の直前までを別の会話に引き継ぐ。先頭の入力を修正するときは新規チャットを開く。元の会話は書き換えない。
- スレッドは `message.complete` を受けたターン（admission / 実行世代）を覚え、その後に届いたそのターンのフレーム・`prompt.submit` の応答・`seq` の無い（または完了した世代の）`session.info` では「実行中」に戻さない。完了時に `tool.complete` の来ていないツールも止める。実行中のまま 20 秒フレームが来なければ `session.list {scope: live}` に問い合わせ、実行していなければ `session.resume` で読み直す（長いツール実行中は何もしない）。
- `prompt.submit` の成否が不明なときは自動再送せず `'uncertain'` として表示し、ユーザー操作で同一 `submission_id` による冪等リプレイを行う。
- 既定のモデルはサーバーの default プロファイルに `profiles.configure {name, model, provider}` で保存する（`confirm_required` なら確認ダイアログの後 `confirm_expensive_model: true` で再送）。新しいチャットはモデルを指定せずサーバーの既定で始まる。端末の `defaultModel` はオフライン表示用の控え。
- モデルの吹き出し（`ModelMenu`）は ★ のモデルを付けた順に（★ が無ければ使用中のプロバイダーの新しいモデル 4 件を）固定の並びで出し、選んでも並びは変わらない。並びに無いモデルを使っているときは「使用中」として上に出す。★ が複数のプロバイダーにまたがるとプロバイダー名を添える。
- モデルは Hermes の返す順（Anthropic の API キャッシュは古い順）に関係なく、ID の版（`5-5` / `6.2` など）で新しい順に並べる。ピッカーは使用中のプロバイダー → 使えるモデルのあるプロバイダー → 全モデルが使えないプロバイダーの順で、非表示・利用できないモデル（と、手を付けていない 10 件超のリストの古いもの）は「ほかの N 件を表示」に入れる。行は 1 行で、★ で吹き出しに加える。チャット画面の「ほかのモデル」はそのチャットのモデルを変える（`scope: 'session'`）。
- 設定の「モデルの表示とお気に入り」でモデルごとの ★・表示と、プロバイダー単位の表示をまとめて切り替える（端末だけに保存）。
- 思考はモデルの吹き出し（`ModelMenu`）から選ぶ。選べるレベルは `model.options` の `capabilities` とモデル系統で変わり（`effort.ts`）、非対応のモデルでは出さない。Home での変更は default プロファイルの config.yaml にも HTTP `PUT /api/config?profile=` で保存する（下記の Bot の思考と同じ経路）。
- テスト中（`TEST_PROFILE_ONLY`）は `hermate-test` のみを対象にする。

### 下書きと読書位置（A-5）

- アカウント（Gateway の origin、発行者、ユーザー ID）と、`new`（Home と新規チャットで共通）/ `chat:<storedSessionId>` / `bot:<profile>` / `group:<room_id>` の組み合わせで区別する。保存するのは入力欄の本文と読書位置（行キーとオフセット）だけで、添付や認証情報・保管庫の秘密値は下書きに取り込まない。
- まずメモリで更新し、最後の変更から 400 ms 後に識別情報も含めてまとめて AES-256-GCM で暗号化し、AsyncStorage の `hermate.drafts.v1` に保存する。ランダムな 256 ビット鍵は SecureStore の `hermate.drafts.key.v1`。更新から 7 日間、最大 50 件。明示的なサインアウト（サーバー変更を含む）で消去し、401 による認証切れでは残す。下書きが読み取れなければ次の起動までメモリだけで扱う。ただし、前の利用者が判明していて別の利用者に切り替わる場合は暗号文と鍵を消して保存を再開する。
- 下書きは自動送信せず、入力を空にしたときと送信時に消す。通常 Chat で送信に失敗した本文は従来どおり失敗した吹き出しから再送し、Bot Chat は失敗時に空の入力欄へ戻す。グループは送信中の本文を下書きから外し（開き直しても再送候補に出さない）、失敗したら（その後ほかの本文が入力されていなければ）下書きに戻す。Home からの `initialPrompt` と分岐時の入力修正は下書きより優先し、ID が付くまでの新規チャットの入力と修正中の本文は共有の下書き（`new`）に入れない。Bot の一覧からのクイック送信は、下書きが残っている Bot では通常の文なら自動送信せず下書きの前に入れる（入力欄が空でないときの従来の扱い。スラッシュコマンドはそのまま実行する）。新規チャットが ID を得たときや圧縮で保存 ID が変わったときは、入力中の本文を新しい ID に引き継ぐ。
- 最新から 80 dp を超えて離れていた場合に、目印の行が読み込み済みならその位置に戻す（足りない履歴を読み足してまでは戻さない）。会話内検索での移動を優先する。

### プロジェクト（#53）

- 新しいチャット（Home と未送信のチャット画面）は常に「プロジェクトなし」で始まる。挨拶の下の「プロジェクトなし ▾」（選択後は「<u>名前</u> で何から始めますか？」）を押すとシートで「プロジェクトなし / 登録済みプロジェクト（`projects.list`、アーカイブ除く）/ フォルダから選ぶ…」を選べる。送信すると選んだフォルダが `session.create {cwd, cwd_explicit: true}` に渡り、Home は「プロジェクトなし」に戻る。
- 「フォルダから選ぶ…」は Hermes ホストのフォルダを `GET /api/fs/default-cwd` を起点に `GET /api/fs/list` で辿る。上のパス入力欄と一覧は双方向に連動し（入力途中の名前は親フォルダを前方一致で絞る）、存在しない・ファイル・権限なしは日本語で案内して確定させない。`/` やホームなどプロジェクトにしないフォルダも確定できない。確定すると Desktop の `openFolderAsProject` と同じく、そのフォルダを含む既存プロジェクトを使い、無ければ `projects.create` でフォルダ名のプロジェクトを登録する（失敗時はフォルダだけで始める）。
- 履歴ドロワーの各行にプロジェクトの頭文字バッジ（プロジェクトなしは吹き出し）を付ける。所属は行の `cwd` / `git_repo_root` から、登録済みプロジェクト（最長一致）→ git ルート / フォルダの自動プロジェクトの順に決める（`logic/projects.ts`）。検索欄の下のチップで「すべて / プロジェクトなし / 各プロジェクト」に絞れ、絞り込み中はチップが色付きになり × で解除できる（アプリ実行中はアカウントごとに保持）。
- 会話中の画面では、会話の先頭に所属プロジェクトを小さく出す（セッション情報の `project` / `cwd`。プロジェクトなしは出さない）。
- 対象外: 既存チャットのプロジェクト変更・移動、Git ブランチ / worktree の選択、`projects.discover_repos` の表示、プロジェクトの編集・削除。

### スラッシュコマンド（#56）

- 通常チャット（Home とチャット画面）の入力が `/` で始まると、入力バーの上に候補を出す（`complete.slash`、120 ms 待ってから。失敗時は `commands.catalog` の名前で代用し、それも無理なら何も出さない）。候補を押すとコマンド名＋空白（引数の候補は `replace_from` から置き換え）が入る。
- `/名前 引数` を送ると通常のメッセージにはせずコマンドとして実行する（`logic/slash.ts`、`useChatThread.runSlash`）。先頭が `/` の 1 語でなければ（`/usr/local は？` など）通常のメッセージ。添付は送らず次のメッセージ用に残す。応答中でも送れる（送信ボタンに戻る）。
  - アプリが自分で行う: `/new` `/clear` `/reset`（新しいチャット）、`/stop`（応答を止める）、`/model`（モデルの吹き出しを開く。`/model 名前` は ID か短い名前で切り替え。`--runtime` だけはサーバーへ）、`/compact` `/compress [焦点]`（`session.mutate` の `compress`。共有 Gateway に `session.compress` は無い。要約の LLM 呼び出しが二重にならないよう revision 競合でも自動再試行しない。終わると会話を読み直す）。`compact()` はコンテキスト表示（#57）からも呼べる。
  - それ以外はサーバーの `slash.exec`（`4018` の「command.dispatch を使う」指示かメソッドなしのときだけ `command.dispatch`。タイムアウトや実行後の失敗は二重実行を避けて再送しない）。`exec` / `plugin` の出力と拒否・エラーは会話内のコマンド行（入力した行＋Markdown の結果、長いものは折りたたみ、× で消せる）に出す。`alias` はその先を実行、`prefill` は入力欄に入れる、`send` / `skill` は `prompt.submit` で送る（吹き出しは `display`、送るのはスキル本文。応答中・送信中なら送らず入力欄に戻す）。履歴から読んだスキルのターン（`display_kind: skill_invocation`）の再生成はコマンドとして実行し直す。
  - コマンド行は端末内だけのもので、会話の読み直しでは後ろにサーバーの行が来ていないものだけ残る。
- 通常 Chat の RPC は `profile: chatProfile()` 付き。`complete.slash` / `slash.exec` / `command.dispatch` は読み取り専用の名前ではないので `writeRpc` を使い、`TEST_PROFILE_ONLY` では `hermate-test` 以外に送られない（`commands.catalog` だけ `readRpc`）。
- Bot Chat でも Bot の `profile` と正規 `session_id` で補完・コマンド・スキルを使える（A-1）。`/new` `/clear` `/reset` は候補から外し、実行しない。グループではそのまま文として送る。
- 対象外: Desktop 専用の操作（`/undo` `/retry` `/btw` `/bg` など。サーバーが拒否した理由を表示する）、`/reasoning` 実行後の思考表示の追従。

### コンテキスト表示（#57）

- 通常 Chat と書き込み可能な Bot Chat では、検索中を除きヘッダーにコンテキスト使用率のリング（44 dp）を常に表示する。実測は `42%`、推定は `~42%`。70% 以上は黄、90% 以上は赤。新規チャットや上限不明など未取得のときも、空のリングに `—` を表示し、タップして利用枠を確認できる。
- 使用量は `ThreadState.usage`（`logic/context.ts`）。`session.usage` の `payload.usage`（`context_used` / `context_max` / `context_percent` / `context_estimated` / `context_source`、`input` / `output` / `cache_hit_pct` / `cost_usd`）、無ければ旧形式の上位の `context_tokens` / `context_length`。`message.complete.usage`、`session.info` の `usage`、開くとき・再開のスナップショットの `info.usage` からも更新する。窓の数字が無い読み取り（圧縮直後など）は値をクリアし、空の `usage: {}` は無視する。別のセッション・新しいチャットでは引き継がない。
- 再開時にライブの使用量がなければ、接続中かつ応答・圧縮の実行中でないときに `session.context_breakdown` を一度読み、保存された実測値または履歴からの推定値と上限を使って復元する。累積の `input_tokens` は使わない。ライブの値を優先し、セッションやアカウントの切り替え、再接続、応答開始、圧縮時には古い復元結果を破棄する。未対応の Gateway や取得失敗時は `—` のまま。
- リングを押すとシートが開く: 使用量（`used / max` トークン・%・推定の注記）、このチャットの合計（入力 / 出力 / キャッシュヒット / 費用。あるものだけ）、内訳（復元時の応答を共有し、ライブの使用量がある場合は待機中にシートを開くと取得。積み上げ棒と項目ごとのトークン・%、コンテキストファイルとプロンプトキャッシュの要約）、「会話を圧縮（/compact）」ボタン（`useChatThread.compact()`。実行中は待機表示で二重に押せない。応答中・オフラインでは押せない。終わると会話を読み直し、内訳も読み直す）。内訳を取得できない場合はその欄を省略する。
- `session.context_breakdown` は読み取りだが、テストガードの読み取り専用の名前に当たらないので `complete.slash` と同じく `writeRpc`（`profile: chatProfile()`）で送る。
- Bot Chat もリング・内訳・圧縮に対応する（S-7）。グループは対象外。

## ルーティンと受信トレイ（Phase 1D）

| 場所 | 中身 |
| --- | --- |
| `src/hermes/routines/` | `routine-format.ts`（`[bot:<profile>] <題名>` の命名、スケジュール文字列と日本語の要約、回数の上限、送信先、実行履歴の正規化と週ごとの分類）、`routines-api.ts`（一覧・作成・編集・一時停止/再開・削除・今すぐ実行/中止・実行履歴・実行の出力）。React Native に依存しない |
| `src/features/routines/` | `Routines`（一覧・有効/一時停止・詳細シート・削除）、`RoutineNew`（作成・編集・詳細設定）、`RoutineRuns`（実行履歴）の画面と `useRoutines()` |
| `src/features/notifications/` | `Inbox` の画面、`useInbox()`（`inbox.list` / `inbox.read`、承認待ち、Bot タブの注意ドット）、`useInboxSummary()` |

- 一覧は HTTP `GET /api/cron/jobs?profile=`（dev-attach で HTTP が無いときは `cron.manage list`）。作成・一時停止・再開・削除は `cron.manage`。一時停止・再開・削除はジョブ ID を `name` に入れる（v0.23.6 の実装）。
- 編集はジョブ ID と履歴を保ち、変更分だけ `PUT /api/cron/jobs/{id}` の `updates` に入れる（S-1）。詳細設定（A-8）はタイムゾーン・実行を逃したときの扱いと猶予（分、cron 式のみ）・失敗時の配信先・モデル/プロバイダー。配信先候補は `GET /api/cron/delivery-targets`。
- 詳細シートの「今すぐ実行」（一時停止中は「再開して今すぐ実行」）は `POST /api/cron/jobs/{id}/trigger`。「今回の実行を中止」は `POST …/cancel` で予定は残す（S-2）。編集・今すぐ実行・中止は HTTP のみ。
- 「1 回」は `in 30m` の形で作る。v0.23.6 は `30m` だけだと繰り返しの間隔として扱う。
- 実行履歴は HTTP だけ（dev-attach では表示できない旨を出す）。接続後、画面への復帰時・再接続時と `cron.changed` で読み直す。実行の出力は `session.transcript` の最後の応答。
- 受信トレイの既読は `inbox.read`（サーバー側の既読位置なので Desktop と共有される）。対応待ちは、その Profile の `session.active_list` で `waiting` のセッションに `approval.pending` を問い合わせる。一部の Profile が停止中でも、取得できた Profile の承認は表示する。
- 通知から開くと `session_id`・`request_id` などで該当する承認/質問を特定し、受信トレイで回答できる（S-4、`approval.respond` / `clarify.respond`）。一意に絞れなければ一覧に戻る。「常に許可」は Gateway が選択肢に含めた場合だけ表示する。`sudo`・秘密値などのサーバー要求にはここから回答しない。
- テスト中（`TEST_PROFILE_ONLY`）は、どの画面も `hermate-test` だけを読み書きする。
- Bot タブの注意ドットは `useInbox()` を使っている間だけ更新される。Bot タブ（1C の `BotsScreen`）が `useInbox()` を使い、Bot タブは起動時から読み込む（`lazy: false`。通知から `BotChat` を開くため）ので常に更新される。ボットが未固定のときはハブが注意ドットを引き継ぐ。

## Bot（Phase 1C）

| 場所 | 中身 |
| --- | --- |
| `src/hermes/bots/` | React Native に依存しない Bot のロジック。`bot-meta.ts`（`ui_meta["hermes-bots"]` の BotMeta。Desktop の `types.ts` と互換。`profiles.configure` の CAS 保存は競合したら `profiles.list` を読み直して 1 回だけ再試行し、`applied.ui_meta` で成否を判定）、`roster.ts`（お気に入り / フォルダ / 未分類 / 非表示への振り分け、実行中・要対応の絞り込み、時刻の表示）、`local-state.ts`（端末だけに置くフォルダの一覧と順序、Bot ごとの通知、未読の基準、セクションの開閉、最近の検索）、`canonical-chat.ts`（正規 Bot Chat を開く手順と、履歴の行の判定） |
| `src/features/bots/` | `Bots`（一覧・長押しメニュー・フォルダ・`QuickSendDock`）、`BotSearch`、`BotChat`、`BotDetail`、`BotEdit`（作成と編集）、`Avatar`、`Skills` の画面と、Bot 用の部品・フック（`bots-store.ts`、`bot-actions.ts`、`use-bot.ts` など） |

- 一覧は `profiles.list`。実行中は Bot ごとの `session.list`（`include_hidden`）で正規 Bot Chat の `running` を見る。実行中の Bot のアバター（Bot 一覧・受信トレイ・Bot Chat）は Reanimated で伸び縮み・浮遊・傾き・視線移動・まばたきをし（`face-motion.ts`）、止まると元の形に戻る。視差効果を減らす設定では動かさない。要対応は 1D の `useInbox()` の承認待ちと、Bot Chat で見た承認・質問のイベントを合わせる。ヘッダーの「実行中 / 要対応」は受信トレイを開く。
- 作成済み Bot のモデルとプロバイダーは `model.options {profile}` を優先し、編集画面では `profiles.describe` の `model.default` と `model.provider` も参照する。Hermes v0.23.6 では接続先以外の Bot の `profiles.list` に空文字が入るため、一覧だけで「アプリの既定に合わせる」とは判定しない。保存後に再取得できないときも保存した選択を表示し、モデル選択画面から再読み込みできる。
- フォルダの所属・お気に入り・非表示は BotMeta（`sectionId` / `sectionName` / `pinned` / `hidden`）としてサーバーに保存し、Desktop と共有する。空のフォルダと並び順は Desktop と同じく端末だけに保存する（OPEN-07）。Bot Chat の未読は端末だけで数える（開いた時点の `canonical_session.message_count` を基準にする）。
- Bot Chat は `canonical_session.resolved_id || id` を `session.resume`、無ければ `session.create {title: "Bot Chat", hidden, follow_profile_config}`（"already in use" なら一覧を読み直して勝者を開く）。履歴は `session.transcript`（最新 50 件、上にスクロールで続きを読む）。自分の送信は `admission_id` でストリーミングと停止を絞り、ほかの端末やルーティンのターンは完了時に履歴を読み直して表示する。
- 一覧の入力欄で送り先の Bot を選んでクイック送信できる。画像/ファイル添付と音声入力は Bot Chat の入力欄で使う。
- 通信が切れたら再接続時に `pending[].input_id` と `submission_id` を照合し、見つからず `admission_id` が分かる場合は `prompt.receipt` で受付状態を復元する（S-6）。成否不明のままなら自動再送せず、同じ `submission_id`・本文・添付参照で手動再試行する。
- Bot Chat は応答中だけ本文の下に「対応しています。」「README.md を読んでいます。」「github.com の内容を確認しています。」「Notion を確認しています。」「テストを実行しています。」などの進捗を 1 行で表示する（`live-status.ts`）。Hermes の主要ツール・ブラウザ/プレビュー・MCP/コネクタ（`labels` と `mcp__` / `connectors__` 名、既知ブランドだけ名前を出す）・サブエージェントの使用ツール（`subagent.tool` の `tool_name`）・`tool.progress` の `percent`（「…しています（65%）。」）を反映する。出すのはファイルのベース名（ディレクトリを除き、`.env`・`secret`・`token`・`key`・`cred`・`password`・鍵ファイルなどに見える名前、制御文字や 40 文字超は伏せる）と公開ホスト名（http(s) のみ。IP・`localhost`・`.local` などの内部名・ユーザー情報・ポート・パス・クエリは出さない）だけで、コマンド・フルパス・検索語・ラベルの本文・アカウント名・サブエージェントの目的・進捗メッセージは含めない。生の引数は状態に残さず、受信時に文言へ変換する。途中コメント（`message.interim`）は配信済みの本文と重複させずに段落として表示する。
- 完了後と保存履歴には回答本文を残し、進捗・推論・個々のツール操作や失敗は表示しない。承認・質問は別のカードに表示する。コンテキストの使用率・内訳を確認し、応答中でなければ会話を圧縮できる（S-7）。
- **N-3**: cron の `deliver: bot-chat` の結果は、Bot Chat に `role: user`・`display_kind: internal_notification` の行（本文が `[Cronjob "<ジョブ名>" output — scheduled job, not the user. …]`）として入る。hermate はこれを利用者の発言として出さず、ルーティン名のバッジ（タップでルーティン一覧）を付けた Bot 側の返答としてまとめる。
- アイコンは `profiles.set_asset`（PNG、2,000,000 バイト以下に縮小）。BotMeta に画像は入れない。生成は `image.generate`、写真は `expo-image-picker`（15 MB まで）→ `expo-image-manipulator`。
- Bot の思考は `BotDetail` / `BotEdit` で選ぶ。読み取りは `config.get {key: reasoning, profile}`、この接続が受け持たない Profile（`4001 profile_mismatch`。作ったばかりの Bot など）では HTTP `GET /api/config?profile=` の `agent.reasoning_effort` を Hermes の `parse_reasoning_effort` と同じに読む（`none` / `false` / `disabled` / `{enabled: false}` はオフ、未設定や不明な語は `medium`。モデル別の `reasoning_overrides` は見ない）。書き込みは `BotChat` を開いていれば `config.set {key: reasoning, profile, scope: global, session_id}` で実行中のエージェントにもすぐ反映し、セッションが無い・古い・Profile を受け持たない（`invalid_params` / `profile_mismatch` / `not_found` など）ときは HTTP `PUT /api/config?profile=` に `{config: {agent: {reasoning_effort}}}` を送って config.yaml へ深くマージし、読み戻して反映を確かめる（管理者が固定したキーは `{ok: true}` のまま保存から外れるため）。`permission_denied` など経路以外の拒否は HTTP で回り込まずに失敗にする。HTTP は `?profile=current` を自分の Profile と読むので、`current` という名前の Bot には使わない。
- Bot の作成（`BotEdit`）は、名前から作る Profile 名が使えない文字を含む・Hermes の予約名（`hermes` / `default` / `test` / `tmp` / `root` / `sudo`。大文字・前後の空白は無視）・既存の Bot と同じ、のどれかならその場で理由を出して「作成」を押せなくする。作成は `profiles.create` の後に BotMeta を保存し、途中で失敗しても再度「作成」で続きから保存する（作成済みなら名前・説明・役割は作ったときのまま固定する）。
- 保存に失敗したときのトースト（`guard-message.ts`）は、テストモード・BotMeta の競合 / 見つからない / 未反映・接続切れ・認証切れ（HTTP 401/403）・`profiles.create` の拒否（予約名・重複・使えない名前）を言葉で出し、それ以外は JSON-RPC の `code reason` か HTTP の状態を括弧で添える。
- スキル・ツール・MCP は `profiles.describe` を読み、`profiles.configure` の `disabled_skills` / `enabled_toolsets` / `enabled_mcp_servers`（どれも全体を置き換える）で切り替える。ツールを全部オフにすると既定のツールに戻る。MCP サーバーは、コネクタタブの追加画面（`D-McpAdd`）で URL またはコマンドを手動で入力して追加する。
- テスト中（`TEST_PROFILE_ONLY`）は、`hermate-test` 以外の Bot への変更・送信・作成・複製はガードで止まり、その旨をトーストで出す（Bot Chat は読み取りだけになる）。Bot の削除（HTTP `DELETE /api/profiles/<name>`）は確認ダイアログの後、テスト中は送らずに「テストモード中は Bot を削除できません」と出す。
- 対象外: Bot ライブラリ（`D-Library`）。コンピューター（`D-Computer`）とグループ（`D-Group*`）は Phase 2D（下記）。

## Push（Phase 2A-2）

ソースビルド向けの実験機能です。[自前リレー](docs/push-relay.md) は loopback または tailnet 内に限定し、インターネットへ直接公開しないでください。

| 場所 | 中身 |
| --- | --- |
| `src/hermes/push/` | React Native に依存しない Push のロジック。`crypto.ts`（公式プラグインの `push/privacy.py` と互換な AES-256-GCM。`@noble/ciphers`）、`api.ts`（Gateway `/pair` と自前リレーの `/devices/*`、リレー URL の既定値と検証）、`service.ts`（D-Push の確認・開始・停止・テスト通知・再登録・Bot 別ミュートの端末への同期）、`deep-link.ts`（`hermate://push-open?…` の検証と遷移先、承認/質問の `session_id`・`request_id` の引き渡し）。`store.ts` だけは RN 用（`expo-secure-store` とネイティブの `HermatePushNative`） |
| `src/features/notifications/` | `PushSettingsScreen`（D-Push）、`use-push.ts`（画面用フック、設定画面の「有効 / 未設定」、通知タップの遷移、起動時とトークン更新時のリレー再登録） |
| `plugins/withHermatePush.js` | Config Plugin。prebuild で Kotlin（`plugins/hermate-push/kotlin/`）を `android/` に入れる。`HermateFirebaseMessagingService` がアプリ終了中でも data-only FCM を受け、Android Keystore で守った `preview_key` で復号して通知を出す |

- **Firebase**: `google-services.json` はリポジトリに入れない。`HERMATE_GOOGLE_SERVICES_FILE`、無ければ `~/.config/hermate/google-services.json` があるときだけ `app.config.js` が設定に入れる（無い環境でもビルドはできるが、Push は使えない）。
- **リレー URL**: D-Push の「リレー」で変えられる。既定は、USB 開発（`adb reverse`）なら `http://127.0.0.1:9125`、tailnet の `https://<host>:8444` なら `https://<host>:8445`。
- **ペアリング**: Cookie または Bearer でサインインしているときにできる（dev-attach には HTTP のセッションが無い）。テスト中は `hermate-test` だけ。登録情報はアカウント・Profile が一致するときだけ使う。
- **停止**: 「この端末への通知を止める」とサインアウトは、端末の鍵と登録情報を消し、リレーの自端末登録の解除を試みる。「Gateway の通知ペアリングをすべて解除」は確認後に `DELETE /pair` も送り、対象 Profile の全端末への通知を止める。
- **Bot 別ミュート（S-3）**: Bot 詳細で通知をオフにすると、復号後にその Bot と判別できた通知を端末で非表示にする。承認・質問などの緊急通知とテスト通知は対象外。FCM の配信自体は止めない。
- **ビルドの注意**: Gradle の toolchain 自動検出が `javac` を含まない Java 21 の JRE を選ぶと失敗する。prebuild した `android/` の Kotlin コンパイル確認（`./gradlew :app:compileDebugKotlin`）は `JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64` と `-Dorg.gradle.java.installations.auto-detect=false` で通っている。

## 添付と音声入力（Phase 2B）

| 場所 | 中身 |
| --- | --- |
| `src/features/chat/logic/` | `attachments.ts`（画像の縮小・`image.attach_bytes`・`/api/chat/file-upload` + `file.attach`・`@file:` 参照の整形、Home → Chat の添付引き継ぎ）、`dictation.ts`（`/api/audio/transcribe` 呼び出しと日本語エラー整形） |
| `src/features/chat/thread/` | `InputBar.tsx`、`Attachments.tsx`（写真/カメラ/ファイル選択とプレビュー・拡大表示）、`DictateBar.tsx`（録音波形・経過時間・文字起こし確定）、`pickers.ts` |

- 通常チャット・Home・Bot Chat のすべてで画像・ファイル添付と音声文字起こしに対応。マイクボタンは文字起こし専用（音声会話 `D-ChatVoice` は対象外）。
- 画像以外のファイルは、選択時のファイル名と MIME タイプを付けて Expo fetch でバイト列を multipart 送信する。HTTP セッションがない場合は `file.attach` の `data_url` を使う。
- 送信の成否が不明な再試行では初回アップロード結果を再利用し、二重実行を防ぐ。
- **成果物（S-5）**: 返信の `MEDIA:` 参照を `src/hermes/artifacts/` で取得する（`/api/fs/download`、画像は先に `/api/media` を試す、上限 25 MiB）。`src/features/artifacts/` で閲覧・保存・他のアプリで開く操作に対応。Android は保存先を SAF で選び、外部ビューアは `File.preview`、ほかの OS は `Share.share` を使う。実行形式や MIME 不一致のファイルは保存のみ。

## コネクタと MCP（Phase 2C-1）

| 場所 | 中身 |
| --- | --- |
| `src/hermes/connectors/` | React Native に依存しないロジック。`connectors-api.ts`（`connectors.*` / `mcp.*` の呼び出し、アプリ接続と MCP OAuth のブラウザ認可フロー、API キーの伏せ字、エラーの日本語化）、`connectors-format.ts`（状態の表示、カテゴリと検索、アプリ一覧の結合、許可ルールの読み取り、別名の形式） |
| `src/features/connectors/` | `ConnectorsScreen`（タブ）と `SearchDock`（タブの検索バー）、`CatalogScreen`（D-Catalog。カテゴリ指定で開ける）、`AppDetailScreen`（D-AppDetail）、`McpAddScreen`（D-McpAdd）、`McpDetailScreen`（D-McpDetail）、`use-connectors.ts`（読み込み・キャッシュ・接続フローのフック） |

- タブの構成: 左上に設定、中央のタイトルで表示を切り替え（すべて / 接続済み / 要対応。戻るですべてへ）。右上には何も置かず、つなぐ入口はリストの中（カタログ・MCP サーバーの追加・パスワードとログイン）。一覧の読み込みに失敗してもリストを出し（上にエラーと再試行）、Nous のサインインが必要なときはそのエラーから AI プロバイダーの設定へ進める。「すべて」は上から、要対応（その場で再接続・サインイン・解除）、接続済みのアプリと MCP サーバーのタイル列（幅に合わせて最大 6、あふれた分は +N）、未接続アプリのカテゴリ別カタログ（各 4 件。見出しでそのカテゴリのカタログへ、+ はアプリ詳細へ）、MCP サーバーの追加、パスワードとログイン。タブバーの上の検索バーは、つないだものとカタログの両方を探す。
- アプリ（Nous 経由のホスト型コネクタ）は `owner: {type: 'account'}` で扱う。つなぐ・再接続は `connectors.connect` → `connect_url` をアプリ内ブラウザ（`expo-web-browser`）で開く → `connectors.operation.status` をポーリング。やめる・時間切れは `connection.respond`（`settled_by: continue`）で待機を終えるだけで、できかけのアカウントは自動では消さない（「このアカウントを外す」で消す）。
- アカウントの呼び名は Gateway の形式（半角英小文字・数字・ハイフン、32 文字まで）。2 つ目以降のアカウントは呼び名を付けて追加する。「既定のアカウント」を設定する RPC は無いので出していない。
- Bot に許可する操作は `connectors.policy` の member レイヤーだけを変える（org / role レイヤーで止められた操作は変えられない表示）。
- `connectors.list` と `connectors.tools` はサーバー側で書き込みを伴うため、名前は読み取りでも `writeRpc`（`hermate-test` 限定）で送る。
- MCP の OAuth は `mcp.servers.oauth.start` → ブラウザ → `mcp.servers.oauth.poll`。Gateway のリダイレクト先は Gateway 側の `127.0.0.1` で端末からは届かないため、ブラウザに出たアドレスを貼り付けて `mcp.servers.oauth.callback` で中継する。
- MCP サーバーの有効 / 無効やツールごとの切り替えは RPC が無いので出していない。

## 使用状況とレート制限

- 通常 Chat と Bot Chat でリングをタップすると「使用状況」シートが開く。プロバイダーの**残量**とリセットまでの時間を小型バーで示し、その下にコンテキストの**使用率**と内訳、`/compact` を表示する。利用枠の警告やバッジは表示しない。
- 「すべて見る」と「設定 → チャット → 使用状況とレート制限」は同じ画面を開く。セッションを作らずにプロバイダーごとに 1 枚のカードで残量を確認できる。T3 Code 風のバーは淡いブランド色で残量、細い縦線で均等に使った場合の残量を示し、バー内にリセットまでの時間を表示する。幅 600dp 以上（Fold7 展開時など）では枠名・残量とバーを 2 列に配置し、同じ時間枠の複数アカウントも横並びで比較できる。各行をタップするとプラン、時間枠・対象、残量、リセット時刻、均等ペースをボトムシートで確認できる。
- `model.options` の `usage` / `plan_usage` を使用。v0.23.6 でもサーバーが返した情報だけを表示する。同じ接続・プロファイルの自動再取得は 5 分間抑制し、手動更新や上限エラー時はすぐに再取得する。

## 保管庫・AI プロバイダー・API キー（Phase 2C-2）

| 場所 | 中身 |
| --- | --- |
| `src/hermes/vault/` | `vault-api.ts`（`vault.list` / `sources` / `add` / `remove` / `lock` / `unlock` / `source.set`）、`providers-api.ts`（`model.options`・OAuth カード・`/api/env` の統合、キー検証・保存・切断、ブラウザサインイン）、`secrets.ts`（エラー文からの秘密値除去・伏せ字の再保存防止） |
| `src/features/vault/` | `VaultScreen`（チャット / Bot 単位の保管庫、種類タブ引き継ぎ）、`VaultItemScreen`、`ManagersScreen`（1Password / Bitwarden 連携）、`UnlockSheet` |
| `src/features/settings/` | `ProvidersScreen`（AI プロバイダー設定）、`ApiKeysScreen`（ツール・スキル用 API キー管理） |

- 保管庫・API キーの秘密値は入力専用で、送信・画面終了時に状態から消去する。サーバーが返す伏せ字（`«redacted:...»` 等）をそのまま上書き保存しないよう防止している。

## グループと Computer Use（Phase 2D）

| 場所 | 中身 |
| --- | --- |
| `src/hermes/groups/` | React Native に依存しないロジック。`groups-api.ts`（`groups.*` の呼び出しと、テスト中のメンバー構成ガード）、`group-format.ts`（`groups.log` のイベントから会話の行を作る、対応待ち（承認・続行・やり直し・破棄）の解釈、リーダー・宛先の表示） |
| `src/features/groups/` | `GroupScreen`（D-Group）、`GroupNewScreen`（D-GroupNew）、`GroupDetailScreen`（D-GroupDetail）、`use-room.ts`（`groups.state` / `groups.log` の差分読み込み、再接続・`groups.changed`・ポーリングでの更新）、`group-parts.tsx` |
| `src/hermes/computer/` | `display-api.ts`（`display.*` の呼び出し、中継 URL、切断コードの分類、操作権の判定）、`rfb-html.ts`（WebView に入れる自己完結の RFB 3.8 クライアント。外部への読み込みなし） |
| `src/features/computer/` | `ComputerScreen`（D-Computer）。Bot 詳細の「コンピューター」から開く |

- **グループ**: 読み取りは `groups.list` / `groups.state` / `groups.log` / `groups.capabilities` / `groups.attachment.download`（`readRpc`）、それ以外は `writeRpc`。`groups.context` は名前が読み取り風でも設定の書き込みなので `writeRpc` で送る。添付は `groups.attachment.upload` の結果を `attachments` にまとめ、`groups.send` で `{ text, attachments, thread_id: event_id }` を送る。宛先は本文の `@handle` / `@all`（Desktop と同じ）。`room_id` / `event_id` は UUID で、送信の再試行は同じ `event_id` を使う。
- 履歴の確定済み添付は `groups.attachment.download` で再取得し、サイズと SHA-256 を検証してから開く・保存する（A-6、上限 15,000,000 バイト）。会話内検索は読み込み済みの発言本文を端末で部分一致検索する。
- 「リーダー」は `groups.context` の `routing: 'lead'` と `lead_member_id`。目的・共有メモだけを保存するときは `routing` / `lead_member_id` を送らない（ほかの端末の変更を上書きしない）。`groups.promote` / `groups.demote` はメンバーの役割ではなく、ルームを管理するゲートウェイの移動（連携用）なので、Desktop と同じく画面には出さず API だけ用意した。
- **テスト中（`TEST_PROFILE_ONLY`）**: メンバーのターンは各メンバーの Profile で動くため、`hermate-test` 以外のメンバーを含むグループへの作成・送信・停止・承認・続行・やり直し・破棄・解散は `groups-api.ts` で止め、その旨を表示する。サーバーは同じ Profile を 2 回メンバーにできないので、テスト中はグループを作れない（新規作成画面に理由を出す）。既存のグループは読み取りで表示できる。
- **Computer Use**: `display.status` / `display.thumbnail` は `readRpc`、`display.start` / `stop` / `observe` / `lease.acquire` / `lease.release` は `writeRpc`。`display.observe` の `path` に `?display_ticket=<30 秒・1 回限りのチケット>` を付けて `/api/display/ws` に WebView からつなぐ（WebView の `baseUrl` はゲートウェイと同じ Origin。dev-attach 時は `http://127.0.0.1:9120`）。切断コード 4401 はチケットを取り直して再接続、4001 は画面停止、4000 は操作権がほかの人に移ったので閲覧に戻して再接続。
- RFB は SecurityType None、Raw / CopyRect / DesktopSize だけ（Tight などの圧縮は使わないので、LAN 向け）。入力（ポインタ・キー）は操作権を持っているときだけ送る。自分の操作権は `viewer_hash`（`SHA-256(viewer_id)` の先頭 12 桁）で判定し、画面を離れるときに返す。
- 省いたもの: モックの通知・お気に入り・フォルダ（D-GroupDetail）、「いましていること」と自動で開くスイッチ（D-Computer）は対応する API が無い。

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
