# ライフサイクルと品質の設計

## DSLソースの読み直しの順序

DSLのソースから実行環境を入れ替えるときは、次の順に行う。

1. トランスポートのスケジュールとタイマーを止める。
2. 予定したWebAudioの代替の発音を破棄する。
3. 動作中のグラフとAudioWorkletのPluginの破棄を求め、終わるのを待つ。
4. コンテキストごとの楽器のキャッシュを解放する。
5. 古い`AudioContext`を閉じる。
6. 新しいプロジェクトをfetch、コンパイル、構築する。

前のグラフの破棄が終わる前に、新しいグラフを有効にしてはならない。

## Stopの順序

Stopは、現在の再生番号とセッションを無効にし、スケジューラーの待ち行列を消し、代替の発音を破棄し、グラフの破棄を待つ。曲の自然な終わりも、同じ担当の分け方で片付ける。

## 失敗時の後片付け

初期化やresetが失敗したら、Pluginの一時的なメモリと、待っているpromiseを解放する。Pluginの初期化に失敗したWorkletノードを、動作中として数えない。

## 検証の層

### Web Playerの単体試験と退行試験

`web-player/`で実行する。

```bash
npm test
```

`tests/*.test.js`と`tests/*.test.cjs`をすべて実行する。ビルド済みのSuperSynthのWASMが必要である。

### WASM Pluginの試験

リポジトリの最上位で実行する。

```bash
cmake -S wasm -B build/wasm -DCMAKE_TOOLCHAIN_FILE="$PWD/wasm/cmake/wasm32-clang.cmake"
```

```bash
cmake --build build/wasm
```

```bash
ctest --test-dir build/wasm --output-on-failure
```

### ブラウザでしか得られない証拠

読み込み、再生、停止の負荷試験と、モバイルの操作の確認には、実際のブラウザが必要である。NodeやCMakeの成功を、ブラウザでの操作や音質の証拠として報告しない。

### 音質

音質の退行試験は、同梱のPluginの実装に結び付いた、実行できる証拠である。数値の閾値は試験に置き、設計の文章に写さない。
