# Hermesベース・パーソナルAIアプリ 要件定義書

- バージョン: v0.1（開発開始用ドラフト）
- 作成日: 2026-12-04
- プロダクト名: 未定
- 対象: React Nativeモバイルアプリ / Hermes Agent
- 状態: 基本方針は合意済み。詳細仕様・実装方式は検証後に決定。

## 0. 開発エージェント（Pi）への指示

本書を初期要件として利用する。まず Phase 0 の調査・技術検証を行い、実装対象の Hermes バージョンを確定すること。Hermes の既存コード・仕様を優先し、独自のエージェント基盤、スケジューラー、認証基盤、会話 DB を安易に実装しないこと。

- 確定事項と提案事項、未検証事項を混同しない。提案事項を不可逆な実装に進める前に設計判断を記録する。
- 既存リポジトリがある場合は構成・規約を先に確認する。なければ技術検証用の最小構成から開始する。
- Hermes の公式実装を一次情報とし、対象コミット SHA・ファイルパス・RPC の入出力・イベントを記録する。
- RPC 名が存在することと、リモート・セルフホスト環境で利用できることを区別する。実環境で利用可否を検証する。
- 本番 Bot、会話、認証情報を破壊しない。書き込み検証は専用のテスト Profile で行い、実サービスへの送信・外部操作は明示的な許可なしに実施しない。
- 初期成果物の提案: `docs/architecture.md`、`docs/hermes-api.md`（API・イベント・認証・対応バージョン）、`docs/open-questions.md`、Phase 0 の接続 PoC。未確認の仕様は推測で実装しない。

## 1. プロダクト概要

### 1.1 目的

Grok Bot の代替となる、スマートフォン中心のパーソナル AI アプリを開発する。ChatGPT のように単発の相談ができ、Grok Bot のように個別の Bot に継続的な仕事を任せられる。AI モデルやプロバイダーは Hermes がサポートする範囲で選択できる。

### 1.2 確定した方針

| ID | 要件 |
|---|---|
| CORE-01 | Grok Bot の代替を目指す。 |
| CORE-02 | Hermes Agent を実行基盤として利用する。 |
| CORE-03 | Chat、Bot、その他のエージェント機能の基本仕様は Hermes に準拠する。 |
| CORE-04 | Hermes の存在を隠さないが、普段の利用では意識させない。 |
| CORE-05 | Chat は ChatGPT、Bot は Grok Bot の UI/UX を参考にする。 |
| CORE-06 | ボトムナビゲーションは Chat / Bot / Connectors の3項目を基本とする。 |
| CORE-07 | Hermes の既存機能を優先し、独自実装を最小限にする。 |
| TECH-01 | モバイルアプリの技術スタックは React Native とする。 |

### 1.3 設計原則（推奨案）

- Hermes 側を永続データの正（Single Source of Truth）とする。
- Hermes 本体のフォークは原則行わない。必要なら薄い補助サービス、または上流への変更提案を検討する。
- 公式 Hermes Desktop と同一の Bot・会話・設定を扱えるようにする。
- 自宅サーバー等のセルフホスト環境を優先する。Nous の有料契約はアプリ全体の必須条件にしない。ただし Nous ホスト型機能にはサービス固有の認証・契約条件があり得る。
- Android 優先、将来的な iOS 対応を想定する。具体的な対象 OS バージョン、公開形態は未定。
- UI はミニマル。詳細設定は必要なときにだけ開けるようにする。
- 初期段階ではマルチハーネス対応を行わない。Hermes 固有の正しい動作を優先する。

## 2. システム構成

```mermaid
flowchart TD
    RN[React Native アプリ] <-->|認証済み WebSocket / JSON-RPC / HTTP| GW[Hermes Gateway]
    Desktop[公式 Hermes Desktop] <-->|既存インターフェース| GW
    GW <--> Core[Hermes Agent Runtime]
    Core <--> Data[(Profiles / Sessions / Memory / Skills / Cron)]
    Core <--> Models[AI プロバイダー]
    Core <--> External[Connectors / MCP / Vault / Computer Use]
    GW -.-> Notify[通知配送サービス候補]
    Notify -.-> RN
```

