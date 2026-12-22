# Hermate のロゴ

なかまに上と下から押されて、体が「H」になった顔です。新デザインのモック（`design/mock`）と同じ体・目・色で作っています。
アプリ本体の `assets/` と `app.json` はまだ差し替えていません。

- くぼみと目は、どれも同じ 7° に傾けています。
- ワードマークは既存の書体を使わず、H と同じ作りで描いています。
- 起動画面は目だけです。昼は黄色い体が画面いっぱいに広がり、夜は暗い中で目だけが光ります。

## 使い分け

| ファイル | 使う場所 |
| --- | --- |
| `symbol` | 記号だけを置くとき |
| `wordmark-light` / `wordmark-dark` | 明るい地 / 暗い地。白地で H を黄色にすると「ermate」と読めるので、明るい地では墨にする |
| `symbol-ink` `symbol-white` `wordmark-ink` `wordmark-white` | 一色で使うとき。目は抜けていて地の色が見える |
| `icon` | アプリアイコン。角は丸めていない（OS が丸める） |
| `icon-dark` `icon-tinted` | iOS のダークと色合い調整 |
| `google-play-512` | Google Play の掲載用（PNG のみ） |
| `adaptive-icon-*` | Android のアイコン。108dp の層のうち中央 72dp が見える前提で配置 |
| `notification-icon` | Android の通知。小さくても潰れないよう目を太くした白一色 |
| `splash-icon-light` / `splash-icon-dark` | 起動画面。背景は `#FFCB3D` / `#121014` |

## 色

黄 `#FFCB3D`、青 `#6CA6FF`、コーラル `#FF8264`、墨 `#17140F`、夜 `#121014`、紙 `#F6F2EB`

## アプリに入れるとき

`png/` の同名ファイルを `assets/` に置き、`app.json` を次のように変えます。

- `android.adaptiveIcon`: `backgroundImage` に `./assets/adaptive-icon-background.png` を足し、`backgroundColor` を `#6CA6FF` にする
- `expo-splash-screen`: `backgroundColor` を昼 `#FFCB3D`、夜 `#121014` にする（`imageWidth` は 200 のまま）
- `expo-notifications`: `color` を `#17140F` などのブランド色にする

## 作り直す

```bash
node design/logo/build.js
```

形は `geometry.js` の数値だけで決まります。PNG の書き出しには Playwright（Chromium）が必要です。
