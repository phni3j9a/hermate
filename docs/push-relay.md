# Hermate Push Relay（`relay/`）

Hermes 公式プラグイン `hermes-mobile-app-connector`（v0.23.6）の Push 通知を、FCM HTTP v1 経由で hermate の Android 端末へ届ける自前リレー。方針は [official-mobile.md](official-mobile.md) §3（D-4）。

```
Hermes Gateway ─(POST /notify, Bearer install_key)─▶ relay ─(FCM HTTP v1, data-only)─▶ Android (app.hermate)
hermate アプリ ─(POST /devices/register など, Bearer install_key)─▶ relay
```

- 通知本文は `hermes.sealed`（AES-256-GCM、鍵は Gateway と端末だけが持つ）に入っている。リレーは**復号せず**、`sealed_v` / `sealed_data` としてそのまま端末へ渡す。
- 依存パッケージなし（`node:http` / `node:crypto` / `node:fs` / `fetch` のみ）。Bun で動かす（Node 22.18 以降でも `node relay/src/server.ts` で動く。型のみの構文で書いている）。

| ファイル | 役割 |
|---|---|
| `relay/src/server.ts` | HTTP サーバー。CLI エントリポイント兼 `createRelayServer()`（テスト用ファクトリ） |
| `relay/src/fcm.ts` | サービスアカウントの RS256 JWT → OAuth2 アクセストークン（期限 5 分前に更新）→ `projects/{project_id}/messages:send` |
| `relay/src/store.ts` | 端末登録の永続化（`install_id` 単位、`0600`、一時ファイル + rename による原子的書き込み） |
| `relay/src/protocol.ts` | 型、Bearer 認証、`event_id` の重複排除（10 分）、`prefs` フィルタ、FCM `data` の組み立て |
| `relay/hermate-relay.service.example` | systemd `--user` ユニットの雛形 |
| `poc/test-push-relay.ts` | 偽 OAuth2 / FCM サーバーに対する統合テスト |

## 起動と環境変数

```sh
bun run relay/src/server.ts
```

| 変数 | 既定値 | 内容 |
|---|---|---|
| `HERMATE_RELAY_HOST` | `127.0.0.1` | 待ち受けアドレス。外部へは `tailscale serve` 経由で出す |
| `HERMATE_RELAY_PORT` | `9125` | 待ち受けポート |
| `HERMATE_FIREBASE_SA_PATH` | `~/.config/hermate/firebase-service-account.json` | Firebase サービスアカウント JSON。`project_id` もここから読む（コードに書かない） |
| `HERMATE_RELAY_STATE_PATH` | `~/.config/hermate/relay-state.json` | 端末登録の保存先（`0600`）。壊れている場合は上書きせず起動を中止する |

サービスアカウント JSON はリポジトリに置かず、`chmod 600` にしておく。

## API 契約

認証: `GET /health` 以外はすべて `Authorization: Bearer <install_key>`。`install_key` は 32〜256 文字の `[A-Za-z0-9_-]`（プラグインの `pairing.py` と同じ規則）。欠落・形式不正は `401 {"error":"unauthorized"}`。リレーは `install_id = sha256(install_key)`（小文字 hex）だけを保存・索引に使い、`install_key` 自体は保存しない。

共通のエラー: 本文が 64 KiB 超 → `413 {"error":"payload_too_large"}`、JSON 不正 → `400 {"error":"invalid_json"}`、形式不正 → `400 {"error":"invalid_body"}`、未定義のルート → `404 {"error":"not_found"}`。

| メソッドとパス | 呼び出し元 | 応答 |
|---|---|---|
| `GET /health` | 監視 | `200 {"ok":true,"service":"hermate-push-relay","version":1}`（認証不要） |
| `POST /notify` | Gateway（プラグイン） | 下記 |
| `POST /devices/register` | アプリ | `200 {"ok":true,"install_id","device_id","registered_at"}` |
| `DELETE /devices/:deviceId` | アプリ | `200 {"ok":true,"removed":<bool>}` |
| `POST /devices/:deviceId/test` | アプリ | `200 {"status":"ok","sent":1}` / `502 {"status":"failed","error":"fcm_error"}` / `404 {"error":"device_not_found"}` |
| `POST /activity`、`POST /devices/:id/wake` | プラグイン | `404 {"error":"not_implemented"}`（プラグインは 404 を受けると 1 時間待って再試行する） |

### `POST /notify`

本文（`push/adapter.py` / `push/privacy.py` が送る形。ほかのキーは無視する）:

```json
{
  "title": "Hermes Agent",
  "body": "New activity. Open Hermes Agent to view.",
  "kind": "reply",
  "thread_id": "<HMAC token>",
  "hermes": {
    "session_id": "…", "source": "desktop", "is_subagent": false, "desktop_active": false,
    "sealed": { "v": 1, "data": "<base64>" },
    "event_id": "<HMAC>",
    "private_preview_unavailable": false
  }
}
```

処理順:

1. `(install_id, hermes.event_id)` が 10 分以内に来ていれば `200 {"status":"suppressed","reason":"duplicate"}`。
2. 登録端末がなければ `200 {"status":"suppressed","reason":"no_devices"}`。
3. 端末ごとの `prefs`（既定はすべて `true`）で絞り込む。すべて除外されたら `200 {"status":"suppressed","reason":"filtered"}`。
   - `reply` → `prefs.reply`
   - `approval` / `clarify` / `input` / `sudo` / `secret` → `prefs.approval`
   - `delivery`（`kind` 省略時も）→ `prefs.routine`
   - それ以外（`turn_error`、`credits`、`system` など）→ 常に配信
