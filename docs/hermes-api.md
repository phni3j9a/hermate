# Hermes API 調査メモ（Phase 0）

hermate が利用する Hermes Gateway の接続・認証・RPC・イベントの調査結果。要件書 v0.1（`f47df1c`）にあった API 調査メモを、実際に稼働しているバージョンで検証し直したもの。

確度は次の 3 段階で表記する。

- **実機確認**: 稼働中の Gateway に対して実際に確認した。
- **ソース確認**: 対象コミットのソースで確認した。動作は未検証。
- **未確認**: 推測を含む、または未調査。

## 1. 対象バージョン

| 項目 | 値 | 確度 |
|---|---|---|
| 稼働中 Hermes | `Hermes Agent v0.23.6 (2026.9.24) · stable`、install method: git | 実機確認（`hermes --version`） |
| 対象コミット | `a6d60eda2aa6d0bf59189a79647ca8e35600a141`（tag `v0.23.6`） | 実機確認（`gateway_state.json` の `code_sha`） |
| 比較対象 `main` | `455e3b1c64e2`（2026-12-04）。v0.23.6 より 1676 コミット先行 | ソース確認 |
| Gateway の runtime protocol | `hermes-gateway-v1`、`runtime_protocol: 1` | 実機確認（`hermes gateway attach --json`） |
| Gateway の capability | attach 時: `durable-admission-v1`, `event-replay-v1`, `session-authority-v1`。`runtime.describe` では 13 件 | 実機確認 |

**提案**: Phase 0〜1 は **v0.23.6 に固定**して検証・実装する。要件書 v0.1 の API メモは `main` を基に書かれており、主要ファイルの blob が v0.23.6 と異なる（下表）。main に追従するかどうかは [open-questions.md](open-questions.md) の D-1 で判断する。

| ファイル | v0.23.6 と main |
|---|---|
| `apps/desktop/src/plugins/hermes-bots/canonical-chat.ts` | 差分あり。main はオープン失敗時の原因分類などを追加 |
| `.../hermes-bots/data.ts`, `profile-ops.ts`, `cron.tsx` | 差分あり（Portal 反映、メタデータ再調停、表示変更） |
| `.../hermes-bots/types.ts`, `screen-connection.ts`, `store/native-notifications.ts` | 同一 |
| `tui_gateway/methods_profiles.py` | 差分あり。main は configure 前に「ユーザー設定を無視する状態」での書き込みを拒否 |
| `tui_gateway/methods_vault.py` | 差分あり（`vault.source.set` の事前拒否 2 行） |
| `tui_gateway/methods_tools.py` | 差分あり（約 218 行） |
| `methods_session.py`, `methods_prompt.py`, `methods_groups.py`, `methods_connectors*.py` | 同一 |
| `apps/shared/src/gateway-contract.openrpc.json` / `.generated.ts` | 差分あり（+413 / +70 行） |

## 2. 一次情報: 生成済み API 契約

RPC の正式な定義は、手書きの表ではなく **生成済みの OpenRPC 契約**を使う。

- `apps/shared/src/gateway-contract.openrpc.json`: `scripts/gen_gateway_contracts.py` が `tui_gateway/contracts/` から生成する。v0.23.6 の内訳は次のとおり。
  - `methods`: 265 件（通常の tui_gateway メソッド）
  - `x-canonical-methods`: 56 件（Gateway 本体の Session Authority が同名メソッドを上書きするもの、または固有のもの）
  - `x-server-requests`: 16 件（サーバーからクライアントへの要求）
  - `x-notifications`: 80 件（イベント）
  - `components.schemas`: 922 件
- `apps/shared/src/gateway-contract.generated.ts`: 上記の TypeScript 型。RN でもそのまま型として使える候補。

### 2.1 2 つの実装層（重要）

`hermes gateway run` が提供する `/api/ws` では、`session.*` と `prompt.*` の多くを **`gateway/session_controls.py`**（Session Authority、`session-authority-v1`）が処理する。`tui_gateway/methods_session.py` の同名メソッドとは仕様が異なる。

その他のメソッド（`profiles.configure`、`cron.manage`、`connectors.*` など）は、`tui_gateway/methods_*.py` 側の実装が使われるとみている（未確認: 振り分けの全容は未追跡）。

実機で確認した違い（テスト Profile での書き込み検証を含む。§5 参照）:

- **`session.list` の `scope`**:
  - `live`（既定）は、Session Authority が管理する通常のセッションを返す。テスト Profile で作ったセッションはここに出た。
  - `stored` は、Session Authority 以前の「旧ローカル行」だけを、それを引き継げる native 接続に返す（`gateway/session_listing.py::stored_picker_sessions`）。default Profile では 8 件（hidden 込み 9 件）、テスト Profile では 0 件だった。
  - **Chat の履歴一覧として `scope:"stored"` を使うのは誤り**（Phase 0 前半の記述を訂正）。公式 Desktop は HTTP の `GET /api/sessions`（全 Profile なら `GET /api/profiles/sessions`）で一覧を取る（`apps/desktop/src/api/sessions.ts`）。
- **`session.title` が無い**: Session Authority の接続では提供されていない（`-32601 unknown_method`）。旧 `session.history/delete/set_hidden/archive` も Session Authority 側の一覧（`x-canonical-methods`）には無い。
- **タイトル付きの `session.create`**: 同じタイトルの既存セッションがあればそれを返し、無ければ作成して命名する。この処理はオーナー単位のロックの下で一度に行われる（`gateway/session_controls.py::_create`）。
  - **通常の Chat 作成ではタイトルを渡さない**。渡すと既存セッションが再利用される。実際に検証スクリプトの再実行で同じセッションが使い回された。
- **ID**: `session_id` と `stored_session_id` は同じ値になる（`local-…`）。
- **`prompt.submit` の応答**: `{status:"queued", execution_generation:null}` だった。`session.interrupt` に必要な世代番号は、ターンのイベント（`message.start` / `message.delta` などに付く `execution_generation`）から取る。

## 3. 接続と認証

### 3.1 エンドポイント

