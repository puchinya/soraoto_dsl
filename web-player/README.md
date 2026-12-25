# soraotoDSL Web Reference Player

soraotoDSL Draft v0.5の、ブラウザ用の参照実装。

## 実行

HTTPで開く。`file://`では動かない。先に、リポジトリの最上位で再生エンジンをビルドする([必要なもの](../engine/README.md))。

```bash
node engine/build.mjs
```

次からは`web-player/`で行う。

```bash
npm run dev
```

`http://localhost:5173/`を開く。

配布用の出力は次で作る。

```bash
npm run build
```

```bash
npm run preview
```

`dist/`を配る。JSは内容から決まる名前のフォルダに入るため、版の違うファイルがキャッシュで混ざらない。

### 配布先の条件

再生と音声の書き出しは、複数のスレッドで共有メモリを使う。そのため、HTTPS(または`localhost`)と、**すべての応答**への次のヘッダーが必要である。

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

足りないときは、画面の下に理由を示し、再生と音声の書き出しを使えなくする。編集とMIDIの書き出しは使える。ヘッダーを設定できない配布先(GitHub Pagesなど)では再生できない。`npm run dev`と`npm run preview`のサーバーは、このヘッダーを付ける。

## ソースと実行時のデータ

コンパイラ([`../engine/compiler/`](../engine/README.md))がブラウザの中で動き、DSLのソースからProjectと`Resolved Project IR`をメモリ上に作る。どちらも一時的な実行時のデータで、保存形式ではない。ソースを読み直すと、再コンパイルして、DSLの設定からエンジンへ渡す`plan`を作り直す。再生は[`../engine/`](../engine/README.md)の再生エンジンが行う。

再生中もソースを編集できる。入力が0.4秒止まると、または`Compile`か`Ctrl`+`Enter`(macOSは`Command`+`Enter`)で、鳴らしたまま反映する。誤りがある間は内容を画面の下に示し、直前の曲を鳴らし続ける。

簡易保存用の`localStorage`の項目`soraotoDSL.source`には、エディターのソースだけを入れる。書いたプリセットの選択とパラメータの値は、そのソースに残る。導いたProject/IR、グラフ、Pluginの状態、実行時のパラメータの控えは、別に保存も復元もしない。

## 文書

- Web Playerの外部動作と対応範囲: [`docs/specs/README.md`](docs/specs/README.md)
- Web Playerの構造: [`docs/design/README.md`](docs/design/README.md)
- 移植可能なsoraotoDSLとPluginの規範仕様: [`../docs/specs/soraotoDSL/README.md`](../docs/specs/soraotoDSL/README.md)

## 検証

Web Playerの試験:

```bash
npm test
```

収録曲のミックスは、音を鳴らさずに測れる。曲と区間ごとのラウドネス、ピーク、左右の広がり、帯域の割合を表示する。`--tracks`はトラックごとの音量を加え、`--wav=フォルダ`はWAVを書き出す:

```bash
node scripts/measure.mjs --tracks public/songs/jpop-blue-hour-signal.soraoto
```

再生エンジンと同梱の音源の試験は、[`../engine/README.md`](../engine/README.md)にある。

時間のかかる確認は2つあり、GitHub Actionsの`acceptance`で実行する。

- `node scripts/verify-songs.mjs [曲のID…]`: 曲の全体を1、2、4 Workerと分離メモリで描画し、全サンプルの一致を確かめる。1曲に数分かかる。GitHub Actionsでは代表の4曲だけを調べる。
- `node scripts/browser-check.mjs chrome|firefox|safari`: WebDriverで実際のブラウザを動かし、再生と、再生中の編集ができることを確かめる。音切れは調べない。先に`npm run build`が必要である。出力先があれば音が鳴る。iOSは、手元のシミュレーターのSafariで同じ操作をして確かめる。

`dist/`とリポジトリの`build/`は、生成した出力である。
