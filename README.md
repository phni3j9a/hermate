# hermate

Hermate は、セルフホストの Hermes Agent をスマートフォンから使うためのモバイルクライアントです。React Native / Expo で開発しています。

- 利用者が自分の Hermes Gateway に接続します。開発者はサーバーを運用しません。
- 公式 Hermes Desktop と互換性のある会話や Bot のデータを使い、スマートフォンではシンプルな操作を重視します。
- Google Play 版は Firebase / FCM とプッシュ通知リレーを使いません。通常のソースビルドでは、任意で FCM と自前のリレー（`relay/`）を使えます。

サーバーやアカウントがなくても、初回画面の「まずはデモで試す（オフライン）」から架空の会話や Bot を試せます。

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
