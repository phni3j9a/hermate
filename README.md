# hermate

Hermes Agent をスマートフォンから使うためのパーソナル AI アプリ（React Native / Expo）。

**Phase 0（接続・互換性の技術検証）・経路 C 認証検証（Issue #4）・Phase 1（基本クライアント: 1A 基盤 #8 / 1B 通常 Chat #10 / 1C Bot #11 / 1D ルーティン＆受信トレイ #12）まで実装完了**（現在は `TEST_PROFILE_ONLY` ガードにより `hermate-test` 限定）。サインイン（パスワードログイン経路 C）、通常 Chat（履歴・検索・アーカイブ・ストリーミング・Markdown・ツール詳細・承認/質問・モデル選択）、Bot 一覧・正規 Bot Chat・詳細/編集・アバター・スキル/ツール/MCP、ルーティン（一覧・作成・実行履歴）、受信トレイ（既読共有・承認待ち）、設定・オフライン画面が揃っている。**Phase 2A-2（Android Push のアプリ側、#18）** として、パッケージ名を `app.hermate` に確定し、Push のペアリング・E2E 暗号化プレビューの復号（アプリ終了中も）・D-Push 画面・通知タップの遷移を実装した（実機での受信確認は未了）。次は Push の実機確認、Phase 1 の実機試用・本番 Profile 解禁判断、および Phase 2 の残り（添付/音声入力・Connectors/MCP/Vault・Computer Use・グループ）。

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
npx expo run:android            # Pixel 3 などの実機に開発ビルドを入れる（app.hermate。Firebase の設定は下の「Push」）
npm run typecheck
bun poc/test-chat-guard.ts      # 偽の Gateway で、テスト Profile 以外への書き込みが拒否されることを確認
bun poc/test-cookie-jar.ts      # CookieJar（Set-Cookie 分割・ローテーション・削除）と GatewaySession の単体テスト
bun poc/test-client-lifecycle.ts  # 偽の Gateway で HermesClient を検証（Cookie 保存・再接続ごとの新チケット・401・書き込みガード・サインアウト）
bun poc/test-theme-contrast.ts  # One Half トークンが build.py と一致し、文字の組み合わせが 4.5:1 以上か
bun poc/test-routines-inbox.ts  # ルーティンの命名・スケジュール・実行履歴と、受信トレイの既読・承認（偽のクライアントで RPC の形とガードも確認）
bun poc/test-bots-logic.ts      # BotMeta の CAS 再試行、一覧のセクション分け・絞り込み・未読、正規 Bot Chat の開き方、ルーティン配信の判定（N-3）
bun poc/test-chat-logic.ts      # 通常 Chat の Markdown 解析・履歴グループ分け・スレッド状態・承認/質問・再接続・submission 冪等性
bun poc/test-push-client.ts     # Push: privacy.py と同じ暗号ベクトル・改ざん検出、push-open リンク、/pair 書き込みガード、/pair とリレー API、D-Push の流れ
bun poc/test-connectors-mcp.ts  # Connectors / MCP: RPC の形と書き込みガード、ブラウザ認可のポーリング（完了・取り消し・時間切れ）、API キーの伏せ字、絞り込み・表示
bun poc/test-groups-computer.ts  # グループ / Computer Use: groups.* と display.* の RPC の形・書き込みガード（メンバー構成のガードを含む）、タイムライン・対応待ちの解釈、中継 URL と切断コードの分類、RFB クライアント（分割したバイト列・閲覧専用時は入力を送らない）
npx expo export --platform android --output-dir /tmp/hermate-export-check && rm -rf /tmp/hermate-export-check  # JS バンドルの確認
bash scripts/dev-attach.sh      # 開発用: `adb reverse`（9120 と、リレー用の 9125）+ `hermate-test` 限定のチケットで接続（チケットはログに出さない）
```

- `src/hermes/vendor/` は Hermes 公式の `apps/shared` から無改造でコピーしたもの（MIT、`VERSION` に記録したコミット）。更新するときは `scripts/sync-hermes-shared.sh` を使う。手では編集しない。
- 書き込み（送信・停止など）は、接続先が `hermate-test` のときだけ許可している。スイッチは `src/hermes/transport/client.ts` の `TEST_PROFILE_ONLY` の 1 か所（PoC の `chat.ts` も同じ方針）。有効な間は次のとおり。
  - WS のチケットは `hermate-test` 専用（`/api/webapp/socket-ticket?socket=gateway&profile=hermate-test`）。
  - `writeRpc` は宛先（`profile`、`profiles.*` では `name`）が `hermate-test` のときだけ送る。`readRpc` は読み取りのメソッド（`*.list` / `*.describe` / `*.info` など）しか送らない。
  - HTTP の書き込み（GET / HEAD 以外）は送らない。例外は Push のペアリング `/api/plugins/hermes-mobile-app-connector/pair?profile=hermate-test` への `POST` / `DELETE` だけ（パスとクエリを文字どおり比較する `isTestHttpWrite`）。

## アプリの構成（Phase 1A）

| 場所 | 中身 |
| --- | --- |
| `src/theme/` | One Half Light / Dark のトークン（`design/mock/build.py` から移植）。テーマはシステム / ライト / ダークを選べる（`useTheme()`） |
| `src/components/` | 共通部品（`AppIcon`、`BotFace`、`ScreenHeader`、`Card`、`ListRow`、`AppSwitch`、`SegmentedControl`、各ボタン、`BottomSheet`、`ConfirmDialog`、`EmptyState`、`FloatingTabBar` など）。色はテーマのトークンだけを使う |
| `src/hermes/transport/client.ts` | `HermesClient`。サインイン・Cookie の保存・再接続（毎回新しいチケット）・401 での `auth_expired`・サインアウト・RPC / HTTP をまとめる。React Native に依存しない |
| `src/hermes/client-context.tsx` | `HermesClientProvider`、`useHermesClient()`、`useAuthState()`、`useProfiles()`。開発用の `hermate://dev-attach` もここで受ける |
| `src/storage/` | `auth-store.ts`（接続先・ユーザー名・Cookie を `expo-secure-store` に保存。パスワードは保存しない）、`prefs-store.ts`（テーマ・既定のモデル・通知の設定を AsyncStorage に保存） |
| `src/navigation/` | `types.ts`（`RootStackParamList` / `MainTabParamList`）、`AppNavigator.tsx`（接続状態で画面を切り替え、Phase 1 全ルートを実装画面へ接続） |
| `src/features/` | `auth/`（SignIn・Offline）、`settings/`（Settings・Server・About）、`chat/`（Phase 1B、下記）、`bots/`（Phase 1C、下記）、`routines/`・`notifications/`（Phase 1D、下記）、`connectors/`（Phase 2C-1、下記）、`groups/`・`computer/`（Phase 2D、下記） |

