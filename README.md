# hermate

Hermate は、セルフホストの Hermes Agent をスマートフォンから使うためのモバイルクライアントです。React Native / Expo で開発しています。

- 利用者が自分の Hermes Gateway に接続します。開発者はサーバーを運用しません。
- 公式 Hermes Desktop と互換性のある会話や Agent のデータを使い、スマートフォンではシンプルな操作を重視します。
- Google Play 版は Firebase / FCM とプッシュ通知リレーを使いません。通常のソースビルドでは、任意で FCM と自前のリレー（`relay/`）を使えます。

サーバーやアカウントがなくても、初回画面の「まずはデモで試す（オフライン）」から架空の Agent や会話を試せます。

## 主な機能

- 下部タブは既定で Agents / Connectors / Hub の 3 つです。Kanban・Usage・Settings は Hub から開くか、タブにピン留めできます。Usage では 7日／30日／90日の期間で、推定コスト・トークン（入力＋出力）・セッション数・API 呼び出し数の概要と日別グラフ、モデル別の内訳、プロバイダーの利用枠（レート制限）を確認できます。旧 Rate Limits のタブのピン留め・Hub カードの並びは Usage に移行され、旧 Chat / Bots タブの保存設定は Agents / Connectors に移行されます。
- Kanban は Hermes の Kanban プラグイン（`/api/plugins/kanban/*`）と連携し、ボードの切り替え（アプリ内の選択のみで、サーバー全体の現在ボードは変えません）、タスクの検索・ステータス別一覧・詳細（本文・結果・最新サマリー・コメント・実行履歴）、作成・編集・削除、ステータス・担当・優先度の変更、コメント投稿ができます。`running` への手動変更と期限なしの `scheduled` は選べず、`blocked` にはブロック理由を入力できます。更新は画面表示時・引っ張って更新・操作直後に行います（リアルタイム購読はありません）。プラグインが無効なサーバーでは有効化の案内を表示します。
- Agents タブの Agent ごとの統合チャットは、メインチャットとサイドチャットを右サイドバーで切り替えます。Agent 一覧の各行の下には最近のサイドチャットを最大 2 件表示し、「すべて見る」からその Agent の右サイドバーを開けます。新しいサイドチャットの作成、名前の変更、アーカイブと復元、削除、ピン留めとピン留め解除（ピン留め済みは一覧上部にピンアイコン付きで表示）、ユーザー発言からの分岐と入力修正、`/compact` による圧縮、`/model` と思考レベルの変更ができます。入力欄のモデル表示から Model & Thinking シートを開き、モデル・思考の深さ・お気に入り（★）・全モデルを選べます。メインチャットでの変更は Agent の既定（モデルと思考）、サイドチャットと下書きではその会話だけに適用され、サイドチャット／下書きは Agent の既定に戻せます（サイドチャットで戻すと現在の既定モデルへの固定になり、以後の既定変更には追従しません）。セッションがある会話では Fast（モデルが対応する場合のみ）と Approve（YOLO、会話限定。オンにする際は確認あり）も切り替えられます。過去の履歴へスクロールすると、入力欄の上に最新メッセージへ戻る `↓` ボタンが表示されます（グループチャットも同様）。旧 Chat タブはありません（Workspace（cwd）は下記の Session Settings シートから変更します）。
- Agent ごとの統合チャットでは、実行状況シートから実行中のサブエージェント（ログ末尾の表示・ステアリング送信・中断）、バックグラウンドプロセス（出力末尾の表示・停止・一括停止）、自動化（ゴール／ループ／ハートビートの読み取り専用表示）を確認できます。新しい委任の一時停止も切り替えられます（サーバー全体の新規委任が対象で、実行中の子は止まりません）。サーバーが対応しない RPC は、サブエージェントとバックグラウンドプロセスでは「このサーバーでは未対応」と表示し、自動化と新規委任の切り替えは非表示にします（他のセクションには影響しません）。
- Settings の「表示」にある「ツール呼び出しを表示」「Thinking を表示」（既定はオフ）をオンにすると、Agent の統合チャット（メイン／サイドチャット）でツール呼び出しの詳細と推論（Thinking）をライブ表示と保存履歴の両方に表示します。会話ごとの設定は Session Settings シートの「この会話で表示」から上書きでき、未設定の会話はこのグローバル設定に従います。グループチャットには適用されず、表示する内容や会話別の ON/OFF だけをアカウントごとに端末へ保存し、ツールの引数・結果は保存しません。デモモードの履歴とライブ返信にもサンプルがあります。
- 個別 Agent チャットのヘッダーのコンテキスト表示から Session Settings シートを開き、コンテキスト使用量・内訳と圧縮（既存の ContextSheet）、会話のタイトル、Workspace（現在のフォルダとプロジェクトの表示、プロジェクト選択またはフォルダパス指定での切替。プロジェクト一覧はサーバーが対応する場合のみ）、Agent のプロフィールへの導線、この会話だけの Tool calls / Thinking 表示をまとめて確認・変更できます。タイトルと Workspace の変更は書き込み可能なサイドチャットだけで、メインチャット・下書き・アーカイブ済み・オフライン・応答中／圧縮中は変更できません。プロジェクトを選ぶとその主フォルダへ会話の Workspace を移します。デモモードでもタイトル変更・Workspace 切替・会話別表示・内訳表示・圧縮を試せます。
- Agents 検索と Hub の横断検索は、非表示でないすべての Agent のメインチャット／サイドチャットのタイトルと本文（アーカイブ済みを含む）を対象にします。ルーティンの実行履歴は会話検索に含めません。
- 通知と受信トレイのルーティン結果・承認待ちは、対応する Agent の統合チャットや承認カードへ移動します。
- 統合チャットには Bot Screen 専用のライブパネルがあります。エージェントが Computer Use（`computer_use`）や内蔵ブラウザ（`browser_*`）の操作を始めると自動で開き（Settings の「ライブパネルを自動で開く」でオフ可）、ピル／チャット内ドック／全画面を切り替えられます。ドックの「引き継ぐ」で手動操作に切り替えられ、ボット画面の「{Bot}に戻す」と、画面操作の完了後に続きを依頼する「完了して続きを依頼」は別の操作で、続きのメッセージは明示的に押したときだけ送信されます。アプリ内ブラウザにタブがある会話では、チャットヘッダーの地球アイコンから全画面のブラウザを直接開けます（自動操作と読み取りは全画面ブラウザの「停止」で一時停止できます）。
- デモモードはオフラインの架空データだけで動きます。3 人の Agent（月面図書館のルナ、リサーチ係、おたより係）と、それぞれのメイン／サイドチャット（アーカイブ済みを含む）、承認待ち、複数 Agent のルーティンと未読のある受信トレイ、検索・分岐・圧縮・アーカイブ操作・モデル／思考設定・Fast／Approve・使用量分析・Kanban（2 つのボードと各ステータスのタスク）、実行状況シート（ルナのメイン Agent チャットに実行中のサブエージェント・バックグラウンドプロセス・ゴールと一時停止中のループ、他の会話は空表示）を試せます。デモを終了すると会話は消えます。

