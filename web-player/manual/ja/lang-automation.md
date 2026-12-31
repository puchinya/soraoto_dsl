# オートメーション

セクションの中で、音量やパラメータの値を、時間に沿って変えます。

```syntax
名前.項目: 値
名前.項目 { 値 | 値 -> 値 カーブ | … }
```

## 例 {#example}

```soraoto example=lang-automation
title: "オートメーション"
tempo: 120
key: G.minor

track Lead {
  sound: SoraotoSynth.supersaw_lead
  gain: -12db
  effects { Delay { time: 1/8  mix: 0.1 } }
  send { Room: -20db }
}
bus Room { effects { Reverb.hall { mix: 1.0 } } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Lead { @8 loop { g4 bb4 d5 g5 d5 bb4 g4 d4 | } }
  Lead.dynamics { p -> f }
  Lead.sound.filter_cutoff { 600hz -> 4khz ease_in | ~ | 4khz -> 1khz | ~ | }
  Lead.pan { @4 -0.5 0.5 -0.5 0.5 | %*3 | }
  Lead.effects.Delay.mix { 0.1:3 0.1 -> 0.4 }
}
section B 2 {
  Lead { @8 loop { g4 bb4 d5 g5 d5 bb4 g4 d4 | } }
  Lead.gain: -16db
  Lead.send.Room: -8db
}
```

聞こえ方: Aでは、音が左右に動きながら、だんだん強く明るくなります。Bでは、音が小さくなり、響きが増えます。

## 動かせるもの {#targets}

| 書き方 | 変わるもの |
|---|---|
| `Lead.gain`、`.mute`、`.pan`、`.balance`、`.width` | チャンネルの設定 |
| `Lead.send.Room` | バスへ送る量 |
| `Lead.sound.パラメータ` | 音源のパラメータ |
| `Lead.effects.Delay.パラメータ` | エフェクトのパラメータ |
| `Lead.dynamics` | [ノートのベロシティ](lang-automation.md#dynamics) |
| `Piano.sustain`など | [ペダル](lang-performance.md#pedals)と楽器の奏法 |
| `tempo` | [テンポ](lang-section.md#time) |

- 最初の名前には、`track`、`group`、`bus`、`instrument`を書けます。`master`は書けません。
- `effects`の中に同じ名前のエフェクトが2つあると、どちらかを決められないので、エラーになります。
- 演奏中に変えられないパラメータもあります。音源とエフェクトのページの表に、書いてあります。

## 値の動き {#curves}

`Lead.gain: -16db`は、セクションの間ずっとその値にします。`{ }`には、次のものを並べます。

| 書き方 | 意味 |
|---|---|
| `-6db` | その値のまま |
| `-12db -> -6db` | まっすぐ変わる |
| `-12db -> -6db ease_in` | [カーブ](lang-automation.md#easing)を決める |
| `$level` | `let`の値 |
| `~` | 直前の値のまま。最初に書くと、チャンネルに書いた値 |
| `:2`、`@8`、`%`、`( … | )*2` | ノートと同じ |

長さは、書き方で変わります。

| 書き方 | 長さ |
|---|---|
| `|`を1つも書かない | セクション全体を使う。`:3`などの数で、割合を決める |
| `|`で区切り、`@`も`:`も書かない | 小節を等しく分ける |
| `|`で区切り、`@`か`:`を書く | ノートと同じに数える。`@`を省くと`@4` |

- `let swell = curve { … }`で作った動きは、`Lead.gain: $swell`と書いて使います。
- 足りない所は、最後の値のままです。
- セクションが終わると、チャンネルに書いた値に戻ります。
- `true`、`false`、選択肢、整数のパラメータには、`->`を使えません。`Lead.mute { true | false | }`のように、切り替えます。

## カーブ {#easing}

| 名前 | カーブ |
|---|---|
| `linear` | 同じ速さで変わる。書かないとこれ |
| `ease_in` | ゆっくり始まり、だんだん速くなる |
| `ease_out` | 速く始まり、だんだんゆっくりになる |
| `ease_in_out` | 始まりと終わりがゆっくり |
| `step` | 最後まで元の値で、終わりで一度に変わる |

## ノートのベロシティ {#dynamics}

`Lead.dynamics`には、`p`や`f`などの記号か、0〜1の数を書きます。どの音も、鳴り始めるときの値を使い、鳴っている途中では変わりません。`track`だけに書けます。ノートに付けた`!`があれば、そちらを使います。

## 関連するページ {#related}

- [値を時間に沿って動かす](automation.md): 画面での操作
- [モジュレーション](lang-modulation.md): 同じ動きをくり返す
