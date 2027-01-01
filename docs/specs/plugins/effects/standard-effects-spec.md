# 標準エフェクト仕様

- 製品: 再生エンジンに内蔵する24個のエフェクト
- 関連: [共通仕様の§65](../../soraotoDSL/spec/06-project-audio.md) / [再生エンジン仕様](../../engine/playback-engine-spec.md)
- 設計: [標準エフェクト設計](../../../design/plugins/effects/standard-effects-design.md)

## 1. 範囲と権限

Gain、EQ、Compressor、Limiter、Delayの動作と許容差は、共通のSoraoto DSL仕様の§65が定める。この文書は、それを再定義せず、内蔵品としての識別、追加のパラメータ、制限を定める。ほかのエフェクトは、この文書が動作を定める。

パラメータのID、型、範囲、既定値は各`descriptor.json`が、プリセットの値は隣の`presets.json`が定める。この文書には写さない。`descriptor.json`の`tags`には、使う目的を英語の短い語句で1つ以上書く。AI向けのエフェクトの一覧は、ここから作る。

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
| `Distortion` | `builtin:soraoto/distortion` | §8 | [descriptor](../../../../engine/crates/effects/distortion/descriptor.json) |
| `Chorus` | `builtin:soraoto/chorus` | §9 | [descriptor](../../../../engine/crates/effects/chorus/descriptor.json) |
| `NoiseGate` | `builtin:soraoto/noise-gate` | §10 | [descriptor](../../../../engine/crates/effects/noise-gate/descriptor.json) |
| `Flanger` | `builtin:soraoto/flanger` | §11 | [descriptor](../../../../engine/crates/effects/flanger/descriptor.json) |
| `Phaser` | `builtin:soraoto/phaser` | §12 | [descriptor](../../../../engine/crates/effects/phaser/descriptor.json) |
| `Tremolo` | `builtin:soraoto/tremolo` | §13 | [descriptor](../../../../engine/crates/effects/tremolo/descriptor.json) |
| `AutoFilter` | `builtin:soraoto/auto-filter` | §14 | [descriptor](../../../../engine/crates/effects/auto-filter/descriptor.json) |
| `Expander` | `builtin:soraoto/expander` | §15 | [descriptor](../../../../engine/crates/effects/expander/descriptor.json) |
| `DeEsser` | `builtin:soraoto/de-esser` | §16 | [descriptor](../../../../engine/crates/effects/de-esser/descriptor.json) |
| `Enveloper` | `builtin:soraoto/enveloper` | §17 | [descriptor](../../../../engine/crates/effects/enveloper/descriptor.json) |
| `MultibandCompressor` | `builtin:soraoto/multiband-compressor` | §18 | [descriptor](../../../../engine/crates/effects/multiband-compressor/descriptor.json) |
| `AmpSimulator` | `builtin:soraoto/amp-simulator` | §19 | [descriptor](../../../../engine/crates/effects/amp-simulator/descriptor.json) |
| `Bitcrusher` | `builtin:soraoto/bitcrusher` | §20 | [descriptor](../../../../engine/crates/effects/bitcrusher/descriptor.json) |
| `Exciter` | `builtin:soraoto/exciter` | §21 | [descriptor](../../../../engine/crates/effects/exciter/descriptor.json) |
| `PitchShifter` | `builtin:soraoto/pitch-shifter` | §22 | [descriptor](../../../../engine/crates/effects/pitch-shifter/descriptor.json) |

共通の約束:

- 入力も出力もステレオ(L/R)とする。
- `import plugin`で同名の外部Pluginを明示した曲では、外部を使う。
- `shared`の方式だけで動く。
- 入力と余韻が尽きたら、出力は正確な0になる。
- 音の処理は、ブロックの分け方で変わらない。
- 周期的に揺らすエフェクトの位相は、曲の位置から決める。周期が一定なら、途中から再生しても、先頭から再生したときと同じ位相になる。音が続いたまま曲の位置が飛ぶ所(ループの継ぎ目)では、位相も続ける。
- 揺らすエフェクトの`cycle`は、1周の長さを秒で持つ。曲では`cycle: 1/4`のように音符の長さでも書ける。0でなければ、`rate`の代わりに使う。位相は、曲の先頭からの拍の数を、1周の拍の数で割って決める。テンポが変わる曲でも拍とそろい、どこから再生しても同じ位相になる。
- `spread`は、右の揺れの位相を、左から`spread × 半周`だけ進める。0なら、モノラルの入力はモノラルのまま出る。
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

- サイドチェーンのバスIDは2。曲では`duck`(共通仕様§44)で書き、`effects`には書けない。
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

## 8. Distortion

```mermaid
flowchart LR
    IN["入力"] --> LC["ローカット"] --> DRIVE["ドライブ"] --> CURVE["歪みの曲線"] --> DC["直流の除去"] --> TONE["トーン"] --> OUTPUT["出力の音量"] --> MIX["原音との混合"] --> OUT["出力"]
    IN --> MIX
```