- モバイル側は UI、通信、イベント処理、端末内キャッシュ、添付、通知受信、リモート画面操作を担当する。
- Hermes 側が推論、ツール実行、定期タスク、会話保存、Profile 設定、認証情報管理を担当する。
- Gateway の実際の起動方式、リモート認証、接続ルートは Phase 0 で確定する。Desktop のローカル RPC とリモート RPC の差を調査する。
- 通知配送サービスは必要性を確認してから追加する。図は目標構成であり、既存 API だけで全機能を実現できると保証するものではない。

## 3. Hermes のデータモデルと互換性

### 3.1 Chat と Bot

通常 Chat は Hermes Sessions、Bot は Hermes Desktop の Bot Mode に対応する。同じ Profile に通常の複数セッションと Bot 専用の継続会話を持てる。Profile のモデル、Memory、Skills、ツール設定などを Hermes のルールに従って利用する。

Bot の永続会話については公式 Desktop の `canonical-chat.ts` を実装上の基準とする。

- `profiles.list` が返す `canonical_session` 等を用いて既存の Bot Chat を取得する。単純に最新セッションを Bot Chat とみなさない。
- 初回生成時には `session.create` に `title: "Bot Chat"`、`hidden: true`、`follow_profile_config: true` を設定する現行公式実装を参照する。
- 永続セッション ID (`stored_session_id`) と実行中セッション ID (`session_id`) を区別する。
- 必要な場合は公式実装と同様に `session.title` で永続化し、同時生成競合時は既存の正規会話を再取得して採用する。
- Bot Chat を通常 Chat 一覧に重複表示しない。削除・新規会話・圧縮などは公式の Bot Chat の制約を確認してから実装する。
- Profile 設定の変更後も Bot Chat は現在の Profile 設定に追従する。
- 複数サーバーに対応する場合、接続先の識別子・Profile・永続セッション ID を組み合わせ、名前だけで対象を決定しない。

### 3.2 Bot のメタデータ

現行公式実装では `profile.yaml` の `ui_meta.hermes-bots` に Bot の表示情報を保存する。主な `BotMeta` フィールド:

| フィールド | 内容 |
|---|---|
| `title`, `description` | 表示名・説明 |
| `color`, `shape`, `imageKind`, `custom` | アバター外観 |
| `image` | クライアント側の画像データ。保存には `profiles.set_asset` を使用する。 |
| `pinned`, `hidden` | ピン留め・非表示 |
| `sectionId`, `sectionName` | 所属セクション |
| `groups` | グループ関連情報（実際のグループ状態は公式の管理 API を優先） |
| `screenAutoOpen` | Computer Use 画面の自動表示設定 |
| `created` | 作成日時 |

`profiles.configure` の `ui_meta_expected_revisions` を利用する競合検出（CAS）を踏襲する。更新成功は RPC 応答の `applied` を確認する。アバターは `profiles.get_asset` / `profiles.set_asset` に従う（現行実装では PNG/JPEG/WebP、2MB 以下）。空セクションの定義など、Desktop のローカルストレージに残る情報の同期方式は未定。

## 4. UI/UX 要件

以下の個別機能・画面レイアウトは、これまでの相談を元にした初期要件案。優先順位・画面細部は Phase 0 の結果に応じて調整する。

### 4.1 全体ナビゲーション

```text
Chat                 Bot                 Connectors
通常の AI チャット     継続型エージェント     外部サービス連携
```

設定、通知一覧、ルーティンを独立したボトムタブにはしない。共通設定はプロフィールや設定メニューから、Bot 固有設定は Bot 詳細から開く。画面遷移・フォーカス・戻る動作はネイティブの操作感に合わせる。

### 4.2 Chat（ChatGPT 参考）

| ID | 機能 |
|---|---|
| CHAT-01 | 新規チャット、履歴一覧、サイドメニュー |
| CHAT-02 | 履歴検索、ピン留め、タイトル変更、削除 |
| CHAT-03 | Hermes Profile、対応モデル、思考レベルの選択 |
| CHAT-04 | メッセージ送信、ストリーミング、生成停止 |
| CHAT-05 | Markdown、コードブロック、画像、添付ファイルの表示 |
| CHAT-06 | 画像・ファイルの送信、成果物の閲覧・保存・共有 |
| CHAT-07 | ツール実行中・完了・エラー等の状態表示 |
| CHAT-08 | 承認要求・ユーザーへの質問への応答 |
| CHAT-09 | バックグラウンド復帰時の履歴・実行状態の再同期 |

