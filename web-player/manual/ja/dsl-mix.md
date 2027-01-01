# トラック、ミックス、オートメーションの書き方

音源、エフェクト、音量、値の動きの書き方です。

## 例 {#example}

```soraoto example=dsl-mix
title: "ミックスの書き方"
tempo: 122

track Drums { sound: SoraotoDrums.edm  gain: -4db }
group Synths {
  gain: -2db
  track Bass {
    sound: SoraotoSynth.synth_bass
    gain: -8db
    duck { Drums.Kick: -6db { attack: 3ms  release: 190ms } }
  }
  track Lead {
    sound: SoraotoSynth.mono_lead { portamento: 25ms }
    gain: -10db  pan: -0.1
    effects { ChannelStrip.lead  Delay { time: 1/8d  mix: 0.2 } }
    send { Room: -13db }
    modulate { sound.filter_cutoff: 400hz { lfo: sine  rate: 1/2 } }
  }
}
bus Room { effects { Reverb.room { mix: 1.0 } } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Am | F | C | G | }
  Drums { loop { Kick: x...x...x...x... |  Hat: ..x...x...x...x. | } }
  Bass { loop { @8 root2 root root root root root root root | } }
  Lead { @4 e5 c5 a4:2 | f4 a4 c5:2 | g4 c5 e5:2 | d5:4 | }
  Lead.sound.filter_cutoff { 900hz -> 5khz ease_in | ~ | 5khz -> 1.5khz | ~ | }
  Lead.send.Room: -8db
}
```

聞こえ方: キックのたびにベースが下がります。リードは、だんだん明るくなった後に、少しこもります。

## トラックに書くもの {#track}

| 項目 | 意味 |
|---|---|
| `sound: SoraotoSynth.ep_keys` | 音源とプリセット |
| `gain: -8db` | 音量 |
| `pan: -0.1` | パン。-1が左、1が右 |
| `width: 1.2` | ステレオ幅 |
| `mute: true` | 鳴らさない |
| `effects { … }` | エフェクト。書いた順に通る |
| `send { Room: -13db }` | バスへ送る量。後ろに`pre`と書くと、音量を変える前の音を送る |
| `duck { … }` | ほかの音に合わせて下げる |
| `modulate { … }` | 値を、周期的に、またはノートに合わせて動かす |
| `apply: Swing(amount: 0.5)` | 全部の演奏に掛けるMacro |
| `humanize { timing: 5ms  velocity: 0.05  seed: 7 }` | 全部の演奏を少しばらつかせる |
| `performance: guitar` | 楽器の種類 |

`track Double = Lead { pan: 0.3 }`は、Leadの設定を写し、書いた項目だけを変えます。

## バス、グループ、マスター {#channels}

- `bus`: いくつかのトラックから送った音を受けます。響きに使うエフェクトは、`mix: 1.0`にします。
- `group`: 中のトラックをまとめて、音量やエフェクトを掛けます。
- `master`: 曲全体です。最後に`Limiter`を置きます。
- `instrument`: 1つの音源を、いくつかのトラックで使います。右手と左手を分けて書くときに使います。

## 単位 {#units}

| 書き方 | 意味 |
|---|---|
| `-6db` | 音量 |
| `800hz`、`2khz` | 周波数 |
| `25ms`、`0.4s` | 時間 |
| `1/8`、`1/8d`、`1/8t` | 音符の長さ、付点、三連符 |
| `12st`、`7cent` | 半音の数、半音の100分の1の数 |

## オートメーション {#automation}

セクションの中に、`トラック.項目`と、値の動きを書きます。

```soraoto
Lead.sound.filter_cutoff { 900hz -> 5khz ease_in | ~ | 5khz -> 1.5khz | ~ | }
```

| 書き方 | 意味 |
|---|---|
| `Lead.gain: -2db` | そのセクションの間、ずっとその値 |
| `-12db -> -6db` | まっすぐに変わる |
| `-12db -> -6db ease_in` | カーブを決める。ほかに`ease_out`、`ease_in_out`、`step` |
| `~` | 直前の値のまま |
| `Lead.effects.Delay.mix` | エフェクトのパラメータ |
| `Lead.send.Room` | 送る量 |
| `Lead.dynamics { p -> f }` | ノートのベロシティ |
| `Piano.sustain { 1 }` | ペダル |

セクションが終わると、トラックに書いた値に戻ります。縦の線を1つも書かないと、セクション全体を使って変わります。

## 決まりのすべて {#reference}

- [トラックとチャンネル](lang-channels.md)
- [音源とエフェクトの指定](lang-devices.md)
- [センドとダッキング](lang-routing.md)
- [オートメーション](lang-automation.md)
- [モジュレーション](lang-modulation.md)
