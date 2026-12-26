# 設計文書

承認済みの実装設計と、検証との対応を記録する。関係する規範仕様に従い、製品の動作や共通のsoraotoDSLの仕様を再定義しない。ここには実現の方法(HOW)を書き、外から観察できる動作(WHAT)は[仕様](../specs/README.md)に書く。最新版だけを置く。

| 対象 | 設計 |
|---|---|
| 再生エンジン(Rust、全WASM、複数Worker) | [`engine/playback-engine-design.md`](engine/playback-engine-design.md) |
| DSLコンパイラとplanの作成 | [`engine/dsl-compiler-design.md`](engine/dsl-compiler-design.md) |
| DSLが持つPluginの設定 | [`plugins/plugin-configuration-design.md`](plugins/plugin-configuration-design.md) |
| Pluginの専用GUI、ステート、ファイル | [`plugins/plugin-ui-design.md`](plugins/plugin-ui-design.md) |
| SuperSynthの全体とピアノの調整 | [`plugins/dsp/super-synth/super-synth-design.md`](plugins/dsp/super-synth/super-synth-design.md) |
| SuperSynthの音源モデル | [`plugins/dsp/super-synth/super-synth-engine-models-design.md`](plugins/dsp/super-synth/super-synth-engine-models-design.md) |
| 物理モデル音源(ピアノ以外) | [`plugins/dsp/super-synth/physical-model-design.md`](plugins/dsp/super-synth/physical-model-design.md) |
| 物理モデル音源(グランドピアノ) | [`plugins/dsp/super-synth/grand-piano-design.md`](plugins/dsp/super-synth/grand-piano-design.md) |
| アコースティックギターの音源と取り込み元の記録 | [`plugins/dsp/super-synth/acoustic-guitar-design.md`](plugins/dsp/super-synth/acoustic-guitar-design.md) |
| ドラムマシン | [`plugins/dsp/drum-machine/drum-machine-design.md`](plugins/dsp/drum-machine/drum-machine-design.md) |
| 標準エフェクト | [`plugins/effects/standard-effects-design.md`](plugins/effects/standard-effects-design.md) |

Web Playerの設計は[`../../web-player/docs/design/README.md`](../../web-player/docs/design/README.md)に置く。