Bot ライブラリ（`D-Library`）と音声会話（`D-ChatVoice`）は対象外のため、ルートも入口も作っていない。

## 通常 Chat（Phase 1B）

| 場所 | 中身 |
| --- | --- |
| `src/features/chat/logic/` | React Native に依存しない通常 Chat のロジック。`api.ts`（HTTP 履歴・検索、WS `session.create/resume/transcript/detach/mutate`、`prompt.submit` 冪等再送、`approval.respond`、`clarify.respond`、`model.options`、`profiles.configure`）、`history.ts`（ピン留め・日付グループ分け）、`markdown.ts`（軽量 Markdown パーサー）、`thread.ts`（スレッド状態 reducer・再接続計画・停止世代管理） |
| `src/features/chat/` | `HomeScreen`、`HistoryDrawer`、`ChatThreadScreen`（`thread/` 配下に Markdown・ツール詳細シート・承認/質問カード・エラーバナー・入力バー）、`ChatSearchScreen`、`ArchiveScreen`、`ModelPickerScreen`（アプリ既定・Bot 個別モデル両対応） |

- 履歴一覧・検索は HTTP `GET /api/sessions` / `/api/sessions/search`（dev-attach 時は `session.list` へフォールバック）。リネーム・ピン留め・アーカイブ・削除・モデル/思考変更は `session.mutate`（`revision_conflict` リトライ・`expected_generation` フェンス付き）。
- `prompt.submit` の成否が不明なときは自動再送せず `'uncertain'` として表示し、ユーザー操作で同一 `submission_id` による冪等リプレイを行う。
- テスト中（`TEST_PROFILE_ONLY`）は `hermate-test` のみを対象にする。

## ルーティンと受信トレイ（Phase 1D）

| 場所 | 中身 |
| --- | --- |
| `src/hermes/routines/` | `routine-format.ts`（`[bot:<profile>] <題名>` の命名、スケジュール文字列と日本語の要約、回数の上限、送信先、実行履歴の正規化と週ごとの分類）、`routines-api.ts`（一覧・作成・一時停止/再開・削除・実行履歴・実行の出力）。React Native に依存しない |
| `src/features/routines/` | `Routines`（一覧・有効/一時停止・詳細シート・削除）、`RoutineNew`（作成）、`RoutineRuns`（実行履歴）の画面と `useRoutines()` |
| `src/features/notifications/` | `Inbox` の画面、`useInbox()`（`inbox.list` / `inbox.read`、承認待ち、Bot タブの注意ドット）、`useInboxSummary()` |

