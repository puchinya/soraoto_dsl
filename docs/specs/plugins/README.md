# プラグインの製品仕様

リポジトリ内の個々のプラグインの動作を定める規範仕様を置く。移植可能なPluginのモデルとABIは、共通のSoraoto DSL仕様が定める。最新版だけを置き、版はcrateの`version`で管理する。

| 対象 | 仕様 |
|---|---|
| 標準エフェクト9個(再生エンジンに内蔵) | [`effects/standard-effects-spec.md`](effects/standard-effects-spec.md) |

同梱の音源の仕様は、それぞれのリポジトリに置く([SoraotoSynth](https://github.com/puchinya/soraoto_dsp_soraoto_synth/blob/main/docs/README.md)、[SoraotoDrums](https://github.com/puchinya/soraoto_dsp_soraoto_drums/blob/main/docs/README.md))。使う版は[`engine/released.ts`](../../../engine/released.ts)が定める。

設計は[`../../design/README.md`](../../design/README.md)、進捗と検証は[`../../status/README.md`](../../status/README.md)に置く。どちらも、製品仕様と共通のDSL仕様に優先しない。