通常 Chat にも Hermes が許可するコネクタ、Skills、ツール、Computer Use を利用できるようにする。Chat のルーティンや権限は公式仕様に従い、独自の制限を加えない。音声、複雑なインタラクティブ出力、Chat から Bot への昇格などは後期候補であり、確定仕様ではない。

### 4.3 Bot 一覧（Grok Bot 参考）

```text
[プロフィール]                              [+]

   [ Main ]       [ Developer ]      [ Researcher ]

server ﹀
  [アイコン] PiMate                   18:32
             最新のメッセージ...
  [アイコン] Server管理               実行中

未割り当て ﹀
  [アイコン] 勤怠管理                  9:19  ●
             最新のメッセージ...
  [アイコン] Money Forward             7:54  ●
             対応が必要です...

非表示のBot >
[検索]
       Chat              Bot             Connectors
```

| ID | 機能 |
|---|---|
| BOT-01 | Bot 作成・編集・複製・削除（削除は確認必須） |
| BOT-02 | お気に入りの Bot を上部に表示 |
| BOT-03 | セクション（フォルダ）による分類・折りたたみ |
| BOT-04 | Bot の非表示・再表示・検索 |
| BOT-05 | アバター、名前、最新メッセージ、日時、未読表示 |
| BOT-06 | 実行中、承認待ち、ユーザー回答待ち、オフライン、エラー等の状態表示 |
| BOT-07 | Bot 固有の永続会話を開く。Chat と同じメッセージ表示コンポーネントを可能な範囲で共有する。 |
| BOT-08 | Hermes のグループチャットとメンション、Bot 間通信 |
| BOT-09 | デフォルト/Main Bot の扱いは Hermes 仕様を確認し、そのまま採用する。 |

独自タスクダッシュボードは初期範囲外。複数の Bot を運用しても重要な未読・対応待ちを発見しやすくする。

### 4.4 Bot 詳細・設定

Grok Bot の詳細画面を参考に、日常的な管理と高度な設定を分ける。

```text
<                                     …
                [アバター]
                    Main
                   [編集]

  ライブラリ                        >
  コンピューター          待機中     >

  Botを設定
  ルーティン             5件オン     >
  スキル                 13個        >
  コネクタ               4件         >

  通知                              ON
```

| 階層 | 項目 |
|---|---|
| Bot 詳細 | アイコン、名前、編集ボタン、ライブラリ、コンピューター、ルーティン、Skills、コネクタ、通知 |
| 編集 | 表示名、説明、アバター、役割・恒久指示（SOUL.md）、AI モデル・プロバイダー |
| 詳細設定 | Memory、Toolsets、MCP、認証情報、承認・権限、ワークスペース、音声、実行サーバー、Hermes 設定（実際に対応する機能のみ） |
| その他メニュー | お気に入り、フォルダ移動、非表示、複製、ID、削除等。公式仕様に沿う。 |

設定をすべて一画面に並べない。ライブラリの実体（Profile ワークスペース、成果物、添付の扱い）は調査対象。一般的なファイル管理機能を独自に作り込まない。

### 4.5 Connectors

ユーザーから見て外部連携を管理できる一つの入口とする。ただし、内部では Hermes の認証スコープや機能の違いを維持する。

| ID | 機能 |
|---|---|
| CON-01 | 利用可能・接続済みのコネクタ一覧と検索 |
| CON-02 | Hermes の既存 OAuth / 接続フロー、接続進捗、再認証、接続解除 |
| CON-03 | 複数アカウントの表示・名前変更・削除 |
| CON-04 | 利用権限・有効ツールの管理（Hermes が提供する権限スコープに準拠） |
| CON-05 | MCP サーバーの一覧・追加・編集・削除・認証・接続状態 |
| CON-06 | Credential Vault の登録・削除、外部パスワードマネージャーの連携状態管理 |
| CON-07 | Hermes Secrets の管理 UI（既存の安全なインターフェースが確認できた範囲のみ） |

