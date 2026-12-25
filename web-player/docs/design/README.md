# Web Playerの設計

実装の構造を記述する。移植可能なsoraotoDSLやPlugin ABIの意味は定めない。

| 対象 | 文書 |
|---|---|
| 処理の境界、ファイルの担当、再生の状態 | [`runtime-architecture.md`](runtime-architecture.md) |
| プラグインの取得とメモリの種類 | [`plugin-host-design.md`](plugin-host-design.md) |
| 音源を書いていないトラックの楽器の選択 | [`instrument-runtime-design.md`](instrument-runtime-design.md) |
| 画面の状態、AudioContext、更新の間隔、編集の反映 | [`ui-design.md`](ui-design.md) |
| WAV、Opus、MIDIの書き出し | [`export-design.md`](export-design.md) |
| 曲の寿命、後片付け、検証の層 | [`lifecycle-quality-design.md`](lifecycle-quality-design.md) |

設計の規則が外から観察できる製品の動作になるときは、対応する`../specs/`の文書を更新する。移植可能な動作になるときは、担当する規範仕様を更新する。