| パラメータ | 動作 |
|---|---|
| `mode` | 歪みの曲線を選ぶ |
| `drive` | 曲線へ送る音量 |
| `low_cut` | 曲線の前の12 dB/octのハイパス。0 Hzは「なし」 |
| `tone` | 曲線の後の12 dB/octのローパス。20 kHzは「なし」 |
| `output` | 歪ませた音の音量 |
| `mix` | 0で原音、1で歪ませた音 |

曲線は、ドライブを掛けた値`x`から次のとおり決める。

| `mode` | 出力 | 性質 |
|---|---|---|
| `overdrive` | `s(x + 0.5) − s(0.5)`。`s(x) = x / √(1 + x²)` | 柔らかく、上下が非対称。偶数次の倍音も出る |
| `saturation` | `s(x)` | 柔らかく、上下が対称 |
| `hard_clip` | `x`を−1から1に制限 | 角があり、上下が対称 |
| `fuzz` | `x`を−0.5から1に制限 | 角があり、上下が非対称 |

- 非対称な曲線が作る直流は、5 Hzのハイパスで除く。
- 遅延は、サンプルレートによらず31サンプル。原音も同じだけ遅らせて混ぜる。
- 折り返しノイズの許容差は§23にある。

## 9. Chorus

左右それぞれに、遅延時間の揺れる音を`voices`個重ねる。

| パラメータ | 動作 |
|---|---|
| `rate` | 揺れの速さ |
| `depth` | 遅延時間の揺れ幅の、`delay`に対する割合 |
| `delay` | 遅延時間の中心 |
| `voices` | 片側に重ねる数。1から4 |
| `width` | 左右の揺れの位相の差。0で同じ、1で、隣り合う2つの音の位相の差の半分 |
| `low_cut` | 重ねる音に掛ける12 dB/octのハイパス。0 Hzは「なし」 |
| `mix` | 0で原音、1で重ねた音 |

- 遅延時間は`delay × (1 + depth × sin(2π × 位相))`とし、1サンプルより短くはしない。重ねる音の位相は、1周を`voices`で等分してずらす。
- 重ねた音の和は`√voices`で割る。
- 左の入力は左だけ、右の入力は右だけに出る。`width`が0なら、モノラルの入力はモノラルのまま出る。

## 10. NoiseGate

| パラメータ | 動作 |
|---|---|
| `threshold` | 開く音量 |
| `hysteresis` | 開いた後、`threshold`からこれだけ下がるまで閉じない |
| `reduction` | 閉じている間の音量。−100 dBは無音 |
| `attack`、`release` | 開く速さと閉じる速さ。音量が1次の平滑化で63 %動く時間 |
| `hold` | 閉じる音量を下回ってから、閉じ始めるまでの時間 |
| `lookahead` | 先読み。50 msまで。この分だけ遅延し、エンジンが補正する |
| `sidechain_high_pass`、`sidechain_low_pass` | 検出だけに掛ける12 dB/octのフィルタ。0 Hzは「なし」 |

- 検出は、左右の大きいほうのピークとし、時定数2 msで下がる。
- 左右を同じ量だけ変える。
- 再生の開始とシークの直後は、閉じた状態から始める。
- ほかの音で開閉する入力は持たない。

## 11. Flanger

左右それぞれに、遅延時間の揺れる音を1つ重ねる。

| パラメータ | 動作 |
|---|---|
| `rate`、`cycle`、`spread` | 揺れの速さ、1周の長さ、左右の位相の差(共通の約束) |
| `depth` | 遅延時間の揺れ幅の、`delay`に対する割合 |
| `delay` | 遅延時間の中心 |
| `feedback` | 遅らせた音を、遅延の入力へ戻す割合。負の値は上下を反転して戻す |
| `mix` | 0で原音、1で遅らせた音 |

遅延時間は`delay × (1 + depth × sin(2π × 位相))`とし、2サンプルより短くはしない。

## 12. Phaser

1次のオールパスフィルタを`stages`個つなぎ、原音と混ぜる。

| パラメータ | 動作 |
|---|---|
| `rate`、`cycle`、`spread` | 揺れの速さ、1周の長さ、左右の位相の差(共通の約束) |
| `frequency` | 1段の位相が90度回る周波数の中心 |
| `depth` | 周波数の動く幅。1で上下に2オクターブ |
| `stages` | 段の数。2段で谷が1つできる |
| `feedback` | 最後の段の出力を、1サンプル後の入力へ戻す割合 |
| `mix` | 0で原音、1で位相を回した音。1のとき、`feedback`が0なら振幅は変わらない |

## 13. Tremolo