| 項目 | 内容 | 確度 |
|---|---|---|
| Listener | Gateway 自身の HTTP listener（uvicorn、Webapp = ブラウザ版 Desktop を配信）。`webapp.enabled/host/port/public_url` で設定（`gateway/webapp_listener.py`） | ソース確認 |
| 構成例 | `webapp: {enabled: true, host: 127.0.0.1, port: 9120, public_url: https://hermes.example.ts.net:8444}`。`tailscale serve` で HTTPS `:8444`（tailnet 限定）を `127.0.0.1:9120` へ中継 | 実機確認 |
| 公開状態 API | `GET /api/status`（認証不要）→ `version: "0.23.6"`, `auth_required: true`, `auth_providers: ["basic"]`, `auth_flows: ["cookie", "native_pkce"]` | 実機確認（loopback と tailnet URL の両方） |
| JSON-RPC WS | `GET /api/ws`。Sec-WebSocket-Protocol に `hermes-gateway-v1` と `hermes-gateway-ticket.<ticket>` を指定（`?ticket=` も可） | 実機確認（attach 経路） |
| 画面中継 WS | `/api/display/ws?display_ticket=...`（`hermes_cli/web_routers/display.py`）。profile の RFB Unix socket を WebSocket バイナリに中継する | ソース確認 |

### 3.2 認証経路

| 経路 | 手順 | 使う主体 | 確度 |
|---|---|---|---|
| A. ローカル同一ユーザー | `hermes gateway attach --json` → `url` と `protocols`（30 秒・1 回限りのチケット）→ WS | CLI / Ink / 本 PoC | **実機確認** |
| B. SSH 経由 | `hermes gateway tickets --serve`（stdin/stdout）でチケットを取得し、loopback ポートを転送 | 公式 Desktop の SSH 接続で使用を確認（`~/.hermes/desktop-ssh/*/backend.lock.json`） | ソース確認・環境確認 |
| C. パスワードログイン | `POST /auth/password-login {provider, username, password}` → セッション Cookie（12h AT + 30d RT）→ `POST /api/auth/ws-ticket`（または Profile 固定の `POST /api/webapp/socket-ticket?socket=gateway&profile=<name>`、30 秒・1 回限り）→ WS | **公式 Hermes Mobile（Android beta）**・**hermate** | **実機確認**（tailnet HTTPS および Android 実機（RN）。§5 補足 6） |
| D. RFC 8252 native PKCE | `GET /auth/native/authorize`（redirect_uri は **`http://127.0.0.1` / `[::1]` の loopback のみ**）→ ログイン → `POST /auth/native/token` → bearer access/refresh → `POST /auth/native/refresh` | 公式 Desktop のリモート OAuth モード（`apps/desktop/electron/native-oauth.ts`） | ソース確認 |
| E. デプロイ用トークン | `HERMES_DASHBOARD_SESSION_TOKEN` を bearer または `?token=` で送る | 運用者向け | ソース確認。検証時は未設定とみられる |

補足:

- **Gateway 側の上書き処理**: `gateway/run_api.py` 内のラッパーは、Gateway 独自の Webapp ゲートより前に WS の upgrade を処理する。
- **#147361**: Origin なしで loopback 以外から来た upgrade を 4403 で拒否していた不具合。v0.23.6 のコードでは修正済み（`gateway/run_api.py:534`）。
- **Tailscale serve 経由で来る接続（実機確認済み）**: Gateway からは peer が `127.0.0.1`（`native_peer=True`）に見える。
  - WS に `Origin` がある場合（RN Android OkHttp の既定）は `gateway/run_api.py:537` で即 Webapp ゲートへ渡り、`ws_host_origin_reason` が `trusted_public_hosts` で受理する。
  - WS に `Origin` がない場合は `session_ticket_store.redeem()` が `PermissionError` になった後、同じく Webapp ゲートへフォールバックして受理される。異オリジンの `Origin` は拒否される。
- **HTTP の Cookie 付き書き込み（`cookie_origin_is_allowed()`、実機確認済み）**: Gateway Webapp は `own_origin_cookie_writes=True`。`Origin` なし（ネイティブクライアント）および同一 `Origin` は 200、異 `Origin` は 403。
- **ログイン成功時に付く Cookie（実機確認済み）**: HTTPS では `__Host-` プレフィックス付きの 4 種が発行される（`hermes_session_at_<gw>` 12h、`hermes_session_rt_<gw>` 30d、`hermes_session_provider_<gw>` 30d、`hermes_webapp_signin_<gw>` 30d、いずれも `HttpOnly; Path=/; SameSite=lax; Secure`）。
  - `basic` プロバイダー（`plugins/dashboard_auth/basic/__init__.py`）でも 30 日 RT が発行され、AT 期限切れ時にミドルウェアが透過リフレッシュし新しい `Set-Cookie` を返す。
  - `POST /auth/logout` はセッション ID (`sid`) をサーバー側で即失効させて `303` リダイレクトを返す（ログアウト直後の `GET /api/auth/me` は 401）。
  - `hermes_webapp_signin_<gw>` も付くため、`hermes webapp --sign-out` を実行すると全ブラウザ・モバイルの Cookie セッションが一括失効する。
- **マルチ Profile WS ルーティング（実機確認済み）**:
  - `POST /api/auth/ws-ticket` で開いた `/api/ws` は `profile_scope: 'host'` を持ち、`_PROFILE_IMPLICIT` に含まれる各メソッド（`session.create/list/info/resume/detach/interrupt/events.since/mutate/stats/account_usage`, `prompt.submit/receipt/cancel/resolve_unknown/steer_queued/replace_queued`, `approval.respond`, `clarify.respond`）と `session.transcript` は `params.profile` 指定で対象 Profile の Authority へルーティングされる（`runtime.describe` は `profile` キーを受け付けない）。
  - `POST /api/webapp/socket-ticket?socket=gateway&profile=<name>` を使うと、接続先 Authority 自体を指定 Profile に固定したチケットを発行できる。

### 3.3 WS のフレーム

- JSON-RPC 2.0。
  - 要求: `{"jsonrpc":"2.0","id":1,"method":"profiles.list","params":{}}`
  - 応答: `result` または `error`。
- イベントは `{"method":"event","params":{"type":"<name>","payload":{...}}}` の形で届く。
- 最初のフレームは `gateway.ready` で、payload のキーは `change_events, heartbeat, replay_epoch, session_authority, skin`（実機確認）。
- サーバーからクライアントへの要求（`approval`, `clarify`, `secret`, `sudo` など、`x-server-requests` 参照）は JSON-RPC の request として届く。
  - tui_gateway 側には、`client.capabilities` で `server_requests: true` を宣言していないと即時失敗する経路がある（`tui_gateway/server_requests.py`）。
  - 未確認: Session Authority 側でも同じかどうか。

