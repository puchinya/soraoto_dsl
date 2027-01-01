# 実行時の構造

## 処理の境界

```text
.soraotoのソース
  -> engine/compiler/index.ts    コンパイル済みの曲と診断
  -> engine/compiler/plan.ts     エンジンへ渡すplanと、必要なプラグイン
  -> engine/host/engine.ts      Workerの起動、再生の操作、描画
  -> engine.wasm                 音源、エフェクト、ミックス
  -> AudioWorklet                できた音を出力へ渡すだけ
```

ここまでの順に、前の段の結果だけを受け取る。断片、Macro、ソースの評価は、最初の段で終わる。コンパイラの内部は[DSLコンパイラ設計](../../../docs/design/engine/dsl-compiler-design.md)、エンジンの内部は[エンジンの設計](../../../docs/design/engine/playback-engine-design.md)にある。再生と描画は、複数のWorkerが共有メモリの上で行う。

## 担当

```text
部品(src/components/) → store(src/stores/) → 処理(src/core/) → engine/
                                               └→ 書き換え(src/edit/) → engine/compiler/
```

依存はこの一方向だけとする。`src/core/`は、Vue、Pinia、画面の要素を参照しない。`src/edit/`は、さらに`src/core/`も参照しない純粋な処理である。ブラウザとエンジンに触れるものは、`Session`、`Library`、`Sync`を作るときに外から渡す。Nodeの試験は、ここに代わりのものを渡す。