## Android の開発ビルド

Node.js / npm、Android SDK、JDK 17 を用意し、USB デバッグを有効にした端末を接続します。SDK のパスは環境に合わせてください。

```sh
npm ci
export ANDROID_HOME=~/Android/Sdk
npx expo run:android
```

接続先には信頼できる Gateway の HTTPS URL を指定してください。HTTP を使えるのは `localhost` と `127.0.0.1` だけです。

## 個人用の Release APK

Metro や USB 接続なしで使える APK を作ります。

```sh
npx expo prebuild --platform android --clean &&
  ./android/gradlew -p android assembleRelease
```

## Google Play 用の AAB

アップロード鍵をリポジトリの外に置き、次の環境変数を秘密管理ツールなどから設定します。

- `HERMATE_UPLOAD_STORE_PASSWORD`: キーストアのパスワード
- `HERMATE_UPLOAD_KEY_ALIAS`: アップロード鍵のエイリアス
- `HERMATE_UPLOAD_KEY_PASSWORD`: アップロード鍵のパスワード

鍵のパスは実際の絶対パスに置き換えてください。モードと署名用の環境変数は Gradle 実行時にも必要です。

```sh
(
  export HERMATE_PLAY_RELEASE=1
  export HERMATE_UPLOAD_STORE_FILE="$HOME/.config/hermate/upload.jks"
  npx expo prebuild --platform android --clean &&
    cd android && ./gradlew bundleRelease
)
```

出力先は `android/app/build/outputs/bundle/release/app-release.aab` です。
通常版と Play 版を切り替えるときは、必ず `--clean` で `android/` を再生成します。通常版に戻すときは先に `HERMATE_PLAY_RELEASE` を未設定にしてください。

## 型チェック・テスト・Android 向けエクスポート

`npm ci` のほか、テストには Bun が必要です。

```sh
npm run typecheck
npx tsc -p relay/tsconfig.json
for f in poc/test-*.ts; do bun "$f" || exit 1; done
npx expo export --platform android
```

## 開発用スクリプト

- `bash scripts/dev-attach.sh`: `adb reverse` と `hermate-test` の接続チケットで開発ビルドをローカルの Gateway につなぎます。
- `bash scripts/sync-hermes-shared.sh`: Hermes 公式の `apps/shared` から共有コードを同期します。`src/hermes/vendor/` は手で編集しないでください。

## 関連情報

- [セキュリティと脆弱性の報告](SECURITY.md)
- [MIT ライセンス](LICENSE)
- [プライバシーポリシー](docs/privacy-policy.html)（公開前に GitHub Pages で `main` の `/docs` を有効にし、[公開先](https://phni3j9a.github.io/hermate/privacy-policy.html)を確認してください）
