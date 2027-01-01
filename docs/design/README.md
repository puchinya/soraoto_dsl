# 設計文書

承認済みの実装設計と、検証との対応を記録する。関係する規範仕様に従い、製品の動作や共通のSoraoto DSLの仕様を再定義しない。ここには実現の方法(HOW)を書き、外から観察できる動作(WHAT)は[仕様](../specs/README.md)に書く。最新版だけを置く。

| 対象 | 設計 |
|---|---|
| 再生エンジン(Rust、全WASM、複数Worker) | [`engine/playback-engine-design.md`](engine/playback-engine-design.md) |
| DSLコンパイラとplanの作成 | [`engine/dsl-compiler-design.md`](engine/dsl-compiler-design.md) |
| DSLが持つPluginの設定 | [`plugins/plugin-configuration-design.md`](plugins/plugin-configuration-design.md) |
| Pluginの専用GUI、ステート、ファイル | [`plugins/plugin-ui-design.md`](plugins/plugin-ui-design.md) |
| 標準エフェクト | [`plugins/effects/standard-effects-design.md`](plugins/effects/standard-effects-design.md) |

音源の設計は、それぞれのリポジトリに置く([SoraotoSynth](https://github.com/puchinya/soraoto_dsp_soraoto_synth/blob/main/docs/README.md)、[SoraotoDrums](https://github.com/puchinya/soraoto_dsp_soraoto_drums/blob/main/docs/README.md))。

Web Playerの設計は[`../../web-player/docs/design/README.md`](../../web-player/docs/design/README.md)に置く。