| ファイル | 担当 |
|---|---|
| `src/edit/` | 操作からソースの変更を作る。音符、ドラム、コード、設定、ミックス、構成、定義 |
| `src/core/document.ts` | 1つのファイルのソース、選択、履歴 |
| `src/core/session.ts` | コンパイル、編集の確認、再生、反映、書き出し |
| `src/core/studio.ts` | 開いている曲と共有モジュール、保存と履歴の時機 |
| `src/core/library.ts`、`database.ts` | 曲などの保存 |
| `src/core/sync/` | 同期の手順、Google Drive、鍵 |
| `src/core/song.ts` | 曲のコンパイルとplanの作成。Nodeの試験と測定も使う |
| `src/core/timing.ts`、`shape.ts` | 位置と時刻の計算、クリップの絵の元 |
| `src/core/lyrics.ts` | 表示用の歌詞の行と、歌った割合 |
| `src/core/player.ts` | 曲の読み込み、再生の操作、音声の描画 |
| `src/core/material/` | 曲の素材。取り込みと復号(`coder.ts`)、サンプルレートの変換(`resample.ts`)、伸縮・移調・フォルマント(`change.ts`)、同じ音を1回だけ作る管理(`materials.ts`)。重い計算は`coder.worker.ts`で行う |
| `src/core/audition.ts`、`alone.ts`、`clicks.ts`、`loudness.ts` | 音符と音源の試聴、オーディオクリップの試聴、メトロノームと数え、ラウドネス |
| `src/core/recording/` | [録音](recording-design.md)。入力(`input.ts`、`recorder.worklet.ts`)、曲の中の位置の計算(`place.ts`)、ずれの測定(`latency.ts`)、保存と復元(`recording.ts`) |
| `src/core/spectrum.ts` | アナライザーの計算。音から周波数ごとの大きさを求める |
| `src/core/modules.ts` | WASMの取得 |
| `src/core/plugin/` | プラグインの画面の後ろにある処理。画面用の実体、ファイル、プリセット、`.soraoto.user`、`Plugins`フォルダ(`plugins.ts`)、ガイドのMarkdownの解釈(`guide.ts`。HTMLを作らず、部品の木を返す)、AIエージェント向けの確認とコマンド(`agent.ts`) |
| `src/core/formats.ts`、`writers.ts`、`wav.ts`、`opus.ts`、`codec.worker.ts` | 描画した音の符号化 |
| `src/core/highlight.ts` | 編集欄の語の種類。コンパイラの`lexer.ts`の定義を使う |
| `src/core/log.ts` | 動作の記録 |
| `src/core/agent.ts` | AIエージェントに出すツールと、WebMCPへの登録 |
| `src/core/excerpt.ts`、`src/core/music.ts` | 曲の文章の一部を構造で取り出す処理と`revision`、音楽的な警告。どちらもエージェントのツールだけが使う |
| `src/core/macros.ts` | マクロと演算子の参照情報を、コンパイラの定義と英語のマニュアルから作る |
| `src/core/traits.ts` | 音楽的な属性でのプリセットの絞り込みと、推奨、事実、不明の区別 |
| `src/core/evaluate/` | [AIエージェントによる曲の評価](agent-evaluation-design.md)。描画の管理、測定、比較、試聴、試奏 |
| `src/core/page.ts` | 上の処理を、実際のブラウザとエンジンにつなぐ |
| `src/sw.ts` | Service Worker。アプリのファイルを入れておき、通信できないときに返す |
| `src/signin.ts` | Googleへのサインインの窓 |
| `src/stores/` | 処理の状態を部品へ渡す。`desk.ts`は画面の選択 |
| `src/components/` | 画面の部品 |
| `src/i18n/` | 日本語と英語の文言 |
| `vite.config.ts` | 開発用サーバー、ビルド、応答のヘッダー、エンジンのファイルの配布 |
| `manual/`、`scripts/manual.ts` | [マニュアル](manual-design.md)の原稿と、公開ページ、アプリが読むデータへの変換 |
| `legal/`、`scripts/legal.ts` | ライセンス、規約、プライバシーのページの文章と、HTMLへの変換 |
| `public/skills/soraoto-dsl/` | エージェント向けのSoraoto DSLのスキル |
| `public/icons/icon.svg`、`scripts/icons.ts` | アイコンの元の絵と、端末に入れるときのPNGへの変換。紹介ページの`site/public/icon.svg`は同じファイル |
| `scripts/files.ts` | 配るエンジンのファイルの一覧と、応答のヘッダー |
| `scripts/search.ts` | `robots.txt`と`sitemap.xml`。検索エンジンの扱いは[`site/README.md`](../../../site/README.md#検索エンジン)にある |

エンジンの型は`engine/`から直接使い、写しを作らない。

## ビルド

Viteはファイルを1つにまとめ、名前と場所を変える。エンジンが`import.meta.url`から探すWorkerとAudioWorkletは、そのままでは見つからない。このため、`player.ts`がそれぞれを1つのファイルにまとめさせ(`?worker&url`)、その場所を`createEngine`へ渡す。

`.wasm`と`catalog.json`は、`vite.config.ts`のプラグインが`wasm/`の下へ配る。曲の`import plugin`がこの場所を使うため、名前を変えない。代わりに、内容から作った識別子をURLに付ける。

Service Worker(`dist/sw.js`)は名前を変えない。ビルドの最後に、必要なファイルの一覧と、その内容から作った版を先頭に書き足す。このため、どれか1つでも変わると、ブラウザが新しい版に気づく。`assets/`のファイルと、`?v=`の付いたエンジンのファイルは、アドレスが内容から決まるので、入れたものをそのまま使う。画面と曲は先に通信し、できないときに入れたものを使う。新しい版は、前の版の画面がすべて閉じるまで待つ。開いている画面が、後から読むファイルを失わないためである。入れた応答は元のヘッダーを持つので、共有メモリもそのまま使える。

`vue-tsc`はTypeScript 7で動かないため、`web-player/`の型の検査には6.0を使う。

## WebMCP

ツールの中身は1つとし、`offer`がブラウザの持つ形に合わせて登録する。形は2つある。Chrome 159にある`document.modelContext`と、仕様の草案(2026-12-24)の`window.toolManager`である。Chromeは後者へ移る途中なので、両方あれば後者だけに登録する。`window.toolManager`を持つブラウザはまだなく、こちらは試験の代役でだけ確かめている。

登録は、曲を開いた後に始まり、1つずつ進む。その間に見に来たエージェントを待たせるため、`main.ts`は最初の`await`より前に`offerTools`を呼び、登録が終わると決まるPromiseを`announce`が`waitForToolsUntil`に渡す。Chromeには160からあり、待つのは10秒までである。登録に失敗したツールは、名前と理由をログ(`agent.failed`)に残す。

WebMCPには、文書やスキルを公開する仕組みがない。このため、スキルは読むだけのツールで出す。

公開サイトでは、Chromeのオリジントライアルのトークンが要る。第三者用に発行されたトークンは、HTMLに書いても効かず、スクリプトから加えたときだけ効く。このため、ビルドはトークンを`<meta name="origin-trial-tokens">`に置き、`offerTools`がWebMCPに触れる前に加える。

`edit_song`は、画面の操作と同じ`Session.edit`を通る。履歴、誤りの検査、再生中の反映は、画面の操作と同じになる。

`read_song`の一部の読み出しは、コンパイル結果ではなく構文木から場所を探す。誤りのある曲でも読め、返す文字が元のソースと同じになるためである。`revision`は、曲の文章の53ビットのハッシュで、保存しない。編集の回数で数えないのは、「元に戻す」で前の文章に戻ったとき、前の描画がまた今の曲のものになるためである。

`list_sounds`の属性は、カタログの`presets_traits`から取る。同梱の音源は`presets.json`から、外部の音源はdescriptorの`factory_presets`と`program_lists`から、同じ`traitsOf`で作る。外部の音源のプリセットは、曲から選ぶ書き方がないため、今は一覧に出ない。

マクロの参照情報は、専用の表を持たない。引数の名前、型、範囲、既定値は`library.ts`の`STANDARD`と`macros.ts`の`OPERATORS`から、説明と例は`manual/en/standard-macros.md`と`lang-streams.md`から取る。範囲の制限は、コンパイラが検査に使う`least`と`above`そのものである。マニュアルの2ページは、頼まれたときに初めて読み込む。サンプル曲の部分は、`read_song`と同じ`piecesOf`で読む。利用者の曲とサンプルを別のツールにしたのは、AIエージェントが許可をツールごとに求めるためである。

候補の描画は、`agentTools`の`playable`が文章を作ってコンパイルし、`Renders.song`に渡す。`Session`には触れない。描画は、元にした曲の文章を`base`に持ち、曲が候補と同じ文章になったら`base`を捨てる。描画のキーは曲の描画と同じなので、採り入れた後は残した結果をそのまま使う。

失敗の`code`、`retry`、`next`は、`answers.ts`の`fail`が作る。`agentTools`は、すべてのツールの答えを`classed`に通し、`code`のない`error`を引数の誤りとし、ツールの中で投げられた例外も答えに変える。

プラグインに尋ねる処理は、`src/core/plugin/agent.ts`に置く。曲にまだ`import`のないプラグインは、`page.ts`の`offers`が、音源サーバーの一覧と、利用者が加えたものから集める。名前と`import`の行は、画面と同じ`importPlugin`で決める。説明はdescriptorだけから作り、プログラムは組み立てない(利用者が加えたものは、descriptorを読むために開く)。作った説明は、プラグインの内容が変わるまで覚えておく。`tryOut`は、曲の外でコマンドを動かし、加えられた変更を曲に書かずに文章にする。`run_plugin_command`は、画面の後ろと同じ`Panel`を、画面なしで1回だけ作り、`ask`で動かす。Workerの中の実体、時間の上限、曲への書き込みは画面と同じになり、鳴っている実体には触れない。終わるか失敗したら、Workerごと捨てる。`CHECK_STATE`も、確認のためだけの実体に尋ねる。誤ったステートで実体を始めないよう、ステートは渡さず、ファイルだけを渡す。答えは、プラグイン、ステート、ファイルの組ごとに覚えておき、同じ内容を2度尋ねない。

音源とエフェクトを書き換える処理(`src/edit/device.ts`)は、画面の部品とエージェントが同じものを使う。

## 再生の状態

画面の状態と操作は[仕様](../specs/player-behavior.md)が、その管理は[画面の設計](ui-design.md)が扱う。

再生位置とメーターは、エンジンが返す「聞こえている位置」から求め、経過時間からは求めない。画面の更新は、音の処理に影響しない。

`AudioContext`は、iOSの制限のため、Playの操作の中で待たずに作る。下の層が、これを閉じてはならない。