- 一覧は HTTP `GET /api/cron/jobs?profile=`（dev-attach で HTTP が無いときは `cron.manage list`）。作成・一時停止・再開・削除は `cron.manage`。一時停止・再開・削除はジョブ ID を `name` に入れる（v0.23.6 の実装）。
- 「1 回」は `in 30m` の形で作る。v0.23.6 は `30m` だけだと繰り返しの間隔として扱う。
- 実行履歴は HTTP だけ（dev-attach では表示できない旨を出す）。実行の出力は `session.transcript` の最後の応答。
- 受信トレイの既読は `inbox.read`（サーバー側の既読位置なので Desktop と共有される）。対応待ちは、その Profile の `session.active_list` で `waiting` のセッションに `approval.pending` を問い合わせる。回答は `session.resume`（メッセージなし）→ `approval.respond` → `session.detach`。
- テスト中（`TEST_PROFILE_ONLY`）は、どの画面も `hermate-test` だけを読み書きする。
- Bot タブの注意ドットは `useInbox()` を使っている間だけ更新される。Bot タブ（1C の `BotsScreen`）が `useInbox()` を使うので、Bot タブを一度開いた後は常に更新される。

## Bot（Phase 1C）

| 場所 | 中身 |
| --- | --- |
| `src/hermes/bots/` | React Native に依存しない Bot のロジック。`bot-meta.ts`（`ui_meta["hermes-bots"]` の BotMeta。Desktop の `types.ts` と互換。`profiles.configure` の CAS 保存は競合したら `profiles.list` を読み直して 1 回だけ再試行し、`applied.ui_meta` で成否を判定）、`roster.ts`（お気に入り / フォルダ / 未分類 / 非表示への振り分け、実行中・要対応の絞り込み、時刻の表示）、`local-state.ts`（端末だけに置くフォルダの一覧と順序、Bot ごとの通知、未読の基準、セクションの開閉、最近の検索）、`canonical-chat.ts`（正規 Bot Chat を開く手順と、履歴の行の判定） |
| `src/features/bots/` | `Bots`（一覧・長押しメニュー・フォルダ）、`BotSearch`、`BotChat`、`BotDetail`、`BotEdit`（作成と編集）、`Avatar`、`Skills` の画面と、Bot 用の部品・フック（`bots-store.ts`、`bot-actions.ts`、`use-bot.ts` など） |

- 一覧は `profiles.list`。実行中は Bot ごとの `session.list`（`include_hidden`）で正規 Bot Chat の `running` を見る。要対応は 1D の `useInbox()` の承認待ちと、Bot Chat で見た承認・質問のイベントを合わせる。ヘッダーの「実行中 / 要対応」は受信トレイを開く。
- フォルダの所属・お気に入り・非表示は BotMeta（`sectionId` / `sectionName` / `pinned` / `hidden`）としてサーバーに保存し、Desktop と共有する。空のフォルダと並び順は Desktop と同じく端末だけに保存する（OPEN-07）。Bot Chat の未読は端末だけで数える（開いた時点の `canonical_session.message_count` を基準にする）。
- Bot Chat は `canonical_session.resolved_id || id` を `session.resume`、無ければ `session.create {title: "Bot Chat", hidden, follow_profile_config}`（"already in use" なら一覧を読み直して勝者を開く）。履歴は `session.transcript`（最新 50 件、上にスクロールで続きを読む）。自分の送信は `admission_id` でストリーミングと停止を絞り、ほかの端末やルーティンのターンは完了時に履歴を読み直して表示する。
- **N-3**: cron の `deliver: bot-chat` の結果は、Bot Chat に `role: user`・`display_kind: internal_notification` の行（本文が `[Cronjob "<ジョブ名>" output — scheduled job, not the user. …]`）として入る。hermate はこれを利用者の発言として出さず、ルーティン名のバッジ（タップでルーティン一覧）を付けた Bot 側の返答としてまとめる。
- アイコンは `profiles.set_asset`（PNG、2,000,000 バイト以下に縮小）。BotMeta に画像は入れない。生成は `image.generate`、写真は `expo-image-picker`（15 MB まで）→ `expo-image-manipulator`。
- スキル・ツール・MCP は `profiles.describe` を読み、`profiles.configure` の `disabled_skills` / `enabled_toolsets` / `enabled_mcp_servers`（どれも全体を置き換える）で切り替える。ツールを全部オフにすると既定のツールに戻る。
- テスト中（`TEST_PROFILE_ONLY`）は、`hermate-test` 以外の Bot への変更・送信・作成・複製はガードで止まり、その旨をトーストで出す（Bot Chat は読み取りだけになる）。Bot の削除（HTTP `DELETE /api/profiles/<name>`）は確認ダイアログの後、テスト中は送らずに「テストモード中は Bot を削除できません」と出す。
- 対象外: Bot ライブラリ（`D-Library`）。コンピューター（`D-Computer`）とグループ（`D-Group*`）は Phase 2D（下記）。一覧の送り先つき入力欄、Bot Chat の添付・音声入力、MCP サーバーの追加（`D-McpAdd`）は後の Phase で作る。