## 4. 機能別 RPC

[C] は `x-canonical-methods`（Session Authority の仕様）。引数・応答の完全な定義は OpenRPC を参照。

### 4.1 ランタイム・Profile・Bot

| メソッド | 主な引数 → 応答 | 確度・備考 |
|---|---|---|
| `runtime.describe` [C] | `{}` → `instance_id, profile_id, authority_epoch, capabilities[], session_create{sources, parameters}, skin` | 実機確認 |
| `gateway.capabilities` | `{}` → `{per_session_exclusive_submit: true}` | 実機確認 |
| `profiles.list` [C] | `profile?, include_sessions?` → `profiles[], bot_mode_protocol, install_id` | 実機確認。下の補足を参照 |
| `profiles.describe` | `name` → `soul, model, skills, toolsets, mcp_servers` | ソース確認 |
| `profiles.create` | `name, description, clone_from, clone_all, clone_channels, soul, model, provider, ...` → `ok, name, path, mirrored, warnings` | ソース確認。複製は `clone_from` を使う。`clone_channels` は明示指定（既定では Bot token を複製しない） |
| `profiles.configure` | `name, ui_meta, ui_meta_expected_revisions, soul, description, model, provider, disabled_skills, enabled_toolsets, enabled_mcp_servers` → `ok, applied{...}` | ソース確認。下の補足を参照 |
| `profiles.get_asset` / `set_asset` | `name, asset:"avatar", data / clear` | ソース確認。PNG/JPEG/WebP、最大 2,000,000 bytes |
| Profile 削除 | WS 契約に `profiles.delete` は無い。HTTP の `DELETE /api/profiles/<name>` がある（`native-profile-registry` チケット） | ソース確認。未確認: リモートからの可否 |

`profiles.list` の補足:

- 実機の profile 行のキー: `canonical_session, description, display_name, has_avatar, is_default, last_session, model, name, path, provider, skill_count, ui_meta_revisions, worker_session`。
- `canonical_session` のキー: `id, last_active, message_count, preview, resolved_id, root_title, started_at, title`。
- `ui_meta` は空でなければ行に含まれる。現在は空なので含まれていない。

`profiles.configure` の補足:

- セクションごとに個別に適用される。成功は `applied` で判定し、`ok` だけで判断しない。
- `ui_meta` は namespace ごとの CAS で更新する。競合すると `applied.ui_meta_conflicts` が返る。
- `ui_meta` の上限は 64KB。

**正規 Bot Chat** の作り方:

- **Session Authority の Gateway で実機確認した手順**:
  1. `profiles.list` の `canonical_session.id` があれば、`session.resume` で開く。
  2. 無ければ `session.create {title:"Bot Chat", hidden:true, follow_profile_config:true}` を呼ぶ。サーバー側で「既存があれば返し、無ければ作成」が一度に行われるため、同時に 2 回作成しても同じ ID が返った。
  3. Bot Chat は既定の一覧に出ず、`include_hidden:true` のときだけ出る。
- **公式 Desktop の手順**（ソース確認、`canonical-chat.ts`）は旧 Gateway にも対応している。
  - 作成後に `session.title` で行を確定させる。
  - タイトル競合（"already in use"）が起きたら勝者を採用する。
  - title の書き込みが失敗した場合は、最初のプロンプトで行を永続化する。
  - Session Authority では `session.title` が無いため、この最後の互換処理の側を通るとみられる。
  - hermate では、上の 2 手順を基本にする。

**BotMeta**（ソース確認）:

- `profile.yaml` の `ui_meta["hermes-bots"]` に保存される。
- `pinned`, `hidden`, `sectionId`, `sectionName` はサーバー側に保存される。
- **空のセクションとセクションの並び順は Desktop のローカルにのみ保存される**（`user-sections.ts`）。
- Phase 1C の実装時にソースで確かめたこと（v0.23.6、実機では未確認）:
  - `profiles.describe` は `{name, description, soul, model: {provider, default}, skills: [{name, enabled}], toolsets: [{name, label, description, tool_count, enabled}], toolsets_pinned, mcp_servers: [{name, enabled, transport}]}`（`tui_gateway/methods_profiles.py`）。スキルの説明は返らない。
  - `profiles.configure` の `disabled_skills` / `enabled_toolsets` / `enabled_mcp_servers` は配列を渡したときだけ適用され、どれも全体の置き換え。`enabled_toolsets: []` は固定を外して既定のツールに戻す。結果は `applied.skills` / `toolsets` / `mcp_servers`。`ui_meta` は namespace ごとのマージで、値 `null` はその namespace を消す。
  - Bot の作成は `profiles.create {name, description, soul, clone_channels: false}`、複製は `clone_from`。Profile 名は `[a-z0-9][a-z0-9_-]{0,63}`、かつ予約名 `hermes, default, test, tmp, root, sudo` 以外（`hermes_cli/profiles.py` の `_RESERVED_NAMES`）。拒否は `4062`（`data.type` が `ValueError` / `FileExistsError`、本文は英語の理由）。日本語の名前は Desktop の `slugifyProfileName`（`コハル` → `u30b3-u30cf-u30eb`）で ID にし、表示名は BotMeta の `title` に入れる。
  - Profile の削除は HTTP `DELETE /api/profiles/{name}`（`hermes_cli/web_routers/profiles.py`、応答 `{ok, path}`。識別情報の整理が残ると `settlement_pending`）。
  - `GET /api/sessions/search?q=&profile=&limit=` は 1 つの Profile の DB だけを探す。結果は `{results: [{session_id（系列の先端）, lineage_root, id, snippet, role, source, session_started, last_active, title, preview, profile, ...}]}`。`snippet` の一致部分は `>>>` と `<<<` で囲まれる。
  - `image.generate {prompt, aspect_ratio}` → `{available, success, image_data（data URL）, image, error}`。

### 4.2 Session