AI プロバイダーの認証は共通設定または Profile 設定へ、Skills は Bot 固有設定へ配置する案。Nous ホスト型コネクタの利用条件、外部クライアントからの認証可否、権限の共有範囲は Phase 0 で調べる。Profile 間の資格情報を独自にコピー・共有しない。

## 5. エージェント関連機能

### 5.1 ルーティン

- Hermes の Cron を利用する。アプリ側に独自スケジューラーを持たない。
- 一覧、作成、編集、一時停止、再開、削除、即時実行、結果・次回実行時刻の表示を目標とする。各操作の対応可否は既存 RPC を確認する。
- 公式 Desktop のルーティン生成規約を維持する。現行実装の例:

```json
{
  "action": "add",
  "name": "[bot:researcher] 毎朝の技術調査",
  "schedule": "0 8 * * *",
  "profile": "researcher",
  "prompt": "<公式 routinePrompt の生成規約に従う>",
  "deliver": "bot-chat"
}
```

- タイムゾーン、繰り返し、continuity、配信先、失敗時の扱いは公式実装を確認する。
- アプリ切断中にもサーバー側で実行され、再接続後に結果を取得できることを検証する。

### 5.2 Computer Use

- 公式 Bot Screen の実装に準拠し、実行状態、ライブ画面、手動操作への切り替え・AI への操作権返却を実装目標とする。
- 現行公式実装は RFB（VNC 系）を `/api/display/ws` で配信し、単回利用の `display_ticket` を使用する。チケット発行・認証・再接続・操作権制御は公式実装に従う。
- タッチ操作、ピンチズーム、ソフトキーボード、全画面表示をモバイル向けに設計する。
- Bot Screen と Desktop 内ブラウザプレビューは異なる機能。Vault の自動入力に必要なブラウザ連携は別途確認する。
- 遠隔操作・録画・スクリーンショットなどの権限はサーバー側の制御を尊重する。

### 5.3 通知と承認

- Bot 完了、重要な報告、対応待ち、失敗など、Hermes が提供するイベントを適切に表示する。
- Bot ごとの通知オン/オフを提供する案。端末通知権限と Bot の通知設定を区別する。
- アプリが閉じていても通知できることを目標とする。既存 Hermes Desktop のローカル通知だけではモバイル Push の実現を保証しない。
- Android は FCM、iOS は APNs を候補とし、必要なら軽量な通知配送サービスを追加する。セルフホスト時の配送資格情報・運用責任・プライバシーを検討する。
- 通知には原則として機密情報を載せず、Bot/会話の識別情報で該当画面へ誘導する。
- 承認・質問への回答は公式 RPC と識別子を利用し、古い要求への重複回答、別 Bot への誤回答、再送を防ぐ。

## 6. Hermes API 調査メモ

2026-12-04 の公式リポジトリ `main` の静的調査に基づく。以下は RPC の存在確認であり、安定した外部公開 API の保証ではない。実際に接続するバージョンでスキーマ、認証、ルーティング、権限、イベントを検証すること。

| 機能 | 確認できた RPC / インターフェース |
|---|---|
| Profile 一覧・作成・編集 | `profiles.list`, `profiles.create`, `profiles.configure` |
| アバター | `profiles.get_asset`, `profiles.set_asset` |
| Session | `session.list`, `session.create`, `session.resume`, `session.history`, `session.title`, `session.delete`, `session.archive`, `session.set_hidden`, `session.status`, `session.compress` |
| メッセージ | `prompt.submit`, `prompt.background` |
| 添付 | `image.attach_bytes`, `pdf.attach`, `file.attach`（ローカルパス前提の可能性を含めリモート転送方式を要検証） |
| 承認・質問 | `approval.pending`, `approval.respond`, `request.answer` |
| Groups | `groups.capabilities`, `groups.list`, `groups.create`, `groups.state`, `groups.send`, `groups.log`, `groups.stop`, `groups.continue`, `groups.approve`, `groups.attachment.upload`, `groups.attachment.download` |
| Tools / Cron | `tools.list`, `tools.configure`, `cron.manage` |
| 設定 | `config.get`, `config.set` |
| Connectors | `connectors.catalog`, `connectors.list`, `connectors.connect`, `connectors.accounts`, `connectors.accounts.rename`, `connectors.accounts.remove`, `connectors.tools`, `connectors.policy.get`, `connectors.policy.set`, `connectors.operation.status`, `connectors.operation.wake`, `connection.respond` |
| Vault | `vault.list`, `vault.add`, `vault.remove`, `vault.sources`, `vault.source.set`, `vault.unlock`, `vault.lock`, `vault.preview.fill` |
| Computer Use | `/api/display/ws`（RFB、display_ticket） |

