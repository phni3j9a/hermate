# hermate

Hermes Agent をスマートフォンから使うためのパーソナル AI アプリ（React Native）。現在は **Phase 0（接続・互換性の技術検証）** の段階。

## ドキュメント

- [docs/requirements.md](docs/requirements.md): 要件定義（v0.1）
- [docs/hermes-api.md](docs/hermes-api.md): Hermes の API・認証・イベントの調査結果（対象: v0.23.6）
- [docs/architecture.md](docs/architecture.md): アーキテクチャ案
- [docs/open-questions.md](docs/open-questions.md): 未確定事項と判断待ちの項目

## Phase 0 PoC（読み取り専用）

Hermes Gateway が稼働しているホストで実行する。読み取り系のメソッドしか送信しない。

```sh
node poc/hermes-probe.mjs attach                       # `hermes gateway attach` のチケットで /api/ws に接続
HERMATE_USERNAME=... HERMATE_PASSWORD=... \
  node poc/hermes-probe.mjs remote https://<gateway>   # 公式モバイルと同じパスワードログイン経路
bun poc/shared-client-probe.ts                         # 公式の apps/shared JsonRpcGatewayClient を無改造で利用
```

`shared-client-probe.ts` は、Hermes のソースが `~/.cache/hermate/hermes-agent`（tag v0.23.6）にあることを前提とする。場所が違う場合は `HERMES_SRC` で指定する。