| メソッド | 主な引数 → 応答 | 確度・備考 |
|---|---|---|
| `session.list` [C] | 引数は下の補足を参照 → `sessions[], scope, next_cursor` | 実機確認。`live` = Session Authority のセッション、`stored` = 旧ローカル行（§2.1）。行のキー: `session_id, id, title, source, started_at, message_count, running, model, ...` |
| HTTP `GET /api/sessions` | `limit ≤ 100, offset, min_messages, archived: exclude/include/only, order: recent/created, source(s), exclude_sources, profile` → `sessions[], total, limit, offset, storage` | **実機確認**。公式 Desktop の Chat 履歴一覧。hidden の Bot Chat は含まれない。ピン留めは期限外でも末尾に補われる |
| HTTP `GET /api/sessions/search` | `q, limit, profile, source` → `results[]` | **実機確認**（本文の検索でヒット）。未確認: リネーム・削除の HTTP 経路（`hermes_cli/web_routers/sessions.py`） |
| `session.create` [C] | `profile, source, title, hidden, follow_profile_config, model, provider, reasoning, toolsets, skills, request_id, ...` → `session_id, stored_session_id, messages, running, authority_epoch, replay_epoch, last_sequence, subscription_id, revision, execution_generation, pending[], prompts[], info` | ソース確認 |
| `session.resume` [C] | `session_id`（永続 ID）または `title` / `latest`, `defer_history, omit_messages` → create と同じスナップショット | ソース確認 |
| `session.transcript` [C] | `session_id, cursor, limit, order: oldest/latest, inline_images` → `rows[], next_cursor, reset, running` | ソース確認。圧縮で分かれた lineage をまたいで、ページ単位で表示行を取得できる |
| `session.info` [C] | `session_id` → 起動時ポリシー（provider, tools, skills, mcp_servers, system_prompt, ...） | ソース確認 |
| `session.mutate` [C] | 引数は下の補足を参照 → `session_id, operation, revision` | ソース確認。revision で排他し、再試行しても結果が変わらない |
| `session.detach` [C] | `session_id, subscription_id` | ソース確認。表示を閉じるときに購読を解除する |
| `session.events.since` [C] | `session_id, last_sequence, replay_epoch` → `events[], latest_seq, truncated, snapshot_required, open_requests[]` | ソース確認。再接続時の差分取得 |
| `inbox.list` / `inbox.read` [C] | `limit` → `items[{session_id, job_id, job_name, delivered_at, preview, unread, running}], unread_count` | ソース確認。cron の `deliver=inbox`。既読は session の `last_read_at` で管理され、**複数クライアント（モバイル含む）で共有**される（`gateway/session_inbox.py`） |
| 旧 `session.history/title/delete/set_hidden/archive` | tui_gateway 版 | **`session.title` は実機で -32601**（Session Authority では使えない）。それ以外も `session.mutate` / `session.transcript` / HTTP を使う前提にする |

`session.list` の引数:

- `scope: "live" | "stored"`
- `query`（検索）、`cursor`（ページング）
- `include_hidden`, `title`（完全一致）, `limit ≤ 200`, `workspace`, `picker`

`session.mutate` の引数:

- `session_id, request_id, expected_revision, operation, payload`
- `operation` は `rename, archive, sidebar`（ピン留め）, `branch, delete, rewind, reset, model, reasoning, workspace, edit_policy, compress, import`。

Chat の履歴管理（検索・ピン留め・タイトル変更・削除）との対応（ソース確認）:

- 一覧・検索: HTTP `GET /api/sessions`（Desktop の方式）。未確認: 検索パラメータ。`session.list {query}` は `scope:"stored"`（旧行）向けの検索
- ピン留め: `session.mutate operation:"sidebar"`
- タイトル変更: `operation:"rename"`
- 削除: `operation:"delete"`
- 分岐（A-3・通常 Chat の発言長押し）: `operation:"branch"`, `payload:{through_message_id}`, `expected_generation` 必須 → `{branched_session_id}`。through は**その行を含む**保存行 ID で、物理ターゲット上の有効行のみ（それ以外は `invalid_params`、実行中・キュー中は `session_busy`）。子は cwd・model を引き継ぎ、親は revision が進むだけで履歴は変わらない。境界は表示用の `session.transcript`（tool 行に `row_id` が無い）ではなく、その場で取った `session.resume` の `messages`（保存行）から決め、revision は HTTP `GET /api/sessions/{id}/mutation-snapshot?profile=` の `runtime_revision` を使い `runtime_generation` を resume 時の値と照合する。「入力を修正して別案を試す」は対象発言の直前の保存行まで分岐し（先頭発言なら同じ cwd で新規会話）、編集本文を送信。応答不明（タイムアウト・`storage_unavailable`）の再試行は同じ `request_id`・期待値を再送して二重作成を防ぐ（`persistence/authority/runtime.py` の受領キー）。破壊的な `rewind` は使わない。ソース確認（`persistence/sqlite/authority/_mutation_publish.py`）
- 未確認: その他の `operation` の `payload` の形式。

#### プロジェクトと作業フォルダ（#53、ソース確認: vendor コミット `a6d60ed`）

| メソッド / ルート | 引数 → 応答 | 備考 |
|---|---|---|
| `projects.list` | `profile` → `{projects: Project[], active_id}` | アーカイブ済みも含む。`Project` = `{id, slug, name, description, icon, color, board_slug, primary_path, archived, created_at, folders: [{path, label, is_primary, added_at}]}`（`hermes_cli/projects_db.py`） |
| `projects.for_cwd` | `profile, cwd`（省略時は Gateway の既定 cwd）→ `{project: Project \| null, cwd, branch}` | アーカイブ済みは対象外。読み取りだが `readRpc` の許可リストに合わないため hermate では `writeRpc` で送る |
| `projects.create` | `profile, name, folders, primary_path, slug, description, icon, color, board_slug, use` → `{project}` | `use` は作成後に Desktop のアクティブプロジェクトを切り替えるため hermate は送らない。同名は可（slug に `-2` など）。非アーカイブの既存 primary と同じパスは `5063`。フォルダの実在チェックはない |
| HTTP `GET /api/fs/default-cwd?profile=` | → `{cwd, branch}` | 例: `/home/alice`（= プロジェクトなし） |
| HTTP `GET /api/fs/list?path=&profile=` | → `{entries: [{name, path, isDirectory}]}` | `~` 展開・シンボリックリンク解決済みの絶対パス。ファイルも含み、フォルダ優先・名前順。`.git` `node_modules` `.venv` などと機密パスは除外。**読めないときも 200** で `{entries: [], error: "ENOENT" \| "ENOTDIR" \| "EACCES" \| strerror \| "read-error"}`（パスなし・不正は 400、ホストの読み取り制限は別の HTTP エラー）（`hermes_cli/web_routers/files.py` `fs_list`） |

