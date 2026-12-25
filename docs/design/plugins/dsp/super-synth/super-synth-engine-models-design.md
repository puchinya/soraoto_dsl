# SuperSynth 音源モデルの設計

- 仕様: [`super-synth-engine-models-spec.md`](../../../../specs/plugins/dsp/super-synth/super-synth-engine-models-spec.md)

## 1. 範囲

`EngineModel`の各値が、ネイティブの処理でどう呼び分けられるかを記録する。列挙値の順序とパラメータの構成は`interface.soraoto`、レンダラーと発音の状態は`src/plugin.c`が担当する。製品としての役割は仕様が定める。

## 2. 呼び分け

| 値 | モデル | レンダラーと状態の担当 |
|---:|---|---|
| 0 | `wavetable` | 計算式による共通の波形表(`wt_lookup`)。2系統のオシレーターと、共通のユニゾン、サブ、ノイズ、フィルタの段 |
| 1 | `pluck` | `waveguide_step`と、発音ごとの胴と共鳴弦の共鳴器。`prepare_waveguide`が遅延線を初期化または調律し直す |
| 2 | `piano` | `render_voice_step`の打弦モード群。発音ごとに弦のモードと響板の共鳴器を持つ |
| 3 | `tine` | `render_voice_step`のタインの部分音の共鳴器と、続くピックアップの歪み、ベルと胴の共鳴器 |
| 4 | `bowed` | `bowed_string_voice`: 圧力と摩擦の駆動、位置で重み付けした弦の部分音、胴と共鳴弦のモード |
| 5 | `flute` | `flute_voice`: 息の噴流、管の部分音、胴の共鳴 |
| 6 | `reed` | `reed_voice`: 圧力で動く開口と気流、管の部分音、胴の共鳴 |
| 7 | `brass` | `brass_voice`: 圧力で動く唇とマウスピース、管の部分音、胴の共鳴 |
| 8 | `vocal` | `vocal_voice`: 声門の音源、母音で動くフォルマント、鼻腔と胸の共鳴 |
| 9 | `concert_grand` | `grand_keybank.h`: 鍵が弦を持つモーダルピアノ。詳細は[グランドピアノ設計](grand-piano-design.md) |

列挙値、ネイティブの呼び分け、メタデータの生成を一致させる。値の順序を変えない。モデル名から新しいPlugin IDを作らない。

## 3. 発音と描画の共通部分

全モデルが、共通の発音のライフサイクル、音符ごとの表情の平滑化、エンベロープ、モジュレーション、パンと出力の段を使い、処理中にメモリを確保しない。専用の物理モデルでは、`physical_mix`が最大より小さいとき、`render_voice_step`が汎用の音源も描画し、その値で混ぜる。

`pluck`は、発音の開始時と、レガートで新しい音高が必要になったときに遅延線を準備する。`bowed`、`flute`、`reed`、`brass`は連続的に鳴るモデルで、音高が連続的に変わる間も共鳴の状態を保つ。

`concert_grand`は、発音ごとにハンマーだけを持ち、88鍵の弦と響板を実体で1組共有する。ほかのモデルは、発音ごとに共鳴器を持つ。

## 4. 音源の選択とメタデータ

音源モデルは、`engine_model`パラメータとfactory presetが指定する。Web Playerの楽器の選択は別の層で、通常のピアノを`concert_grand`、明示した`soft_piano`を`piano`に対応させ、ほかの楽器は一覧のプリセットを選ぶ。この層にDSPを写さない。

`instrument-presets.test.js`は、`soft_piano`、`clean_guitar`(`pluck`)、`strings_wide`(`bowed`)、`flute_air`(`flute`)、`vocal_ah`(`vocal`)などの代表的な対応を確かめる。プリセットは`presets.json`に書き、生成したdescriptorは`build/`に置く。

## 5. 検証との対応

| 対象 | 証拠 |
|---|---|
| 列挙値とインターフェースの識別 | `plugin-interface.test.js` |
| 波形表と描画の品質 | `synth-quality.test.js`、`supersynth-core-quality.test.js`、`supersynth-quality.test.js` |
| 発音のライフサイクルと再生の安全 | `supersynth-lifecycle.test.js`、`playback-safety-regression.test.js` |
| 楽器と音源モデルの対応 | `instrument-presets.test.js` |
| ピアノ | `grand-keybank-runtime.test.js`、`concert-grand-regression.test.js`、`piano-realism-regression.test.js`など |
| 信号の品質 | `oversampling-quality.test.js` |

10種類のモデルすべてに、個別の動作の試験があるわけではない。モデルの動作を変えるときは、合格条件と、それに合う試験を加える。

## 6. パラメータの効く時期

`concert_grand`では、ユニゾン、非調和性、ハンマーの硬さと雑音は打鍵時に読み、共有の響板の大きさは次の処理ブロックで効く([グランドピアノ仕様](../../../../specs/plugins/dsp/super-synth/grand-piano-spec.md#観察できる動作))。パラメータの届き方、要求した値の読み出し、保存の形は、ほかのモデルと同じである。
