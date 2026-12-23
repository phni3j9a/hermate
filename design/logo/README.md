# Hermate のロゴ

上の青と下の珊瑚に押されて、体が「H」になった白い顔です。青と珊瑚はエージェントの色で、形も色も新デザインのモック（`design/mock`）に合わせています。
アプリ本体の `assets/` と `app.json` はまだ差し替えていません。

- くぼみ、目、青と珊瑚の境目は、どれも同じ 7° に傾けています。
- 白い顔が背景に溶けないよう、アイコンでは四方に必ず地の色を残します。
- ワードマークと、地をつけない記号は、墨か白の一色です。目は抜いてあり、地の色がそのまま見えます。
- ワードマークは既存の書体を使わず、H と同じ作りで描いています。
- 起動画面は目だけです。アイコンの白い顔が、画面いっぱいに広がった見え方になります。

## 使い分け

| ファイル | 使う場所 |
| --- | --- |
| `symbol` | 記号だけを置くとき。青と珊瑚の角丸の地つきなので、背景を選ばない |
| `symbol-ink` / `symbol-white` | 地をつけずに置くとき。明るい地は墨、暗い地は白 |
| `wordmark-ink` / `wordmark-white` | ワードマーク。明るい地は墨、暗い地は白 |
| `icon` | アプリアイコン。角は丸めていない（OS が丸める） |
| `icon-dark` `icon-tinted` | iOS のダークと色合い調整 |
| `google-play-512` | Google Play の掲載用（PNG のみ） |
| `adaptive-icon-background` `adaptive-icon-foreground` `adaptive-icon-monochrome` | Android のアイコンの背景・前景・テーマアイコン。顔は 108dp の層のうち中央 66dp に収まる |
| `notification-icon` | Android の通知。小さくても潰れないよう目を太くした白一色 |
| `splash-icon-light` / `splash-icon-dark` | 起動画面。背景は `#FAFAFA` / `#282C34` |

## 色

| | 上の地 | 下の地 | 顔 | 目 |
| --- | --- | --- | --- | --- |
| 基本 | 青 `#7ABADC` | 珊瑚 `#EFA29B` | 白 `#FFFFFF` | 墨 `#383A42` |
| 暗い画面（`icon-dark`） | `#2B4C61` | `#673F42` | `#DCDFE4` | `#21252B` |

起動画面の背景は、アプリの背景と同じ `#FAFAFA`（ライト）と `#282C34`（ダーク）です。
エージェントの色の上に置くときは `*-ink` を使います。

## アプリに入れるとき

`png/` の同名ファイルを `assets/` に置き、`app.json` を1か所だけ変えます。起動画面の背景色（`#FAFAFA` / `#282C34`）は今の設定と同じです。

- 置き換える: `icon` `adaptive-icon-foreground` `adaptive-icon-monochrome` `notification-icon` `splash-icon-light` `splash-icon-dark`
- 足す: `adaptive-icon-background` を置き、`android.adaptiveIcon` に `"backgroundImage": "./assets/adaptive-icon-background.png"` を加える（`backgroundColor` より優先される）
- iOS 版を出すときに足す: `ios.icon` に `light`（`icon`）、`dark`（`icon-dark`）、`tinted`（`icon-tinted`）を指定する

## 作り直す

```bash
node design/logo/build.js
```

形は `geometry.js` の数値だけで決まります。PNG の書き出しには Playwright（Chromium）が必要です。