`profiles.configure` は現行実装で `ui_meta`、`ui_meta_expected_revisions`、`soul`、`description`、`model`、`provider`、`disabled_skills`、`enabled_toolsets`、`enabled_mcp_servers` 等を受け付ける。設定セクションは個別に適用されるため、RPC が成功しただけで全項目の保存成功とみなさない。

`vault.list` はメタデータのみを返し、パスワードをレスポンスに含めない。Profile の認証スコープを尊重する。`vault.preview.fill` は Desktop 内ブラウザの操作を伴うため、モバイルでの対応可否は別途検証する。

### 6.1 一次ソース

- リポジトリ: https://github.com/NousResearch/hermes-agent
- Bot Mode: https://github.com/NousResearch/hermes-agent/tree/main/apps/desktop/src/plugins/hermes-bots
- 正規 Bot Chat: https://github.com/NousResearch/hermes-agent/blob/main/apps/desktop/src/plugins/hermes-bots/canonical-chat.ts
- BotMeta 型: https://github.com/NousResearch/hermes-agent/blob/main/apps/desktop/src/plugins/hermes-bots/types.ts
- Bot データ同期: https://github.com/NousResearch/hermes-agent/blob/main/apps/desktop/src/plugins/hermes-bots/data.ts
- Profile 操作: https://github.com/NousResearch/hermes-agent/blob/main/apps/desktop/src/plugins/hermes-bots/profile-ops.ts
- ルーティン UI: https://github.com/NousResearch/hermes-agent/blob/main/apps/desktop/src/plugins/hermes-bots/cron.tsx
- Screen 接続: https://github.com/NousResearch/hermes-agent/blob/main/apps/desktop/src/plugins/hermes-bots/screen-connection.ts
- Desktop 通知: https://github.com/NousResearch/hermes-agent/blob/main/apps/desktop/src/store/native-notifications.ts
- Gateway 全体: https://github.com/NousResearch/hermes-agent/tree/main/tui_gateway
- Profile RPC: https://github.com/NousResearch/hermes-agent/blob/main/tui_gateway/methods_profiles.py
- Session RPC: https://github.com/NousResearch/hermes-agent/blob/main/tui_gateway/methods_session.py
- Prompt・承認 RPC: https://github.com/NousResearch/hermes-agent/blob/main/tui_gateway/methods_prompt.py
- Groups RPC: https://github.com/NousResearch/hermes-agent/blob/main/tui_gateway/methods_groups.py
- Tools / Cron / Skills / MCP: https://github.com/NousResearch/hermes-agent/blob/main/tui_gateway/methods_tools.py
- Connectors RPC: https://github.com/NousResearch/hermes-agent/blob/main/tui_gateway/methods_connectors.py
- Connector accounts / policy: https://github.com/NousResearch/hermes-agent/blob/main/tui_gateway/methods_connectors_account.py
- Vault RPC: https://github.com/NousResearch/hermes-agent/blob/main/tui_gateway/methods_vault.py
- Shared コード: https://github.com/NousResearch/hermes-agent/tree/main/apps/shared
- 公式ドキュメント: https://hermes-agent.nousresearch.com/docs/

上記は変更される `main` への参照。調査済みファイルの例（Git blob SHA、リポジトリ全体のコミット SHA ではない）: `canonical-chat.ts` = `177786d1e29c911db91443d0070c5f9f8819b34b`、`methods_profiles.py` = `f9ae558c795bc2a776519562f90e835074ec638e`、`methods_connectors.py` = `3b4c387af8c6e1b42c7cd5d6579deaca5ce733fc`、`methods_vault.py` = `80075730d925bb6631fa4c0ab359518bfb820543`。実装開始時に対象コミットと実行バージョンを固定する。

## 7. 技術スタック

