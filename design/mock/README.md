# 画面モック

HerMate の画面モック（55 画面 × Light / Dark = 110 枚）のソース。Phase 1 以降の実装で、見た目と文言の基準にする。

- 配色は One Half（Light / Dark）。基準の端末は Pixel 3（393 × 786 dp）。
- 画面に出る名前、アドレス、会話はすべて架空のもの。
- 確認済みの版は、Claude のアーティファクト（Design キャンバス）「HerMate モック」に公開してある。

## 構成

| 場所 | 中身 |
| --- | --- |
| `build.py` | 色（`THEMES`）、共通スタイル（`STYLES`）、部品のマクロ、画面の一覧（`SCREENS`）。テンプレートからボードを生成する |
| `tpl/` | 画面ごとのテンプレート。`tpl/screens.d/*.json` は追加の画面一覧 |
| `faces/` | Bot の顔（SVG） |
| `project/` | キャンバスに載せるファイル。`canvas.json`（配置）と、方向性を比べた初期の 6 枚（A / B / C、`Main`）は手書き |

`project/D-*.dc.html` は生成物なので Git に入れていない。

## 生成

Python 3.10 以上と npm を使う。

```sh
cd design/mock
npm ci --ignore-scripts        # アイコンを取得（アプリ側の依存とは別）
python3 build.py               # project/D-<画面>-<Light|Dark>.dc.html を 110 枚生成
python3 build.py Chat Bots     # 画面を指定して生成
```

生成時に、文字と背景の組み合わせがコントラスト 4.5:1 を満たすかを検査する。満たさないと生成は止まる。

ボードは Design キャンバスの実行環境で動く部品なので、単体でブラウザーに開いても表示されない。

## 実装に引き継ぐこと

- 色はテーマのトークンだけを使う。色で意味を持たせるのは状態（実行中、要対応、エラーなど）だけ。
- タップできる領域は 44dp 以上、文字のコントラストは 4.5:1 以上。
- 削除やサインアウトなど取り消せない操作は、確認を挟む。
- 複数行になる注記やダイアログの文は、文や文節の切れ目で折り返す。モックでは切れ目を文面側で固定している（`white-space: nowrap` の `span`、または `\n` と `white-space: pre-line`）。React Native には文節で折り返す仕組みがないので、実装時に対応が要る。
- 日付の見本は「今日 = 2026-12-09（水）」でそろえてある。

## 出どころとライセンス

- 配色: [One Half](https://github.com/sonph/onehalf)（MIT）。コントラストのために足した色は `build.py` に「derived」と書いてある。
- アイコン: [Lucide](https://lucide.dev)（ISC）、[Tabler Icons](https://tabler.io/icons)（MIT）。
- 連携サービスのマーク: [Simple Icons](https://simpleicons.org)（CC0-1.0）と Tabler Icons。Hermes Desktop と同じ出どころ。マークは各社の商標で、生成物にだけ入る（このリポジトリには入れていない）。
- Bot の顔: blobatar（MIT）で生成した SVG。Hermes が既定の顔に使っている生成器。
- フォント: Geist（OFL-1.1）を Google Fonts から読み込む。
