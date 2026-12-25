# 楽器の実行時設計

## 主な経路

標準の音高楽器のトラックは、ソースが別のWASM Pluginを明示しない限り、同梱のSuperSynthを使う。ドラムのトラックは、同梱のDrum Machine Pluginを使う。`instrument-library.js`のWebAudioによる合成は、障害時の代替としてだけ残す。

## 解決の境界

解決処理は、コンパイル済みのトラックのメタデータを受け取る。DSLの解析や、移植可能な楽器の意味は変えない。

WASM Pluginのdescriptorを明示したときは、標準の楽器の自動解決を行わない。

トラックの楽器や名前のメタデータから、同梱のプリセットを選んでよい。この対応は外から見えるため、変えるときは`../specs/instrument-resolution.md`も更新する。

## 代替の発音の寿命

WebAudioの代替の発音は、破棄できる発音の根で包む。予定した音源ノードがすべて終わると根を切り離し、StopやProjectの後片付けでは強制的に破棄する。

常駐するWASMの楽器はAudioWorkletノードなので、音符ごとのAudioNodeの寿命ではなく、Pluginホストの破棄の経路に従う。

## 楽器のデータ

Pluginの実装の詳細は、Pluginの隣に置く。

- `wasm/plugins/dsp/super-synth/interface.soraoto`
- `wasm/plugins/dsp/super-synth/descriptor.json`
- `wasm/plugins/dsp/super-synth/presets.json`
- Pluginのソースと試験

変わりやすい版番号、パラメータ数、プリセット数を、設計文書に写さない。
