# 楽器ごとの奏法

`performance`で楽器の種類(系統)を決めると、弦、弓、息などの項目を、ノートに書けるようになります。

```syntax
track 名前 { sound: 音源  performance: 系統 { 項目: 値 } }
```

## 例 {#example}

```soraoto example=lang-performance
title: "奏法"
tempo: 100
key: A.minor

track Guitar { sound: SoraotoSynth.clean_guitar  performance: guitar { frets: 22 } }
track Bass { sound: SoraotoSynth.slap_bass  performance: bass { default_technique: slap } }
track Piano { sound: SoraotoSynth.concert_grand  gain: -4db }

section A 4 {
  Guitar { @8 loop { a3{ string: 3 fret: 2 } c4{ technique: hammer } d4 e4{ technique: slide } a4:2{ bend_curve: curve { 0st -> 2st ease_out 2st } } _:2 | } }
  Bass { @8 loop { a1 _ a2{ technique: pop } _ g1 _ g2{ technique: pop } _ | } }
  Piano { @1 [a2 e3 a3 c4] | [f2 c3 f3 a3] | [c3 g3 c4 e4] | [e2 b2 e3 g#3] | }
  Piano.sustain { @8 1:7 0 | %*3 | }
}
```

聞こえ方: ギターは、つなげた音の後に、最後の音を全音上げます。ベースは、低い音と、弦をはじく高い音が交互に鳴ります。ピアノは、ペダルで和音をつなぎます。

## 決まり {#rules}

