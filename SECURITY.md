# セキュリティポリシー

## 脆弱性の報告

**公開 Issue や PR には書かないでください。** GitHub の **Security → Report a vulnerability**（Private Vulnerability Reporting）から非公開で報告してください。
ボタンが表示されない場合は、詳細を書かずに「セキュリティ報告の連絡先を希望」とだけ Issue を作成してください。非公開の連絡手段を案内します。

- 対象バージョンまたはコミット、OS、再現条件、手順、影響を添えてください。
- 実際のホスト名、Cookie、トークン、鍵、会話本文などは伏せてください。
- 検証は自分が管理する端末・サーバーに限ってください。

## 対象

- サポート対象は `main` の最新コミットと Google Play の最新公開版（配布開始後）。
- 対象: Hermate の認証・端末保存・通信・リンク処理などの不備と、このリポジトリの `relay/` の脆弱性。
- 対象外: 個別のサーバーの誤設定、Hermes Gateway 本体や外部サービス単体の脆弱性。該当する運用者・開発元へ報告してください。

## 運用と信頼境界

Hermate は各利用者が自分の Hermes Gateway に接続するセルフホスト型クライアントです。開発者が運用するのは、任意で使うプッシュ通知リレーだけです。
接続先の公開範囲・TLS・認証と権限管理は Gateway 運用者の責任です。信頼できる接続先だけを指定してください。
クライアントは資格情報を扱い、端末の保護されたストレージにセッションを保存します。端末自体にもロックを設定してください。

外部ログイン（Native PKCE）では、Gateway が返す `X-Hermes-Login-Id` をトークンとともに SecureStore に保存します。サインアウト時は、その ID とトークンを同じ Gateway の `POST /auth/native/logout` に送り、このログインの失効を要求します。外部の認証元からはサインアウトしません。ログイン ID のない旧セッションや手入力したセッショントークンはこの API に送りません。
通信エラーや Gateway の非対応などで失効できなくても端末側の削除は続けます。端末に保存する情報とサインアウト時の削除範囲は[プライバシーポリシー](docs/privacy-policy.html#ja)を参照してください。

### プッシュ通知リレー（`relay/`）

プッシュ通知は初期状態でオフです。有効にした場合だけ、Cloudflare Workers 上の公開リレー `hermate-push.quarterlambda.com` と Google の FCM を経由します。

- 通知のタイトルと本文は、Gateway のプラグインが AES-256-GCM で暗号化し、端末だけが復号します。復号鍵は Gateway と端末だけが持ち、リレーには送りません。
- リレーが受け取る平文は、通知の種類、送信元の区分、セッション ID、重複判定用の ID などの配送情報と定型文です。端末の登録情報（FCM トークン、端末 ID、機種名、通知の種類の設定）は保存しますが、通知の内容は保存しません。
- リレーの認証には Gateway ごとの install key を使います。リレーは SHA-256 ハッシュだけを識別子として使い、install key 自体は保存・記録しません。install key を持つ人は、その Gateway の通知先を登録・削除できるため、秘密情報として扱ってください。
- 1 install key あたりの通知数・端末数、IP アドレスごとのリクエスト数、本文サイズに上限があります。
- Firebase のサービスアカウント鍵は Workers Secrets だけに置き、リポジトリやログに含めません。

## Reporting a vulnerability

Use GitHub **Security → Report a vulnerability** (Private Vulnerability Reporting).
Include the version, reproduction steps and impact. Remove all secrets.
**Do not put details in a public issue or PR.** If the button is unavailable, open an issue titled only "Security contact request" (no details) and we will arrange a private channel.
