<!-- agent-doc-type: design -->
<!-- agent-doc-schema: 2 -->

# SuperSynth 設計

- 製品仕様: [`super-synth-spec.md`](../../../../specs/plugins/dsp/super-synth/super-synth-spec.md)
- グランドピアノの設計: [`grand-piano-design.md`](grand-piano-design.md)
- 全音源モデルの設計: [`super-synth-engine-models-design.md`](super-synth-engine-models-design.md)

## 1. 範囲と決定

SuperSynthのデータの担当、実行時の境界、録音に基づくグランドピアノの調整を扱う。DSPは`wasm/plugins/dsp/super-synth/src/`にあり、Web Playerは音源を選ぶだけでDSPを持たない。通常のピアノは`concert_grand`、`soft_piano`は`piano`を使う。

保存する設定は、プロジェクトのDSLが共通の`PluginConfigurationV1`で持つ。再読み込みでは、DSLの設定を読み、Pluginを作るか再利用し、factory presetと公開パラメータを適用し、一時的なキャッシュとDSPの状態を作り直す。発音、弦、響板の状態は一時的なもので、Pluginが持つ永続的な状態はない。

再生エンジンの刷新に伴うRustへの移植は、[再生エンジンの設計](../../../engine/playback-engine-design.md)の段階5で行う。移植後の版は、crateの`version`だけで管理する。

## 2. データの担当と生成

| データ | 担当 |
|---|---|
| パラメータの構成と音源モデルの列挙値 | `interface.soraoto` |
| factory preset | `presets.json` |
| グランドピアノの物理データ | `grand-piano.json` |
| Pluginの識別と機能 | `descriptor.json` |
| 物理データの検査 | `wasm/cmake/super_synth_grand_piano.py` |
| 共通のメタデータの生成 | `wasm/cmake/generate_plugin_metadata.py` |
| 生成した物理データ | `wasm/shared/generated/super-synth_grand_piano.h` |
| リアルタイムのDSP | `plugin.c`、`grand_keybank.h`(ピアノ)、`voice_fast.h`(汎用の発音) |
| 実行時のdescriptorとインターフェース | 埋め込んだ`soraoto.plugin.v1`と、ソースとバイト単位で同じ`soraoto.interface` |

導いたメタデータは生成器で更新する。生成物は`build/`に置き、手で編集せず、バイナリをコミットしない。ソース、埋め込んだdescriptor、インターフェースがずれないよう、退行試験の期待値も一緒に更新する。

プリセットの音量は`master_gain`でそろえる。1秒の音を4つ(BassはE1からG2、ほかはG3からC5)、ベロシティ0.7で鳴らし、最も大きい400 msのラウドネスの平均を-27 LUFSとする。`concert_grand`の音量がこの基準である。曲の側で音色ごとの音量差を埋めなくてよいようにするためで、`master_gain`の上限は4とする。

## 3. 実行時の境界

`engine_model`の値で処理を呼び分ける。順序は`interface.soraoto`の`EngineModel`に従う。モデルごとの担当は[音源モデルの設計](super-synth-engine-models-design.md)に書く。

処理中にメモリを確保しない。reset、発音の初期化と音程変更、離鍵、ペダル、発音の再利用の動作を保つ。Web PlayerのJavaScriptに、別のピアノの実装を作らない。

## 4. 調整の入力と測定

基準はSalamander Grand Piano V3だけとする。識別、ライセンス、ベロシティの境界、測る項目、件数は[製品仕様の§6](../../../../specs/plugins/dsp/super-synth/super-synth-spec.md#6-実際のピアノに合わせる要件)に定める。

分析ツールは`--reference-dir <package-root>`を受け取る。そのフォルダには`SalamanderGrandPiano-V3+20200602.sfz`と相対パスの`samples/`が必要である。既存のNodeの仕組みだけを使い、通信せずに動く。命名からファイルを推測せず、SFZの内容を解析する。

出力するのは、導いた数値と出典だけとする。出典、ライセンス、分析の版、元の形式、録音音高、ベロシティの範囲、時間窓、確認済みの配布物のSHA-256を含める。非公開のDriveのID、URL、認証情報、端末のパス、音声は含めない。

ABステレオの録音は基準のマイクの像を表し、物理モデルは演奏用の像を出す。左右の幅と定位は広めの目標と退行の信号として使い、サンプル単位の一致や部屋の再現は求めない。

## 5. 不足や食い違いの扱い

公式の配布物を取得できない、内容が欠けている、SFZの構造が基準と合わない場合は、調整を`BLOCKED`とし、不足している証拠を担当のIssueに記録して、基準に依存する調整を止める。ほかのピアノの録音や以前のSuperSynthの音で穴を埋めない。

測定した目標が、Plugin ABIや既存の規範と食い違うときは、止まって要件か設計の段階へ戻る。

## 6. 検証との対応

| 危険または合格条件 | 証拠 |
|---|---|
| 識別とメタデータのずれ | 識別の退行試験。ソース、生成したメタデータ、埋め込んだdescriptorを比べる |
| 物理データ | 誤った値による構成の試験。生成したヘッダーを管理中のものと比べる |
| 録音との一致 | `grand-keybank-runtime`: 音量、離鍵、調律、部分音、タッチ、揺れを、導いた数値と比べる |
| 全音域のピアノ | MIDI 21〜108の1,408件の描画と、1,392件の隣接比較。個別の不合格を見える形で残す |
| Pluginの退行 | グランドピアノ、安全性、発音の再利用、クリック、ペダルの試験と、CTestの全項目 |
| Web Playerとの接続 | インターフェースと公開物の試験、Web Playerの試験と本番ビルド |
| 差分の範囲 | 自己レビュー、`git diff --check`。生の音声、バイナリ、書庫、生成物を含めない |

実行方法は[`web-player/README.md`](../../../../../web-player/README.md)と`wasm/CMakeLists.txt`を見る。これらの検査は、音の直接の比較やブラウザ操作の証拠の代わりにはならない。
