# プラグインの製品仕様

リポジトリ内の個々のプラグインの動作を定める規範仕様を置く。移植可能なPluginのモデルとABIは、共通のsoraotoDSL仕様が定める。最新版だけを置き、版はcrateの`version`で管理する。

| 対象 | 仕様 |
|---|---|
| SuperSynth | [`dsp/super-synth/super-synth-spec.md`](dsp/super-synth/super-synth-spec.md) |
| SuperSynthの音源モデル | [`dsp/super-synth/super-synth-engine-models-spec.md`](dsp/super-synth/super-synth-engine-models-spec.md) |
| SuperSynthのグランドピアノ | [`dsp/super-synth/grand-piano-spec.md`](dsp/super-synth/grand-piano-spec.md) |

標準エフェクト(`Gain`、`ChannelStrip`、`Sidechain`、`Reverb`、`StereoDelay`、`Limiter`、`Compressor`、`EQ`、`Delay`)は再生エンジンに内蔵し、`builtin:soraoto/…`で識別する。パラメータ、範囲、プリセットは[`engine/crates/effects/`](../../../engine/crates/effects/)の各`descriptor.json`で定める。`import plugin`で同名の外部プラグインを明示した曲では、外部を使う。

設計は[`../../design/README.md`](../../design/README.md)、進捗と検証は[`../../status/README.md`](../../status/README.md)に置く。どちらも、製品仕様と共通のDSL仕様に優先しない。
