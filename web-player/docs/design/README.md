# Web Playerの設計

実装の構造を記述する。移植可能なSoraoto DSLやPlugin ABIの意味は定めない。

| 対象 | 文書 |
|---|---|
| 処理の境界、ファイルの担当、再生の状態 | [`runtime-architecture.md`](runtime-architecture.md) |
| プラグインの取得とメモリの種類 | [`plugin-host-design.md`](plugin-host-design.md) |
| ソースの書き換え、履歴、画面の状態、描画、編集の反映 | [`ui-design.md`](ui-design.md) |
| マニュアルの原稿、変換、図、検索 | [`manual-design.md`](manual-design.md) |
| 端末への保存、Google Driveとの同期、サインイン | [`storage-sync-design.md`](storage-sync-design.md) |
| 録音の位置合わせ、保存、入力 | [`recording-design.md`](recording-design.md) |
| WAV、Opus、MIDIの書き出し | [`export-design.md`](export-design.md) |
| AIエージェントによる曲の評価 | [`agent-evaluation-design.md`](agent-evaluation-design.md) |
| AIによる作曲のベンチマーク | [`agent-benchmark-design.md`](agent-benchmark-design.md) |
| 曲の寿命、後片付け、検証の層 | [`lifecycle-quality-design.md`](lifecycle-quality-design.md) |

画面の見た目と操作は、[`ui-design-rules.md`](../../../docs/standard/ui-design-rules.md)にそろえる。

設計の規則が外から観察できる製品の動作になるときは、対応する`../specs/`の文書を更新する。移植可能な動作になるときは、担当する規範仕様を更新する。