音量に`1 − depth × (1 − w) / 2`を掛ける。`w`は−1から1の波である。

| パラメータ | 動作 |
|---|---|
| `rate`、`cycle`、`spread` | 揺れの速さ、1周の長さ、左右の位相の差(共通の約束)。`spread`が1で、左右が交互に動く |
| `shape` | `sine`と`triangle`は、位相0で最も大きい。`square`は、前半が大きく後半が小さい。切り替わりに約4 msを掛け、クリックを防ぐ |
| `depth` | 音量の下がる幅。1で無音まで |

## 14. AutoFilter

12 dB/octの状態変数フィルタの周波数を、LFOと入力の音量で動かす。

| パラメータ | 動作 |
|---|---|
| `mode` | ローパス、バンドパス、ハイパス |
| `frequency` | 動いていないときの周波数 |
| `resonance` | Qは`0.707 × 2^(4.5 × resonance)`。バンドパスの山は常に0 dB |
| `rate`、`cycle`、`spread` | LFOの速さ、1周の長さ、左右の位相の差(共通の約束) |
| `lfo_amount` | LFOの動く幅。上下それぞれ、半音単位 |
| `envelope_amount` | 音量で動く幅。半音単位。負の値は下へ動く |
| `sensitivity` | 音量を測る前の増幅。増幅後の0 dBFSで、`envelope_amount`の全量だけ動く |
| `attack`、`release` | 音量を追う速さ。63 %動く時間 |
| `mix` | 0で原音、1でフィルタを通した音 |

- 音量は、左右の大きいほうの絶対値から測り、左右を同じ量だけ動かす。
- 周波数は、16 Hzからサンプルレートの45 %までに収める。

## 15. Expander

| パラメータ | 動作 |
|---|---|
| `threshold` | これより小さい音を下げる |
| `ratio` | `threshold`からの差を何倍にするか。1で変わらない |
| `knee` | `threshold`を中心に、この幅で曲線をなだらかにする |
| `reduction` | 下げる量の上限 |
| `attack`、`release` | 音量を上げる速さと下げる速さ。dBで63 %動く時間 |
| `sidechain_high_pass`、`sidechain_low_pass` | 検出だけに掛ける12 dB/octのフィルタ。0 Hzは「なし」 |

- 検出は、左右の大きいほうのピークとし、時定数2 msで下がる。左右を同じ量だけ変える。
- 再生の開始とシークの直後は、下げていない状態から始める。

## 16. DeEsser

`frequency`から上の音量が`threshold`を超えた分だけ、音を下げる。

| パラメータ | 動作 |
|---|---|
| `frequency` | 検出のハイパス(12 dB/oct)と、下げるシェルフの周波数 |
| `threshold` | 働き始める、高音のピーク |
| `reduction` | 下げる量の上限 |
| `release` | 戻る速さ。63 %戻る時間。下げる速さは0.5 msで一定 |
| `range` | `split`は高音だけを、`wide`は全体を下げる |
| `listen` | 検出に使う高音だけを出力する |

- `split`は、12 dB/octのハイシェルフで下げる。`frequency`での下げ幅は、dBで半分になる。下げる必要がない間、出力は入力と一致する。
- 検出は、左右の大きいほうのピークとし、時定数1 msで下がる。左右を同じ量だけ変える。

## 17. Enveloper

音量の大きさではなく、動き方から出だしと余韻を見つけ、別々に音量を変える。

| パラメータ | 動作 |
|---|---|
| `attack_gain` | 出だしの音量 |
| `sustain_gain` | 余韻の音量 |
| `attack_time` | 出だしとみなす長さの目安 |
| `sustain_time` | 余韻を追う包絡の時定数 |
| `output` | 仕上がりの音量 |

- 左右の大きいほうのピークを時定数30 msで追った音量を、`attack_time`で遅れて上がる包絡、`sustain_time`で遅れて下がる包絡と比べる。前者との差が出だし、後者との差が余韻である。
- 差が3 dBまでは変えず、15 dBで全量を掛ける。その間は直線でつなぐ。
- −100 dBより小さい音は、−100 dBとして扱う。左右を同じ量だけ変える。

## 18. MultibandCompressor

音を低音、中音、高音の3つに分け、それぞれを圧縮してから足し合わせる。

| パラメータ | 動作 |
|---|---|
| `low_crossover`、`high_crossover` | 低音と中音、中音と高音の境目。`high_crossover`が`low_crossover`より低いときは、`low_crossover`と同じとみなす |
| `low_threshold`、`mid_threshold`、`high_threshold` | これより大きい音を下げる |
| `low_ratio`、`mid_ratio`、`high_ratio` | `threshold`を超えた分を何分の1にするか。1で変わらない |
| `low_attack`などと`low_release`など | 下げる速さと戻る速さ。dBで63 %動く時間 |
| `low_gain`、`mid_gain`、`high_gain` | 圧縮した後の、帯域ごとの音量 |
| `knee` | どの帯域でも、`threshold`を中心に、この幅で曲線をなだらかにする |
| `output` | 仕上がりの音量 |
| `mix` | 0で圧縮と帯域の音量を効かせず、1で全量を効かせる |

