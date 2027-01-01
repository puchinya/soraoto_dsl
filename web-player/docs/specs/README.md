# Web Playerの仕様

ブラウザ版プレーヤーに固有の動作を定める。移植可能な仕様の対応範囲を狭めてよいが、Soraoto DSLやPlugin ABIの意味を再定義してはならない。外から観察できる動作(WHAT)だけを書き、実現の方法(HOW)は[`../design/`](../design/README.md)に書く。

| 対象 | 文書 |
|---|---|
| 対応する言語と実行環境の範囲、既知の適合の不足 | [`reference-player-profile.md`](reference-player-profile.md) |
| 画面の並び。窓の大きさ、スマートフォンでの変わり方 | [`screen-layout.md`](screen-layout.md) |
| 双方向の編集、画面の操作、再生、共有モジュール | [`player-behavior.md`](player-behavior.md) |
| 端末への保存と、Google Driveとの同期 | [`storage-sync-behavior.md`](storage-sync-behavior.md) |
| マニュアル、アプリの中のヘルプ、例を開く | [`manual-behavior.md`](manual-behavior.md) |
| 端末へのインストール、通信できないときの動作、更新 | [`app-behavior.md`](app-behavior.md) |
| AIエージェント(WebMCP)に出すツールと、文法のスキル | [`agent-behavior.md`](agent-behavior.md) |
| AIエージェントによる曲の評価(描画、測定、試聴、比較、試奏) | [`agent-evaluation-behavior.md`](agent-evaluation-behavior.md) |
| ブラウザのPluginホストの約束 | [`plugin-host-profile.md`](plugin-host-profile.md) |
| MIDI、GarageBand、WAVの書き出し | [`export-behavior.md`](export-behavior.md) |
| 公開するサンプル曲と、クラシック曲の出典 | [`public-sample-catalog.md`](public-sample-catalog.md) |

## 優先順位

1. `docs/specs/soraotoDSL/`の移植可能なSoraoto DSL仕様
2. ブラウザ固有の動作と、意図的に狭めた対応範囲を定める、このWeb Playerの仕様
3. Web Playerの設計文書
4. 実装と証拠としてのソースコードと試験

共通の意味について、このフォルダが移植可能な仕様と食い違うときは、移植可能な仕様が優先する。その食い違いは、Web Playerの適合の不具合である。