- パス→プロジェクトの対応（`project_for_path`）: 非アーカイブのプロジェクトの各フォルダについて、完全一致かパス区切り境界での祖先一致を探し、最長のフォルダを採る。正規化は `expanduser` + `abspath` + 末尾区切り除去（`realpath` はしない）。
- 未登録のフォルダ: Desktop のサイドバー（`projects.tree`）は git ルートか cwd で自動のまとまりを作る。`/`・ホーム・その親・`/home`・`/Users` と `HERMES_HOME`（git ルートはその配下も）はまとめない（`tui_gateway/methods_projects.py`）。hermate は履歴のバッジで同じ規則を端末側で近似する（ホームは `/home/<user>` `/Users/<user>` `/root`、`.hermes` は配下もすべて除外）。
- セッションの場所: HTTP `GET /api/sessions` の行に `cwd` / `git_branch` / `git_repo_root`（sessions テーブルの列）。`session.list` は `picker: true` のとき `cwd` / `workspace` / `git_branch`。`session.create` / `session.resume` の `info` と `session.info` イベントに `cwd` / `branch` / `project`（登録済みのみ `{id, slug, name, primary_path}`、無ければ `null`）。
- フォルダで始める: `session.create {cwd, cwd_explicit: true}`。Desktop の「フォルダをプロジェクトとして開く」（`apps/desktop/src/store/projects.ts` `openFolderAsProject`）は、既存の所属プロジェクトがあればそれを、無ければ `projects.create {name: フォルダ名, folders: [dir], primary_path: dir, use: true}` を使う。hermate は `use` なしで同じ順に行い、`projects.for_cwd` が失敗したときは作成せずフォルダだけで始める。

### 4.3 送信・停止・承認

| メソッド | 内容 | 確度 |
|---|---|---|
| `prompt.submit` [C] | 引数は下の補足を参照 → `admission_id, sequence, status: queued/started/unknown/terminal, outcome, execution_generation` | ソース確認 |
| `prompt.receipt {session_id, admission_id}` / `prompt.cancel` / `prompt.resolve_unknown` [C] | 受付（admission）の状態確認、取消、Owner 再起動で失われたターンの確認。**`resolve_unknown` は入力を再投入しない** | ソース確認 |
| `session.interrupt` [C] | `session_id, execution_generation` → `execution_state` | ソース確認 |
| `session.steer` / `session.redirect` [C] | 実行中のターンへ指示を追加する | ソース確認 |
| `prompt.background` | 別タスクで実行し、完了時に `background.complete` を発行 | ソース確認 |
| サーバー要求 `approval` | `session_id, request_id, command, description, choices, kind, ...` → `choice: once/session/always/deny` | ソース確認 |
| `approval.respond` [C] | `session_id, execution_generation, prompt_id, choice` → `status: resolved / already_resolved` | ソース確認。世代と ID で排他され、重複・古い回答は `already_resolved` になる |
| サーバー要求 `clarify` / `clarify.respond` [C] | 1〜5 問の質問と、それへの世代つき回答 | ソース確認 |
| `approval.pending` / `request.answer` | 再接続時に未回答要求を取り直す／フレームを受け取れなかった要求に回答する | ソース確認 |

`prompt.submit` の引数:

- `session_id, text, submission_id, attachments[], queued, model_override, display_kind, ...`

`prompt.submit` 応答の扱い:

- `prompt.receipt` の引数は `{session_id, admission_id}`。`submission_id` だけでは照会できない。再接続時は `session.resume` / `session.info` の `pending[].input_id` と `submission_id` を照合し、見つからず `admission_id` が分かる場合に受付状態を照会する。初回応答を失った場合など、成否が不明なままなら**自動再送せず**、同じ `submission_id`・本文・添付参照で手動再試行する。

実行中の補足と送信キュー（A-2・通常 Chat / Bot Chat 共通、`src/features/chat/logic/queue.ts`。ソース確認 `gateway/session_busy_controls.py`・`session_queued_controls.py`）:

- 補足は `session.steer {session_id, execution_generation, text}`。`execution_not_ready` / `stale_generation` / `unsupported_control`、`rejected` かつ `delivered:false`、`voice_stopped:true` は本文が届いていないので、下書きを残し明示操作でのみ予約へ回す。
- 予約は実行中の `prompt.submit`（新しい `submission_id`）。一覧は `session.resume` と `session.info` の `pending[]`（`text`・`input_id`・`admission_id`・`status`・`controls`）。`pending` を含まないイベントでは一覧を消さない。一覧と操作対象は `status:queued` のみ、`automation:true` 行は利用者の発言・操作対象にしない。
- 編集 `prompt.replace_queued`（`controls` に `replace`、新しい `submission_id` を発行し FIFO 末尾へ）、昇格 `prompt.steer_queued`（`controls` に `steer`、世代の指定なし）、取消 `prompt.cancel`。開始済みの admission の取消は実行の中断になるため、`message.start` で開始が分かった時点で操作を拒否し、中断は既存の停止操作に限る。予約の取消・置換で届く世代なしの `message.complete` は実行中ターンの終了として扱わない。

主なイベント（`x-notifications`、ソース確認）:

- 本文: `message.start / delta / complete`、`reasoning.delta`, `thinking.delta`
- ツール: `tool.start / progress / complete`
- 状態: `status.update`、`session.info`、`session.title`、`sessions.changed`、`cron.changed`
- 要求の取消: `approval.cancelled`、`request.cancel`
- その他: `notification.show`、`connection.update`、`display.lease`、`groups.changed`

`message.complete.status` は `complete / error / interrupted` のいずれか。

### 4.4 添付・成果物