- 境目は24 dB/octのLinkwitz-Riley。圧縮していないとき、3つの帯域の和の振幅は平坦になる。位相は境目の付近で回る。`mix`は分けた後の音量に掛けるので、位相の違いによる打ち消しは起きない。
- 検出は、帯域ごとに左右の大きいほうのピークとし、低音は時定数50 ms、中音は5 ms、高音は2 msで下がる。左右を同じ量だけ変える。

## 19. AmpSimulator

```mermaid
flowchart LR
    IN["入力"] --> PRE["入口のフィルタ"] --> S1["1段目の歪み"] --> LP["10 kHzのローパス"] --> S2["2段目の歪み"] --> DC["直流の除去"] --> TONE["ベース、ミドル、トレブル"] --> CAB["キャビネット"] --> OUTPUT["出力の音量"] --> OUT["出力"]
```

| パラメータ | 動作 |
|---|---|
| `model` | 入口のフィルタ、増幅の量、歪みの非対称さの組を選ぶ |
| `drive` | 1段目へ送る音量 |
| `bass`、`middle`、`treble` | 120 Hzのローシェルフ、600 Hzのベル、2500 Hzのハイシェルフ |
| `cabinet` | スピーカーの周波数特性を選ぶ。`off`は「なし」 |
| `output` | 仕上がりの音量 |

- 歪みの曲線は、2段とも§8の`s(x)`である。1段目は中心をずらし、偶数次の倍音を出す。
- キャビネットは、フィルタで作った特性で、録音したインパルス応答は使わない。
- 遅延は、サンプルレートによらず31サンプル。

## 20. Bitcrusher

| パラメータ | 動作 |
|---|---|
| `bits` | 振幅を`1 / 2^(bits − 1)`の刻みに丸める。整数でない値も使える |
| `sample_rate` | 1秒間に音を取り込む回数。取り込むまで前の値を保つ。48 kHz以上は「なし」 |
| `drive` | 丸める前の音量。−1から1を超えた分は切り落とす |
| `output` | 仕上がりの音量 |
| `mix` | 0で原音、1で粗くした音 |

- 0も刻みの1つなので、刻みの半分より小さい音は0になる。
- 取り込む前に高音を除かないので、`sample_rate`の半分より高い音は折り返す。

## 21. Exciter

`frequency`から上の音を歪ませ、できた倍音を原音に足す。

| パラメータ | 動作 |
|---|---|
| `mode` | `tube`は偶数次と奇数次、`tape`は奇数次の倍音を作る |
| `frequency` | 歪みの前後に掛ける12 dB/octのハイパス |
| `drive` | 歪みへ送る音量 |
| `harmonics` | 足す量。0で原音のまま |

- 曲線は、`tube`が§8の`overdrive`、`tape`が`saturation`と同じ。
- 遅延は、サンプルレートによらず31サンプル。原音も同じだけ遅らせて足す。

## 22. PitchShifter

| パラメータ | 動作 |
|---|---|
| `pitch`、`fine` | 動かす高さ。半音とセントの和 |
| `window` | つなぎ合わせる音の長さの上限 |
| `mix` | 0で原音、1で動かした音 |

- 長さとテンポは変えない。左右は同じ所でつなぐので、定位は変わらない。声の太さ(フォルマント)も、高さと一緒に動く。
- `pitch`と`fine`の和が0なら、出力は遅れた入力と一致する。
- 遅延は`window`のほぼ3/4で、値が変わらない限り一定とする。原音も同じだけ遅らせて混ぜる。動かした音の位置は、その前後に最大で`window`の半分ずれる。
- 高く動かすときは、サンプルレートの半分を超える成分を24 dB/octのローパスで弱めてから動かす。

## 23. 適合

- §65の処理器は、共通仕様の§65.12の許容差を満たす。
- §65にないエフェクトは、descriptorの範囲内の設定で有限の出力を返し、無音の後に休む。
- Distortion、AmpSimulator、Exciterの折り返しノイズは、48 kHz、振幅1の正弦波、`drive`が24 dBのとき、どの`mode`と`model`でも、20 kHz以下のどの折り返し成分も、基音に対して、約1 kHzの入力で−80 dB以下、約5 kHzの入力で−50 dB以下とする。Distortionは`tone`を「なし」に、AmpSimulatorは`cabinet`を`off`に、Exciterは`harmonics`を1にして測る。
- Bitcrusherは、折り返しも音色の一部なので、許容差を設けない。
- エンジンの中で、スレッド数によらず同じ出力になる。
