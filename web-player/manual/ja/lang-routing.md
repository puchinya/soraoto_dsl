# センドとダッキング

`send`は音をバスへ送り、`duck`はほかの音に合わせて音量を下げます。

```syntax
send { バス名: 量  バス名: 量 pre }
duck { 元: 量 { attack: 時間  release: 時間 } }
```

## 例 {#example}

```soraoto example=lang-routing
title: "センドとダッキング"
tempo: 124
key: A.minor

track Drums { sound: DrumMachine.edm  gain: -4db }
track Pad {
  sound: SuperSynth.warm_pad
  gain: -6db
  duck { Drums.Kick: -10db { attack: 4ms  release: 180ms } }
}
track Pluck {
  sound: SuperSynth.bright_pluck
  gain: -10db
  send { Room: -12db  Echo: -16db pre }
}
bus Room { effects { Reverb.room { mix: 1.0 } } }
bus Echo { effects { StereoDelay { mix: 1.0 } }  send { Room: -18db } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Am | F | C | G | }
  Drums { loop { Kick: x...x...x...x... |  Hat: ..x...x...x...x. | } }
  Pad = chords |> PadVoicing(range: c4..c6)
  Pluck { @8 loop { a4 _ e5 _ c5 _ e5 _ | } }
}
```

聞こえ方: キックのたびにパッドが下がります。短い音には、部屋の響きと、左右に返る音が付きます。

## 音の通る順番 {#order}

1. 音源の音
2. `effects`
3. `duck`
4. `send`に`pre`を付けたものが、ここの音を送る
5. `gain`、`mute`
6. `pan`、`balance`、`width`
7. `send`が、ここの音を送る
8. `group`か`master`へ進む

## send {#send}

- 量は、`-12db`のような音量です。`0db`で、そのままの大きさを送ります。
- 送り先は`bus`だけです。1つのチャンネルから同じバスへは、1回だけ送れます。
- 送っても、元の音はそのまま進みます。そのため、響きに使うバスのエフェクトは`mix: 1.0`にします。
- `pre`を付けると、`gain`と`pan`を変える前の音を送ります。`gain`を下げても、送る量は変わりません。`mute`にすると、送る音も止まります。
- バスから、別のバスへも送れます。元に戻ってくるつなぎ方は、エラーになります。

## duck {#duck}

| 部分 | 書けるもの |
|---|---|
| 元 | `Drums`のようなトラック、`instrument`、`Drums.Kick`のようなレーン |
| 量 | 一番大きく下げる量。`-24db`〜`0db` |
| `attack` | 下がるまでの時間。省ける |
| `release` | 戻るまでの時間。省ける |

- 1行ごとに、[Sidechain](sidechain.md)のエフェクトが1つ、`effects`の後に入ります。省いた値は、そのエフェクトの最初の値です。
- レーンを元にすると、その打楽器だけを聞いて下げます。元のトラックの演奏にあるレーンだけを使えます。
- 自分自身は、元にできません。音源を分け合うトラックは、代わりに`instrument`の名前を書きます。

## 関連するページ {#related}

- [音を送る、ほかの音に合わせて下げる](sends.md): 画面での操作
- [オートメーション](lang-automation.md#targets): センドの量を途中で変える
