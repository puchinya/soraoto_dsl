# オーディオクリップ

パートの中の`audio`は、曲に入れたオーディオファイルを鳴らします。画面での使い方は、[オーディオファイルを使う](audio-clips.md)にあります。

```syntax
audio { 位置 "ファイル" { 項目: 値  項目: 値 } }
```

## 例 {#example}

```syntax
track Vocal { gain: -3db }

section Verse 4 {
  Vocal {
    audio {
      1.1 "audio/verse.wv" { gain: -2db  fade_in { duration: 5ms } }
      3.3+1/16 "audio/shout.wv"
    }
  }
}
```

この例を鳴らすには、曲に`verse.wv`と`shout.wv`が要ります。`Vocal`には`sound`がないので、オーディオだけを鳴らします。

## 位置とファイル {#place}

- 位置は、[`free`](lang-parts.md#free)と同じ`小節.拍`です。`+1/16`のように、ずらすこともできます。
- クリップは、セクションの中で始めます。終わりは、セクションの後へ延びても構いません。
- ファイルは、`"audio/名前"`と書きます。同じファイルを、何回でも使えます。
- 重なったクリップは、すべて足し合わせて鳴ります。
- `audio`は、`sound`のないトラック(オーディオトラック)にだけ書けます。`sound`のあるトラックではエラーになります。

## 項目 {#settings}

| 項目 | 意味 | 書かないとき |
|---|---|---|
| `gain` | 音量 | `0db` |
| `source_start` | ファイルの、使い始める所 | `0s` |
| `source_end` | ファイルの、使い終わる所 | ファイルの終わり |
| `reverse` | `true`で、逆から鳴らす | `false` |
| `mute` | `true`で、鳴らさない。位置と設定は残る | `false` |
| `length` | 鳴らす長さの上限。`4bars`、`1/2`など | 音の終わりまで |
| `loop { … }` | 一部をくり返す | くり返さない |
| `source_tempo` | ファイルの元のテンポ。書くと、曲のテンポに合わせて伸縮する | 合わせない |
| `stretch` | 長さを何倍にするか。0.5〜2 | `1` |
| `warp { … }` | 音を鳴らす拍を決める | 動かさない |
| `transpose` | 高さを半音で動かす。`-12st`〜`12st` | `0st` |
| `formant` | 声や楽器の太さを半音で動かす。`-12st`〜`12st` | `0st` |
| `fade_in { … }`、`fade_out { … }` | だんだん大きく、だんだん小さくする | しない |

働く順番は、使う範囲、`reverse`、`loop`、長さの変更、`transpose`、`formant`、`length`、`gain`、フェードです。

## 長さと高さ {#stretch}

```syntax
audio { 1.1 "audio/drums.wv" { source_tempo: 100 } }
audio { 1.1 "audio/voice.wv" { stretch: 1.1  transpose: -2st  formant: 0.5st } }
```

- `source_tempo`と`stretch`は、長さだけを変えます。`transpose`は、高さだけを変えます。
- `source_tempo`は、曲の途中でテンポが変わっても拍に合います。元の音のテンポは、一定であることが要ります。
- `source_tempo`と`stretch`は、どちらか片方だけを書けます。
- 曲のテンポに合わせた長さも、0.5〜2倍の中だけです。外れるとエラーになります。きれいに鳴る目安は、0.75〜1.5倍です。
- `0.3st`のように、半音より細かくも書けます。
- `transpose`だけなら、声の太さは変わりません。変えるには`formant`を使います。
- `loop`の時刻は、ファイルの中の時刻です。フェードと`length`は、変えた後の長さで数えます。

## warp {#warp}

ファイルの中の音を、決めた拍で鳴らします。画面での使い方は、[音のタイミングを直す](audio-clips.md#warp)にあります。

```syntax
audio { 1.1 "audio/drums.wv" { warp { 0.63s: 1/4  1.21s: 1/2  8s: 4/1 } } }
```

- 左は、ファイルの中の時刻です。右は、クリップの始まりから数えた長さです。この例では、0.63秒の音が2拍目で鳴ります。
- 時刻も長さも、鳴る順に並べます。`reverse: true`のときは、時刻が大きい順になります。
- クリップの始まりは動きません。書く必要もありません。
- 最後のマーカーの後は、元の速さか、`source_tempo`、`stretch`の速さで続きます。終わりの位置を決めたいときは、終わりの時刻も書きます。
- マーカーの間の長さは、0.5〜2倍の中だけです。外れるとエラーになります。
- `loop`では、毎回同じようにずれます。

## loop {#loop}

```syntax
loop { source_start: 1s  source_end: 3s  repeat: 4  crossfade: 5ms }
```

| 項目 | 意味 | 書かないとき |
|---|---|---|
| `repeat` | 鳴らす回数。最初の1回も数える。`infinite`は`length`まで続ける | 必ず書く |
| `source_start`、`source_end` | くり返す範囲。ファイルの中の時刻 | 使う範囲の全部 |
| `crossfade` | つなぎ目で、前の音と次の音を重ねる長さ。くり返す範囲の半分まで | `0ms` |

`repeat: infinite`には、`length`が要ります。範囲の前と後は、1回ずつ鳴ります。

## フェード {#fades}

| 項目 | 意味 | 書かないとき |
|---|---|---|
| `duration` | 長さ。クリップの鳴る長さまで | 必ず書く |
| `curve` | 変わり方。`linear`、`equal_power`、`ease_in`、`ease_out` | `linear` |

ファイルの途中で始まるか終わるクリップには、雑音を防ぐため、切った端に3 msのフェードが自動で付きます。すぐ隣に、同じ音をそのまま続けるクリップがあれば付きません。付けたくない端には、`0ms`と書きます。

```syntax
audio { 1.1 "audio/drums.wv" { source_start: 1s  fade_in { duration: 0ms } } }
```

## テイクとコンプ {#takes}

`takes`は、同じ所を何回か録ったテイクを並べ、どの区間でどのテイクを鳴らすかを決めます。画面での使い方は、[テイクから良い所を選ぶ](audio-clips.md#takes)にあります。

```syntax
takes {
  take A { 1.1 "audio/vocal-1.wv" }
  take B { 1.1 "audio/vocal-2.wv" { gain: -2db } }
  crossfade: 20ms
  comp { 1.1 A  3.1 B  4.3 _  5.1 A }
}
```

- `take 名前 { … }`の中には、`audio`と同じようにクリップを書きます。項目も、すべて使えます。
- `comp`は、`位置 テイク名`の並びです。そこから次の位置まで、そのテイクを鳴らします。`_`は無音です。
- 最初の位置より前は鳴りません。最後のテイクは、音の終わりまで続きます。
- テイクが変わる所は、`crossfade`の長さで重ねます。変わる位置が、重なりの真ん中です。書かないと`5ms`で、`0ms`なら重ねません。
- 区間が短くて入りきらないときは、`crossfade`が自動で短くなります。
- `takes`は、1つのパートに1つです。`audio`と並べて書けます。
- `take`、`comp`、`crossfade`は、`takes`の外では、ふつうの名前として使えます。

## 注意 {#notes}

- 曲のテンポは、`source_tempo`のないオーディオの速さを変えません。
- 曲の`key`と、アレンジやセクションのトランスポーズは、オーディオの高さを変えません。
- Macroは、オーディオを変えません。
- MIDIのファイルには入りません。

## 関連するページ {#related}

- [パートの構成](lang-parts.md): `{ }`に書けるもの
- [トラックとチャンネル](lang-channels.md): 音量やエフェクト
