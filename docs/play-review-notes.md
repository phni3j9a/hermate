# Google Play 審査用メモ：オフラインデモ

## App content → App access

Select **All or some functionality is restricted** and add instructions. Suggested name: **Hermate – offline demo (Japanese UI)**. Leave credential fields blank; use the text below for the access instructions.

### Sign-in details and review instructions

```text
No account, server or network is needed for review. Live use requires the user's own self-hosted Hermes Gateway, so there are no reviewer credentials. The UI is in Japanese.

1. Install and open Hermate. On the sign-in screen, leave all fields blank and tap デモモードで試す（オフライン） (Try offline demo) below サインイン (Sign in).
2. The top banner reads デモモード（オフライン・架空データ） (Demo mode – offline, fictional data). All samples are fictional. Demo changes stay in memory only. Nothing you enter in the demo is sent or saved to disk.
3. In チャット (Chat), send a short message to start a conversation and watch a simulated reply stream in. Open the top-left menu to switch conversations. Tap the pencil icon for a new chat or チャットを検索 (Search chats) and search for 月面 (lunar surface).
4. Open 星見会の予定を登録 (Schedule a stargazing event) from chat history. The pending calendar tool request offers 今回だけ許可 (Allow once) and 拒否 (Deny). Alternatively, on the Bot tab, tap 要対応 (Needs attention) at the top to open 受信トレイ (Inbox). Tap 承認待ち (Pending approval) and choose 今回のみ許可 (Allow once) or 拒否 (Deny). This is the same request. Exit and restart the demo to try the other choice. No real calendar is changed.
5. In the Bot list, tap おたより係 (Newsletter bot) to chat. Tap its name at the top for details, then inspect ルーティン (Routines) or スキル (Skills). In コネクタ (Connectors), browse the catalog and open Hermes の保管庫 (Hermes Vault) to see sample entries. Live integrations are unavailable.
6. Tap 終了 (Exit) on the banner, or open the Chat menu, tap the account row at the bottom for 設定 (Settings) and tap デモを終了してサインインへ戻る (Exit demo and return to sign-in). This discards the demo session.
```

### Short version for a limited text field

```text
Install and open Hermate (Japanese UI). No login, server or network needed. Tap デモモードで試す（オフライン） (Try offline demo) below サインイン. Banner: デモモード（オフライン・架空データ）. Send a chat, search history, try Bot → 要対応 (Inbox) → 承認待ち (Allow/Deny), or browse コネクタ (Connectors). Tap 終了 (Exit). Fictional data; input stays in memory, never sent or saved. Live use requires your own self-hosted Hermes Gateway; no reviewer credentials.
```

## 日本語補足

審査員や初めて使う人が、実サーバーの資格情報なしで主要画面と操作を確認するためのデモです。デモ操作による通信は 0 件で、実アカウントのデータを読み書き・削除しません。終了すると変更は破棄され、次回は承認待ちを含む初期状態から始まります。[信頼境界と端末データの分離](public-release-security.md#google-play-審査用オフラインデモ)も参照してください。

### デモで利用できない操作

- 添付・音声入力、アバターの撮影・画像選択・生成は「デモモードでは利用できません」と表示します。
- ルーティンの実行・編集、保管庫への追加、外部サービスの接続、スキルの変更、コンピューター操作、成果物の保存などはできません。未対応の要求はデモ内で拒否し、画面によっては個別のエラーを表示します。
- 設定のサーバー行はデモ表示に置き換わり、Push 設定と Bot 別通知は非表示です。アプリロック・生体認証は「デモ中は変更不可」。設定のプライバシーポリシーやチャット本文の外部リンクは開きません。

### ローカル検証と提出前チェック

- [ ] リポジトリ直下で `bun poc/test-demo-mode.ts` を実行し、送受信・検索・承認・再入場時の初期化と、通信・実ストアへのアクセスがないことをモックで確認する。
- [ ] 提出用ビルドを新規インストールし、機内モードで上記の手順を確認する。終了方法を両方試し、再入場後にもう一方の承認操作を試す。
- [ ] Play Console の「アプリのコンテンツ → アプリのアクセス権」で一部または全部の機能に制限がある選択肢を選び、手順を追加する。
- [ ] 英語の手順を貼り付ける。文字数が収まらなければ短縮版を使う。実際の接続先・資格情報は記入せず、保存後に手順が欠けていないことを確認して審査に提出する。