| メソッド | 転送方式 | 確度 |
|---|---|---|
| `image.attach_bytes` [C] | `content_base64` / `data`（ファイル名と拡張子は任意） | ソース確認 |
| `pdf.attach` | `path` または `content_base64`（各ページを PNG 化） | ソース確認 |
| `file.attach` | `path` または `data_url` + `name`、`staged_upload` | ソース確認 |
| `session.export` [C] | `/save` 相当の内容を応答で返す（Gateway は書き込まない） | ソース確認 |
| 成果物ダウンロード | 本文の `MEDIA:` タグだけを参照とし、画像は `GET /api/media?path=`（JSON `data_url`、`$HERMES_HOME/images・screenshots・cache` 配下、25 MiB）、403/415 またはそれ以外は `GET /api/fs/download?path=&profile=&session_id=`（保存済みセッションの所有確認あり、上限なし→端末側で 25 MiB）。Cookie 付き GET で足りるため `POST /api/files/ticket` は使わない（Issue #80） | ソース確認（実機未確認） |
| `groups.attachment.download` | `room_id`・`event_id`・`attachment_id` → `data_base64`・`size`・`sha256`・`name`・`mime`。確定済み（送信でイベントに束縛された）添付のみ、1 件 15,000,000 bytes まで | ソース確認 |

端末上のファイルはパスでは渡さず、base64 / data URL で送る。

### 4.5 ルーティン（Cron）

- `cron.manage`（ソース確認）:
  - `action: list/add/remove/pause/resume`
  - 引数: `name, schedule, prompt, repeat, continuity, deliver, profile, include_disabled`
  - **このメソッドには「編集」「即時実行」が無い**。
- Session Authority には `cron.submit/status/cancel/recover` [C] もある。未確認: 用途の違い。
- 公式 Desktop の生成規約（ソース確認）:
  - `name: "[bot:<profile>] <title>"`
  - `prompt: routinePrompt(profile, title, task, activeProfile)`
  - Bot Chat に配信する場合は `deliver: "bot-chat"`、継続性を持たせる場合は `continuity: true`
- `deliver` に指定できる値（ソース確認、`tools/cronjob_tools.py`）:
  - `local`, `all`, `origin`
  - `bot-chat[:<profile>]`, `room:<id>`, `inbox`
  - `<platform>:<chat_id>[:<thread>]`（例: ntfy, telegram）
  - カンマ区切りで複数指定できる。
- 実行場所: Gateway プロセス内の ticker が実行する（`gateway/run.py`）。**クライアントが未接続でも実行される**（ソース確認。未確認: 実機での配信確認）。
- 変更通知は `cron.changed`。
- `deliver: bot-chat` の結果の届き方（ソース確認、N-3。`cron/scheduler_delivery.py` `bot_chat_message` / `_deliver_to_bot_chat`、`gateway/session_bot.py`、`gateway/response_filters.py`）:
  - 結果は対象 Profile の正規 Bot Chat に、内部のターン（`MessageEvent(internal=True)`）として受け付けられる。Bot はそれを読んで返答する。
  - 保存される行は `role: "user"`、`display_kind: "internal_notification"`、本文は `[Cronjob "<ジョブ名>" output — scheduled job, not the user. Review it, act on anything that needs action, and summarize for the chat.]` の後に空行と出力。ジョブ名は Desktop の規約では `[bot:<profile>] <題名>`。
  - そのターンの `message.start` には表示用の情報が付かない（`admission_display` は空）。画面は完了後に `session.transcript` を読み直して判定する。
- Phase 1D の実装時にソースで確かめたこと（v0.23.6、実機では未確認）:
  - `cron.manage` の `pause` / `resume` / `remove` は、ジョブ ID を `name` で受け取る（`tui_gateway/methods_tools.py`: `jid = params.get("name")`）。`profile` を付けると、その Profile の cron ストアを対象にする。
  - スケジュール文字列（`cron/jobs.py` `parse_schedule`）: `30m` と `every 30m` は繰り返しの間隔。1 回だけは `in 30m` か ISO 時刻。cron 式は 5 フィールド。
  - HTTP `GET /api/cron/jobs?profile=` はジョブの生レコード（`id`、`schedule: {kind, expr, minutes, run_at, display}`、`repeat: {times, completed}`、`profile` など）を返す。`cron.manage list` は `_format_job` の形（`job_id`、`schedule` は表示文字列、`repeat` は `forever` / `3/10` などの文字列）。
  - `GET /api/cron/jobs/{id}/runs?profile=&limit=` は `/api/sessions` と同じ形の行。実行中は `scheduler_owned`、失敗・取消は `title` が `FAILED · …` / `CANCELLED · …` などで始まる。配信の結果は行に無く、ジョブの `last_status`（`delivery_failed` など）だけにある。
  - Inbox への登録は実行が終わって配信されたとき（`cron/inbox.py`）。cron の実行中の承認は人に聞かず `approvals.cron_mode` で決まる。
  - `approval.respond`（Session Authority）はそのセッションの購読者だけが送れ、`execution_generation` と `prompt_id` が要る（`gateway/session_authority.py`）。購読していない画面からは `session.resume` → 回答 → `session.detach` の順にする。承認待ちのセッションは `session.active_list` の `status: waiting` で分かる。

### 4.6 Groups・Bot 間通信

- `groups.*`（23 メソッド）と `bot_relay.*`。
- `groups.capabilities` で機能を検出してから使う設計になっている。
- 未確認: 詳細な引数・応答、外部サービスへの依存。

### 4.7 Connectors / MCP / Vault / Computer Use / Tools

