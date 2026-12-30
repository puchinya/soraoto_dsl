# SuperSynth 製品仕様

- 製品: SuperSynth
- Plugin ABI: 1.0
- 位置づけ: 規範となる製品仕様
- 設計: [SuperSynth 設計](../../../../design/plugins/dsp/super-synth/super-synth-design.md)

## 1. 範囲と権限

SuperSynth固有の動作を定める。Pluginの識別、ライフサイクル、ABIの一般的な動作は、共通のsoraotoDSLのPlugin仕様([`03-plugin-model.md`](../../../soraotoDSL/spec/03-plugin-model.md)、[`04-realtime-abi.md`](../../../soraotoDSL/spec/04-realtime-abi.md))が定める。

共通のPlugin仕様と食い違うときは、共通の仕様が優先する。該当する変更を止めて要件か設計の段階へ戻り、公開のABIに関わる食い違いを実装で解決しない。音源モデルの一覧とモデルごとの要件は[`super-synth-engine-models-spec.md`](super-synth-engine-models-spec.md)に分ける。

## 2. 識別

- Plugin IDは`net.puchinya.soraotodsl.super-synth`、表示名は`SuperSynth`とする。IDと表示名に版番号を含めない。
- `compatible_plugin_ids`は空とする。
- パラメータのID、パス、型、範囲、列挙値は`descriptor.json`が定める。
- factory presetのID、名前、順序は`presets.json`が定める。プリセットの選択とパラメータの値は、共通のDSLの`PluginConfigurationV1`で保存する。SuperSynth独自の保存形式は持たない。

## 3. 公開する契約の正となるデータ

