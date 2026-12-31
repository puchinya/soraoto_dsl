# SoraotoSynthの共通のパラメータ

多くのモデルで使う、音量の変化、フィルタ、揺れ、広がりのパラメータです。

`concert_grand`と、[弦を1本ずつ計算する楽器](soraotosynth-strings.md)、`acoustic_guitar`では、このうち`master_gain`、`saturation`、`output_width`とコーラスだけが効きます。ピアノのペダルは`concert_grand`でも効きます。`electric_guitar`と`electric_bass`では、`filter_mode`、`filter_cutoff`、`filter_resonance`も効きます。

## 音量とモデル {#output}

::parameters SoraotoSynth engine_model master_gain voice_gain pan output_width saturation

## 音量の変化 {#envelope}

音が始まってから消えるまでの、音量の動きです。アタックで大きくなり、ディケイで下がり、サステインを保ち、鍵を離すとリリースで消えます。

::parameters SoraotoSynth amp_* retrigger

## フィルタ {#filter}

高い音や低い音を削って、明るさを決めます。フィルタにも、音量とは別のエンベロープがあります。

::parameters SoraotoSynth filter_* keytrack velocity_to_filter pressure_to_filter stereo_filter

## モジュレーション {#lfo}

LFOは、値を一定の速さで揺らします。1はビブラートやワウに、2は波形の動きに使います。

::parameters SoraotoSynth lfo1_* lfo2_*

## 重ねる音 {#unison}

::parameters SoraotoSynth unison_* stereo_spread

## 音ごとの違い {#variation}

毎回同じにならないように、音ごとに少しずつ変えます。

::parameters SoraotoSynth voice_drift voice_lfo_spread voice_age_motion voice_timbre_spread voice_pan_spread

## コーラス {#chorus}

::parameters SoraotoSynth chorus_*

## 弾き方とペダル {#playing}

::parameters SoraotoSynth voice_mode note_priority legato_retrigger portamento sustain_pedal sostenuto_pedal

## 経路 {#routes}

「何で」「何を」「どれだけ」動かすかを、4組まで決められます。`mod2_`、`mod3_`、`mod4_`のパラメータも、`mod1_`と同じ働きです。行き先の既定値だけが違い、順に`filter_cutoff`、`amplitude`、`pan`です。

::parameters SoraotoSynth mod1_*

次の曲は、音を伸ばしている間に、だんだん明るくなります。

```soraoto example=soraotosynth-route
title: "だんだん明るく"
tempo: 80

track Swell {
  sound: SoraotoSynth.dark_pad { mod1_source: note_age  mod1_destination: filter_cutoff  mod1_amount: 0.3 }
}
master { effects { Limiter { ceiling: -1db } } }

section A 4 { Swell { @1 [c3 g c4 e] | ~ | [f3 a c4 f] | ~ | } }
```

## 処理の重さ {#load}

音が途切れるときは、重ねる音を減らすか、このパラメータを下げます。

::parameters SoraotoSynth oversample polyphony_limit dynamic_voice_limit adaptive_quality cpu_budget
