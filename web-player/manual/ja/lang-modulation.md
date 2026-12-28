# モジュレーション

`modulate`は、音源とエフェクトのパラメータを、LFOという周期的な波で揺らします。

```syntax
modulate { sound.パラメータ: 量 { lfo: 波形  rate: 速さ  phase: 位置  seed: 番号 } }
modulate { effects.エフェクト.パラメータ: 量 { … } }
```

## 例 {#example}

```soraoto example=lang-modulation
title: "モジュレーション"
tempo: 110
key: C.minor

track Pad {
  sound: SuperSynth.analog_pad { filter_cutoff: 1.2khz }
  modulate { sound.filter_cutoff: 800hz { lfo: triangle  rate: 1/2 } }
}
track Lead {
  sound: SuperSynth.pulse_lead { filter_cutoff: 2khz }
  gain: -14db
  modulate { sound.filter_cutoff: 1.5khz { lfo: sample_hold  rate: 1/16  seed: 4 } }
}

section A 4 {
  chords { Cm | Ab | Eb | Bb | }
  Pad = chords |> PadVoicing(range: c3..c5)
  Lead { @4 loop { c5:2 g4 eb5 | } }
}
```

聞こえ方: パッドは、2拍ごとに明るくなったり、こもったりします。リードは、16分音符ごとに、明るさが不規則に変わります。

## 量 {#amount}

量は、元の値から上下に揺れる幅です。パラメータと同じ単位で書きます。元の値が1.2 kHzで量が`800hz`なら、400 Hzから2 kHzの間を動きます。パラメータの範囲は越えません。

元の値は、`sound`か`effects`に書いた値か、[オートメーション](lang-automation.md)の値です。1つのパラメータに、`modulate`をいくつも書くと、揺れを足します。

## LFOの項目 {#lfo}

| 項目 | 値 | 書かないとき |
|---|---|---|
| `lfo` | [波形](lang-modulation.md#shapes)の名前 | 省けない |
| `rate` | 1周の長さ。`1/8`なら8分音符ごと、`4hz`なら1秒に4周 | 省けない |
| `phase` | 波の始まりの位置。0〜1 | `0` |
| `seed` | 不規則な値の番号。整数。`sample_hold`では省けない | |

波は、曲の先頭から数えます。途中から再生しても、同じ場所では同じ値になります。

## 波形 {#shapes}

| 名前 | 動き |
|---|---|
| `sine` | なめらかに上下する |
| `triangle` | まっすぐ上がり、まっすぐ下がる |
| `saw` | まっすぐ上がり、一度に下がる |
| `square` | 下と上を切り替える |
| `sample_hold` | 1周ごとに、不規則な値になる |

## 使えるもの {#limits}

- `effects.`の後には、そのトラックに書いたエフェクトの名前を書きます。`modulate { effects.Delay.mix: 0.2 { lfo: sine  rate: 1/2 } }`のようになります。同じ名前のエフェクトが2つあると、エラーになります。
- 揺らせるのは、途中の値を持つパラメータだけです。`true`と`false`や、選択肢のパラメータは揺らせません。
- ボリュームやパンは、`modulate`では揺らせません。[オートメーション](lang-automation.md)でくり返すか、音源のLFOのパラメータを使います。
- 揺らす元は、LFOだけです。

## 関連するページ {#related}

- [SuperSynthのパラメータ](supersynth-controls.md): 音源の中のLFOとエンベロープ
- [音源とエフェクトの指定](lang-devices.md): パラメータの名前
