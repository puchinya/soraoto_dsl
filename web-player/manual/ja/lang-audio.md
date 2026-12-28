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
- 重なったクリップとノートは、すべて足し合わせて鳴ります。
- ノートの小節、`loop`、`voice`などと同じパートに書けます。

## 項目 {#settings}

| 項目 | 意味 | 書かないとき |
|---|---|---|
| `gain` | 音量 | `0db` |
| `source_start` | ファイルの、使い始める所 | `0s` |
| `source_end` | ファイルの、使い終わる所 | ファイルの終わり |
| `reverse` | `true`で、逆から鳴らす | `false` |
| `length` | 鳴らす長さの上限。`4bars`、`1/2`など | 音の終わりまで |
| `loop { … }` | 一部をくり返す | くり返さない |
| `fade_in { … }`、`fade_out { … }` | だんだん大きく、だんだん小さくする | しない |

働く順番は、使う範囲、`reverse`、`loop`、`length`、`gain`、フェードです。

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

## 注意 {#notes}

- テンポ、`key`、`transpose`は、オーディオの速さと高さを変えません。
- `stretch`、`transpose`、`formant`は、まだ使えません。書くとエラーになります。
- Macroは、オーディオを変えません。
- MIDIのファイルには入りません。

## 関連するページ {#related}

- [パートの構成](lang-parts.md): 同じ`{ }`に書けるもの
- [トラックとチャンネル](lang-channels.md): 音量やエフェクト
