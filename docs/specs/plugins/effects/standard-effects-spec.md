# 標準エフェクト仕様

- 製品: 再生エンジンに内蔵する9個のエフェクト
- 関連: [共通仕様の§65](../../soraotoDSL/spec/06-project-audio.md) / [再生エンジン仕様](../../engine/playback-engine-spec.md)
- 設計: [標準エフェクト設計](../../../design/plugins/effects/standard-effects-design.md)

## 1. 範囲と権限

Gain、EQ、Compressor、Limiter、Delayの動作と許容差は、共通のsoraotoDSL仕様の§65が定める。この文書は、それを再定義せず、内蔵品としての識別、追加のパラメータ、制限を定める。ChannelStrip、Sidechain、Reverb、StereoDelayは、この文書が動作を定める。

パラメータのID、型、範囲、既定値は各`descriptor.json`が、プリセットの値は隣の`presets.json`が定める。この文書には写さない。

## 2. 一覧

| DSLの名前 | 識別子 | 動作の規範 | 宣言 |
|---|---|---|---|
| `Gain` | `builtin:soraoto/gain` | 共通仕様 §65.1 | [descriptor](../../../../engine/crates/effects/gain/descriptor.json) |
| `EQ` | `builtin:soraoto/eq` | 共通仕様 §65.3、§3.2 | [descriptor](../../../../engine/crates/effects/eq/descriptor.json) |
| `Compressor` | `builtin:soraoto/compressor` | 共通仕様 §65.4、§3.3 | [descriptor](../../../../engine/crates/effects/compressor/descriptor.json) |
| `Limiter` | `builtin:soraoto/master-limiter` | 共通仕様 §65.5、§3.4 | [descriptor](../../../../engine/crates/effects/master-limiter/descriptor.json) |
| `Delay` | `builtin:soraoto/delay` | 共通仕様 §65.7、§3.5 | [descriptor](../../../../engine/crates/effects/delay/descriptor.json) |
| `ChannelStrip` | `builtin:soraoto/channel-strip` | §4 | [descriptor](../../../../engine/crates/effects/channel-strip/descriptor.json) |
| `Sidechain` | `builtin:soraoto/sidechain` | §5 | [descriptor](../../../../engine/crates/effects/sidechain/descriptor.json) |
| `Reverb` | `builtin:soraoto/reverb` | §6 | [descriptor](../../../../engine/crates/effects/reverb/descriptor.json) |
| `StereoDelay` | `builtin:soraoto/stereo-delay` | §7 | [descriptor](../../../../engine/crates/effects/stereo-delay/descriptor.json) |

共通の約束:

- 入力も出力もステレオ(L/R)とする。
- `import plugin`で同名の外部Pluginを明示した曲では、外部を使う。
- `shared`の方式だけで動く。
- 入力と余韻が尽きたら、出力は正確な0になる。
- 音の処理は、ブロックの分け方で変わらない。
- 1曲の中で、同じエフェクトをいくつでも使える。

## 3. 共通仕様§65の処理器

### 3.1 Gain

値はdBで指定する。追加の動作はない。

### 3.2 EQ

- 1個で8帯域まで。それより多い指定はコンパイルエラーになる。EQを順につないで増やす。
- 帯域ごとに、有無、種類(`high_pass`、`low_pass`、`peak`、`low_shelf`、`high_shelf`、`notch`)、周波数、Q、ゲイン、傾き(6、12、18、24 dB/oct)を持つ。
- 帯域の有無、種類、傾きを再生中に変えても、クリックを出さない。

### 3.3 Compressor

- 検出はピークかRMSを選ぶ。
- 先読みは50 msまで。先読みの分だけ遅延し、エンジンが補正する。
- `max_reduction`の−200 dBは「制限なし」、サイドチェーンのフィルタの0 Hzは「フィルタなし」を表す。
- サイドチェーンのバスIDは2。つながなければ、自分の入力で検出する。

### 3.4 Limiter

- `true_peak`で、トゥルーピークの検出を切り替える。
- 遅延は、先読みと、トゥルーピークの検出に要る8サンプルの和とする。
- 共通仕様にない`input_gain`(前段の音量)と`soft_clip`を持つ。どちらも既定では音を変えない。

