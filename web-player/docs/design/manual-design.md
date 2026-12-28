# マニュアルの設計

- 仕様: [`../specs/manual-behavior.md`](../specs/manual-behavior.md)
- 実装: `manual/`、`scripts/{manual,markdown,figures}.ts`、`src/core/manual.ts`、`src/manual.ts`、`src/components/{HelpPane,HelpButton}.vue`、`src/components/{help,about,keys}.ts`

## 原稿から画面まで

| 場所 | 担当 |
|---|---|
| `manual/contents.json` | 部とページの順番、章の始まり、図に通信が要る部(`away`)、続きものの並び、検索のための別の言い方 |
| `manual/<言語>/<ページ>.md` | 原稿。ファイル名がURLとリンクの名前になる |
| `manual/figures/<言語>/` | 図。`npm run figures`で撮る |
| `manual/content.css`、`manual/pages.css` | 本文の見た目(ヘルプと公開ページで共用)と、公開ページの枠 |
| `scripts/markdown.ts` | Markdownの変換。規約などのページと共用する |
| `scripts/manual.ts` | 公開ページと、アプリが読む`manual/<言語>.json`を作る |
| `src/core/manual.ts` | データの型、検索、前後のページ、例の名前の読み取り。アプリと公開ページで共用する |
| `src/manual.ts` | 公開ページの検索 |

ビルドは、原稿を1回だけHTMLに変え、公開ページとJSONの両方に使う。リンクは公開ページのURLで書き、ヘルプは`data-page`を見て、自分の中で開く。開発サーバーは、要求のたびに原稿を読み直す。

ヘルプはJSONの中のHTMLをそのまま示す。HTMLはビルドが原稿から作ったものだけで、原稿の文字はすべてエスケープしてある。

## 画面からページへ

`src/components/about.ts`が、行き先を1か所で決める。

- `ABOUT`: タブと画面の名前から、ページへの対応。`HelpButton.vue`が使う。
- `fixOf`: 誤りの文章から、`mistakes`の見出しへの対応。コンパイラーの誤りには番号がないため、英語の文章の決まった部分で見分ける。対応がない誤りには「直し方」を出さない。

行き先は`desk.showHelp("ページ#見出し")`へ渡す。行き先のページと見出しがあることは、試験で確かめる。

## 原稿の書き方

| 書き方 | 意味 |
|---|---|
| `## 見出し {#id}` | 見出し。`id`は必ず書き、両言語で同じにする |
| `**文言**` | 画面に出る文言。`src/i18n/`の文言と一致しなければ試験が落ちる |
| `[[Mod+Z]]` | キー。`src/components/keys.ts`の一覧にあるものだけを使える |
| `:icon-export:` | 画面のアイコン |
| `![説明](../figures/ja/名前.webp)` | 図。1行に1つ |
| `> [!TIP]`、`> [!CAUTION]` | ヒントと注意 |
| <code>```soraoto example=名前</code> | 「アプリで開く」が付く、完全な曲 |
| <code>```soraoto</code> | 同じページの例の一部 |
| `::keys` | キーの一覧の表 |

ほかに、見出し、段落、箇条書き、番号付きの手順、表、リンク、`code`を使える。知らない書き方、壊れたリンク、使っていない図は、ビルドを止める。書き方の誤りを、そのまま公開しないためである。

## 図

`scripts/figures.ts`が、開発サーバーのアプリをChromiumで動かし、両言語の図を撮る。曲は、原稿にある例から作る。番号と枠は、画面の要素の位置から計算して重ねる。位置を手で書くと、画面が変わったときにずれるためである。番号は、すぐ下の手順の番号に合わせる。

図は原寸の2倍で撮り、1枚150 KB以下のWebPにする。撮影は手元だけで行い、CIでは行わない。文字の描き方が環境によって違い、差が出るためである。

## 上の帯の幅

ヘルプを隣に出すと、窓の幅と曲の画面の幅が違ってくる。そのため上の帯は、窓ではなく自分の幅で(`@container top`)、省くものを決める。

## 通信がないとき

Service Workerの一覧には、JSONと図だけを入れ、公開ページのHTMLは入れない。全体で3 MBまでとし、`contents.json`で`away`にした部の図は入れない。入っていない図は、通信があるときに読み込む。読み込めなければ、`HelpPane.vue`が説明の文に置き換える。

## 検証

- `tests/manual.test.ts`: 両言語の構成、例のコンパイル、文言、キー、書き方の検査、検索、リンク、図の大きさ、画面からの行き先
- `tests/browser/manual.spec.ts`: ヘルプの操作、3つの幅、例を開く、「最初の曲」の手順からWAVまで、公開ページ、画面の「?」と「直し方」、通信がないとき
