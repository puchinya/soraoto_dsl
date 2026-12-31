# AutoFilter

自動で動くフィルタです。弾く強さに合わせて開けばワウに、ゆっくり動かせばフィルタスイープになります。

![AutoFilterのカード](../figures/ja/device-auto-filter.webp)

## 使い所 {#use}

| 目的 | 始めの値 |
|---|---|
| ギターのワウ | `mode: bandpass`、`frequency: 400hz`、`lfo_amount: 0st`、`envelope_amount: 30st` |
| パッドをゆっくり開閉する | `rate: 0.08hz`、`frequency: 1200hz`、`lfo_amount: 30st` |
| シンセベースを刻む | `cycle: 1/8`、`frequency: 500hz`、`resonance: 0.5`、`lfo_amount: 26st` |

1. `lfo_amount`で自動の揺れ、`envelope_amount`で音量に合わせた動きの幅を決めます。使わないほうは0にします。
2. 弱い音でもワウが開かないときは、`sensitivity`を上げます。
3. 鋭く聞かせるときは`resonance`を上げます。

```soraoto example=auto-filter
title: "AutoFilterの例"
tempo: 104

track Guitar {
  sound: SoraotoSynth.clean_guitar
  effects { AutoFilter { mode: bandpass  frequency: 400hz  resonance: 0.5  lfo_amount: 0st  envelope_amount: 30st } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Guitar { @8 a3 c4 e4 a4 g4 e4 c4 d4 | a3 c4 e4 a4 c5 a4 g4 e4 | } }
```

決まった動きを曲の一部だけに付けたいときは、`frequency`の[オートメーション](automation.md)を使います。

## プリセット {#presets}

::presets AutoFilter *

## パラメータ {#controls}

::parameters AutoFilter *
