# soraoto 再生エンジン

[再生エンジン仕様](../docs/specs/engine/playback-engine-spec.md)を、[エンジンの設計](../docs/design/engine/playback-engine-design.md)に基づいて実装したRustのエンジン。`web-player/`には依存しない。ブラウザでの再生と、曲全体のオフライン描画ができる。

| 場所 | 内容 |
|---|---|
| `crates/soraoto-plugin-abi` | Plugin ABI 1.0の構造体とCBORの符号化 |
| `crates/soraoto-plugin-sdk` | `Plugin` trait、ライフサイクル、制御、パラメータとイベントによる区間分け |
| `crates/soraoto-plugin-build` | ビルドスクリプトの補助。`descriptor.json`と`presets.json`からCBORとRustの表を作る |
| `crates/soraoto-dsp` | SIMDの数学関数、遅延線、雑音、無音の判定 |
| `crates/soraoto-physical` | 楽器の物理モデル(撥弦、エレピ、擦弦、フルート、リード、ブラス、声)。SuperSynthが使う |
| `crates/soraoto-grand-piano` | コンサートグランド。88鍵の弦、響板、ハンマー。SuperSynthが使う。物理データは`grand-piano.json`、録音との比較は`recordings/`、録音を測ったデータと道具は`salamander/` |
| `crates/soraoto-acoustic-guitar` | アコースティックギター。弦と胴の計算はcargoのgit指定で`guitar-phys-core`を使い、演奏を担当する。SuperSynthが使う。使うタグは[設計](../docs/design/plugins/dsp/super-synth/acoustic-guitar-design.md)に記録する |
| `crates/effects/` | エンジンに内蔵する標準エフェクト。1個1crate |
| `crates/soraoto-engine-core` | エンジン本体。グラフ、スケジューラ、ミックス、音符、オートメーション、トランスポート。環境に依存する処理は`Platform` traitの先に分ける |
| `crates/soraoto-engine-wasm` | エンジンのWASM。共有メモリ、プラグインの呼び出し、内蔵エフェクトの登録(`builtin.rs`) |
| `crates/soraoto-relay` | `isolated`のプラグインとエンジンの間のコピー |
| `compiler/` | DSLコンパイラ(`index.ts`)、エンジンが受け取る`plan`の作成(`plan.ts`)、MIDIへの変換(`midi.ts`)。ブラウザの機能は使わず、エンジン本体からも参照しない |
| `ui/` | Pluginの画面(`.soraotoui`)の検査、同梱のアーカイブ、`.soraoto.user`。ブラウザの機能は使わない |
| `host/` | ブラウザとNode用のTypeScript。モジュールの読み込み、プラグインの作成、Workerの起動、AudioWorkletへの出力(`sink.ts`) |
| `tools/piano-fit/` | コンサートグランドの物理データを録音に合わせる道具。使い方は[README](tools/piano-fit/README.md) |
| `../wasm/plugins/dsp/drum-machine/` | 同梱音源。同じworkspaceに属し、`build/engine/drum-machine.wasm`になる |
| `../wasm/plugins/dsp/super-synth/` | 同梱音源。`build/engine/super-synth.soraotoplug`になる |
| `examples/tone`、`examples/echo` | 最小の音源とエフェクト |
| `examples/sketch` | ステート、ファイル、コマンド、独自の描画、専用の画面を使う音源 |
| `examples/singer` | 合成器(仕様§31.16)を持つ音源。`renderer/`と合わせて`build/engine/singer.soraotoplug`になる。サイトには載せない |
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
PYTHON=$PWD/build/abi-venv/bin/python node engine/test.ts
```

`host/update.test.ts`は、音を出さずに実時間で再生しながら曲を編集し、音切れ、雑音、メモリの増加がないことを調べる。

`host/render.test.ts`は、合成器を持つ音源を使い、フレーズの切り出し、編集のときの要求の数、失敗の扱い、待ち方を調べる。

`host/sound.test.ts`は、音源サーバーの音の形、サンプルレートの変換、圧縮を、サーバーなしで調べる。

`host/link.test.ts`は、ほかの端末からの接続の鍵と暗号を、[仕様の§71.9](../docs/specs/soraotoDSL/spec/12-sound-server.md)の例で、通信なしで調べる。

`host/remote.test.ts`は、音源サーバーの音源で曲を描画し、WASMの同じ音源と同じ音になること、分けて送ること、止まったときの扱いを調べる。隣のフォルダに`soraoto_sound_server`があり、ビルドしてあるときだけ動く。場所は環境変数`SOUND_SERVER`で変えられる。

`host/update.test.ts`、`host/render.test.ts`、`host/test.ts`は、`--alone`を付けると、1つのスレッドで計算する方式([仕様の§10.1](../docs/specs/engine/playback-engine-spec.md#101-計算の方式))を調べる。`engine/test.ts`は、両方の方式で動かす。

`host/sounds.test.ts`は、全プリセットの音が`host/sounds.json`の記録と一致するかを調べる。意図して音を変えたときは、聴いて確かめてから`node engine/host/sounds.test.ts --update`で記録し直す。

コードはTypeScriptで、Nodeがそのまま実行する。型は次で検査する。`typescript`は検査だけに使い、実行とビルドには要らない。

```bash
cd engine && npm ci && npm run check
```

実行のときに消せない書き方(`enum`など)は使わない。`gate/`のページには、`strip.ts`が型を消した`.js`を渡す。ブラウザ用にまとめるときは、`host/worker.ts`、`host/sink.ts`、`host/renderer.worker.ts`、`host/far.worker.ts`をそれぞれ1つのファイルにし、その場所を`createEngine`の`workerUrl`、`sinkUrl`、`rendererUrl`、`farUrl`へ渡す。

`node engine/build.ts`は、モジュールと、音源とエフェクトの情報(`catalog.json`)を`build/engine/`に作るだけである。

### VSCodeのWebview

VSCodeのWebviewでは、共有メモリをスレッドの間で渡せない。次の道具は、専用のプロファイルでVSCodeの窓を開き、同梱の全曲の計算の速さを測り、最も遅い曲を音量0で再生して、結果を表示する。約1分かかり、窓は自分で閉じる。先に`node engine/build.ts`と、`web-player/`での`npm ci`が必要である。

```bash
node engine/tools/webview/run.ts
```

VSCodeがいつもの場所にないときは、環境変数`CODE`に実行ファイルの場所を書く。

## 使い方

```js
import { createEngine } from "./host/engine.ts";

