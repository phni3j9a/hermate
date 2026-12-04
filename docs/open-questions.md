# 未確定事項・判断待ち（Phase 0 時点）

調査の根拠は [hermes-api.md](hermes-api.md)、設計案は [architecture.md](architecture.md) にまとめた。

2026-12-04 の要件書更新（`17f386a`）で、アーキテクチャ・API・ライブラリ・実装方法・優先順位・検証方法は開発エージェントが決めてよいことになった。そのため D-1・D-3・D-4 は、次の作業でエージェントが決定して記録する。D-2（プロダクトの基本方針に関わる）と D-5（料金・認証情報の利用）は相談事項として残す。OPEN-xx の ID は要件書 v0.1 の未確定事項から引き継いだもの。

## ユーザー判断が必要な事項

### D-1 対象 Hermes バージョン

- **現状**: 稼働中は v0.23.6 stable（`a6d60eda`）。`main` は 1676 コミット先行しており、Bot 関連・Vault・API 契約に差分がある。
- **案**:
  - (a) v0.23.6 に固定する。Hermes の stable 更新に合わせて追従する。**推奨**。
  - (b) `main` に追従する。

### D-2 公式モバイルアプリが存在すること（OPEN-10）

公式の **Hermes Mobile（iOS / Android）が beta として存在する**ことを確認した。

- **公開と配布の状況**:
  - 2026-10-31 に NousCon で公開された。
  - パッケージ名は `ai.nousresearch.hermes.mobile`。
  - Android は Firebase App Distribution、iOS は TestFlight で配布されている。
  - 現在は満員で、ウェイトリスト制になっている。
  - 2026-11-13 に build 44 が出ている。
  - 正式リリースは年内という報道があるが、未確定。
- **機能**: 自分の Gateway に接続し、ストリーミング Chat、承認、Bot とルーティンの管理、音声を扱える。Push には Gateway 側に公式プラグイン `hermes-mobile-app-connector` が必要。
- **ソース**: アプリ本体は非公開（NousResearch の公開リポジトリに無い）。Gateway 側のプラグイン `hermes-mobile-app-connector` は `NousResearch/hermes-official-plugins` で MIT として公開されている。中継サーバー（relay）のソースは未確認。
- **参照**: https://hermes-agent.nousresearch.com/mobile 、issue #147361 / #147269 / #147651

決める必要があること:

- このまま独自開発を続けるか。
- 続ける場合、差別化の軸を何にするか。候補は次のとおり。
  - Grok Bot 風の Bot UX
  - 日本語 UX
  - Connectors の一元管理
  - Galaxy Fold 対応
- 公式 beta を試せる場合は、先に実際に触って比較する案もある。

### D-3 認証方式（OPEN-02）

- **案**:
  - (A) パスワードログイン + Cookie（公式 Mobile と同じ）。**初期案として推奨**。
  - (B) native PKCE（loopback 限定のためネイティブ実装が必要）。
  - (C) デプロイ用トークン（本番の設定変更が必要）。
- **決める必要があること**: パスワードを端末に保存するか、毎回入力するか。

### D-4 Push 通知の方式（OPEN-04）

- **案**:
  - (1) cron の結果を既存の ntfy / Telegram に配信する。追加実装なし。
  - (2) hermate 用の Gateway プラグインから FCM へ送る。FCM プロジェクトと資格情報の運用が必要。
  - (3) 公式プラグイン `hermes-mobile-app-connector`（MIT、旧 `hermes-mobile-push`）をそのまま使い、送信先の relay URL だけを自前の中継サーバーに向けて FCM に転送する。Hermes 本体の改造が不要になる可能性がある（未検証）。
- **未確定の前提**: アプリを完全に終了している間の通知を、Phase 1 で必須にするか。

### D-5 書き込みを伴う検証の許可

Phase 0 の完了条件を満たすには、次の検証が必要。いずれも本番 Profile には触れず、専用のテスト Profile（例: `hermate-test`）で行う。

