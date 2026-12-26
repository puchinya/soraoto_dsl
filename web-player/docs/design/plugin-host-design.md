# プラグインの読み込み

プラグインの検査、実体化、実行、破棄は[再生エンジン](../../../docs/design/engine/playback-engine-design.md)が行う。Web Playerが受け持つのは、ファイルの取得と、メモリの種類の決定だけである。

## 取得

`src/core/modules.ts`が、モジュールを取得してコンパイルする。同梱の音源は名前から、曲が`import plugin`したものは`songs/`からの相対のパスから場所が決まる。同梱の音源と`Plugins/`のものは、[`Plugins`フォルダ](storage-sync-design.md#pluginsフォルダ)に保存した内容から作る。曲をコンパイルして初めて、どのPluginの情報が要るかが分かるため、足りないものを取得してから、もう一度コンパイルする(`src/core/song.ts`)。同じモジュールは1回だけコンパイルし、曲を替えても使い回す。取得に失敗した項目は、次の読み込みを妨げないように取り除く。

`.soraotoplug`の`/resources/`のファイルは、`Blob`のまま渡す。プラグインが求めた部分だけを、読むためのWorkerがメモリに載せる。

標準プラグインは、`.wasm`か`.soraotoplug`として配る。合成器を持つものは必ず`.soraotoplug`になり、合成器を持たないものもこの形にできる(SuperSynth)。一覧(`catalog.json`)の`file.form`がその形式を示す。`src/core/plugin/plugins.ts`は、SHA-256を確かめた標準プラグインにだけ`renderer`を付けてエンジンへ渡し、ほかの経路では拒否する。

画面と案内の文章は一覧(`catalog.json`)の`texts`から出すので、プラグインの取得を待たない。画面が画像を使うもの(一覧の`pictures`)だけは、プラグイン本体のアーカイブを開いて画面を出す。

URLには識別子を付ける。識別子はエンジンのファイルの内容から作るため、変更したモジュールは必ず取得し直される。

## メモリの種類

同梱の音源は`shared`、ほかは`isolated`とする。`Plugins`から読んでも変わらない。理由は[`../specs/plugin-host-profile.md`](../specs/plugin-host-profile.md)にある。

## エンジンの使い回し

エンジンのモジュールは、サンプルレートごとに1回だけ用意する。Workerとメモリは曲ごとに作り、曲と一緒に破棄する。
