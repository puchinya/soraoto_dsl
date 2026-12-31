# SoraotoSynth

シンセサイザーから生楽器まで、ピッチのある音を1つで受け持つ、標準の音源です。

![SoraotoSynthのカード](../figures/ja/device-soraotosynth.webp)

## 使い方 {#use}

1. 出したい音に一番近い[プリセット](soraotosynth-presets.md)を選びます。
2. 音を聴きながら、パラメータを2つか3つ変えます。

ソースでは、プリセットの名前と、変えるパラメータだけを書きます。

```soraoto example=soraotosynth
title: "SoraotoSynthの例"
tempo: 96
key: C.major

track Pad { sound: SoraotoSynth.warm_pad { filter_cutoff: 2400hz  amp_attack: 400ms }  gain: -12db }
track Bass { sound: SoraotoSynth.round_bass  gain: -8db }
track Lead { sound: SoraotoSynth.mono_lead { portamento: 40ms  lfo1_pitch: 8cent }  gain: -10db }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { C | Am | F | G | }
  Pad = chords |> PadVoicing(range: c3..c5)
  Bass { loop { @8 root2:3 root root:2 fifth:2 | } }
  Lead { @8 e5:3 d5 c5:2 g4:2 | a4:3 c5 e5:4 | f5:3 e5 d5:2 c5:2 | d5:6 _:2 | }
}
```

```soraoto
track Lead { sound: SoraotoSynth.mono_lead { portamento: 40ms  lfo1_pitch: 8cent }  gain: -10db }
```

`SoraotoSynth`の後の`.`に続けてプリセットを、`{ }`の中にパラメータを書きます。書かないパラメータは、プリセットの値のままです。

## したいことから選ぶ {#wishes}

| したいこと | 変えるパラメータ |
|---|---|
| 暗く、柔らかくする | `filter_cutoff`を下げる |
| 明るくする | `filter_cutoff`を上げる。wavetableなら`osc_a_position`を0.29に近づける |
| 短く、弾いた音にする | `amp_decay`と`amp_release`を短く、`amp_sustain`を低く |
| ふわっと始める | `amp_attack`を長く |
| 余韻を残す | `amp_release`を長く |
| 太く、広くする | `unison_voices`を3〜7、`unison_detune`を8〜25にし、`chorus_mix`を上げる |
| 低音に重みを足す | `sub_level`を上げる |
| 揺らぎを加える | `lfo2_position`を0.03、`voice_drift`を3くらいに |
| ビブラートを掛ける | `lfo1_pitch`を5〜15セント、`lfo1_rate`を5 Hzに |
| 独奏を合奏にする | `unison_voices`を5〜8、`unison_detune`を7〜14、`stereo_spread`を0.8に |
| 音の頭を鳴かせる | `filter_cutoff`を低く、`filter_env_amount`を0.4〜0.8、`filter_decay`を短く |
| 音の間をすべらせる | `voice_mode`を`legato`に、`portamento`を20〜80ミリ秒に |
| 歪ませる | `saturation`か`filter_drive`を上げる |

## 18のモデル {#models}

音の作り方を「モデル」と呼びます。プリセットが合うモデルを選ぶので、普通は意識しなくて構いません。パラメータの名前の頭が、どのモデルで効くかを表します。

| モデル | 向いている音 | パラメータの頭 |
|---|---|---|
| `wavetable` | ベース、リード、パッドなど電子的な音 | `osc_`、`sub_`、`noise_`、`fm_` |
| `pluck` | ハープ、チェンバロ、琴 | `pluck_` |
| `tine` | エレクトリックピアノ、鐘 | `tine_` |
| `bowed` | 弦楽器 | `bow_` |
| `flute` | 笛 | `flute_` |
| `reed` | サックス、クラリネット、オーボエ | `reed_` |
| `brass` | 金管楽器 | `brass_` |
| `vocal` | 母音で歌う声 | `vocal_` |
| `concert_grand` | グランドピアノ | `piano_` |
| `acoustic_guitar` | アコースティックギター | `guitar_` |
| `electric_guitar` | エレキギター | `electric_guitar_` |
| `electric_bass` | エレキベース | `electric_bass_` |
| `acoustic_bass` | フレット付きのアコースティックベース | `acoustic_bass_` |
| `upright_bass` | ウッドベース | `upright_bass_` |
| `ukulele` | ウクレレ | `ukulele_` |
| `mandolin` | マンドリン | `mandolin_` |
| `twelve_string` | 12弦ギター | `twelve_string_` |
| `banjo` | バンジョー | `banjo_` |

## パラメータの説明 {#controls}

表の既定値は、プリセットを選ばないときの値です。プリセットを選ぶと、その音に合う値に変わります。

- [共通のパラメータ](soraotosynth-controls.md): 音量の変化、フィルタ、揺れ、広がり、発音のしかた
- [モデルごとのパラメータ](soraotosynth-models.md): 波形と、楽器ごとの音色
- [ピアノとギターのパラメータ](soraotosynth-piano-guitar.md): グランドピアノとアコースティックギター
- [ギターとベースの仲間のパラメータ](soraotosynth-strings.md): エレキギター、ベース、ウクレレ、マンドリン、12弦ギター、バンジョー

> [!TIP]
> ミックスの音量は、`master_gain`ではなく、トラックの音量で決めます。音色が変わらず、後から直しやすくなります。
