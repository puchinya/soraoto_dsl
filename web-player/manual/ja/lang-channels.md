# トラックとチャンネル

音の通り道は、5種類あります。どれも曲の一番外側に書き、`{ }`の中に設定を並べます。`group`の中には、`track`と`group`も書けます。

```syntax
track 名前 { … }
track 名前 = 元のトラック { … }
group 名前 { … }
bus 名前 { … }
instrument 名前 { … }
master { … }
```

## 例 {#example}

```soraoto example=lang-channels
title: "トラックとチャンネル"
tempo: 112
key: F.major

instrument Grand { sound: SoraotoSynth.concert_grand  gain: -4db  send { Hall: -14db } }
track Right { sound: Grand }
track Left { sound: Grand }

group Strings {
  gain: -6db
  apply: Humanize(timing: 8ms, velocity: 0.04, seed: 2)
  track High { sound: SoraotoSynth.violin  pan: -0.3 }
  track Low = High { sound: SoraotoSynth.cello  pan: 0.3 }
}
bus Hall { effects { Reverb.hall { mix: 1.0 } } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Right { @8 loop { a4 c5 f5 c5 g4 c5 e5 c5 | } }
  Left { @1 f2 | c3 | d3 | c3 | }
  Right.sustain { @8 1:7 0 | %*3 | }
  High { @1 c5 | e5 | f5 | e5 | }
  Low { @1 a2 | c3 | a2 | g2 | }
}
```

聞こえ方: 右手と左手が、1台のピアノを鳴らします。バイオリンは左、チェロは右から聞こえます。

## 種類 {#kinds}

| 種類 | 役割 | 音の行き先 |
|---|---|---|
| `track` | 演奏と音源を1つずつ持つ | 入っている`group`か、`master` |
| `group` | 中のトラックの音をまとめる | 外側の`group`か、`master` |
| `bus` | [センド](lang-routing.md#send)で送られた音を受ける | `master` |
| `instrument` | [いくつかのトラックで使う](lang-channels.md#shared)音源 | `master` |
| `master` | 曲全体。1つだけ | 出力 |

## 書ける項目 {#items}

| 項目 | 内容 | 書ける所 |
|---|---|---|
| `sound` | [音源](lang-devices.md)。ないトラックは、[オーディオ](lang-audio.md)だけを鳴らす | `track`、`instrument` |
| `gain` | 音量。書かないと`0db` | すべて |
| `mute` | `true`で鳴らさない | すべて |
| `pan` | パン。−1〜1 | すべて |
| `balance` | 左右の音量の割合。−1〜1 | すべて |
| `width` | ステレオ幅。0〜2。0で中央に集まり、1で元のまま | すべて |
| `effects { }` | [エフェクト](lang-devices.md#effects) | すべて |
| `duck { }` | [ほかの音に合わせて下げる](lang-routing.md#duck) | すべて |
| `modulate { }` | [LFOやエンベロープで動かす](lang-modulation.md) | すべて |
| `send { }` | [バスへ送る](lang-routing.md#send) | `master`のほか |
| `outputs { }` | [音源の出力の行き先](lang-routing.md#outputs) | `track`、`instrument` |
| `audio { }`、`takes { }` | 曲の先頭からの位置に置く[オーディオ](lang-audio.md#linear)。`sound`とは並べられない | `track` |
| `apply` | 全部の演奏に掛ける[Macro](lang-macro.md#places) | `track`、`group` |
| `performance` | [楽器の種類](lang-performance.md) | `track` |
| `humanize { }` | [揺らぎ](lang-channels.md#humanize) | `track` |
| `same_key` | [重なった同じ鍵](lang-channels.md#shared)の扱い | `instrument` |

1つのチャンネルに、同じ項目は1回だけ書けます。`{ }`の付く項目には、`:`を付けません。

## 元のトラックを写す {#copy}

`track Low = High { … }`は、Highの設定を写し、書いた項目だけを置き換えます。`effects { }`のような`{ }`の付く項目は、中身全体が置き換わります。演奏とオートメーションは写しません。写すのは、`track`だけです。

## 音源を分け合う {#shared}

`instrument`で音源を作り、`track`の`sound:`にその名前を書くと、いくつかのトラックで1つの音源を鳴らせます。ピアノの右手と左手を、別のトラックに分けるときに使います。

- 音量、位置、エフェクト、センドは、`instrument`に書きます。トラックに書くと、エラーになります。
- トラックには、`performance`、`apply`、`humanize`を書けます。
- ペダルは、どれか1つのトラックに書けば、音源全体に効きます。

| `same_key` | 同じピッチの音が重なったとき |
|---|---|
| `merge` | 1つの鍵として鳴らす。書かないとこれ |
| `independent` | それぞれを別の音として鳴らす |

## humanize {#humanize}

```syntax
humanize { timing: 5ms  velocity: 0.05  seed: 7 }
```

トラックの全部の音を、少しばらつかせます。ほかのMacroの後、最後に掛かります。

| 項目 | 値 | 書かないとき |
|---|---|---|
| `timing` | 前後にずらす幅。`5ms`か`1/64` | `0` |
| `velocity` | ベロシティを変える幅。0〜1 | `0` |
| `seed` | ばらつき方の番号。0以上の整数 | `0` |

## 関連するページ {#related}

- [音源とエフェクトの指定](lang-devices.md)
- [センドとダッキング](lang-routing.md)
- [オートメーション](lang-automation.md): 途中で値を変える