4. 残った端末へ FCM で送る。結果は `sent > 0` なら `200 {"status":"ok","sent":n,"failed":f}`、全滅なら `200 {"status":"failed","sent":0,"failed":f}`（プラグインの `_notify_failure` は後者だけを失敗として扱う）。

### `POST /devices/register`

```json
{ "device_id": "pixel-abc123", "fcm_token": "…", "platform": "android", "label": "Pixel", "prefs": { "reply": true, "approval": true, "routine": false } }
```

- `device_id`: `^[A-Za-z0-9._-]{4,128}$`、`fcm_token`: 1〜4096 文字、`platform`: `"android"` のみ、`label`: 128 文字以内（任意）。
- 同じ `device_id` の再登録は上書き（upsert）。`registered_at` は初回のまま、`prefs` は既存値に差分をマージする。

### `POST /devices/:deviceId/test`

本文は任意で `{ "sealed": { "v": 1, "data": "<base64>" } }`。`kind: "test"`、`title: "Hermate"`、`body: "テスト通知が届きました"` で送る。

### 端末へ届く FCM メッセージ

`notification` ブロックを持たない **data-only** メッセージ（アプリが終了していても `FirebaseMessagingService.onMessageReceived` が呼ばれる）。`data` の値はすべて文字列。

```json
{
  "message": {
    "token": "<fcm_token>",
    "android": { "priority": "HIGH" },
    "data": {
      "hermate_v": "1",
      "kind": "reply",
      "title": "Hermes Agent",
      "body": "New activity. Open Hermes Agent to view.",
      "install_id": "<sha256(install_key)>",
      "sealed_v": "1",
      "sealed_data": "<base64>",
      "session_id": "…",
      "event_id": "…",
      "thread_id": "…"
    }
  }
}
```

- `hermate_v` / `kind` / `title` / `body` / `install_id` は常に入る。`sealed_v` / `sealed_data` は `sealed` があるときだけ、`session_id` / `event_id` / `thread_id` は空でないときだけ入る（FCM の 4 KB 制限のため）。
- `title` は 100 文字、`body` は 400 文字で切る（プラグインは汎用文面しか平文で送らない。本物のプレビューは `sealed` 側）。
- FCM が `UNREGISTERED`、または `message.token` に対する `INVALID_ARGUMENT` を返した端末は登録から削除する。そのほかの失敗（5xx、ネットワーク、メッセージ過大など）では削除しない。

## セキュリティ

- ログに出すのは結果の件数・HTTP ステータス・`install_id` の先頭 8 文字だけ。`install_key`、FCM トークン、アクセストークン、秘密鍵は出さない。
- `install_key` の形式が正しければ誰でも登録できる（許可リストはない）。**リレーは `127.0.0.1` と tailnet（`tailscale serve`）以外に公開しない**。`tailscale funnel` は使わない。
- 状態ファイルとそのディレクトリは `0600` / `0700` で作る。

## ローカル開発（USB 接続の実機）

```sh
bun run relay/src/server.ts            # Hermes ホストで起動
adb reverse tcp:9125 tcp:9125          # 端末の 127.0.0.1:9125 → Hermes ホストの 127.0.0.1:9125
curl -s http://127.0.0.1:9125/health
```

アプリの `/pair` で `relay_url` に `http://127.0.0.1:9125` を登録する（プラグインは `http://` を localhost にだけ許可する）。Gateway も同じホストなので、同じ URL で届く。

## tailnet への公開

```sh
tailscale serve --bg --https=9125 http://127.0.0.1:9125
tailscale serve status
```

- 端末からは `https://<machine>.<tailnet>.ts.net:9125` で届く。これを `/pair` の `relay_url` に登録する。Gateway も同じホストから同じ URL へ送る。
- Gateway に `HERMES_MOBILE_PUSH_RELAY_URL`（または `platforms.push.relay_url`）を設定しない。運用者の URL はペアリングより優先され、`/pair` の応答の `relay_url` もその値になるため、`http://127.0.0.1:9125` などを設定すると端末側の登録先までずれる。

## systemd（ユーザーサービス）

```sh
mkdir -p ~/.config/systemd/user
cp relay/hermate-relay.service.example ~/.config/systemd/user/hermate-relay.service
# WorkingDirectory と ExecStart（bun のパス）を環境に合わせる
systemctl --user daemon-reload
systemctl --user enable --now hermate-relay.service
journalctl --user -u hermate-relay -f
```

ログアウト中も動かすには `loginctl enable-linger "$USER"`。

## テスト

```sh
bun poc/test-push-relay.ts               # 偽 OAuth2 / FCM サーバーに対する統合テスト
npx tsc -p relay/tsconfig.json           # relay の型検査（strict）
```

テストは実行時に RSA 鍵を生成し、JWT の RS256 署名、トークンのキャッシュと更新、全エンドポイント、重複排除、`prefs`、無効トークンの削除、再起動後の永続化、ログと応答に秘密が出ないことを確かめる。

## 未対応

- `/activity`（Live Activity）と `/devices/:id/wake`（Device Access）。
- iOS（APNs）。
- `desktop_active` やセッション単位のミュートによる抑制。
- 1 つの `install_id` に登録できる端末数の上限。