## Push（Phase 2A-2）

| 場所 | 中身 |
| --- | --- |
| `src/hermes/push/` | React Native に依存しない Push のロジック。`crypto.ts`（公式プラグインの `push/privacy.py` と互換な AES-256-GCM。`@noble/ciphers`）、`api.ts`（Gateway `/pair` と自前リレーの `/devices/*`、リレー URL の既定値と検証）、`service.ts`（D-Push の確認・開始・停止・テスト通知・再登録の流れ）、`deep-link.ts`（`hermate://push-open?…` の検証と遷移先）。`store.ts` だけは RN 用（`expo-secure-store` とネイティブの `HermatePushNative`） |
| `src/features/notifications/` | `PushSettingsScreen`（D-Push）、`use-push.ts`（画面用フック、設定画面の「有効 / 未設定」、通知タップの遷移、起動時とトークン更新時のリレー再登録） |
| `plugins/withHermatePush.js` | Config Plugin。prebuild で Kotlin（`plugins/hermate-push/kotlin/`）を `android/` に入れる。`HermateFirebaseMessagingService` がアプリ終了中でも data-only FCM を受け、Android Keystore で守った `preview_key` で復号して通知を出す |

- **Firebase**: `google-services.json` はリポジトリに入れない。`HERMATE_GOOGLE_SERVICES_FILE`、無ければ `~/.config/hermate/google-services.json` があるときだけ `app.config.js` が設定に入れる（無い環境でもビルドはできるが、Push は使えない）。
- **リレー URL**: D-Push の「リレー」で変えられる。既定は、USB 開発（`adb reverse`）なら `http://127.0.0.1:9125`、tailnet の `https://<host>:8444` なら `https://<host>:8445`。
- **ペアリング**: 経路 C（パスワード）でサインインしているときだけできる（dev-attach には HTTP のセッションが無い）。テスト中は `hermate-test` だけ。「この端末への通知を止める」は、リレーの端末登録と Gateway のペアリングを消し、端末の鍵も消す。
- **ビルドの注意**: この Mac mini の `java-21-openjdk` には `javac` が無く、Gradle の toolchain 自動検出がそれを選ぶと失敗した。prebuild した `android/` の Kotlin コンパイル確認（`./gradlew :app:compileDebugKotlin`）は `JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64` と `-Dorg.gradle.java.installations.auto-detect=false` で通っている。

## コネクタと MCP（Phase 2C-1）

| 場所 | 中身 |
| --- | --- |
| `src/hermes/connectors/` | React Native に依存しないロジック。`connectors-api.ts`（`connectors.*` / `mcp.*` の呼び出し、アプリ接続と MCP OAuth のブラウザ認可フロー、API キーの伏せ字、エラーの日本語化）、`connectors-format.ts`（状態の表示、カテゴリと検索、アプリ一覧の結合、許可ルールの読み取り、別名の形式） |
| `src/features/connectors/` | `ConnectorsScreen`（タブ。D-Connectors / D-ConnectorsEmpty）、`CatalogScreen`（D-Catalog）、`AppDetailScreen`（D-AppDetail）、`McpAddScreen`（D-McpAdd）、`McpDetailScreen`（D-McpDetail）、`use-connectors.ts`（読み込み・キャッシュ・接続フローのフック） |

