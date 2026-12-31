# モジュレーション

`modulate`は、音源とエフェクトのパラメータを、動かします。動かし方は、くり返す波の[LFO](lang-modulation.md#lfo)と、ノートに合わせて動く[エンベロープ](lang-modulation.md#envelope)から選びます。

```syntax
modulate { sound.パラメータ: 量 { lfo: 波形  rate: 速さ  phase: 位置  seed: 番号 } }
modulate { sound.パラメータ: 量 { envelope { attack: 時間  decay: 時間  sustain: 割合  release: 時間  trigger: 始め方 } } }
modulate { effects.エフェクト.パラメータ: 量 { … } }
```

## 例 {#example}

```soraoto example=lang-modulation
title: "モジュレーション"
tempo: 110
key: C.minor

track Pad {
  sound: SoraotoSynth.analog_pad { filter_cutoff: 1.2khz }
  modulate { sound.filter_cutoff: 800hz { lfo: triangle  rate: 1/2 } }
}
track Bass {
  sound: SoraotoSynth.mono_lead { filter_cutoff: 200hz }
  gain: -10db
  modulate { sound.filter_cutoff: 2khz { envelope { attack: 5ms  decay: 180ms  sustain: 0.1  release: 100ms } } }
}
track Lead {
  sound: SoraotoSynth.pulse_lead { filter_cutoff: 2khz }
  gain: -14db
  modulate { sound.filter_cutoff: 1.5khz { lfo: sample_hold  rate: 1/16  seed: 4 } }
}

section A 4 {
  chords { Cm | Ab | Eb | Bb | }
  Pad = chords |> PadVoicing(range: c3..c5)
  Bass { @8 [c2 ab1 eb2 bb1] | }
  Lead { @4 loop { c5:2 g4 eb5 | } }
}
```

聞こえ方: パッドは、2拍ごとに明るくなったり、こもったりします。リードは、16分音符ごとに、明るさが不規則に変わります。ベースは、弾くたびに明るく始まり、すぐにこもります。

## 量 {#amount}

量は、元の値から動く幅です。パラメータと同じ単位で書きます。LFOは上下に、エンベロープは片方へ動きます。LFOでは、元の値が1.2 kHzで量が`800hz`なら、400 Hzから2 kHzの間を動きます。エンベロープでは、1.2 kHzと2 kHzの間です。`-800hz`のようにマイナスの量を書くと、下へ動きます。パラメータの範囲は越えません。

元の値は、`sound`か`effects`に書いた値か、[オートメーション](lang-automation.md)の値です。1つのパラメータに、`modulate`をいくつも書くと、動きを足します。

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

## エンベロープの項目 {#envelope}

エンベロープは、ノートに合わせて、量の0倍から1倍の間を動きます。

| 項目 | 値 | 書かないとき |
|---|---|---|
| `attack` | ノートが始まってから、1倍になるまでの時間。`10ms`、`0.5s`など | 省けない |
| `decay` | 1倍から`sustain`へ下がる時間 | 省けない |
| `sustain` | ノートを伸ばしている間の割合。0〜1 | 省けない |
| `release` | すべてのノートが終わってから、元の値に戻るまでの時間 | 省けない |
| `trigger` | `attack`を始めるノート。`multi`は、すべてのノート。`single`は、ほかのノートが鳴っていないときに始まるノートだけ | `multi` |

- トラック全体で1つです。前のノートが鳴っている間や`release`の途中で次のノートが始まると、そのときの値からもう一度`attack`を始めます。
- `trigger: single`にすると、レガートで弾いたときに`attack`をやり直しません。重なったノートと、`c4 d4`のようにすき間なく続くノートでは、そのまま進みます。休符などで間が空くと、次のノートで`attack`を始めます。つなげて弾いた旋律の、最初のノートだけでフィルターを開くときに使います。
- 和音では1回だけ始まり、最後のノートが終わったときに`release`へ移ります。
- [共有音源](lang-channels.md#shared)に書くと、それを使うすべてのトラックのノートで動きます。
- ノートのないトラック、`group`、`bus`、`master`に書くと、エラーになります。このため、画面では、エンベロープのあるトラックから最後のノートを消せません。先にエンベロープを消します。
- 鍵盤などでその場で弾いた音では動きません。曲に書いたノートで動きます。

## 画面で設定する {#screen}

1. トラックを選び、**トラックの設定**の**モジュレーション**を開きます。
2. **動かすパラメータ**から、パラメータを選びます。LFOで動き始めます。
3. エンベロープにするには、**モジュレーションソース**で**エンベロープ**を選びます。ノートのないトラックでは選べないので、先にノートを入れます。
4. **デプス**に動く幅を、**アタック**、**ディケイ**、**サステイン**、**リリース**に動き方を入れます。
5. レガートで`attack`をやり直さないようにするには、**トリガモード**で**Single**を選びます。はじめは、ノートごとにやり直す**Multi**です。

## 使えるもの {#limits}

- `effects.`の後には、そのトラックに書いたエフェクトの名前を書きます。`modulate { effects.Delay.mix: 0.2 { lfo: sine  rate: 1/2 } }`のようになります。同じ名前のエフェクトが2つあると、エラーになります。
- 動かせるのは、途中の値を持つパラメータだけです。`true`と`false`や、選択肢のパラメータは動かせません。
- ボリュームやパンは、`modulate`では動かせません。[オートメーション](lang-automation.md)でくり返すか、音源のLFOのパラメータを使います。

## 関連するページ {#related}

- [SoraotoSynthのパラメータ](soraotosynth-controls.md): 音源の中のLFOとエンベロープ
- [音源とエフェクトの指定](lang-devices.md): パラメータの名前
