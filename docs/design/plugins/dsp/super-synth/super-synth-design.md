<!-- agent-doc-type: design -->
<!-- agent-doc-schema: 2 -->

# SuperSynth 設計

- 製品仕様: [`super-synth-spec.md`](../../../../specs/plugins/dsp/super-synth/super-synth-spec.md)
- グランドピアノの設計: [`grand-piano-design.md`](grand-piano-design.md)
- 全音源モデルの設計: [`super-synth-engine-models-design.md`](super-synth-engine-models-design.md)

## 1. 範囲と決定

SuperSynthのデータの担当、実行時の境界、録音に基づくグランドピアノの調整を扱う。DSPは`wasm/plugins/dsp/super-synth/src/`と、`engine/crates/`の`soraoto-physical`、`soraoto-grand-piano`にあり、Web Playerは音源を選ぶだけでDSPを持たない。ピアノは`concert_grand`を使う。

保存する設定は、プロジェクトのDSLが共通の`PluginConfigurationV1`で持つ。再読み込みでは、DSLの設定を読み、Pluginを作るか再利用し、factory presetと公開パラメータを適用し、一時的なキャッシュとDSPの状態を作り直す。発音、弦、響板の状態は一時的なもので、Pluginが持つ永続的な状態はない。

crateの分け方と計算の方法は、[再生エンジンの設計](../../../engine/playback-engine-design.md)の§5.4にある。版は、crateの`version`だけで管理する。

## 2. データの担当と生成

| データ | 担当 |
|---|---|
| パラメータの構成と音源モデルの列挙値、Pluginの識別と機能 | `descriptor.json` |
| factory preset | `presets.json` |
| グランドピアノの物理データ | `engine/crates/soraoto-grand-piano/grand-piano.json` |
| メタデータと値の表の生成 | `soraoto-plugin-build`(ビルドスクリプトから呼ぶ) |
| 発音、フィルタ、変調、出力 | `src/lib.rs`、`voice.rs`、`patch.rs`、`tables.rs`、`output.rs` |
| 実行時のdescriptor | 埋め込んだ`soraoto.plugin.v1` |

生成物は`build/`とcargoの出力に置き、バイナリをコミットしない。

プリセットの音量は`master_gain`でそろえる。1秒の音を4つ(BassはE1からG2、ほかはG3からC5)、ベロシティ0.7で鳴らし、最も大きい400 msのラウドネスの平均を-27 LUFSとする。`concert_grand`の音量がこの基準である。曲の側で音色ごとの音量差を埋めなくてよいようにするためで、`master_gain`の上限は4とする。

## 3. 実行時の境界

`engine_model`の値で処理を呼び分ける。順序は`descriptor.json`に従う。モデルごとの担当は[音源モデルの設計](super-synth-engine-models-design.md)に書く。

処理中にメモリを確保しない。reset、発音の初期化と音程変更、離鍵、ペダル、発音の再利用の動作を保つ。Web PlayerのJavaScriptに、別のピアノの実装を作らない。

## 4. 調整の入力と測定

基準はSalamander Grand Piano V3だけとする。識別、ライセンス、ベロシティの境界、測る項目、件数は[製品仕様の§6](../../../../specs/plugins/dsp/super-synth/super-synth-spec.md#6-実際のピアノに合わせる要件)に定める。

分析ツール(`engine/crates/soraoto-grand-piano/salamander/`)は`--reference-dir <package-root>`を受け取る。そのフォルダには`SalamanderGrandPiano-V3+20200602.sfz`と相対パスの`samples/`が必要である。既存のNodeの仕組みだけを使い、通信せずに動く。命名からファイルを推測せず、SFZの内容を解析する。

出力するのは、導いた数値と出典だけとする。出典、ライセンス、分析の版、元の形式、録音音高、ベロシティの範囲、時間窓、確認済みの配布物のSHA-256を含める。非公開のDriveのID、URL、認証情報、端末のパス、音声は含めない。

ABステレオの録音は基準のマイクの像を表し、物理モデルは演奏用の像を出す。左右の幅と定位は広めの目標と退行の信号として使い、サンプル単位の一致や部屋の再現は求めない。

## 5. 不足や食い違いの扱い

公式の配布物を取得できない、内容が欠けている、SFZの構造が基準と合わない場合は、調整を`BLOCKED`とし、不足している証拠を担当のIssueに記録して、基準に依存する調整を止める。ほかのピアノの録音や以前のSuperSynthの音で穴を埋めない。

測定した目標が、Plugin ABIや既存の規範と食い違うときは、止まって要件か設計の段階へ戻る。

## 6. 検証との対応

| 危険または合格条件 | 証拠 |
|---|---|
| 識別とメタデータ | ABIの検査スクリプト |
| 録音との一致 | `recordings.test.mjs`: 音量、離鍵、部分音、タッチ、揺れ、打音を、導いた数値と比べる |
| 音の退行 | `sounds.test.mjs`: 全プリセットの音を記録と比べ、音量がそろっていることを確かめる |
| 発音の動作 | 各crateの単体試験: 音程、ペダル、発音の再利用、クリック、休止 |
| Web Playerとの接続 | Web Playerの試験と本番ビルド |

実行方法は[`engine/README.md`](../../../../../engine/README.md)を見る。これらの検査は、音の直接の比較やブラウザ操作の証拠の代わりにはならない。