### 3.5 Delay

- 時間は4秒まで。拍で書いた時間は、テンポの変化に追従する。
- 左右は独立に遅れ、混ざらない。

## 4. ChannelStrip

```mermaid
flowchart LR
    IN["入力"] --> HPF["ハイパス"] --> LOW["低域"] --> MID["中域"] --> HIGH["高域"] --> LPF["ローパス"] --> COMP["コンプレッサー"] --> WIDTH["幅"] --> BAL["バランス"] --> MIX["原音との混合"] --> OUT["出力"]
    IN --> MIX
```

| パラメータ | 動作 |
|---|---|
| `hpf_freq`、`lpf_freq` | 6 dB/octのハイパスとローパスの周波数。どちらも常に効く |
| `low_*`、`mid_*`、`high_*` | 3つのベル形のEQ。周波数、ゲイン、Q。ゲイン0 dBでは音を変えない |
| `comp_threshold`、`comp_ratio` | 左右の大きいほうのピークがしきい値を超えると、比率に従って両方を同じ量だけ下げる |
| `comp_attack`、`comp_release` | 検出の追従の速さ |
| `makeup_gain` | コンプレッサーの後の音量。しきい値以下の音にも掛かる |
| `width` | 0でモノラル、1で元のまま、2で左右の差が2倍 |
| `balance` | 片側を下げる。もう片側は変えない |
| `mix` | 0で原音、1で処理した音 |

プリセットは`bass`、`drums`、`guitar`、`keys`、`lead`、`mix_bus`、`pad`とする。

## 5. Sidechain

サイドチェーンの音が鳴っている間、本線の音量を下げる。

- サイドチェーンのバスIDは2。DSLの`source`でチャンネルを指定する。`source`がなければコンパイルエラーになる。
- サイドチェーンの左右の平均の大きさを追い、0.025を超えている間、本線を`amount`まで下げる。しきい値は固定とする。
- `attack`は下がる速さ、`release`は戻る速さを決める。
- サイドチェーンがつながっていない、または無音なら、音を変えない。
- 本線の左右を同じ量だけ変える。

## 6. Reverb

| パラメータ | 動作 |
|---|---|
| `mix` | 0で原音、1で残響だけ。センドのバスでは1を使う |
| `decay` | 残響の長さの目安(秒) |
| `damping` | 大きいほど、残響の高域が早く消える |
| `predelay` | 残響が始まるまでの時間 |
| `width` | 残響の左右の広がり。0でモノラル |
| `early_late` | 0で初期反射だけ、1で後部残響だけ |
| `room_size` | 大きいほど、反射の間隔が広がる |

- `decay`を変えても、センドで使ったときの残響の音量がほぼ変わらない。
- 余韻の長さは`decay × 1.6 + 0.25`秒と報告する。
- プリセットは`ambience`、`chamber`、`hall`、`plate`、`room`とする。

## 7. StereoDelay

| パラメータ | 動作 |
|---|---|
| `time` | 左右の遅延時間。4秒まで |
| `left`、`right` | 片側だけの遅延時間。0なら`time`を使う |
| `feedback` | 繰り返しの量。0.98まで |
| `mix` | 0で原音、1で遅れた音。DSLで省略すると0.25 |
| `feedback_high_pass`、`feedback_low_pass` | 繰り返しに掛ける6 dB/octのフィルタ。0 Hzのハイパスと20 kHzのローパスは「なし」 |
| `ping_pong` | 繰り返しのたびに左右を入れ替える |

- DSLでは、`mode: stereo`か`mode: ping_pong`で書く。省略すると`stereo`になる。フィルタは`feedback_filter`のブロックで書く。
- `feedback`が最大でも、出力は際限なく大きくならない。
- 余韻の長さは、繰り返しが100 dB下がるまでとする。
- 時間を拍で書くと、テンポの変化に追従する。

## 8. 適合

- §65の処理器は、共通仕様の§65.12の許容差を満たす。
- ChannelStrip、Sidechain、Reverb、StereoDelayは、descriptorの範囲内の設定で有限の出力を返し、無音の後に休む。
- エンジンの中で、スレッド数によらず同じ出力になる。
