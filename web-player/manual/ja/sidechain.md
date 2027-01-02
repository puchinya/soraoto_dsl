# Sidechain

ほかの音が鳴っている間、音量を下げるエフェクトです。キックに合わせてベースやパッドを下げるときに使います。

## 使い所 {#use}

普段は、エフェクトとして足さずに、**ルーティング**の**ダッキング**で使います。手順は[ほかの音に合わせて下げる](sends.md#ducking)にあります。ソースでは`duck`と書きます。

```soraoto example=sidechain
title: "ダッキングの例"
tempo: 124

track Drums { sound: SoraotoDrums.edm }
track Pad {
  sound: SoraotoSynth.supersaw_lead
  gain: -14db
  duck { Drums.Kick: -12db { attack: 5ms  release: 200ms } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Am | F | C | G | }
  Drums { @16 loop { Kick: x...x...x...x... | } }
  Pad = chords |> ChordVoicing(range: c4..c6)
}
```

```soraoto
duck { Drums.Kick: -12db { attack: 5ms  release: 200ms } }
```

`Drums.Kick`は、Drumsのトラックのキックだけを、きっかけにします。`Drums`と書くと、ドラム全体がきっかけになります。

## パラメータ {#controls}

`duck`の値が`amount`に、`attack`と`release`が同じ名前のパラメータになります。

::parameters Sidechain *
