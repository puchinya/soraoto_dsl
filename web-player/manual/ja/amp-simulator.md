# AmpSimulator

ギターやベースのアンプと、スピーカーの箱(キャビネット)を再現するエフェクトです。生の弦の音に、実際に鳴らしたような厚みが付きます。

![AmpSimulatorのカード](../figures/ja/device-amp-simulator.webp)

## 使い所 {#use}

| 目的 | 始めの値 |
|---|---|
| 澄んだカッティングやアルペジオ | `model: clean`、`drive: 6db`、`cabinet: combo` |
| ロックのコードとリフ | `model: crunch`、`drive: 18db`、`cabinet: stack` |
| 伸びのあるソロ | `model: lead`、`drive: 24db`、`middle: 3db` |
| ベースに輪郭を付ける | `model: bass`、`drive: 16db`、`cabinet: bass` |

1. `model`でアンプを選びます。
2. `drive`で歪みの量を決めます。
3. `bass`、`middle`、`treble`で音色を整えます。歪ませたリフがぼやけるときは、`bass`を下げます。

```soraoto example=amp-simulator
title: "AmpSimulatorの例"
tempo: 112

track Guitar {
  sound: SoraotoSynth.clean_guitar
  effects { AmpSimulator { model: crunch  drive: 20db  cabinet: stack } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Guitar { @8 [e2 b2] [e2 b2] _ [g2 d3] _ [a2 e3] [a2 e3] _ | [e2 b2] [e2 b2] _ [g2 d3] _ [a2 e3] [g2 d3] _ | } }
```

音源は、歪みのないギターやベースを選びます。初めから歪んだ音に掛けると、濁りやすくなります。リバーブとディレイは、アンプの後に置きます。

## プリセット {#presets}

::presets AmpSimulator *

## パラメータ {#controls}

::parameters AmpSimulator *
