# soraoto 再生エンジン

[エンジンの設計](../docs/design/engine/playback-engine-design.md)に基づくRustのエンジン。`web-player/`には依存しない。今は曲全体をオフラインで描画できる。ブラウザでの再生は、後の段階で加える。

| 場所 | 内容 |
|---|---|
| `crates/soraoto-plugin-abi` | Plugin ABI 1.0の構造体とCBORの符号化 |
| `crates/soraoto-plugin-sdk` | `Plugin` trait、ライフサイクル、制御、パラメータとイベントによる区間分け |
| `crates/soraoto-plugin-build` | ビルドスクリプトの補助。`descriptor.json`と`presets.json`からCBORとRustの表を作る |
| `crates/soraoto-dsp` | SIMDの数学関数、遅延線、雑音、無音の判定 |
| `crates/soraoto-physical` | 楽器の物理モデル(撥弦、エレピ、擦弦、フルート、リード、ブラス、声)。SuperSynthが使う |
| `crates/soraoto-grand-piano` | コンサートグランド。88鍵の弦、響板、ハンマー。SuperSynthが使う |
| `crates/effects/` | エンジンに内蔵する標準エフェクト。1個1crate |
| `crates/soraoto-engine-core` | エンジン本体。グラフ、スケジューラ、ミックス、音符、オートメーション、トランスポート。環境に依存する処理は`Platform` traitの先に分ける |
| `crates/soraoto-engine-wasm` | エンジンのWASM。共有メモリ、プラグインの呼び出し、内蔵エフェクトの登録(`builtin.rs`) |
| `crates/soraoto-relay` | `isolated`のプラグインとエンジンの間のコピー |
| `compiler/` | DSLコンパイラ(`index.mjs`)とMIDIへの変換(`midi.mjs`)。ブラウザの機能は使わず、エンジン本体からも参照しない |
| `host/` | ブラウザとNode用のJS。モジュールの読み込み、プラグインの作成、Workerの起動 |
| `../wasm/plugins/dsp/drum-machine/rust/` | 同梱音源。同じworkspaceに属し、`build/engine/drum-machine.wasm`になる |
| `../wasm/plugins/dsp/super-synth/rust/` | 同梱音源。`build/engine/super-synth.wasm`になる。`super-synth-reference.wasm`はC版との比較専用 |
| `examples/tone`、`examples/echo` | 最小の音源とエフェクト |
| `examples/faults` | 指定したABIの規則を1つ破る、検査スクリプトの試験用プラグイン |
| `gate/` | [段階0の検証](gate/README.md) |

必要なもの: rustup(初回に、固定したnightlyを導入する)、Node、`wasmtime`を入れたPython 3.10以降。出力はすべて`build/`に置く。

```bash
python3 -m venv build/abi-venv
```

```bash
build/abi-venv/bin/pip install wasmtime
```

```bash
cmake --build build/wasm
```

```bash
PYTHON=$PWD/build/abi-venv/bin/python node engine/test.mjs
```

C版プラグインのビルド(2つ目)は、標準エフェクトを移植元と比べる試験に使う。比較だけなら`node engine/host/compare.mjs`で行える。

`node engine/build.mjs`は、モジュールを`build/engine/`へビルドするだけである。

## 使い方

```js
import { createEngine } from "./host/engine.mjs";

const engine = await createEngine({ engine: engineWasm, relay: relayWasm, sampleRate: 48000, workers: 4 });
const song = await engine.load(plan, [{ module: toneWasm, memory: "shared", preset: "sine", params: { level: 0.5 } }]);
await song.render({ onBlock(left, right) { /* 128サンプルずつ。必要なら写す */ } });
await song.dispose();
```

- `module`には、モジュールの代わりに内蔵エフェクトの識別子を書ける: `{ module: "builtin:soraoto/reverb", preset: "hall" }`。`engine.builtins`が、識別子からdescriptorへの`Map`を返す。
- `memory`は`shared`か`isolated`。省略すると`isolated`になる。内蔵エフェクトは常に`shared`で、指定は要らない。
- `render`は`at`(開始サンプル)、`loop`(`[始点, 終点]`)、`frames`(長さ)も受け取る。
- ブラウザでは、ページを[設計の§10](../docs/design/engine/playback-engine-design.md)のヘッダー付きで配信する必要がある。

