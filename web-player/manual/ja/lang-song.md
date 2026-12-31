# 曲の設定

曲全体に効く、12の設定です。曲の一番外側に、1つずつ書きます。

```syntax
title: "曲名"
artist: "アーティスト"
composer: "作曲者"
genre: "ジャンル"
copyright: "著作権の表示"
comment: "コメント"
tempo: 数
meter: 分子/分母
key: 音の名前.スケール
tuning: 周波数
sample_rate: 周波数
bit_depth: ビット数
```

## 例 {#example}

```soraoto example=lang-song
title: "曲の設定"
composer: "名前"
tempo: 88
meter: 6/8
key: D.dorian
tuning: 442hz

track Harp { sound: SoraotoSynth.nylon_guitar }

section A 4 {
  chords { i | IV | i | IV | }
  Harp { voicing: open(d3)  @8 loop { chord fifth4 third4 root4 third4 fifth4 | } }
}
```

聞こえ方: 8分の6拍子の、ゆったりした分散和音です。全体のピッチが、ふつうよりわずかに高くなります。

## 設定の一覧 {#settings}

| 設定 | 値 | 書かないとき |
|---|---|---|
| `title` | 曲名の文字列 | なし |
| `artist`、`composer`、`genre`、`copyright`、`comment` | アーティスト、作曲者、ジャンル、著作権、コメントの文字列 | なし |
| `tempo` | 1分間の4分音符の数。0より大きい数 | `120` |
| `meter` | 拍子。分母は1、2、4、8、16、32、64のどれか | `4/4` |
| `key` | キーとスケール | なし |
| `tuning` | A4の周波数 | `440hz` |
| `sample_rate` | 書き出す音声の、1秒間の値の数 | `48khz` |
| `bit_depth` | 書き出す音声の、1つの値の細かさ。`16bit`、`24bit`、`32bit` | `24bit` |

- `title`から`comment`までは、音を変えません。[FLAC、WavPack、Opusのファイル](export-audio.md#info)に入れられます。MIDIに入るのは、`title`と`copyright`だけです。1つの長さは、UTF-8で8,000バイトまでです。
- `tempo`は、`tempo: 88bpm`とも書けます。拍子が6/8でも、4分音符の数です。
- `tempo`と`meter`は、[セクションごと](lang-section.md#time)に変えられます。
- `key`は1曲に1つです。途中でトランスポーズするには、[アレンジ](lang-arrangement.md)で`Chorus(key: +2)`と書きます。
- 音声を書き出すときの値は、[`render`](lang-output.md)で別に決められます。

## キーとスケール {#keys}

`key`の音の名前は大文字で、`C.major`、`F#.minor`、`Bb.dorian`のように書きます。

| スケール | ルートからの半音の数 |
|---|---|
| `major` | 0 2 4 5 7 9 11 |
| `minor`、`natural_minor` | 0 2 3 5 7 8 10 |
| `harmonic_minor` | 0 2 3 5 7 8 11 |
| `melodic_minor` | 0 2 3 5 7 9 11 |
| `dorian` | 0 2 3 5 7 9 10 |
| `phrygian` | 0 1 3 5 7 8 10 |
| `lydian` | 0 2 4 6 7 9 11 |
| `mixolydian` | 0 2 4 5 7 9 10 |
| `locrian` | 0 1 3 5 6 8 10 |
| `major_pentatonic` | 0 2 4 7 9 |
| `minor_pentatonic` | 0 3 5 7 10 |
| `chromatic` | 12の音の全部 |

キーは、ノートのピッチを変えません。`c4`は、どのキーでもC4です。次のときに使います。

- [度数のコード](lang-chords.md#degrees)の`V`や`5`を、実際のコードにする
- 関数の[`degree`](lang-functions.md#chords)で、スケールの音を求める
- ピアノロールで、スケールの音を見分ける

## 関連するページ {#related}

- [テンポ、拍子、キーを決める](song-settings.md): 画面での変え方
- [セクション](lang-section.md): 途中で変える
