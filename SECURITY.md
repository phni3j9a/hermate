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

Hermate は各利用者が自分の Hermes Gateway に接続するセルフホスト型クライアントです。開発者はサーバーを運用しません。
接続先の公開範囲・TLS・認証と権限管理は Gateway 運用者の責任です。信頼できる接続先だけを指定してください。
クライアントは資格情報を扱い、端末の保護されたストレージにセッションを保存します。端末自体にもロックを設定してください。
端末に保存する情報とサインアウト時の削除範囲は[プライバシーポリシー](docs/privacy-policy.html#ja)を参照してください。

**任意の Push リレー（`relay/`）はインターネットへ直接公開しないでください。**
loopback または tailnet 内に限定します。ソースビルド向けの実験機能で、Google Play 版には含まれません。

## Reporting a vulnerability

Use GitHub **Security → Report a vulnerability** (Private Vulnerability Reporting).
Include the version, reproduction steps and impact. Remove all secrets.
**Do not put details in a public issue or PR.** If the button is unavailable, open an issue titled only "Security contact request" (no details) and we will arrange a private channel.
