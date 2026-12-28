# マニュアルの設計

- 仕様: [`../specs/manual-behavior.md`](../specs/manual-behavior.md)
- 実装: `manual/`、`scripts/{manual,markdown,figures}.ts`、`src/core/manual.ts`、`src/manual.ts`、`src/components/{HelpPane,HelpButton}.vue`、`src/components/{help,about,keys}.ts`

## 原稿から画面まで

| 場所 | 担当 |
|---|---|
| `manual/contents.json` | 部とページの順番、章の始まり、図に通信が要る部(`away`)、続きものの並び、検索のための別の言い方 |
| `manual/<言語>/<ページ>.md` | 原稿。ファイル名がURLとリンクの名前になる |
| `manual/devices.ja.json` | 標準の音源とエフェクトの、つまみ、選択肢、プリセットの日本語の説明。英語はカタログの説明をそのまま使う |
| `manual/figures/<言語>/` | 図。`npm run figures`で撮る |
| `manual/content.css`、`manual/pages.css` | 本文の見た目(ヘルプと公開ページで共用)と、公開ページの枠 |
| `scripts/markdown.ts` | Markdownの変換。規約などのページと共用する |
| `scripts/manual.ts` | 公開ページと、アプリが読む`manual/<言語>.json`を作る |
| `src/core/manual.ts` | データの型、検索用の文章の取り出し、検索、前後のページ、例の名前の読み取り。アプリと公開ページで共用する |
| `src/manual.ts` | 公開ページの検索 |
| `src/contents.ts` | 公開ページの目次の開け閉め。スクリプトなしで働くリンクを、ボタンに置き換える。選択は`sessionStorage`に置く。閉じた目次が一瞬見えないように、スクリプトは描画の前に読む(`blocking="render"`、対応するブラウザだけ) |

ビルドは、原稿を1回だけHTMLに変え、公開ページとJSONの両方に使う。リンクは公開ページのURLで書き、ヘルプは`data-page`を見て、自分の中で開く。開発サーバーは、要求のたびに原稿を読み直す。

検索用の文章は、JSONには入れず、読み込んだ後に`unpacked`がHTMLから取り出す。同じ文章を2回持つと、端末に入れておく量が増えるためである。

ヘルプはJSONの中のHTMLをそのまま示す。HTMLはビルドが原稿から作ったものだけで、原稿の文字はすべてエスケープしてある。

## 画面からページへ

`src/components/about.ts`が、行き先を1か所で決める。

- `ABOUT`: タブと画面の名前から、ページへの対応。`HelpButton.vue`が使う。
- `DEVICES`: 標準の音源とエフェクトの名前から、ページへの対応。カードとプラグインの一覧の「情報」が使う。名前ではなくカタログの項目が同じかで見分けるので、同じ名前の追加したプラグインには出ない。
- `INSTALL`: 音源サーバーの「サーバーの入れ方」の行き先。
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
| <code>```syntax</code> | 書き方の形。`…`や、置き換える言葉を含むので、コンパイルしない |
| <code>```macro</code> | `macro … { }`の中身。試験が`$input`を渡してコンパイルする |
| `::keys` | キーの一覧の表 |
| `::parameters EQ band1_*` | つまみの表。名前をそのまま書くか、`*`で始まりだけを書く。順番はカタログに従う |
| `::presets Reverb *` | プリセットの表 |
| `::grammar notes` | 文法の規則。仕様の`01-language.md`の`ebnf song`を注釈ごとに分けたものと、`tokens`(`terminals`)。両言語とも仕様の文字をそのまま示す |
| `::macro Swing`と、続く行 | 標準のMacroの引数の表。続けて引数ごとに、名前と働きの行を書く |

つまみ、プリセット、Macroの表は、`wasm/catalog.json`とコンパイラーの定義(`library.ts`の`STANDARD`)から作る。範囲と既定値を原稿に書くと、実装を変えたときにずれるためである。言語がカタログと違う既定値を持つつまみ(`mix.ts`の`SPOKEN`)は、言語の値を示す。つまみを足したときは、`devices.ja.json`にも説明を足す。

ほかに、見出し、段落、箇条書き、番号付きの手順、表、リンク、`code`を使える。知らない書き方、壊れたリンク、使っていない図、名前の違うつまみや引数は、ビルドを止める。書き方の誤りを、そのまま公開しないためである。

## 図

`scripts/figures.ts`が、開発サーバーのアプリをChromiumで動かし、両言語の図を撮る。曲は、原稿にある例から作る。音源とエフェクトのカードは、そのページの例を開いて撮る。番号と枠は、画面の要素の位置から計算して重ねる。位置を手で書くと、画面が変わったときにずれるためである。番号は、すぐ下の手順の番号に合わせる。

図は原寸の2倍で撮り、1枚150 KB以下のWebPにする。撮影は手元だけで行い、CIでは行わない。文字の描き方が環境によって違い、差が出るためである。

## 上の帯の幅

ヘルプを隣に出すと、窓の幅と曲の画面の幅が違ってくる。そのため上の帯は、窓ではなく自分の幅で(`@container top`)、省くものを決める。

## 通信がないとき

Service Workerの一覧には、JSONと図だけを入れ、公開ページのHTMLは入れない。全体で3.5 MBまでとし、`contents.json`で`away`にした部の図は入れない。入っていない図は、通信があるときに読み込む。読み込めなければ、`HelpPane.vue`が説明の文に置き換える。

## 検証

- `tests/manual.test.ts`: 両言語の構成、例のコンパイル、文言、キー、書き方の検査、検索、リンク、図の大きさ、画面からの行き先、つまみとプリセットとMacroと設定の過不足、型と組み込みの関数とStreamの演算の過不足(`values.ts`の`TYPES`と`FUNCTIONS`、`macros.ts`の`OPERATORS`と比べる)、予約語とチャンネルの設定と楽器の種類の項目と音階と誤りの番号と文法の過不足(`lexer.ts`、`mix.ts`の`ALLOWED`、`performance.ts`の`FAMILIES`、`chords.ts`、`diagnostics.ts`の`CODES`と比べる)、日本語の説明の数字、既定値
- `tests/browser/manual.spec.ts`: ヘルプの操作、3つの幅、例を開く、「最初の曲」の手順からWAVまで、公開ページとその目次、画面の「?」、「直し方」、「情報」と「サーバーの入れ方」からの行き先、通信がないとき