- (1) テスト Profile を作成する（`profiles.create`。`clone_from` は使わず、資格情報もコピーしない）。
- (2) その Profile で通常 Chat を作成・送信・停止する。
  - モデル API を呼ぶため、料金が発生する。
  - 使うモデルとプロバイダーを決めてもらう必要がある。
- (3) テスト Profile で正規 Bot Chat を作成し、公式 Desktop から見えるか確認する。
- (4) パスワードログイン経路（D-3 の A）の確認。そのためにパスワードを使ってよいか。使う場合、環境変数で渡すか、`config.yaml` から読んでよいか。

## 技術的な未解決事項

| ID | 論点 | Phase 0 の結果 | 次の確認 |
|---|---|---|---|
| OPEN-01 | 初期セットアップ | 既存 Gateway の Webapp と tailscale serve がすでに使える状態 | 不要（SSH による自動セットアップは範囲外のまま） |
| OPEN-02 | リモート認証 | 経路 A〜E を特定した（hermes-api.md §3.2） | 実機で経路 C を確認。下の補足を参照 |
| OPEN-03 | Nous コネクタ | RPC は存在する。OAuth の戻り先、契約、無料枠は未確認 | テスト Profile で `connectors.catalog/list` を読み取り確認 |
| OPEN-04 | Push | アプリ内通知の材料（イベント、Inbox）はそろっている。端末を閉じている間の通知はプラグインが必要 | D-4 |
| OPEN-05 | Vault / Computer Use | Vault の秘密値は入力専用。`preview.fill` はクライアント側ブラウザが前提。画面中継は RFB over WS（30 秒チケット、lease 制） | display のリモート到達性と、noVNC が WebView で動くかを確認 |
| OPEN-06 | ライブラリ・成果物 | 添付は base64 / data URL で送れる。成果物のダウンロード経路は未特定 | `hermes_cli/web_routers/files.py` / `transfer.py` を調査 |
| OPEN-07 | Desktop 互換 | Bot Chat、BotMeta、Inbox の既読はサーバーで共有される。**空セクションと並び順は Desktop のローカル保存** | Bot Chat の未読判定方法と、空セクションの扱いを決める |
| OPEN-08 | API バージョン | `runtime.describe.capabilities` と `/api/status.auth_flows` で機能を検出できる | 対応する capability の一覧を実装側で定義する |
| OPEN-09 | RN 構成 | 公式 `JsonRpcGatewayClient` は無改造で動いた（bun） | Expo 開発ビルドで Metro による解決と、実機での WS 接続を確認 |
| OPEN-10 | 公式モバイルアプリ | **beta が存在する**（D-2） | D-2 |
| OPEN-11 | 公開形態 | 未着手 | D-2 の結果しだい |
| OPEN-12 | 複数サーバー | 識別子の設計だけ用意した（接続先 ID + profile + stored ID） | Phase 3 |

OPEN-02 の補足:

- tailscale serve を経由すると、Gateway からは接続元が loopback に見える。この扱いを確認する必要がある。
- Cookie の寿命と自動更新も確認する。

Phase 0 で新たに見つかった事項:

- **N-1**: Session Authority と tui_gateway で、同じ名前のメソッドの仕様が異なる。旧 `session.title/delete/set_hidden` を使い続けるか、`session.mutate` を使うかを確認する。また、`session.mutate` の各 operation の payload 形式を確認する。
- **N-2**: `cron.manage` には編集と即時実行が無い。Desktop がどう実現しているか（削除して追加し直すのか、`cron.submit` を使うのか）を確認する。
- **N-3**: `deliver: bot-chat` で配信した cron の結果が、公式 Mobile では「ユーザーが入力したメッセージ」として表示される不具合が報告されている（#147573）。hermate ではメッセージの種別を正しく判定する必要がある。
- **N-4**: `gui` 由来のセッションでは idle reset が効かないという報告がある（#147660）。長期の Bot Chat で圧縮が繰り返されるリスクがある。
