# Web Playerの設計

実装の構造を記述する。移植可能なsoraotoDSLやPlugin ABIの意味は定めない。

| 対象 | 文書 |
|---|---|
| コンパイラと実行時の境界、音声グラフ、スケジュール、トランスポート | [`runtime-architecture.md`](runtime-architecture.md) |
| Pluginの発見、検査、AudioWorkletでの実行、破棄 | [`plugin-host-design.md`](plugin-host-design.md) |
| 標準の楽器の解決と代替の構造 | [`instrument-runtime-design.md`](instrument-runtime-design.md) |
| 後片付け、退行試験の方針、品質の検証 | [`lifecycle-quality-design.md`](lifecycle-quality-design.md) |

設計の規則が外から観察できる製品の動作になるときは、対応する`../specs/`の文書を更新する。移植可能な動作になるときは、担当する規範仕様を更新する。
