# hermate

Hermes Agent をスマートフォンから使うためのパーソナル AI アプリ（React Native / Expo）。

**Phase 0（接続・互換性の技術検証）と経路 C 認証検証（Issue #4）は完了**。Phase 1A（Issue #8）でアプリ基盤を作った。いまのアプリでできるのは、サインイン（パスワードログイン経路 C）、接続できないときの画面（`Offline`）、設定・接続先・このアプリについて、3 タブ（チャット / Bot / コネクタ）と履歴ドロワーの骨格まで。会話・Bot・ルーティンなどの中身は Wave 2（1B / 1C / 1D）で作る。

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
bun poc/test-client-lifecycle.ts  # 偽の Gateway で HermesClient を検証（Cookie 保存・再接続ごとの新チケット・401・書き込みガード・サインアウト）
bun poc/test-theme-contrast.ts  # One Half トークンが build.py と一致し、文字の組み合わせが 4.5:1 以上か
bun poc/test-routines-inbox.ts  # ルーティンの命名・スケジュール・実行履歴と、受信トレイの既読・承認（偽のクライアントで RPC の形とガードも確認）
npx expo export --platform android --output-dir /tmp/hermate-export-check && rm -rf /tmp/hermate-export-check  # JS バンドルの確認
bash scripts/dev-attach.sh      # 開発用: `adb reverse` + `hermate-test` 限定のチケットで接続（チケットはログに出さない）
```

- `src/hermes/vendor/` は Hermes 公式の `apps/shared` から無改造でコピーしたもの（MIT、`VERSION` に記録したコミット）。更新するときは `scripts/sync-hermes-shared.sh` を使う。手では編集しない。
- 書き込み（送信・停止など）は、接続先が `hermate-test` のときだけ許可している。スイッチは `src/hermes/transport/client.ts` の `TEST_PROFILE_ONLY` の 1 か所（PoC の `chat.ts` も同じ方針）。有効な間は次のとおり。
  - WS のチケットは `hermate-test` 専用（`/api/webapp/socket-ticket?socket=gateway&profile=hermate-test`）。
  - `writeRpc` は宛先（`profile`、`profiles.*` では `name`）が `hermate-test` のときだけ送る。`readRpc` は読み取りのメソッド（`*.list` / `*.describe` / `*.info` など）しか送らない。
  - HTTP の書き込み（GET / HEAD 以外）は送らない。Wave 2 で必要になったら、ルートごとに宛先を確かめる処理を足す。

## アプリの構成（Phase 1A）

| 場所 | 中身 |
| --- | --- |
| `src/theme/` | One Half Light / Dark のトークン（`design/mock/build.py` から移植）。テーマはシステム / ライト / ダークを選べる（`useTheme()`） |
| `src/components/` | 共通部品（`AppIcon`、`BotFace`、`ScreenHeader`、`Card`、`ListRow`、`AppSwitch`、`SegmentedControl`、各ボタン、`BottomSheet`、`ConfirmDialog`、`EmptyState`、`FloatingTabBar` など）。色はテーマのトークンだけを使う |
| `src/hermes/transport/client.ts` | `HermesClient`。サインイン・Cookie の保存・再接続（毎回新しいチケット）・401 での `auth_expired`・サインアウト・RPC / HTTP をまとめる。React Native に依存しない |
| `src/hermes/client-context.tsx` | `HermesClientProvider`、`useHermesClient()`、`useAuthState()`、`useProfiles()`。開発用の `hermate://dev-attach` もここで受ける |
| `src/storage/` | `auth-store.ts`（接続先・ユーザー名・Cookie を `expo-secure-store` に保存。パスワードは保存しない）、`prefs-store.ts`（テーマ・既定のモデル・通知の設定を AsyncStorage に保存） |
| `src/navigation/` | `types.ts`（`RootStackParamList` / `MainTabParamList`。Wave 2 の画面のルートも定義済み）、`AppNavigator.tsx`（接続状態で画面を切り替える。Wave 2 の画面はいまは `PlaceholderScreen`） |
| `src/features/` | `auth/`（SignIn・Offline）、`settings/`（Settings・Server・About）、`chat/`（Home と履歴ドロワーの骨格）、`bots/`・`connectors/`（タブの仮の画面） |

Bot ライブラリ（`D-Library`）と音声会話（`D-ChatVoice`）は対象外のため、ルートも入口も作っていない。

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
- Bot タブの注意ドットは `useInbox()` を使っている間だけ更新される。タブのそばで常に更新するには、Bot タブ（1C）で `useInboxSummary()` を呼ぶ。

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