| 領域 | 主なメソッド | 要点 |
|---|---|---|
| Connectors | `connectors.catalog/list/connect/tools/accounts(.rename/.remove)/policy.get/set/operation.status/wake`, `connection.respond`。イベント `connection.update` | `operation.status` は未決着の操作にだけ答え、決着後は 4004 `UNKNOWN_OPERATION`。決着はグローバルイベント `connection.update`（アカウント所有の操作では `connect_url` / `connection_id` を除く）。未確認: OAuth の戻り先、Nous 契約の要否 |
| MCP | `mcp.servers.list/status/add/set_api_key/test/remove/oauth.start/poll/cancel/callback` | 下の補足を参照 |
| Vault | `vault.list/sources/source.set/unlock/lock/add/remove/preview.fill`。サーバー要求 `vault.code/save_login/unlock_prompt` | `list` はメタデータのみ。`unlock` と `add` は秘密値を**入力として**受け取る。`preview.fill` はクライアント側ブラウザへの `preview.act` を前提にしている |
| Computer Use | `display.status/start/stop/thumbnail/observe/lease.acquire/release`。イベント `display.status`, `display.lease` | 下の補足を参照 |
| Tools/Skills | `tools.list/configure/show`, `toolsets.list`, `skills.manage/reload` | 未確認: 有効化の引数 |
| モデル | `model.options`, `config.get/set`、`session.mutate operation:model/reasoning`、`profiles.configure {model, provider}` | `config.get/set` の `key: reasoning` は `profile` 単位（`scope: global` で config.yaml の `agent.reasoning_effort`、生きている `session_id` を添えると実行中のエージェントにも反映。未設定の読み取りは `medium`）。ただし v0.23.6 では `config.set key=reasoning` は `session_id` が無いと `4001 invalid_params`（`gateway/session_tui_config.py`）、この接続が受け持たない Profile への `config.get/set` は `4001 profile_mismatch`（`gateway/session_controls.py` `_sibling_for`）。その場合は HTTP `GET /api/config?profile=`（`agent.reasoning_effort` は文字列・`false`・`{enabled, effort}` のどれか）と `PUT /api/config?profile=` 本文 `{config: {agent: {reasoning_effort}}}`（`hermes_cli/web_routers/config_env.py`。ディスクの config.yaml へ深くマージし、`model` を送らなければモデル設定に触れない。本文の `profile` はクエリより優先される）で読み書きする。`profiles.configure` の高価なモデルは `confirm_required` を返し何も書かない（`confirm_expensive_model: true` で再送）。ソース確認 |

使用状況とレート制限の補足:

- 通常の `model.options` で `providers[].usage` / `limit` / `plan_usage` を読み、残量を表示する。v0.23.6 と互換性を保つため、`usage.on_demand: true` を返すプロバイダーがあるときだけ `picker_usage: true` で追加取得し、該当プロバイダーの `usage` に限り反映する。
- チャットから開いた場合は `session.stats` と `session.usage` の `rate_limit` / `plan_gauge` も使う。API 制限のリセット時刻は `captured_at` と `reset_seconds` から求め、期限を過ぎた値は「更新待ち」とする。設定からの単独表示はセッション不要。

MCP の補足:

- Hermes v1.0.0 で組み込みカタログ（`mcp.catalog`）が廃止されたため、Hermate では URL またはコマンドを手動で入力して MCP サーバーを追加する。
- `mcp.servers.add` は名前の重複を拒否する。編集専用の RPC は未確認。
- OAuth の callback は既定で**サーバー側の loopback** に戻る。`client_redirect_uri` も HTTP loopback 限定。

Computer Use の補足:

- `display.observe` は **30 秒・1 回限り・profile と viewer に紐付く**チケットを返す。
- 画面の WS は、キー・ポインター・クリップボード入力を lease 保持者にだけ渡す。

## 5. 実機検証の結果（2026-12-04）

- default Profile には読み取り専用の RPC だけを送った。
- 書き込みは専用のテスト Profile `hermate-test` だけで行った。テスト Profile は次の設定で作成した。
  - `poc/create-test-profile.ts` で、Desktop の Bot 作成と同じ方法で作成した。
  - 複製元はなし。`auth.json`（OAuth）は `share_auth:true` でコピーせず、default と共有する。
  - **`.env`（モデルの API キーなど）は Hermes の既定動作（`mirror_credentials`）でテスト Profile にコピーされる**。パーミッションは 0600 で同じホスト上にあり、`hermes profile delete hermate-test` を実行すると消える。
    - Phase 0 前半の文書の「認証情報はコピーしない」は誤りだったので訂正する。独立レビューで指摘された。
  - テスト Profile のモデルは `anthropic`（API キー）。共有している OAuth の provider（`openai-codex` / `nous`）を使うと、トークン更新の結果が default の `auth.json` に書き戻される可能性がある（`hermes_cli/auth_*.py`）。今回の検証ではこれらの provider は使っていない。
  - BotMeta を `hidden:true` にして、Desktop の Bot 一覧では非表示側に入るようにした。
- テスト Profile への書き込みでは、チケットを `hermes -p hermate-test gateway attach` で取得し、接続先を `hermate-test` に限定した（`poc/lib.ts` で接続先を検査）。

| 検証 | 結果 |
|---|---|
| `GET /api/status`（loopback と tailnet URL） | ○ 上記 3.1 の値 |
| `POST /api/auth/ws-ticket`（未認証、tailnet URL） | ○ 401 |
| `node poc/hermes-probe.mjs attach` | ○ 下の補足を参照 |
| `bun poc/shared-client-probe.ts` | ○ 公式 `apps/shared` の `JsonRpcGatewayClient` を**無改造**で使用。`socketFactory` でチケットのサブプロトコルを渡すだけで、`gateway.ready`・`runtime.describe`・`profiles.list`・`session.list` が動いた |
| `profiles.create` / `profiles.configure`（BotMeta の CAS） | ○ `applied.ui_meta: true`、revision 0 → 1 |
| `hermes -p hermate-test gateway attach` | ○ 新しい Profile も Gateway が提供しており（`profile_id` が `.../profiles/hermate-test`）、その Profile に限定されたチケットが出る |
| 通常 Chat（`bun ./poc/verify-test-profile.ts`） | ○ 下の補足 1 を参照 |
| 停止 | ○ 最初の `message.delta` の後に `session.interrupt` → `message.complete.status = "interrupted"` |
| ターン中の切断と再接続 | ○ 下の補足 2 を参照 |
| 正規 Bot Chat | ○ 下の補足 3 を参照 |
| Desktop から同じデータが見えるか（`bun ./poc/verify-desktop-listing.ts`） | ○ 下の補足 4 を参照 |
| RN 実機（Android、Expo 開発ビルド、`scripts/dev-attach.sh`） | ○ 下の補足 5 を参照 |
| パスワードログイン経路（経路 C） | ○ 下の補足 6 を参照（tailnet HTTPS 経路と Android 実機（RN）で検証。実機は Tailscale 未導入のため直接 HTTPS 到達のみ未実施） |

補足 1（通常 Chat）:

- `session.create`（タイトルなし）→ `prompt.submit`（応答は `queued`）→ ストリーミング → `message.complete.status = "complete"` → `prompt.receipt {session_id, admission_id}`（応答は `terminal` / `completed`）。
- 1 ターンで届いたイベント: `session.info`, `message.start`, `agent.step`, `thinking.delta`, `message.delta`, `session.usage`, `message.complete`。