- アプリ（Nous 経由のホスト型コネクタ）は `owner: {type: 'account'}` で扱う。つなぐ・再接続は `connectors.connect` → `connect_url` をアプリ内ブラウザ（`expo-web-browser`）で開く → `connectors.operation.status` をポーリング。やめる・時間切れは `connection.respond`（`settled_by: continue`）で待機を終えるだけで、できかけのアカウントは自動では消さない（「このアカウントを外す」で消す）。
- アカウントの呼び名は Gateway の形式（半角英小文字・数字・ハイフン、32 文字まで）。2 つ目以降のアカウントは呼び名を付けて追加する。「既定のアカウント」を設定する RPC は無いので出していない。
- Bot に許可する操作は `connectors.policy` の member レイヤーだけを変える（org / role レイヤーで止められた操作は変えられない表示）。
- `connectors.list` と `connectors.tools` はサーバー側で書き込みを伴うため、名前は読み取りでも `writeRpc`（`hermate-test` 限定）で送る。
- MCP の OAuth は `mcp.servers.oauth.start` → ブラウザ → `mcp.servers.oauth.poll`。Gateway のリダイレクト先は Gateway 側の `127.0.0.1` で端末からは届かないため、ブラウザに出たアドレスを貼り付けて `mcp.servers.oauth.callback` で中継する。
- MCP サーバーの有効 / 無効やツールごとの切り替えは RPC が無いので出していない。パスワードと鍵（`D-Vault` など）は Phase 2C-2。

## グループと Computer Use（Phase 2D）

| 場所 | 中身 |
| --- | --- |
| `src/hermes/groups/` | React Native に依存しないロジック。`groups-api.ts`（`groups.*` の呼び出しと、テスト中のメンバー構成ガード）、`group-format.ts`（`groups.log` のイベントから会話の行を作る、対応待ち（承認・続行・やり直し・破棄）の解釈、リーダー・宛先の表示） |
| `src/features/groups/` | `GroupScreen`（D-Group）、`GroupNewScreen`（D-GroupNew）、`GroupDetailScreen`（D-GroupDetail）、`use-room.ts`（`groups.state` / `groups.log` の差分読み込み、`groups.changed` とポーリングでの更新）、`group-parts.tsx` |
| `src/hermes/computer/` | `display-api.ts`（`display.*` の呼び出し、中継 URL、切断コードの分類、操作権の判定）、`rfb-html.ts`（WebView に入れる自己完結の RFB 3.8 クライアント。外部への読み込みなし） |
| `src/features/computer/` | `ComputerScreen`（D-Computer）。Bot 詳細の「コンピューター」から開く |

- **グループ**: 読み取りは `groups.list` / `groups.state` / `groups.log` / `groups.capabilities`（`readRpc`）、それ以外は `writeRpc`。`groups.context` は名前が読み取り風でも設定の書き込みなので `writeRpc` で送る。送信は `{ text, attachments: [], thread_id: event_id }`、宛先は本文の `@handle` / `@all`（Desktop と同じ）。`room_id` / `event_id` は UUID で、送信の再試行は同じ `event_id` を使う。
- 「リーダー」は `groups.context` の `routing: 'lead'` と `lead_member_id`。目的・共有メモだけを保存するときは `routing` / `lead_member_id` を送らない（ほかの端末の変更を上書きしない）。`groups.promote` / `groups.demote` はメンバーの役割ではなく、ルームを管理するゲートウェイの移動（連携用）なので、Desktop と同じく画面には出さず API だけ用意した。
- **テスト中（`TEST_PROFILE_ONLY`）**: メンバーのターンは各メンバーの Profile で動くため、`hermate-test` 以外のメンバーを含むグループへの作成・送信・停止・承認・続行・やり直し・破棄・解散は `groups-api.ts` で止め、その旨を表示する。サーバーは同じ Profile を 2 回メンバーにできないので、テスト中はグループを作れない（新規作成画面に理由を出す）。既存のグループは読み取りで表示できる。
- **Computer Use**: `display.status` / `display.thumbnail` は `readRpc`、`display.start` / `stop` / `observe` / `lease.acquire` / `lease.release` は `writeRpc`。`display.observe` の `path` に `?display_ticket=<30 秒・1 回限りのチケット>` を付けて `/api/display/ws` に WebView からつなぐ（WebView の `baseUrl` はゲートウェイと同じ Origin。dev-attach 時は `http://127.0.0.1:9120`）。切断コード 4401 はチケットを取り直して再接続、4001 は画面停止、4000 は操作権がほかの人に移ったので閲覧に戻して再接続。
- RFB は SecurityType None、Raw / CopyRect / DesktopSize だけ（Tight などの圧縮は使わないので、LAN 向け）。入力（ポインタ・キー）は操作権を持っているときだけ送る。自分の操作権は `viewer_hash`（`SHA-256(viewer_id)` の先頭 12 桁）で判定し、画面を離れるときに返す。
- 省いたもの: モックの通知・お気に入り・フォルダ（D-GroupDetail）、添付・検索（D-Group）、「いましていること」と自動で開くスイッチ（D-Computer）は対応する API が無い。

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
