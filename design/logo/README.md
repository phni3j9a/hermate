# Hermate のロゴ

上と下から押されて、体が「H」になった顔です。墨色の地に白い顔を置きます。今のアプリアイコンと同じ配色で、形は新デザインのモック（`design/mock`）の体と目に合わせています。
アプリ本体の `assets/` と `app.json` はまだ差し替えていません。

- くぼみと目は、どれも同じ 7° に傾けています。
- 使う色は墨と白だけです。目は抜いてあり、地の色がそのまま見えます。
- 白い顔が背景に溶けないよう、アイコンでは四方に必ず墨の地を残します。
- ワードマークは既存の書体を使わず、H と同じ作りで描いています。
- 起動画面は目だけです。アイコンの白い顔が、画面いっぱいに広がった見え方になります。

## 使い分け

| ファイル | 使う場所 |
| --- | --- |
| `symbol` | 記号だけを置くとき。角丸の墨の地つきなので、背景を選ばない |
| `symbol-ink` / `symbol-white` | 地をつけずに置くとき。明るい地は墨、暗い地は白 |
| `wordmark-ink` / `wordmark-white` | ワードマーク。明るい地は墨、暗い地は白 |
| `icon` | アプリアイコン。角は丸めていない（OS が丸める） |
| `icon-dark` `icon-tinted` | iOS のダークと色合い調整 |
| `google-play-512` | Google Play の掲載用（PNG のみ） |
| `adaptive-icon-foreground` `adaptive-icon-monochrome` | Android のアイコン。108dp の層のうち中央 66dp に収まる。2つは同じ絵 |
| `notification-icon` | Android の通知。小さくても潰れないよう目を太くした白一色 |
| `splash-icon-light` / `splash-icon-dark` | 起動画面。背景は `#FAFAFA` / `#282C34` |

## 色

| | 地 | 顔 |
| --- | --- | --- |
| 基本 | 墨 `#383A42` | 白 `#FFFFFF` |
| 暗い画面（`icon-dark`） | `#21252B` | `#DCDFE4` |

起動画面の背景は、アプリの背景と同じ `#FAFAFA`（ライト）と `#282C34`（ダーク）です。
エージェントの色の上に置くときは `*-ink` を使います。

## アプリに入れるとき

`png/` の同名ファイルを `assets/` に置きます。Android のアイコンの背景色（`#383A42`）と起動画面の背景色（`#FAFAFA` / `#282C34`）は今の `app.json` と同じなので、設定は変えずに済みます。

- 置き換える: `icon` `adaptive-icon-foreground` `adaptive-icon-monochrome` `notification-icon` `splash-icon-light` `splash-icon-dark`
- iOS 版を出すときに足す: `ios.icon` に `light`（`icon`）、`dark`（`icon-dark`）、`tinted`（`icon-tinted`）を指定する

## 作り直す

```bash
node design/logo/build.js
```

形は `geometry.js` の数値だけで決まります。PNG の書き出しには Playwright（Chromium）が必要です。
