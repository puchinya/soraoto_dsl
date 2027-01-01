# 曲の形を書く

Soraoto DSLの曲は、曲の設定、トラック、セクション、アレンジを並べたものです。まず全体の形を見てから、中身に進みます。

## 全体の形 {#form}

```soraoto example=dsl-song
title: "曲の形"
tempo: 112
meter: 4/4
key: G.major

track Drums { sound: SoraotoDrums.pop  gain: -4db }
track Bass { sound: SoraotoSynth.finger_bass  gain: -8db }
track Keys { sound: SoraotoSynth.ep_keys  gain: -10db }
master { effects { Limiter { ceiling: -1db } } }

section Verse 4 {
  chords { G | Em | C | D | }
  Drums { loop { Kick: x.......x....... |  Snare: ....x.......x... | } }
  Bass { loop { @8 root2:4 root2:4 | } }
  Keys = chords |> PianoVoicing(range: c3..c5)
}

section Chorus = Verse {
  Drums { loop { Kick: x...x...x...x... |  Snare: ....X.......X... |  Hat: x.x.x.x.x.x.x.x. | } }
}

arrangement { Verse Chorus*2 Verse Chorus(key: +2) }
```

聞こえ方: 静かなVerseの後に、キックとハイハットが増えたChorusが2回続きます。最後のChorusは、全音(半音2つ)高くなります。

書く順番は自由です。使うトラックやセクションを、後ろで決めても構いません。

## 曲の設定 {#settings}

| 書き方 | 意味 | 書かないとき |
|---|---|---|
| `title: "曲名"` | 曲名 | なし |
| `artist: "名前"` | アーティスト。`composer`、`genre`、`copyright`、`comment`も同じように書ける | なし |
| `tempo: 112` | 1分間の拍の数 | 120 |
| `meter: 6/8` | 拍子 | `4/4` |
| `key: G.major` | キーとスケール | なし |
| `tuning: 442hz` | A4のピッチ | 440 Hz |
| `sample_rate: 48khz` | 書き出す音声の細かさ | 48 kHz |
| `bit_depth: 24bit` | 書き出す音声の1つの値の細かさ | 24ビット |

## セクション {#sections}

`section 名前 小節数 { }`の中に、トラックの名前と演奏を書きます。

```soraoto
Bass { loop { @8 root2:4 root2:4 | } }
```

- 小節数を省くと、一番長い演奏に合わせます。
- セクションの中に`tempo: 90`や`meter: 3/4`を書くと、そのセクションだけに効きます。
- 演奏がセクションより短いと、残りは鳴りません。

### 似たセクションを作る {#variant}

`section Chorus = Verse { }`は、Verseを写し、中に書いたものだけを置き換えます。`Keys { }`のように中身を空にすると、そのトラックは鳴りません。

## アレンジ {#arrangement}

```soraoto
arrangement { Verse Chorus*2 Verse Chorus(key: +2) }
```

| 書き方 | 意味 |
|---|---|
| `Chorus*2` | 続けて2回 |
| `Chorus(key: +2)` | 半音2つ上げて。ドラムは変わらない |
| `Verse(lyrics: 2)` | 2番の歌詞で |

`arrangement`を書かないと、セクションを書いた順に1回ずつ鳴らします。

## 音声の書き出し {#render}

`render Main { sample_rate: 44.1khz  bit_depth: 16bit }`と書くと、曲の値とは別に、書き出すファイルの細かさを決められます。

## コメントと空白 {#comments}

`//`から行の終わりまでと、`/*`から`*/`までは、鳴らないメモになります。空白と改行は、見やすいように入れて構いません。ただし、`c4:2`のようなノートの中には入れられません。

## 決まりのすべて {#reference}

- [曲の設定](lang-song.md)
- [セクション](lang-section.md)
- [アレンジ](lang-arrangement.md)