- `performance`を省くと、歌詞のあるトラックは`vocal`、ほかは`note`になります。音源の名前から決まることはありません。
- `note`のトラックで使えるのは、[どの楽器でも使える項目](lang-attributes.md#common)だけです。
- 「途中で変える」にある項目は、セクションに`トラック名.項目 { … }`と書きます。書き方は[値の動き](lang-automation.md#curves)と同じです。ノートに同じ項目があれば、ノートの値を使います。
- 音が変わるのは、音源が対応している項目だけです。標準の音源の対応は、[鳴り方が変わるもの](lang-performance.md#sound)にあります。

## 鳴り方が変わるもの {#sound}

| 音源 | 音が変わるもの |
|---|---|
| SoraotoSynth | ギターとベースの`technique`、`articulation`、ピッチの動き、`sustain`と`sostenuto`のペダル |
| SoraotoDrums | `Hat`などの開閉 |

ほかの項目も、値の種類と範囲は調べます。標準の音源が対応していない奏法を書くと、警告が出ることがあります。[追加したプラグイン](plugins.md)では、もっと多くの項目が使えることもあります。

## ペダル {#pedals}

どの系統のトラックにも、セクションに書けます。値は0〜1です。標準の音源では、0.5以上で踏み、0.5より小さいと離します。

| 項目 | 意味 |
|---|---|
| `Piano.sustain` | 離した鍵の音を伸ばす |
| `Piano.sostenuto` | 踏んだときに押していた鍵の音だけを伸ばす |
| `Piano.una_corda` | 弱音ペダル |
| `Piano.half_pedal` | ペダルを半分だけ踏む |

## ギター `guitar` {#guitar}

| 設定 | 値 | 書かないとき |
|---|---|---|
| `tuning` | 1弦(一番高い弦)からの、開放弦のピッチ | `[e4, b3, g3, d3, a2, e2]` |
| `frets` | フレットの数。1以上 | `24` |

| ノートの項目 | 値 |
|---|---|
| `string` | 弦の番号。一番高い弦が1 |
| `fret` | フレットの番号。開放弦が0 |
| `technique` | `normal`、`hammer`、`pull`、`slide`、`bend`、`vibrato`、`mute`、`palm_mute`、`harmonic`、`dead_note` |
| `bend_curve` | ピッチの動き。`curve { 0st -> 2st }` |

`string`と`fret`は、省くと自動で決まります。両方を書いたときは、書いたピッチと合わないとエラーになります。どの弦でも弾けないピッチも、エラーになります。

## ベース `bass` {#bass}

| 設定 | 値 | 書かないとき |
|---|---|---|
| `tuning` | 1弦からの、開放弦のピッチ | `[g2, d2, a1, e1]` |
| `frets` | フレットの数 | `24` |
| `default_technique` | いつもの弾き方。`finger`、`pick`、`slap`、`pop` | `finger` |

ノートの項目は、`string`、`fret`、`technique`です。`technique`には、`finger`、`pick`、`slap`、`pop`、`mute`、`harmonic`、`slide`を書けます。

## 弓で弾く弦楽器 `bowed_string` {#bowed}

| 設定 | 値 | 書かないとき |
|---|---|---|
| `tuning` | 1弦からの、開放弦のピッチ | 省けない |
| `max_position` | 一番高いポジション | `12` |

| ノートの項目 | 値 | 途中で変える |
|---|---|---|
| `string`、`position` | 弦とポジションの番号 | |
| `finger` | 指の番号。0〜4 | |
| `bow_direction` | `up`、`down`、`none` | |
| `bow_pressure`、`bow_speed` | 弓の圧力と速さ。0〜1 | できる |
| `vibrato` | ビブラートの深さ。0〜1 | できる |

## 管楽器 `wind` {#wind}

| ノートの項目 | 値 | 途中で変える |
|---|---|---|
| `breath` | 息の量。0〜1 | できる |
| `growl`、`flutter` | うなる音、舌を震わせる音の量。0〜1 | できる |
| `tonguing` | 舌の突き方。`none`、`soft`、`normal`、`hard`、`double`、`triple` | |

## ピアノ `piano` {#piano}

ノートの項目は、`finger`(指の番号。1〜5)と、[ペダル](lang-performance.md#pedals)と同じ名前の4つです。ペダルをノートに書くと、そのノートだけに記録されます。音を伸ばすには、`Piano.sustain`を使います。

## 歌 `vocal` {#vocal}

| 設定 | 値 | 書かないとき |
|---|---|---|
| `language` | `"ja-JP"`などの言語 | `"und"`(決めない) |
| `phoneme_alphabet` | 発音の記号の種類 | なし |
| `phoneme_generation` | 発音を作る元。`none`、`text`、`reading` | `none` |

| ノートの項目 | 値 | 途中で変える |
|---|---|---|
| `lyric` | そのノートの歌詞の文字列 | |
| `reading` | 読みの文字列 | |
| `phoneme_offsets` | 音素の始まりのずれを、先頭から順に並べた一覧。`[-30ms, 10ms]`。負は早く、`0ms`は動かさない。1つ-10s〜10sで、64個まで | |
| `breath` | 息の量。0〜1 | できる |
| `vibrato` | ビブラートの深さ。0〜1 | できる |

歌詞は、ふつう[`Vocal.lyrics`](lang-lyrics.md)にまとめて書きます。

`phoneme_offsets`は、音素の数より1つ多く書くと、最後の値で、最後の音素の終わりを動かします。後ろに休みがあるときだけ効きます。音素の数と順番は音源で決まり、[画面](lyrics.md#phonemes)で確かめられます。音素を動かせない音源では、警告が出て、音は変わりません。

## オルガン `organ` {#organ}

| ノートの項目 | 値 | 途中で変える |
|---|---|---|
| `manual` | 鍵盤の名前の文字列 | できる |
| `stops` | 使うストップの名前。`["8", "4"]` | |

ほかに、途中で変える項目として、`Organ.expression`(大きさのペダル。0〜1)と、`Organ.stop.名前`(`true`か`false`)があります。

## アコーディオン `accordion` {#accordion}

| ノートの項目 | 値 | 途中で変える |
|---|---|---|
| `manual` | `right`、`left_bass`、`left_chord` | |
| `bellows_direction` | `push`、`pull`、`unspecified` | できる |
| `bellows_pressure` | 蛇腹の圧力。0〜1 | できる |

## ハープ `harp` {#harp}

設定は、`range`(弾ける音域。`c1..g7`)です。

| ノートの項目 | 値 |
|---|---|
| `string_index` | 弦の番号 |
| `technique` | `normal`、`harmonic`、`pres_de_la_table`、`etouffe`、`gliss` |

ペダルは、`Harp.pedal.F: sharp`のように書きます。`C`〜`B`の7つに、`flat`、`natural`、`sharp`を書けます。

## ペダルスティール `pedal_steel` {#pedal-steel}

設定は、`tuning`(省けない)、`pedals`、`knee_levers`(どちらも名前の並び)です。

| ノートの項目 | 値 |
|---|---|
| `string`、`fret` | 弦とフレットの番号 |
| `active_pedals`、`active_knee_levers` | 使っているペダルとレバーの名前。`["A", "B"]` |

途中で変える項目は、`Steel.pedal.名前`と`Steel.knee.名前`で、値は`true`か`false`です。

## 関連するページ {#related}

- [ノートの項目](lang-attributes.md): どの楽器でも使えるもの
- [オートメーション](lang-automation.md): 値の動きの書き方