| データ | 定めるもの |
|---|---|
| [`descriptor.json`](../../../../../wasm/plugins/dsp/super-synth/descriptor.json) | パラメータの宣言、`engine_model`の列挙値、Pluginのメタデータ |
| [`presets.json`](../../../../../wasm/plugins/dsp/super-synth/presets.json) | factory presetの値、識別、[音楽的な属性](../../../soraotoDSL/spec/05-plugin-services.md#309-programの一覧) |

配布の形は`.soraotoplug`とする。

### 3.1 専用画面

- 音源の種類の選択、プリセット、音量をいつも出す。
- その下には、選んだ種類で効くパラメータだけを出す。ほかの種類に固有のものと、効かないものは出さない。
- 種類を替えても、隠れたパラメータの値は変わらない。
- 表示の文言は日本語と英語をそろえる。楽器の絵は置かない。

この仕様に、すべてのパラメータの宣言やプリセットの値を写さない。実行時のdescriptorは、この2つと一致する。

## 4. 音源モデル

`engine_model`で10種類から1つを選ぶ。既定は`wavetable`とする。一覧と役割は[音源モデル仕様](super-synth-engine-models-spec.md)、物理モデルの数式は[物理モデル音源 数理仕様書](physical-model-spec.md)、[グランドピアノ仕様](grand-piano-spec.md)、[アコースティックギター仕様](acoustic-guitar-spec.md)が定める。

名前は音源の種類を表し、実際の楽器と同じ波形を約束しない。値を追加、削除、転用するには、要件と設計のレビューを要する。

## 5. グランドピアノの動作

`concert_grand`の力学、レート、発音、パラメータの効く時期、物理データは[グランドピアノ仕様](grand-piano-spec.md)が定める。鍵ごとに弦を持つモーダルピアノで、88鍵すべてが1つの駒と響板を共有し、MIDIの発音はハンマーだけを持つ。

次も保つ。ダンパー、サステインとソステヌート、鍵盤に沿った左右の広がり、うなり続けない引き締まった低音、対応範囲での有限で安全な出力。固定の5度や鐘のような響きへの退行を起こさない。

再読み込みでは、保存されたDSLの`PluginConfigurationV1`から同じ設定に戻る。鳴っていた音は引き継がない。Pluginが持つ永続的な状態はない。

ピアノの調整で、関係のない音源モデルやfactory presetの音を変えない。

`soundboard_mix=0`は、響板の成分を外す診断用の設定である。全体の音量や音色の釣り合いを取る手段ではない。

## 6. 実際のピアノに合わせる要件

### 6.1 基準

実際のピアノの基準には、**Salamander Grand Piano V3だけ**を使う。Alexander HolmによるYamaha C5の録音で、FreePatsがCreative Commons Attribution 3.0 Unported(CC BY 3.0)で公開している。最高品質の配布物は`SalamanderGrandPiano-SFZ+FLAC-V3+20200602.tar.gz`(SFZ+FLAC、48 kHz、24ビット)で、弦の約12 cm上に置いた2本のAKG C414によるABステレオ録音である。出典は“Salamander Grand Piano V3, Alexander Holm, FreePats”と表記し、[配布元](https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html)と[CC BY 3.0の条文](https://creativecommons.org/licenses/by/3.0/)へのリンクを付ける。推奨を受けているように書かない。変更した参照用の成果物を配布するときは、変更したことを示す。CC BY 3.0は、表示と告知の条件を守れば、分析と調整への利用を認めている。

ほかのピアノの録音を、調整の正解として使わない。生の音声は、Gitと配布するPluginに含めない。公開するのは、導いた数値と出典だけとする。

### 6.2 評価する範囲

| 対象 | 件数 |
|---|---:|
| 録音された30音高(MIDI 21から108まで3半音ごと)× 16ベロシティ層 | 480 |
| MIDI 21〜108の全88鍵 × 16層 | 1,408 |
| 隣り合う半音の87組 × 16層 | 1,392 |

録音された音高では、対応する録音から求めた数値と比べる。ほかの58鍵では、同じ層の隣り合う録音音高の間を補間した数値と比べる。鍵と層を1件ずつ判定し、平均や集計値で個別の不合格を隠さない。

### 6.3 合格条件

- ベロシティは、音量だけでなく、ハンマーの接触と明るさも変える。
- 録音された各音高で、参照が弱い打鍵から強い打鍵へはっきり明るくなるなら、SuperSynthがはっきり暗くなってはならない。MIDI 21、24、27を含むすべての録音音高を個別に確かめる。全体で75%という明るさの基準で、個別の逆転を隠せない。
- 強弱の幅は、録音音高ごとに、参照との差の絶対値を8 dB以内とする。証拠に基づくより厳しい設計値があれば、それに従う。
- 1,408件の各単音は、打鍵、保持、離鍵、余韻を通して出力が有限で、音高が許容差内にあり、離鍵後に有限時間で終わり、残り続ける発音がない。
- 通常の使用では、全件のピークが0 dBFS未満で、最終段の緊急保護が働かない。試験の閾値を保護の上限値に合わせない。
- 調整によって、新しい重大な不合格を作らない。

ベロシティ層の境界、測る量、比べ方、調整の順序は[設計の§4](../../../../design/plugins/dsp/super-synth/super-synth-design.md#4-調整の入力と測定)に書く。

## 7. 適合

- Pluginは[ABIの適合要件](../../../soraotoDSL/spec/09-conformance.md)を満たす。
- すべてのプリセットが、発音できる範囲を除く音楽的な属性を持ち、同時発音数がパラメータの値と合う。
- 識別、列挙値、プリセットと設定の選択が、`descriptor.json`と`presets.json`に一致する。
- 全プリセットが鳴り、離鍵後に消えて休止する。音程、ペダル、発音の再利用、resetが正しく働く。
- エンジンの中で、メモリの種類とWorker数によらず同じ出力になる。
- 専用画面が種類ごとに出すパラメータが§3.1に合う。
- アコースティックギターは、[その仕様](acoustic-guitar-spec.md)を満たす。
- グランドピアノは、§6と[グランドピアノ仕様](grand-piano-spec.md)を満たす。

適合は、再現できる試験で示す。ビルドの成功やWeb Playerの起動は、音の動作の証拠ではない。試験の結果と手動の試聴は分けて報告する。SIMDやCPUの速度の目標は参考の診断値で、これらの要件の代わりにも妨げにもならない。測定の証拠と設計のレビューなしに、グランドピアノの閾値を緩めない。

## 8. 変更の管理

Pluginの識別、ABI、パラメータ、列挙値、プリセットの識別、音源モデルの役割を変えるときは、実装の前に、要件と設計のレビューを行い、この仕様と付随する仕様を更新する。
