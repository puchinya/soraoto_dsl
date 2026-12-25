# soraoto 再生エンジン

[エンジンの設計](../docs/design/engine/playback-engine-design.md)に基づくRustのエンジン。`web-player/`には依存しない。ブラウザでの再生と、曲全体のオフライン描画ができる。音声クリップはまだ再生できない。

| 場所 | 内容 |
|---|---|
| `crates/soraoto-plugin-abi` | Plugin ABI 1.0の構造体とCBORの符号化 |
| `crates/soraoto-plugin-sdk` | `Plugin` trait、ライフサイクル、制御、パラメータとイベントによる区間分け |
| `crates/soraoto-plugin-build` | ビルドスクリプトの補助。`descriptor.json`と`presets.json`からCBORとRustの表を作る |
| `crates/soraoto-dsp` | SIMDの数学関数、遅延線、雑音、無音の判定 |
| `crates/soraoto-physical` | 楽器の物理モデル(撥弦、エレピ、擦弦、フルート、リード、ブラス、声)。SuperSynthが使う |
| `crates/soraoto-grand-piano` | コンサートグランド。88鍵の弦、響板、ハンマー。SuperSynthが使う。物理データは`grand-piano.json`、録音との比較は`recordings/`、録音を測ったデータと道具は`salamander/` |
| `crates/effects/` | エンジンに内蔵する標準エフェクト。1個1crate |
| `crates/soraoto-engine-core` | エンジン本体。グラフ、スケジューラ、ミックス、音符、オートメーション、トランスポート。環境に依存する処理は`Platform` traitの先に分ける |
| `crates/soraoto-engine-wasm` | エンジンのWASM。共有メモリ、プラグインの呼び出し、内蔵エフェクトの登録(`builtin.rs`) |
| `crates/soraoto-relay` | `isolated`のプラグインとエンジンの間のコピー |
| `compiler/` | DSLコンパイラ(`index.mjs`)、エンジンが受け取る`plan`の作成(`plan.mjs`)、MIDIへの変換(`midi.mjs`)。ブラウザの機能は使わず、エンジン本体からも参照しない |
| `host/` | ブラウザとNode用のJS。モジュールの読み込み、プラグインの作成、Workerの起動、AudioWorkletへの出力(`sink.mjs`) |
| `tools/piano-fit/` | コンサートグランドの物理データを録音に合わせる道具。使い方は[README](tools/piano-fit/README.md) |
| `../wasm/plugins/dsp/drum-machine/` | 同梱音源。同じworkspaceに属し、`build/engine/drum-machine.wasm`になる |
| `../wasm/plugins/dsp/super-synth/` | 同梱音源。`build/engine/super-synth.wasm`になる |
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
PYTHON=$PWD/build/abi-venv/bin/python node engine/test.mjs
```

`host/update.test.mjs`は、音を出さずに実時間で再生しながら曲を編集し、音切れ、雑音、メモリの増加がないことを調べる。

`host/sounds.test.mjs`は、全プリセットの音が`host/sounds.json`の記録と一致するかを調べる。意図して音を変えたときは、聴いて確かめてから`node engine/host/sounds.test.mjs --update`で記録し直す。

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
- `workers`を省略すると、CPUのコア数から2を引いた数(1〜4)になる。曲のプラグインの数より多くは使わない。
- ブラウザでは、ページを[設計の§10](../docs/design/engine/playback-engine-design.md)のヘッダー付きで配信する必要がある。`unsupported()`が、動かせない理由か`null`を返す。

ブラウザでの再生:

```js
const song = await engine.load(plan, sources, { mode: "realtime" });
(await song.connect(audioContext)).connect(audioContext.destination); // エンジンと同じサンプルレートにする
await song.play({ at: song.sampleAt(16) }); // 16拍目から。再生中に呼ぶとシークになる
const beat = song.beatAt(song.status().position); // 聞こえている位置
await song.update(edited.plan, edited.sources); // 編集後の曲に置き換える。鳴っている音は続く
await song.stop();
```

- `play`は`loop`と`frames`も受け取る。`frames`を曲より長くすると、残響の終わりまで鳴らせる。
- `update`は停止中にも使える。`sources`の各要素の`id`(`buildPlan`が付ける)が同じプラグインは、できるだけそのまま使い続ける。`tail`は、曲の後に鳴らし続けるサンプル数。編集後の曲に誤りがあればエラーを投げ、前の曲を鳴らし続ける。
- `setAudible([true, false, …])`は、`plan.tracks`の順に、鳴らすトラックを決める。
- `meters(チャンネル数)`は、前に呼んでから聞こえた分のピークを、`plan.channels`の順に返す。
- `status()`の`underruns`は音切れの回数、`faults`はプラグインの障害の回数、`broken`はエンジンが止まったかどうか。
- `setInteractive(true)`の間は、先読みを約30 msに減らし、操作を早く音に反映する。その間は`steady()`をときどき呼ぶと、音切れが起きたときに先読みを増やす。

## DSLコンパイラ

```js
import { compile } from "./compiler/index.mjs";
import { buildType1 } from "./compiler/midi.mjs";

const song = compile(source); // 誤りはsong.diagnosticsに入る
const midi = buildType1(song); // Uint8Array
```

`notes.mjs`が音符、ドラム、ギター、曲線を、`harmony.mjs`がコードとそこからの生成を、`index.mjs`が残りの構文とグラフを受け持つ。複数のトラックが指す音源は`song.instruments`に、指す側の音源名は`track.sharedInstrument`に入る。

`plan.mjs`は、`compile`の結果から次の節の`plan`を作る。

```js
import { buildPlan } from "./compiler/plan.mjs";

const { plan, sources, channels, tracks, warnings } = await buildPlan(song, {
  load: async (module) => ({ module, descriptor, memory }), // 曲が書いたプラグインのパスか"builtin:soraoto/…"
  choose: (track, drums) => ({ module, preset }), // 音源を書いていないトラックの音源
});
const playable = await engine.load(plan, sources);
```

再生できない要素があれば、すべてを1行ずつ並べたエラーを投げる。動作に影響しないものは`warnings`に入る。オートメーションの最初の点より前は、書かれた値を使う。値を書いていなければ、プリセットの値ではなく最初の点の値になる。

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