### 7.1 確定

- React Native

### 7.2 推奨構成（未確定）

| 項目 | 方針 |
|---|---|
| 言語 | TypeScript、strict モード |
| RN 実行環境 | Expo development build または React Native CLI を検討。VNC、通知、OAuth、ファイル連携等のネイティブ要件で選ぶ。Expo Go のみで完結することは前提にしない。 |
| ナビゲーション | 3タブ + スタック、通常 Chat の履歴ドロワー。ライブラリは調査後に選択。 |
| Hermes 通信 | WebSocket / JSON-RPC / HTTP、型付きクライアント。公式共有コードの再利用可能性を検証する。 |
| 状態管理 | サーバーデータ、通信状態、UI 状態を分離。ライブラリ選択は未定。 |
| 永続化 | 必要最小限の端末キャッシュと設定。認証トークンは OS の安全なストレージに保存する。 |
| 画面表示 | Markdown、ファイル添付、RFB ビューア等。既存ライブラリを調査する。 |
| テスト | RPC 契約テスト、モックによるユニットテスト、実 Gateway を使う統合テスト、Android 実機 E2E。 |

Desktop の React / TypeScript 実装を参考にするが、Electron API、DOM、Node.js API への依存をそのまま RN に持ち込まない。`apps/shared` を含む再利用対象のライセンス・依存関係・ビルド互換性を確認する。

### 7.3 モジュール構成案

```text
src/
  app/                  # ルーティング・アプリ起動
  features/
    chat/
    bots/
    connectors/
    routines/
    computer-use/
    settings/
    notifications/
  hermes/
    transport/          # 接続・認証・再接続・RPC
    contracts/          # リクエスト・応答・イベント型
    sessions/           # 永続IDと実行IDの対応
    profiles/           # Profile・Botメタデータ
    sync/               # イベント再同期・競合処理
  components/           # 共通チャットUI、アバター等
  storage/              # 安全な認証情報・最小限のキャッシュ
```

構成は案であり、既存リポジトリの規約を優先する。

## 8. 非機能要件（初期案）

- セキュリティ: 原則 TLS/WSS または信頼できる私設ネットワーク内の安全な接続。Gateway を認証なしでインターネットへ公開しない。資格情報をログ、通知、クラッシュレポート、会話本文に含めない。
- 権限: サーバー側のアクセス制御を正とし、アプリの表示制御だけを権限境界にしない。Vault の秘密値を独自キャッシュしない。
- 接続: アプリのバックグラウンド化、ネットワーク切替、切断、サーバー再起動を考慮する。再接続後は永続データと実行状態を再照合する。
- 整合性: イベント重複、順序逆転、RPC タイムアウト、メタデータの競合を想定する。メッセージ送信や外部操作の成否が不明な場合は安易に再送しない。
- 互換性: 対象 Hermes バージョンとサポート範囲を明記。API capability を取得できる場合は利用し、未対応機能は無効化または説明を表示する。
- UX: 通信状態、エラー、処理中、回答待ちを明示する。日本語入力、ダークモード、アクセシビリティを考慮する。
- データ: 会話や Bot の永続保存は原則 Hermes に任せる。端末に残すキャッシュは削除可能にする。
- ライセンス: 公式コードのコピー・改変・配布時は対象ファイルおよび依存関係のライセンス、著作権表示、ブランド利用条件を確認する。

## 9. 開発ロードマップ

順序は提案。Phase 0 完了後に再評価する。

### Phase 0: 接続・互換性の技術検証（最優先）

- [ ] 使用中の Hermes バージョンと公式リポジトリの対象コミットを確定する。
- [ ] Gateway の起動方式・接続 URL・認証・TLS・Profile ルーティングを確認する。
- [ ] RN の最小アプリから RPC を発行し、Profile と Session の一覧を取得する。
- [ ] テスト Profile で通常 Chat の作成、送信、ストリーミング、履歴取得、停止を検証する。
- [ ] 正規 Bot Chat の取得・初回生成・同時生成競合・公式 Desktop との共有を検証する。
- [ ] メッセージ実行中に切断し、再接続後に結果と状態を取得できることを確認する。
- [ ] Cron、承認、質問、Bot 間通信の対象イベント・API を確認する。
- [ ] Nous コネクタの認証・利用条件、MCP、Vault、Computer Use のリモート利用可否を調査する。
- [ ] モバイル Push に利用可能なサーバーイベントと配送方式を確認する。
- [ ] RN と公式 TypeScript 資産の再利用範囲、Expo / CLI の選定を記録する。