補足 2（切断と再接続）:

1. 最初の delta の後で WS を閉じ、8 秒後に新しいチケットで接続し直した（アプリを強制終了して開き直した想定）。
2. `session.resume` の時点で `running:false` だった。
3. `session.transcript` を見ると、切断後も応答が最後まで保存されていた。

補足 3（正規 Bot Chat）:

- `session.create {title:"Bot Chat", hidden:true, follow_profile_config:true}` を 2 回同時に呼ぶと、同じ ID が返った（既存の Bot Chat を採用）。
- `profiles.list.canonical_session` に反映された。
- 送信は正常に完了した。
- 既定の一覧には出ず、`include_hidden:true` のときだけ出た。
補足 4（Desktop とのデータ共有）:

- 認証: Desktop の SSH 接続と同じ方式。`hermes -p hermate-test gateway tickets --serve` で `native-http` チケットを取り、`x-hermes-gateway-ticket` ヘッダーで送った。
- 結果:
  - Desktop が使う `GET /api/sessions` に、hermate 側（検証スクリプトと RN 実機）で作ったセッションが、自動で付いたタイトルと一緒に並んだ。
  - `GET /api/sessions/search` で本文を検索できた。
  - Bot Chat は Desktop の Bot Mode が参照する `profiles.list.canonical_session` に反映された（補足 3）。
- 未確認: Desktop の画面での目視確認。データと取得経路は Desktop と同じ。

補足 5（RN 実機）:

- 公式 `JsonRpcGatewayClient` を無改造で使い、`hermate-test` に限定したチケットで接続した。
  - チケットは intent の URI に載せず、`run-as` でアプリ専用のキャッシュに渡し、読んだら削除する。
  - 経路は `adb reverse tcp:9120` を使った。
- 確認できたこと:
  - 通常 Chat: ストリーミング → `complete`。
  - Stop: `interrupted`。
  - 既存の Bot Chat を開いての送受信。
- Stop・ストリーミング表示・完了の判定は、自分の `prompt.submit` が返した `admission_id` が付いたイベントに限定した。同じ Bot Chat を Desktop が使っていても、そのターンを止めないため。
  - 実行中のフレームに `admission_id` と `execution_generation` が付くこと、`prompt.submit` の応答（約 24ms）がターンの最初のイベントより先に届くことを確認した。
- 画面の記録: `/tmp/hermate-rn-poc/01〜07.png`（コミット対象外）。

補足 6（パスワードログイン経路 C — Issue #4、2026-12-09 検証）:

- **tailnet HTTPS 検証（同一 tailnet ホストから `https://<tailnet>:8444` へ接続）**:
  - `node poc/hermes-probe.mjs remote` で `gateway.ready`・`runtime.describe`・`profiles.list`・`session.list` を確認。
  - 同じセッション Cookie で `GET /api/auth/me`・`GET /api/sessions?profile=hermate-test`・`GET /api/sessions/search`・`GET /api/profiles`・`GET /api/cron/jobs?profile=hermate-test` がすべて 200 で取得できた。
  - `POST /api/auth/ws-ticket` は `Origin` なし / 同一 `Origin` で 200、異 `Origin` で 403。WS も `Origin` なし / 同一 `Origin` で接続でき、異 `Origin` は拒否された。
  - `POST /api/auth/ws-ticket` 接続から `params.profile: "hermate-test"` で `session.list` / `session.resume` / `session.transcript` / `session.detach` のルーティングを確認。
  - `POST /api/webapp/socket-ticket?socket=gateway&profile=hermate-test` で `runtime.describe.profile_id` が `hermate-test` に固定されることを確認し、`src/hermes/transport/session.ts` + `Chat` で通常 Chat の送受信・履歴件数増加・`POST /auth/logout` 後の 401 失効を確認。
- **Android 実機検証（RN 0.88.1 / Android OkHttp、`adb reverse tcp:9120` 経由の経路 C）**:
  - `credentials: 'omit'` + `CookieJar`（`splitSetCookieHeader` で Android のカンマ連結 `Set-Cookie` を分割）でログイン → `GET /api/sessions?profile=hermate-test` で履歴件数取得 → `POST /api/webapp/socket-ticket?socket=gateway&profile=hermate-test` → RN 標準 `WebSocket`（`Origin` ヘッダー付き）で接続 → `hermate-test` の Bot Chat 送受信（`message.complete · complete`）→ `Sign out`（`POST /auth/logout`）まで動作を確認。
  - 検証前後で Android WebView の非暗号化 `app_webview/Default/Cookies` のタイムスタンプが変化しないこと（Cookie が残留しないこと）を確認。
  - 残事項: 検証端末に Tailscale が未導入のため、端末から直接 `https://<tailnet>:8444` へ到達する経路は端末への Tailscale 導入後に再確認する。

`hermes-probe.mjs attach` で確認できたこと:

- 接続して `gateway.ready` を受信できた。
- `runtime.describe`、`gateway.capabilities`、`profiles.list`（profile は `default` の 1 件。`canonical_session` あり）、`session.list`（live / stored / hidden）の応答形を確認した。

接続による副作用: WS 接続時に、クライアント生存マーカーの更新と watcher 登録が行われる（`tui_gateway/ws.py`）。データへの書き込みは無いとみている。

## 6. 参照

- 公式実装: https://github.com/NousResearch/hermes-agent/tree/v0.23.6（ローカル参照: `~/.cache/hermate/hermes-agent`）
- 主要ファイル:
  - `apps/shared/src/gateway-contract.openrpc.json`, `json-rpc-gateway.ts`
  - `gateway/session_controls.py`, `gateway/run_api.py`, `gateway/webapp_listener.py`
  - `hermes_cli/dashboard_auth/routes.py`, `hermes_cli/webapp_sign_in.py`
  - `apps/desktop/electron/native-oauth.ts`, `connection-config.ts`
  - `apps/desktop/src/plugins/hermes-bots/`
- 公式 Hermes Mobile 関連の issue:
  - #147361（モバイルの WS が 403 になる不具合）
  - #147651（Push プラグインがカタログで見つからない）
  - #147573（bot-chat 配信の表示）
