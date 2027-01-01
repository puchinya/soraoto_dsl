# 仕様の索引

[`soraotoDSL/`](soraotoDSL/README.md)は、移植可能なWASM PluginのモデルとABIを含む、Soraoto DSLの公開の規範仕様である。

## 仕様と設計の分担

- 仕様(`specs/`)には**WHAT**だけを書く。外から観察できる動作、公開する識別と形式、範囲、許容差、合格条件である。相互運用に必要なバイナリの配置と呼び出しの順序、結果を一意に決める数式も、公開の約束なので仕様に書く。
- 設計(`design/`)には**HOW**を書く。計算の方法、内部の構造、ファイルの担当、調整の手順、資源の配分、選んだ理由である。

| 対象 | 仕様 |
|---|---|
| Soraoto DSL、Project、Component、Plugin ABI | [`soraotoDSL/README.md`](soraotoDSL/README.md) |
| 再生エンジン | [`engine/playback-engine-spec.md`](engine/playback-engine-spec.md) |
| 同梱のPluginとエフェクト | [`plugins/README.md`](plugins/README.md) |
| Web Player | [`../../web-player/docs/specs/README.md`](../../web-player/docs/specs/README.md) |

仕様は、意味の担当ごとに分けている。同じ規則を複数の文書に書かず、`web-player/`の下に実装専用の規範の写しを作らない。

エンジン、Plugin、Web Playerの仕様は共通のSoraoto DSL仕様に従い、ABIを再定義できない。