const engine = await createEngine({ engine: engineWasm, relay: relayWasm, sampleRate: 48000, workers: 4 });
const song = await engine.load(plan, [{ module: toneWasm, memory: "shared", preset: "sine", params: { level: 0.5 } }]);
await song.render({ onBlock(left, right) { /* 128サンプルずつ。必要なら写す。Promiseを返すと、それが終わるまで先へ進まない */ } });
// planの`taps`に`{ from, at, gain }`を並べると、channelごとの音も同じ描画で取り出せる(§52.5)。`at`は0がエフェクトの前、1がfaderの前、2が後、3が`insert`番目(0から)のエフェクトの後
await song.render({ onTap(tap, left, right) { /* onBlockの直前に、tapsの順で来る */ }, onBlock() {} });
await song.dispose();
```

- `module`には、モジュールの代わりに内蔵エフェクトの識別子を書ける: `{ module: "builtin:soraoto/reverb", preset: "hall" }`。`engine.builtins`が、識別子からdescriptorへの`Map`を返す。
- 音声クリップのある曲では、`load`の`audio`に、`buildPlan`が返す`audio`と同じ順で`{ id, channels, frames, body() }`を渡す。`body()`は、エンジンのサンプルレートの32-bit floatの音を返す(形は[types.ts](host/types.ts)の`AudioFile`)。`id`が同じ音は、`update`でも読み直さない。
- `memory`は`shared`か`isolated`。省略すると`isolated`になる。内蔵エフェクトは常に`shared`で、指定は要らない。
- 合成器を持つPluginには、`renderer: { id, files }`を渡す。合成器はページと同じ権限で動くため、渡してよいかは呼び出し側が決める。`play`は始まりのフレーズを待ち、`render`はすべてを待つ。様子は`status().rendering`が返し、失敗したものは`renderAgain()`で作り直す。
- `render`は`at`(開始サンプル)、`loop`(`[始点, 終点]`)、`frames`(長さ)も受け取る。
- `workers`を省略すると、CPUのコア数から2を引いた数(1〜4)になる。曲のプラグインの数より多くは使わない。
- ブラウザでは、ページを[仕様の§10](../docs/specs/engine/playback-engine-spec.md#10-動作環境)のヘッダー付きで配信すると、複数のスレッドで計算する。ヘッダーがなければ、1つのスレッドで計算する。`createEngine`が選び、使い方は変わらない。`alone`に真偽を渡すと、方式を指定できる(試験用)。`unsupported()`が、動かせない理由か`null`を返す。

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
- `look(id)`で`plan.channels`の`id`を渡すと、そのチャンネルのフェーダーの後の音を残し始める。`kept()`は、聞こえた最後の64ブロックを、ブロックごとに左128、右128サンプルの順で返す。編集しても同じ`id`を追う。要らなくなったら`look(null)`を呼ぶ。
- `status()`の`underruns`は音切れの回数、`faults`はプラグインの障害の回数、`broken`はエンジンが止まったかどうか。
- `setInteractive(true)`の間は、先読みを約30 msに減らし、操作を早く音に反映する。その間は`steady()`をときどき呼ぶと、音切れが起きたときに先読みを増やす。

## DSLコンパイラ

```js
import { compile } from "./compiler/index.ts";
import { buildMidi } from "./compiler/midi.ts";
import { buildPlan } from "./compiler/plan.ts";

