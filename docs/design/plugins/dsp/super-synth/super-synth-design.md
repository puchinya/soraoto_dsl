<!-- agent-doc-type: design -->
<!-- agent-doc-schema: 2 -->

# SuperSynth 設計

- 製品仕様: [`super-synth-spec.md`](../../../../specs/plugins/dsp/super-synth/super-synth-spec.md)
- グランドピアノの設計: [`grand-piano-design.md`](grand-piano-design.md)
- 全音源モデルの設計: [`super-synth-engine-models-design.md`](super-synth-engine-models-design.md)
- アコースティックギターの設計: [`acoustic-guitar-design.md`](acoustic-guitar-design.md)
- 物理モデルの設計: [`physical-model-design.md`](physical-model-design.md)

## 1. 範囲と決定

SuperSynthのデータの担当、実行時の境界、録音に基づくグランドピアノの調整を扱う。DSPは`wasm/plugins/dsp/super-synth/src/`と、`engine/crates/`の`soraoto-physical`、`soraoto-grand-piano`、`soraoto-acoustic-guitar`にあり、Web Playerは音源を選ぶだけでDSPを持たない。ピアノは`concert_grand`を使う。

保存する設定は、プロジェクトのDSLが共通の`PluginConfigurationV1`で持つ。再読み込みでは、DSLの設定を読み、Pluginを作るか再利用し、factory presetと公開パラメータを適用し、一時的なキャッシュとDSPの状態を作り直す。発音、弦、響板の状態は一時的なもので、Pluginが持つ永続的な状態はない。

crateの分け方と計算の方法は、[再生エンジンの設計](../../../engine/playback-engine-design.md)の§5.4にある。版は、crateの`version`だけで管理する。

## 2. データの担当と生成

| データ | 担当 |
|---|---|
| パラメータの構成と音源モデルの列挙値、Pluginの識別と機能 | `descriptor.json` |
| factory preset | `presets.json` |
| グランドピアノの物理データ | `engine/crates/soraoto-grand-piano/grand-piano.json` |
| メタデータと値の表の生成 | `soraoto-plugin-build`(ビルドスクリプトから呼ぶ) |
| 専用画面 | `archive/ui/main.soraotoui`。つまみの画像`knob.webp`は`art/knob.py`で描く |
| 発音、フィルタ、変調、出力 | `src/lib.rs`、`voice.rs`、`patch.rs`、`tables.rs`、`output.rs` |
| 実行時のdescriptor | 埋め込んだ`soraoto.plugin.v1` |

専用画面は、`when engine_model == …`だけで種類を分ける。Playerに、SuperSynthだけの処理を置かない。つまみの画像は値までの弧を切り抜いてあり、そこに部品の`color`が見えるので、1枚で全種類の色に使える。

`engine/build.ts`は、`plugin.wasm`を入れた`build/engine/super-synth.soraotoplug`を作る。画面と案内は、`plugin.wasm`の中のアーカイブにある。

生成物は`build/`とcargoの出力に置き、バイナリをコミットしない。

音色の既定値はソースに置かず、`descriptor.json`と`presets.json`に置く。

波形表は、16個のスペクトルを、部分音が512本から1本までの10段で持つ。いちばん低い音でも20 kHz付近まで倍音が出る。1周期の長さは、最も高い部分音の8倍(1024サンプル以上)とする。逆フーリエ変換で8個の基本波形を作り、混ぜて16個にする。音量は全段で同じ倍率にし、音の高さで段が替わっても変わらないようにする。

音量とフィルタのエンベロープは、減衰と離鍵を、行き先の少し先を目標とする指数で下げる。設定した時間でちょうど着く。`concert_grand`は直線の減衰で録音に合わせてあるので、直線のままとする。

プリセットの音量は`master_gain`でそろえる。1秒の音を4つ(BassはE1からG2、ほかはG3からC5)、ベロシティ0.7で鳴らし、最も大きい400 msのラウドネスの平均を-27 LUFSとする。`concert_grand`の音量がこの基準である。曲の側で音色ごとの音量差を埋めなくてよいようにするためで、`master_gain`の上限は4とする。

## 3. 実行時の境界

`engine_model`の値で処理を呼び分ける。順序は`descriptor.json`に従う。モデルごとの担当は[音源モデルの設計](super-synth-engine-models-design.md)に書く。

処理中にメモリを確保しない。reset、発音の初期化と音程変更、離鍵、ペダル、発音の再利用の動作を保つ。Web PlayerのJavaScriptに、別のピアノの実装を作らない。

## 4. 調整の入力と測定

