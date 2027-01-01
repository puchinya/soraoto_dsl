# Soraoto DSLの規範仕様

Soraoto DSLの言語、Project/DAWモデル、コンパイル時のComponent、リアルタイムとオフラインのWASM Plugin、交換形式、適合条件を定める、唯一の規範仕様である。

[`soraotoDSL.md`](soraotoDSL.md)から始め、担当する文書だけを開く。

| 対象 | 規範 |
|---|---|
| 音符、コード、`let`、Macro、文法、型 | [`spec/01-language.md`](spec/01-language.md) |
| コンパイル時のJS/WASM ComponentとComponent ABI | [`spec/02-component.md`](spec/02-component.md) |
| WASM Pluginのパッケージ、descriptor、記述用インターフェース、制御、パラメータ、ライフサイクル | [`spec/03-plugin-model.md`](spec/03-plugin-model.md) |
| リアルタイムPlugin ABIとDeterministic CBORの形式 | [`spec/04-realtime-abi.md`](spec/04-realtime-abi.md) |
| Pluginのサービス、アダプター、意味の担当 | [`spec/05-plugin-services.md`](spec/05-plugin-services.md) |
| 区間、演奏順、ミックス、グラフ、オートメーション、asset、書き出し | [`spec/06-project-audio.md`](spec/06-project-audio.md) |
| 楽器の奏法、歌詞、ドラム、Performance IR | [`spec/07-performance.md`](spec/07-performance.md) |
| クリップボードとドラッグ&ドロップの交換形式 | [`spec/08-interchange.md`](spec/08-interchange.md) |
| 検査、適合、完全性 | [`spec/09-conformance.md`](spec/09-conformance.md) |
| GUIの宣言言語 | [`spec/10-ui.md`](spec/10-ui.md) |
| Pluginの専用GUI、ステート、ファイル、コマンド | [`spec/11-plugin-ui.md`](spec/11-plugin-ui.md) |
| 音源サーバーとの通信(同じPC、ほかの端末) | [`spec/12-sound-server.md`](spec/12-sound-server.md) |

## Pluginの仕様

Pluginの仕様は、Web Playerの仕様ではない。移植可能なPluginの仕様は次が担当する。

1. `spec/03-plugin-model.md`: パッケージと発見、`soraoto.plugin.v1`、任意の`soraoto.interface`、descriptor、制御、パラメータ、ライフサイクルの意味
2. `spec/04-realtime-abi.md`: リアルタイム処理の固定メモリ構造とDeterministic CBOR
3. `spec/05-plugin-services.md`: プリセットとprogramのサービス、Hostのサービス、外部アダプター、横断的な整合
4. `spec/09-conformance.md`: バイナリ、制御、リアルタイム処理の検査要件

ブラウザ、ネイティブのHost、DAWアダプター、プラグイン、例、試験データは、一部だけを実装してよいが、別のPlugin ABIを定義してはならない。

## 編集の規則

- 意味の規則を担当する文書だけを編集する。
- 文書をまたぐ参照には、共通の節番号`§N.M`を使う。
- 製品固有の制限はその製品の仕様に書き、ここには書かない。
- 実装の詳細は設計文書かソースコードに書く。
- 曲の例は`soraoto`ブロックに書く。文法と例は[`tools/soraoto-grammar/`](../../../tools/soraoto-grammar/README.md)で検査する。
- 試験は実行できる証拠であり、別の仕様ではない。
- 結合版は作らず、分割した文書を正とする。最新版だけを置く。
