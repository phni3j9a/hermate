# hermate アーキテクチャ案（Phase 0 時点）

この文書は**提案**です。確定した仕様ではありません。

- 根拠は [hermes-api.md](hermes-api.md) にまとめています。
- 判断が必要な事項は [open-questions.md](open-questions.md) にまとめています。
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
    Plugin[[Push 用 Gateway プラグイン（Phase 2 候補）]] -.-> FCM[FCM] -.-> RN
```

- **接続先**: hermate は、公式 Hermes Mobile（beta）や公式 Webapp と同じく **Gateway の Webapp listener** に接続する。
  - 新しいサーバーは追加しない。
  - 外部からの到達には既存の `tailscale serve`（tailnet 限定の HTTPS）を使う。Gateway を認証なしでインターネットに公開しない。
- **データの共有**: 公式 Desktop（この環境では SSH 経由）も同じ `HERMES_HOME` を使う。そのため Bot・会話・設定は自然に共有される（環境で確認済み: `desktop-ssh/*/backend.lock.json` の `hermesHome=/home/server/.hermes`）。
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

## 3. 接続・認証の設計案

| 案 | 内容 | 長所 | 短所 |
|---|---|---|---|
| **A. パスワードログイン + Cookie**（推奨・初期案） | 公式 Hermes Mobile と同じ。`/auth/password-login` → Cookie を保存 → 接続のたびに `/api/auth/ws-ticket` → `/api/ws` | 既存のまま使える。追加の仕組みが要らない。公式アプリと同じ経路で動いている実績がある | パスワードを端末に保存するか毎回入力するかを決める必要がある。Cookie の寿命と更新の確認が必要。`hermes webapp --sign-out` で失効する |
| B. native PKCE（RFC 8252） | システムブラウザでログインし、bearer と refresh トークンを受け取る | パスワードを端末に置かない。refresh が使える | redirect 先が **`http://127.0.0.1` の loopback 限定**。Android アプリ内で loopback の HTTP 受信を実装する必要がある。カスタムスキームを使うには上流の変更が要る |
| C. デプロイ用トークン | `HERMES_DASHBOARD_SESSION_TOKEN` | 実装が最も簡単 | Gateway の環境変数を変え、再起動する必要がある。refresh が無い。本番の設定変更になる |

**認証情報の扱い**: Cookie またはトークンは OS の安全な保存領域（例: `expo-secure-store`）に保存する。ログ・通知・クラッシュレポートには出力しない。

**WS の接続手順**:

1. チケットを取得する（TTL 30 秒、1 回限り）。
2. `socketFactory: url => new WebSocket(url, ['hermes-gateway-v1', 'hermes-gateway-ticket.' + ticket])` で接続する。
3. 再接続のたびに、チケットを新しく取得し直す。

## 4. 識別子と状態の扱い

- **Bot の識別**: `接続先 ID + profile 名` で識別する。表示名では識別しない。
- **会話の識別**:
  - 永続 ID は `stored_session_id`（一覧、ディープリンク、通知の遷移先に使う）。
  - 実行中の ID は `session_id`（送信・購読に使う）。
  - この 2 つを別の型にして混同を防ぐ。
- **排他・冪等性**: `revision`（`session.mutate`）、`execution_generation`（interrupt・approval・clarify）、`admission_id` と `submission_id`（送信）を保持する。
- **送信の成否が分からないとき**: `prompt.receipt` で確認する。**自動で再送しない**。
- **再接続**: `JsonRpcGatewayClient` に任せる。
  - 内部で `gateway.ready.replay_epoch` と `session.events.since` を使う。
  - 差分で追いつけない場合（`snapshot_required` / `truncated`）は `session.resume` で状態を取り直す。
- **承認・質問**: サーバー要求の `request_id` / `prompt_id` と `execution_generation` を指定して回答する。
  - 古い要求への回答は `already_resolved` になる。
  - `approval.cancelled` / `request.cancel` を受けたら、該当するカードを閉じる。

## 5. 機能ごとの実現方針

| 機能 | 使う Hermes の機能 | hermate 独自に作るもの |
|---|---|---|
| 通常 Chat | `session.list(stored, query)`, `session.create/resume/transcript/mutate`, `prompt.submit`, イベントの反映 | 表示とローカルの表示状態だけ |
| Bot 一覧・Bot Chat | `profiles.list`、正規 Bot Chat の手順、`ui_meta["hermes-bots"]` | 空セクションと並び順の扱い（Desktop ではローカル保存。同期方法は未定。OPEN-07） |
| ルーティン | `cron.manage`、`[bot:<profile>]` の命名規約、`deliver: bot-chat / inbox` | 無し。編集・即時実行は RPC が見当たらない（OPEN） |
| 未読・お知らせ | `inbox.list/read`（既読はクライアント間で共有）、`sessions.changed` / `cron.changed` | Bot Chat の未読の判定方法（未確認） |
| 通知（Push） | 下の補足を参照 | — |
| Computer Use | `display.observe` → `/api/display/ws`（RFB）、`display.lease.*` | RFB ビューア（WebView + noVNC 案）。Phase 2 |
| Connectors / MCP / Vault | 各 RPC | OAuth の戻り先の扱い（OPEN-03） |

通知（Push）の段階案:

- Phase 1: アプリ内の通知のみ。
- Phase 2 の候補（OPEN-04）:
  1. 既存の ntfy アダプタに cron の結果を `deliver` する。
  2. **Gateway プラグイン**として FCM 送信を追加する。公式 Hermes Mobile は、公開されている公式プラグイン `hermes-mobile-app-connector`（MIT、Hermes 0.23.6 以上）で Push を送っている。
  3. 公式プラグインを流用できるか調べる。

## 6. RN 技術スタック案（未確定・未検証）

| 項目 | 案 |
|---|---|
| 実行環境 | **Expo development build + CNG（prebuild）**。Expo Go だけでは完結しない（Push・ネイティブモジュール）。案 B を選ぶ場合は loopback 受信のためにネイティブモジュールが要る |
| 言語 | TypeScript（strict） |
| ナビゲーション | React Navigation（Chat / Bot / Connectors の 3 タブ + Chat 履歴のドロワー） |
| 保存 | `expo-secure-store`（認証情報）、軽量な KV（設定） |
| 外部ブラウザ | `expo-web-browser`（OAuth・Connectors） |
| 画面中継 | WebView + noVNC |
| 開発機 | Pixel 3（Android 11 / API 30）が adb で接続済み。`~/Android/Sdk` あり |

## 7. モジュール構成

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
