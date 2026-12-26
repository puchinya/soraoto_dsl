# プラグインの製品仕様

リポジトリ内の個々のプラグインの動作を定める規範仕様を置く。移植可能なPluginのモデルとABIは、共通のsoraotoDSL仕様が定める。最新版だけを置き、版はcrateの`version`で管理する。

| 対象 | 仕様 |
|---|---|
| SuperSynth | [`dsp/super-synth/super-synth-spec.md`](dsp/super-synth/super-synth-spec.md) |
| SuperSynthの音源モデル | [`dsp/super-synth/super-synth-engine-models-spec.md`](dsp/super-synth/super-synth-engine-models-spec.md) |
| 物理モデル音源の数理仕様(ピアノ以外) | [`dsp/super-synth/physical-model-spec.md`](dsp/super-synth/physical-model-spec.md) |
| 物理モデル音源の数理仕様(グランドピアノ) | [`dsp/super-synth/grand-piano-spec.md`](dsp/super-synth/grand-piano-spec.md) |
| アコースティックギター | [`dsp/super-synth/acoustic-guitar-spec.md`](dsp/super-synth/acoustic-guitar-spec.md) |
| ドラムマシン | [`dsp/drum-machine/drum-machine-spec.md`](dsp/drum-machine/drum-machine-spec.md) |
| 標準エフェクト9個(再生エンジンに内蔵) | [`effects/standard-effects-spec.md`](effects/standard-effects-spec.md) |

設計は[`../../design/README.md`](../../design/README.md)、進捗と検証は[`../../status/README.md`](../../status/README.md)に置く。どちらも、製品仕様と共通のDSL仕様に優先しない。
