# hermate

Hermate は、セルフホストの Hermes Agent をスマートフォンから使うためのモバイルクライアントです。React Native / Expo で開発しています。

- 利用者が自分の Hermes Gateway に接続します。開発者はサーバーを運用しません。
- 公式 Hermes Desktop と互換性のある会話や Agent のデータを使い、スマートフォンではシンプルな操作を重視します。
- Google Play 版は Firebase / FCM とプッシュ通知リレーを使いません。通常のソースビルドでは、任意で FCM と自前のリレー（`relay/`）を使えます。

サーバーやアカウントがなくても、初回画面の「まずはデモで試す（オフライン）」から架空の Agent や会話を試せます。

## 主な機能

- 下部タブは既定で Agents / Connectors / Hub の 3 つです。Rate Limits、Settings、Kanban は Hub から開くか、タブにピン留めできます。旧 Chat / Bots タブの保存設定は Agents / Connectors に移行されます。
- Agents タブの Agent ごとの統合チャットは、メインチャットとサイドチャットを右サイドバーで切り替えます。新しいサイドチャットの作成、名前の変更、アーカイブと復元、削除、ユーザー発言からの分岐と入力修正、`/compact` による圧縮、`/model` と思考レベルの変更ができます。旧 Chat タブとプロジェクト（cwd）選択はありません。
- チャットの `/model` から開くモデル画面には、モデル一覧の上に **Fast** と **Approve** のカードが表示されます。**Fast** は現在のチャットのセッションだけに適用され、下書き（まだセッションがないチャット）、Fast 非対応のモデル、読み込み失敗時はスイッチが無効になり理由が表示されます。**Approve** は Agent（プロファイル）のすべてのチャットに適用されるコマンド承認モード（Smart / Manual / Off）で、Off へ変更するときは対象の Agent と「確認なしでコマンドが実行される」影響を確認ダイアログで示します。「重要操作の生体認証」が有効なら、端末認証を経て保存します。管理者が固定した承認モードは変更できません。これらのカードはチャット文脈があるときだけ表示され、Settings のアプリ全体の既定モデルや Agent 詳細・編集から開いたモデル画面には表示されません。
- 統合チャットでは作業中の途中経過をそのまま表示し、完了後は最終回答の上にまとめます。「途中経過」の行をタップすると、内容を開いたり閉じたりできます。行には途中のメッセージ数と、履歴の時刻から分かる場合は作業時間を表示します。途中経過も会話内検索の対象です。回答のコピーボタンでは最終回答だけをコピーできます。
- Agents 検索と Hub の横断検索は、非表示でないすべての Agent のメインチャット／サイドチャットのタイトルと本文（アーカイブ済みを含む）を対象にします。ルーティンの実行履歴は会話検索に含めません。
- 通知と受信トレイのルーティン結果・承認待ちは、対応する Agent の統合チャットや承認カードへ移動します。
- 統合チャットには Bot Screen 専用のライブパネルがあります。エージェントが Computer Use（`computer_use`）や内蔵ブラウザ（`browser_*`）の操作を始めると自動で開き（Settings の「ライブパネルを自動で開く」でオフ可）、ピル／チャット内ドック／全画面を切り替えられます。ドックの「引き継ぐ」で手動操作に切り替えられ、ボット画面の「{Bot}に戻す」と、画面操作の完了後に続きを依頼する「完了して続きを依頼」は別の操作で、続きのメッセージは明示的に押したときだけ送信されます。Bot がアプリ内ブラウザでページを開くと、その返信の直下にドメインとタイトルのカードが表示され、タップすると全画面のブラウザで開けます（自動操作と読み取りは全画面ブラウザの「停止」で一時停止できます）。
- Bot Screen を引き継ぐと「コンピューター」の画面下にトラックパッドが表示されます。チャットでは引き継いだ後に「トラックパッド」を押すと、操作用の全画面が開きます。指を滑らせてカーソルを動かし、タップで左クリック、長押ししたまま動かすとドラッグ、2 本指の上下移動でスクロールできます。左右のクリックボタンと映像の直接タップも使えます。
- Agent の SOUL.md は、Agent 詳細の「SOUL.md」から全画面で Markdown として閲覧でき、「編集」で全画面編集・保存できます。Agent 編集画面では既存 Agent の SOUL.md は専用画面から編集し（新規作成時は作成フォームで指定）、Gateway が対応していない場合は案内が表示されます。
- Agent のスキルは、Agent 詳細の「スキル」画面で各スキルをタップすると SKILL.md を全画面で Markdown として閲覧でき、「編集」で全画面編集・保存できます。編集では frontmatter も含めた SKILL.md 全体をそのまま扱い、閲覧時は frontmatter を名前・説明などの項目として本文の上に表示します。サーバー側の検証エラーは理由を表示します。オン／オフの切り替えは従来どおり行え、Gateway が対応していない場合は案内が表示されます。
- Kanban は Hub のカード、Hub の横断検索、Agent 詳細（その Agent に絞り込んだボードを開き、未完了タスク数を表示）から開けます。ボードの切り替え、ローカル検索、担当・テナント・アーカイブでの絞り込み、ステージごとのカード一覧と件数、長押し／メニューからのステージ移動（移動先はワークフローで許可されたステージのみ。スケジュール日時・ブロック理由・完了メモに対応）、新規タスク作成（自動割り当て、担当・優先度、詳細設定で親タスク・スキル・ワークスペース・モデル／プロバイダー／思考深度・ゴールモード・最大実行時間）、タスク詳細（Markdown の説明、タイトル・説明の編集、ID／タイトルのコピー、担当・優先度・モデル／プロバイダー／思考深度の変更と解除、ブロック理由・予定日時・作成／開始／完了時刻・親子タスク／コメント件数の表示、アーカイブと復元、削除）ができます。Hermes Agent 側で Kanban プラグイン（`/api/plugins/kanban/*`）が有効な Gateway が必要です。Phase 1 のため、コメント投稿、依存リンクや添付ファイルの編集、実行履歴・イベント一覧、WebSocket によるリアルタイム同期、オーケストレーション設定、ボード自体の作成・編集はまだ含みません。テストモード（`TEST_PROFILE_ONLY`）では読み取り専用になり、書き込みの操作は表示されません。
- PC の入力欄をクリックしてからキーボードボタンを押すと、トラックパッドの代わりにキーボードと特殊キーが表示されます。スマホの日本語入力は変換を確定した時点で PC に送られます。
- デモモードはオフラインの架空データだけで動きます。3 人の Agent（月面図書館のルナ、リサーチ係、おたより係）と、それぞれのメイン／サイドチャット（アーカイブ済みを含む）、承認待ち、複数 Agent のルーティンと未読のある受信トレイ、検索・分岐・圧縮・アーカイブ操作・モデル／思考設定、SOUL.md とスキルの SKILL.md の閲覧・編集、Kanban の複数ボードとタスクの作成・編集・ステージ移動・アーカイブ／削除を試せます。デモを終了すると会話は消えます。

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
