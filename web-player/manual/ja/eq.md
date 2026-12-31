# EQ

ピッチごとの音量を整えるエフェクトです。8つのバンドを、それぞれ別の働きにできます。

![EQのカード](../figures/ja/device-eq.webp)

## 使い所 {#use}

- こもりを取る: 200〜400 Hzを2〜4 dB下げます。
- 声やリードを前に出す: 2000〜4000 Hzを少し上げます。
- 要らない低音を切る: ベースとキック以外に、80〜120 Hzの`high_pass`を掛けます。

```soraoto example=eq
title: "EQの例"
tempo: 96

track Keys {
  sound: SoraotoSynth.ep_keys
  effects {
    EQ {
      band1_enabled: true  band1_type: high_pass  band1_frequency: 100hz
      band2_enabled: true  band2_type: peak  band2_frequency: 300hz  band2_gain: -3db  band2_q: 1.2
      band3_enabled: true  band3_type: high_shelf  band3_frequency: 6khz  band3_gain: 2db
    }
  }
}
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Cmaj7 | Am7 | Dm7 | G7 | }
  Keys = chords |> PianoVoicing(range: c3..c5)
}
```

> [!TIP]
> 物足りないときは、上げる前に、じゃまなバンドを下げてみます。音量が上がらないので、良くなったかを比べやすくなります。

再生中は、曲線の後ろに、このトラックの音の[周波数の分布](loudness.md#analyzer)が出ます。山の位置を見ながら、バンドの周波数を合わせられます。エフェクトをすべて通り、ボリュームも掛かった後の音です。

## パラメータ {#controls}

8つのバンドは、`band1_`から`band8_`まで、どれも同じパラメータを持ちます。ソースで書くときは、`band1_enabled: true`も要ります。

::parameters EQ band1_*

低音カット、3つのバンド、圧縮をまとめて使うなら、[ChannelStrip](channel-strip.md)が手軽です。