const { song, diagnostics } = compile(source, { catalog }); // catalogはbuild/engine/catalog.jsonの内容
const { plan, sources, tracks, problems } = buildPlan(song, Object.values(catalog));
const midi = buildMidi(song); // Uint8Array
```

- 誤りは`diagnostics`に、位置(`from`、`to`、`line`、`column`)付きで入る。例外は投げない。`song`には、誤りのない部分がすべて入るため、編集中の曲も鳴らせる。`severity`が`error`のものがあれば、書き出しには使わない。
- `compile`の`read(uri)`は`import`したファイルの文字列を、`plugin(uri)`は`import plugin`したPluginの情報を返す。Pluginの情報は、`compiler/catalog.ts`の`catalogEntry(descriptor, uri)`で作る。
- `buildPlan`は、再生できない要素を除いて`problems`に入れ、残りを次の節の`plan`にする。`sources`の`module`は、内蔵エフェクトの識別子か、情報に書いた名前(`super-synth`など)なので、`engine.load`に渡す前にモジュールへ置き換える。
- `buildMidi`は、書き出せない要素があれば`ExportError`を投げる。`message`にすべての理由が、`at`にそれぞれの位置が入る。

構造は[DSLコンパイラ設計](../docs/design/engine/dsl-compiler-design.md)に書く。

## 内蔵エフェクト

動作は[標準エフェクト仕様](../docs/specs/plugins/effects/standard-effects-spec.md)が定める。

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

パラメータは各crateの`descriptor.json`、プリセットは隣の`presets.json`にある(ないものは置かない)。版はcrateの`version`から入るため、書くとビルドエラーになる。画面は`archive/ui/main.soraotoui`に書く。エフェクトを足すには、`crates/effects/`にcrateを作り、`soraoto-engine-wasm`の`Cargo.toml`と`builtin.rs`に1行ずつ加える。

`plugin.wasm`になるプラグインの`descriptor.json`には、`license`と`third_party`([§24.3](../docs/specs/soraotoDSL/spec/03-plugin-model.md))が要る。全文は、`text`や`file`でなく、ファイルの場所を`source`に書く。短い文はdescriptorへ、4 KiBを超える文はアーカイブの`docs/licenses/`へ入る。Rustの標準ライブラリの分は自動で入る。外部のcrateを使うときは、crateの名前で`third_party`に足す。エンジンに内蔵のエフェクトは`generate_builtin`を使い、ライセンスを書かない。

## plan

エンジンが受け取る曲。項目と形は[再生エンジン仕様の§3.1](../docs/specs/engine/playback-engine-spec.md#31-plan)が定める。
