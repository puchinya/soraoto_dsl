# コードの書き方

コード進行を1か所に書き、ベースや伴奏をそれに合わせて動かします。

## 例 {#example}

```soraoto example=dsl-chords
title: "コードの書き方"
tempo: 92
key: C.major

track Bass { sound: SoraotoSynth.upright_bass  gain: -6db }
track Keys { sound: SoraotoSynth.ep_keys  gain: -10db }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Cmaj7 | Am7:3 Am7/G | Dm7 G7 | C6 | }
  Bass { loop { @8 root2:3 root fifth:2 root:2 | } }
  Keys { voicing: close(e3)  loop { @4 _ chord _ chord | } }
}
```

聞こえ方: ベースがルートと5度を弾き、エレクトリックピアノが2拍目と4拍目に和音を入れます。

`chords`そのものは鳴りません。1つ変えると、合わせている全部のトラックが変わります。

## 進行を書く {#progression}

```soraoto
chords { Cmaj7 | Am7:3 Am7/G | Dm7 G7 | C6 | }
```

- 並べたコードは、小節を等しく分けます。
- `:3`は3拍分です。1つでも付けた小節では、付けないコードは1拍です。
- `~`は前のコードを延ばし、`%`は前の小節をくり返します。
- `N.C.`は、コードのない所です。

## コードの記号 {#symbols}

| 種類 | 書き方 |
|---|---|
| 三和音 | `C`、`Cm`、`Cdim`、`Caug`、`Csus2`、`Csus4` |
| 四和音 | `C7`、`Cmaj7`、`Cm7`、`CmM7`、`C6`、`Cm7b5`、`C7sus4` |
| 音を足す | `Cadd9`、`C6/9`、`C7#9` |
| ベースを変える | `C/E`、`G/B` |
| 度数 | `I`、`vi`、`V/vi`。曲に`key`が要る |
| 数字 | `1`、`6m`。曲に`key`が要る |

シャープとフラットは、`F#m7`、`Bbmaj7`のように書きます。

## コードに合わせて弾く {#follow}

ノートの代わりに、次の言葉を書きます。鳴り始めるときのコードから、ピッチが決まります。

| 言葉 | 音 |
|---|---|
| `root` | ルート |
| `third`、`fifth` | 3度、5度 |
| `seventh`、`ninth` | 7度、9度。コードになければエラーになる |
| `bass` | 一番低い音。`G/B`ならB |
| `chord` | 和音の全部の音 |

`root2`の数字は、ルートのオクターブです。`chord`には付けられません。`chord`のピッチは`voicing`で決めます。

- `close(c4)`: C4から上に、狭く並べます。書かないとこれです。
- `open(c3)`: 下から2番目の音を1オクターブ上げ、広く並べます。

## コードから演奏を作る {#generate}

`Keys = chords |> PianoVoicing(range: c3..c5)`のように、[Macro](standard-macros.md#from-chords)に渡します。和音のつながりや、ギターの押さえ方も、自動で決まります。

## 決まりのすべて {#reference}

- [コード進行](lang-chords.md)