基準はSalamander Grand Piano V3だけとする。識別、ライセンス、件数、合格条件は[製品仕様の§6](../../../../specs/plugins/dsp/super-synth/super-synth-spec.md#6-実際のピアノに合わせる要件)に定める。

分析ツール(`engine/crates/soraoto-grand-piano/salamander/`)は`--reference-dir <package-root>`を受け取る。そのフォルダには`SalamanderGrandPiano-V3+20200602.sfz`と相対パスの`samples/`が必要である。既存のNodeの仕組みだけを使い、通信せずに動く。命名からファイルを推測せず、SFZの内容を解析する。

出力するのは、導いた数値と出典だけとする。出典、ライセンス、分析の版、元の形式、録音音高、ベロシティの範囲、時間窓、確認済みの配布物のSHA-256を含める。非公開のDriveのID、URL、認証情報、端末のパス、音声は含めない。

ABステレオの録音は基準のマイクの像を表し、物理モデルは演奏用の像を出す。左右の幅と定位は広めの目標と退行の信号として使い、サンプル単位の一致や部屋の再現は求めない。

### 4.1 参照の作り方

SFZは、録音音高`21, 24, 27, 30, 33, 36, 39, 42, 45, 48, 51, 54, 57, 60, 63, 66, 69, 72, 75, 78, 81, 84, 87, 90, 93, 96, 99, 102, 105, 108`と、16段のベロシティ層を定める。範囲は次のとおり正確に守り、等分で置き換えない。

| 層 | MIDIベロシティ | 層 | MIDIベロシティ |
|---:|:---:|---:|:---:|
| 1 | 1–26 | 9 | 65–72 |
| 2 | 27–34 | 10 | 73–80 |
| 3 | 35–36 | 11 | 81–88 |
| 4 | 37–43 | 12 | 89–96 |
| 5 | 44–46 | 13 | 97–104 |
| 6 | 47–50 | 14 | 105–112 |
| 7 | 51–56 | 15 | 113–120 |
| 8 | 57–64 | 16 | 121–127 |

録音された音高と層ごとに、直接の参照を1件作る。全音域の検証では、層ごとに`round((lovel + hivel) / 2)`で求めた代表ベロシティ`14, 31, 36, 40, 45, 49, 54, 61, 69, 77, 85, 93, 101, 109, 117, 124`を使う。録音のない58鍵は、同じ層の隣り合う録音音高の間で数値を補間し、鍵盤の両端では片側の値を使う。波形を補間したり音高を変えたりしたものを、元の録音として扱わない。

### 4.2 測る量

測るのは、倍音の比h2/h1〜h5/h1、スペクトル重心、2 kHz以上のエネルギー、アタックと初期の明るさ、非調和成分の広がり、出力のRMS/エネルギーとピークの推移、過渡とハンマーの応答、アタックと減衰、AB録音によるステレオの幅と定位、離鍵とダンパーの応答とする。直流を除き、発音の開始を揃え、同等の時間窓で比べる。正規化は、形だけを見るスペクトルの窓に限る。ベロシティ層による音量の推移を正規化で消さない。

### 4.3 調整の順序

調整は次の順に行う。ハンマーとフェルト、ベロシティによる硬さ、ハンマーの雑音とアタック、弦の倍音、分散と非調和性、減衰、ユニゾン、駒、響板、低音域のモード抑制、離鍵とダンパー、サステインとソステヌート、左右への放射、プリセットの既定値、最後に出力音量。 物理的に意味のある広めの許容差を使い、鍵と層、連続性を1件ずつ評価する。

生の音声は非公開の参照置き場に置く。非公開のDriveのIDやURL、認証情報、アカウント、端末の絶対パスをコミットしない。

## 5. 不足や食い違いの扱い

公式の配布物を取得できない、内容が欠けている、SFZの構造が基準と合わない場合は、調整を`BLOCKED`とし、不足している証拠を担当のIssueに記録して、基準に依存する調整を止める。ほかのピアノの録音や以前のSuperSynthの音で穴を埋めない。

測定した目標が、Plugin ABIや既存の規範と食い違うときは、止まって要件か設計の段階へ戻る。

## 6. 検証との対応

| 危険または合格条件 | 証拠 |
|---|---|
| 識別とメタデータ | `tools/soraoto-abi/soraoto_abi_check.py` |
| 録音との一致 | `recordings.test.ts`: 音量、離鍵、部分音、タッチ、揺れ、打音を、導いた数値と比べる |
| 音の退行 | `sounds.test.ts`: 全プリセットの音を記録と比べ、音量がそろっていることを確かめる |
| 発音の動作 | 各crateの単体試験: 音程、ペダル、発音の再利用、クリック、休止 |
| エンジンの中での動作 | `engine/host/test.ts`: メモリの種類とWorker数によらない一致 |
| Web Playerとの接続 | `web-player/tests/instruments.test.js`と本番ビルド |

実行方法は[`engine/README.md`](../../../../../engine/README.md)を見る。これらの検査は、音の直接の比較やブラウザ操作の証拠の代わりにはならない。