完了条件: 実機または RN PoC で通常 Chat と Bot Chat が動作し、同じ Hermes データを公式 Desktop からも利用できること。未解決の API・認証課題、バージョン制約が文書化されていること。

### Phase 1: 基本クライアント

- [ ] 3タブの UI、接続設定、通常 Chat、Bot 一覧・永続 Chat
- [ ] Bot 作成・編集、ピン留め、フォルダ、非表示
- [ ] モデル選択、Markdown、ツール状態、停止・承認・質問
- [ ] 添付ファイル、ルーティン管理、グループ会話・Bot 間通信
- [ ] 再接続、エラー表示、履歴復元

完了条件: 通常の Chat と複数 Bot の会話・主要設定・ルーティンをスマホで運用できる。追加機能は Hermes の実際の対応範囲に従う。

### Phase 2: Grok Bot からの移行

- [ ] Connectors、MCP、Skills、Vault と外部パスワードマネージャー
- [ ] Computer Use の画面閲覧と手動操作
- [ ] プッシュ通知、Bot の対応待ち表示、再認証フロー
- [ ] ライブラリ・成果物の閲覧と共有
- [ ] アプリ終了中の定期実行結果と重要通知を受け取れること

完了条件: 既存の Hermes 機能を用いて、ユーザーの代表的な Grok Bot 利用（調査、家計管理、メール、定期報告など）を安全に代替できる。契約や認証上対応できないサービスは明示する。

### Phase 3: モバイル体験の強化（候補）

Galaxy Fold 向け2ペイン UI、ホーム画面ウィジェット、共有メニュー、音声、複数サーバー、iOS 対応。優先度は実利用を踏まえて決定する。

## 10. 未確定事項・技術リスク

| ID | 論点 | 初期方針 |
|---|---|---|
| OPEN-01 | 初期セットアップ | まず既存の Hermes サーバーに接続する PoC。SSH 経由の自動インストール・初期設定は未決定。 |
| OPEN-02 | リモート認証 | 公式 Gateway のリモート方式と端末からの安全な認証を確認。 |
| OPEN-03 | Nous コネクタ | 無料枠・プラン条件・外部クライアントの OAuth 可否を実機確認。 |
| OPEN-04 | Push | イベント配信・FCM/APNs・補助サービスの必要性を確認。 |
| OPEN-05 | Vault / Computer Use | Profile スコープ、外部マネージャー CLI、Bot Screen とブラウザプレビューの差を検証。 |
| OPEN-06 | ライブラリ | 既存の添付・成果物・ファイル API の対応を調査。 |
| OPEN-07 | Desktop 互換 | 空フォルダ、未読、通知設定、グループ等の同期範囲を確認。 |
| OPEN-08 | API バージョン | 安定版と main の差、capability・互換レイヤーを検討。 |
| OPEN-09 | RN 実装構成 | Expo / CLI、RFB ライブラリ、OAuth、通知、公式コード再利用を調査。 |
| OPEN-10 | 公式モバイルアプリ | 機能・公開状況に応じて独自開発の価値を見直す。 |
| OPEN-11 | 公開形態 | 個人利用を先行するか、ストア公開を行うか、配布・運用責任を検討。 |
| OPEN-12 | 複数サーバー | 初期は単一接続を優先する案。Peer やグループのルーティングは後続検証。 |

## 11. 調査の限界

本書は会話内の合意事項と、公式 `main` ブランチのソースコード静的調査を基に作成した。実際のユーザー環境への接続試験、API 契約の完全な照合、全 RPC の利用権限確認、Nous の契約条件確認、RN ビルド試験は未実施。機能の存在だけを理由にリモートでの完全利用や公式 Desktop との完全同期を保証しない。対象バージョンを固定した上で Phase 0 で検証する。

---

**プロジェクトの中心思想:** Hermes の機能を増やすアプリではなく、Hermes の機能をスマートフォンで使いやすくするアプリ。