## DSLコンパイラ

```js
import { compile } from "./compiler/index.mjs";
import { buildType1 } from "./compiler/midi.mjs";

const song = compile(source); // 誤りはsong.diagnosticsに入る
const midi = buildType1(song); // Uint8Array
```

`notes.mjs`が音符、ドラム、ギター、曲線を、`harmony.mjs`がコードとそこからの生成を、`index.mjs`が残りの構文とグラフを受け持つ。複数のトラックが指す音源は`song.instruments`に、指す側の音源名は`track.sharedInstrument`に入る。`compile`の結果から、次の節の`plan`を作る処理はまだない。

## 内蔵エフェクト

| 識別子 | 内容 |
|---|---|
| `builtin:soraoto/gain` | 音量(dB) |
| `builtin:soraoto/channel-strip` | ハイパス、3バンドEQ、ローパス、コンプレッサー、幅、バランス |
| `builtin:soraoto/sidechain` | ダッカー。サイドチェーンのバスIDは2 |
| `builtin:soraoto/reverb` | リバーブ |
| `builtin:soraoto/stereo-delay` | ステレオディレイ、ピンポン |
| `builtin:soraoto/master-limiter` | 先読み付きリミッター。トゥルーピーク検出は切り替え可 |
| `builtin:soraoto/compressor` | コンプレッサー。ピークかRMS、先読み。サイドチェーンのバスIDは2 |
| `builtin:soraoto/eq` | 8帯域のEQ。`band1_enabled`、`band1_type`、`band1_frequency`のように指定する |
| `builtin:soraoto/delay` | チャンネルごとに独立したディレイ |

パラメータは各crateの`descriptor.json`、プリセットは隣の`presets.json`にある(ないものは置かない)。版はcrateの`version`から入るため、書くとビルドエラーになる。エフェクトを足すには、`crates/effects/`にcrateを作り、`soraoto-engine-wasm`の`Cargo.toml`と`builtin.rs`に1行ずつ加える。

## plan

エンジンが受け取る曲。DSLの文法には依存しない。位置と長さは拍(四分音符 = 1)、ほかの要素の参照は配列の番号で書く。知らない項目はエラーになる。

| 項目 | 内容 |
|---|---|
| `tempo` | `[拍, 終わりの拍 または null, BPM, 終わりのBPM, 形]`の列。最初は拍0、最後の終わりは`null` |
| `meter` | `[拍, 分子, 分母]`の列。省略すると4/4 |
| `length` | 曲の長さ(拍) |
| `channels` | `{ id, source, inserts, gain, balance, width }`。トラック、共有音源、バス、マスターのすべて。`source`は音源のプラグイン、`gain`はdB |
| `master` | マスターのチャンネル |
| `edges` | `{ id, from, to, pre, gain }`。主な経路とセンド。`to`の代わりに`sidechain: [プラグイン, バスID]`を書くとサイドチェーンになる |
| `plugins` | `{ merge, automation }`。`load`の第2引数と同じ順。`merge`は、同じ鍵を1つとして扱う |
| `tracks` | `{ id, instrument, channel, bend, notes }`。複数のトラックが同じ`instrument`を指せる。`channel`は、そのトラック専用のチャンネル |
| `notes` | `[拍, 長さ, 音高, ベロシティ, チャンネル(なしは65535), 奏法, [[音符の始まりからの拍, 種類, 値], …]]`の列 |

`automation`は`{ パラメータのpath: { curves, lfo } }`。`curves`が複数あるときは最大値を使う(両手のペダルなど)。`lfo`は`[波形, 周期(拍), 深さ, 比率か]`で、波形は0から順にsine、triangle、square、saw。

曲線は、数値1つか、`[拍, 値, 形]`の列で書く。形は次の点までの動き方で、0から順にstep、linear、ease_in、ease_out、ease_in_out。
