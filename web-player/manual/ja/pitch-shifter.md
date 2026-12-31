# PitchShifter

テンポを変えずに、音の高さを変えるエフェクトです。原音と混ぜて、オクターブやハモりを重ねられます。

![PitchShifterのカード](../figures/ja/device-pitch-shifter.webp)

## 使い所 {#use}

| 目的 | 始めの値 |
|---|---|
| ベースやギターに、1オクターブ下を重ねる | `pitch: -12st`、`window: 80ms`、`mix: 0.45` |
| 5度上のハモりを重ねる | `pitch: 7st`、`mix: 0.4` |
| わずかにずらして厚くする | `fine: 12cent`、`window: 40ms`、`mix: 0.5` |
| ドラムを低く重くする | `pitch: -5st`、`window: 30ms` |

1. `pitch`で、何半音動かすかを決めます。12で1オクターブです。
2. `mix`で原音との割合を決めます。1では動かした音だけになります。
3. 音の出だしが二重に聞こえるときは`window`を短く、低い音が濁るときは長くします。

```soraoto example=pitch-shifter
title: "PitchShifterの例"
tempo: 100

track Bass {
  sound: SoraotoSynth.finger_bass
  effects { PitchShifter { pitch: 12st  mix: 0.35 } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Bass { @8 a1 a1 c2 a1 e2 d2 c2 g1 | a1 a1 c2 a1 e2 g2 e2 d2 | } }
```

同じ間隔で動かすので、ハモりが曲のキーから外れることがあります。キーに合わせたハモりは、音符で書きます。音源の音をそのまま移調するときも、音符を移調するほうがきれいです。

## プリセット {#presets}

::presets PitchShifter *

## パラメータ {#controls}

::parameters PitchShifter *
