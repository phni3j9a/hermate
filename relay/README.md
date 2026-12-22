# Hermate Push Relay (Cloudflare Workers + Durable Objects)

`hermes-mobile-app-connector` の `POST /notify` を受け、登録済み端末へ FCM HTTP v1 の data-only 通知を配信するリレーです。
Node/Bun の常駐サーバーは無く、Cloudflare Workers 上で動きます。インストール（install key の SHA-256）ごとに 1 つの SQLite ベース Durable Object（`InstallStore`）を持ち、端末・イベント重複・レート制限の状態をそこに置きます。FCM への送信は Worker から行い、DO は状態の読み書きだけを担当します。

## エンドポイント

- `GET /health` — 認証不要（`{"ok":true,"service":"hermate-push-relay","version":1}`）
- それ以外は `Authorization: Bearer <install key>`（32〜256 文字の `[A-Za-z0-9_-]`）が必要。無効なら `401 {"error":"unauthorized"}`。
- `POST /notify` — 通知を受け、端末ごとの prefs で絞り込んで送信
- `POST /devices/register` — 端末の登録・更新（`device_id` 単位の upsert）
- `DELETE /devices/:id` — 端末の削除
- `POST /devices/:id/test` — テスト通知（任意で `sealed` を透過）
- `POST /activity` / `POST /devices/:id/wake` — 未実装（`404 {"error":"not_implemented"}`）

## 保存するもの / 保存しないもの

DO に保存するのは、インストールごとの端末情報（`device_id`、FCM token、`platform`、`label`、`prefs`、`registered_at`/`updated_at`）、10 分間のイベント重複判定用の `event_id` と期限、レート制限カウンタ（1 分・1 日）だけです。端末の登録は `updated_at` から 270 日で期限切れになり、アラームで削除されます（アプリは起動のたびに再登録します）。

- install key そのものは保存しません（DO の名前は SHA-256 ハッシュ、状態にも残しません）。
- 通知の `title` / `body` / `sealed`（暗号化プレビュー）は保存しません。FCM へ渡すだけです。
- Firebase のサービスアカウントは Worker の secret（`FIREBASE_SERVICE_ACCOUNT_JSON`）で、DO には置きません。
- ログには install key、通知本文・タイトル・`sealed`、FCM token、認証情報を出しません（install id は先頭 8 文字、通知種別は既知のものだけ名前を出します）。
- 登録の無いインストールへの `/notify`・`/test`・`DELETE` はストレージへ書き込みません。端末が削除され期限切れのイベント・カウンタも無くなった DO は、アラームで `deleteAll()` して空に戻ります。

## 制限

- リクエストボディ: 最大 64 KB（実際のストリームで強制。`content-length` は参考値）
- インストールごと: 1 分あたり 30 回、1 日（UTC）あたり 500 回。`/notify` と `/test` で共有し、FCM に送信しようとしたリクエストだけ数えます。フィルタ・重複・端末なし・404 は数えません。上限超過は `429 {"error":"rate_limited"}`（`Retry-After` 秒付き）で、イベント重複は記録しません。
- 端末数: インストールあたり最大 10。11 台目の新しい `device_id` は `429 {"error":"too_many_devices"}`。既存 `device_id` の更新は上限でも可能です。同じ FCM token を持つ別の `device_id` は登録時に置き換えます。
- IP ごと: すべてのルート（`/health` を除く）に Workers Rate Limiting binding で 120 回/分（Cloudflare のロケーション単位の近似、`CF-Connecting-IP` キー）。
- 削除や再登録でレート制限カウンタはリセットされません。

## デプロイ

初回のみ Cloudflare にログインします。`wrangler.toml` のカスタムドメイン `hermate-push.quarterlambda.com` は、同じアカウントの `quarterlambda.com` ゾーンが有効であることが前提です（DNS レコードと証明書は Cloudflare が自動作成）。

```sh
cd relay
npx wrangler@4 login
npx wrangler@4 secret put FIREBASE_SERVICE_ACCOUNT_JSON < ~/.config/hermate/firebase-service-account.json
npx wrangler@4 deploy
```

`secret put` の挙動（Wrangler 4 系）:

- Worker がまだ無い場合は、作成確認のあと**空の Worker** を作って secret を登録します（非対話環境では自動作成）。その後の `deploy` で実コードが入り、secret はデプロイで消えません。
- 既に Worker がある場合、`secret put` は secret を更新した新しいバージョンを**即時デプロイ**します。コードの変更は別途 `deploy` してください。
- secret 未設定・不正でも `/health` は 200、端末登録は動作します。通知の送信は `/notify` が `500 {"error":"internal"}`、`/test` が `502 {"status":"failed","error":"fcm_error"}` になります。

デプロイ後の確認:

```sh
curl https://hermate-push.quarterlambda.com/health
```

## ローカル開発

Wrangler のローカル実行（workerd）で確認できます。秘密情報は `relay/.dev.vars` に置き、**絶対にコミットしない**でください（`.gitignore` 済み。`.wrangler/` も無視されます）。サービスアカウントの `token_uri` は本物のままにせず、テストでは到達できないローカルアドレスへ向けると安全です。

```sh
cd relay
cat > .dev.vars <<'EOF'
FIREBASE_SERVICE_ACCOUNT_JSON='{"type":"service_account","project_id":"demo","client_email":"relay@demo.iam.gserviceaccount.com","private_key":"-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n","token_uri":"http://127.0.0.1:9/token"}'
EOF
npx wrangler@4 dev --local
curl http://127.0.0.1:8787/health
```

## 自分のリレーを使う

1. `relay/wrangler.toml` の `[[routes]] pattern` を自分のドメイン（または `hermate-push.<your-domain>`）に変え、必要なら `[[ratelimits]] namespace_id` をアカウント内で一意な値にします。
2. 上記の手順でデプロイし、`FIREBASE_SERVICE_ACCOUNT_JSON` を設定します。
3. アプリを `EXPO_PUBLIC_HERMATE_RELAY_URL=https://<your-relay-host>` を指定してビルドします（未指定時は `https://hermate-push.quarterlambda.com`）。

サービスアカウント鍵は、アプリのビルドに使う `google-services.json` と同じ Firebase プロジェクトのものを使ってください。別のプロジェクトの鍵では送信できません。
