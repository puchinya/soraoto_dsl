# ノートとコードの項目

Macroの中で、`$n.pitch`のように取り出せる項目です。「変更」が「できる」のものは、`with`で変えられます。

## 例 {#example}

```soraoto example=lang-events
title: "ノートとコードの項目"
tempo: 100
key: G.major

macro Shorten($input: Notes) -> Notes {
  return $input |> map |$n| { if $n.pitch >= g4 { $n with { duration: $n.duration / 2  pan: 0.4 } } else { $n } }
}
macro Changes($input: Chords) -> Notes {
  return $input |> filter |$c| { $c.index == 0 || $c.symbol != $c.previous.symbol } |> BassRoot(octave: 2)
}

track Keys { sound: SoraotoSynth.ep_keys }
track Bass { sound: SoraotoSynth.finger_bass }
section A 4 {
  chords { G G | C | C | D | }
  Keys { @4 loop { d4 g4 b4 g4 | } } |> Shorten()
  Bass = chords |> Changes()
}
```

聞こえ方: G4から上の音は、短く、少し右から鳴ります。ベースは、コードが変わる所だけで鳴ります。

## ノート {#note}

| 項目 | 中身 | 変更 |
|---|---|---|
| `time` | 始まり。セクションの先頭からの長さ | できる |
| `duration` | 長さ | できる |
| `end` | 終わり。`time`と`duration`の和 | |
| `pitch` | ピッチ。ドラムでは`null` | できる |
| `velocity` | ベロシティ。0〜1 | できる |
| `articulation` | 奏法の名前。`'`は`staccato`、`>`は`accent`。なければ`null` | できる |
| `gate` | 書いた長さのうち、鳴らす割合。0より大きく2まで | できる |
| `expression` | エクスプレッション。0〜1 | できる |
| `pressure` | プレッシャー。0〜1 | できる |
| `timbre` | 音色。0〜1 | できる |
| `pan` | パン。−1が左、1が右 | できる |
| `lane` | ドラムの種類。`Kick`など。ドラムでなければ`null` | |
| `voice` | 声部の名前。なければ`""` | |
| `string`、`fret`、`technique` | ギターなどの、弦、フレット、奏法 | |
| `chord` | Macroがそのノートを作ったコード。なければ`null` | |
| `degree` | `chord`の何度の音か。ルートは1。コードの音でなければ`null` | |
| `id` | ノートを見分ける値。[`rand`の`key`](lang-functions.md#random)に使う | |

- `gate`から後の項目は、ノートに書いていなければ`null`です。`$n.gate == null`で調べられます。ただし、`lane`、`voice`、`id`は表のとおりです。
- 標準のMacroがコードから作ったノートにも、`chord`と`degree`があります。ピッチを変えると、`degree`も変わります。
- 名前は、`$n.lane == Hat`のように、そのまま書いて比べます。
- `expression`、`pressure`、`timbre`は、音源が対応しているときだけ、音が変わります。
- `'`と`>`は、Macroに渡る前に、長さとベロシティに反映しています。`articulation`を後から変えても、長さとベロシティは変わりません。

## コード {#chord}

| 項目 | 中身 | 変更 |
|---|---|---|
| `time` | 始まり | できる |
| `duration` | 長さ | できる |
| `end` | 終わり | |
| `chord` | コードそのもの | |
| `symbol` | 書いた記号。`"Am7"`など | |
| `root`、`bass` | ルートと、一番低い音 | |
| `pitch_class_mask` | どの音が入っているかを、1つの整数で表したもの | |
| `previous`、`next` | 前と次のコード。なければ`null` | |
| `index` | 進行の中の番号。0から数える | |
| `id` | コードを見分ける値 | |

`previous`、`next`、`chord`からは、`$c.next.symbol`のように、`symbol`、`root`、`bass`、`pitch_class_mask`を取り出せます。

> [!CAUTION]
> 最初のコードの`previous`は、`null`です。`null`から項目は取り出せません。先に、`$c.index == 0 ||`のように分けます。

セクションの最後のコードの`next`は、次に演奏するセクションの最初のコードです。次のセクションがないときや、コードで始まらないときは`null`なので、`$c.next == null`で調べます。`chords { }`に掛けるMacroと、断片に掛けるMacroでは、いつも`null`です。

## コードの音 {#tone}

[`tones`](lang-functions.md#chords)が返す並びの、1つずつの項目です。

| 項目 | 中身 |
|---|---|
| `degree` | 度数。ルートは1、3度は3 |
| `alteration` | 長音階の音からのずれ。短3度は−1 |
| `semitones` | ルートからの半音の数。`4st`など |
| `pitch_class` | オクターブのない音 |

## Hit {#hit}

[`hits`](lang-streams.md#hits)が作る、1回ごとの鳴らし方です。

| 項目 | 中身 |
|---|---|
| `letter` | リズムの文字。`"a"`など |
| `time`、`duration`、`end` | 始まり、長さ、終わり |
| `accent` | `>`が付いていれば`true` |
| `items` | 鳴らすコードかノートの並び |
| `index` | 番号。0から数える |

## 押さえ方の項目 {#shape}

[`fingerings`](lang-functions.md#fingerings)が返す並びの、1つずつの項目です。

| 項目 | 中身 |
|---|---|
| `frets` | 1弦からのフレットの並び。開放弦は0、鳴らさない弦は`null` |
| `low`、`high` | 押さえる一番低いフレットと、一番高いフレット。押さえなければ0 |
| `muted` | 鳴らさない弦の数 |
| `sum` | フレットの合計 |

## 組 {#window}

[`window`](lang-streams.md#window)と[`group_by_time`](lang-streams.md#group-by-time)が作る組です。

| 項目 | 中身 |
|---|---|
| `items` | 組の中身の並び。`$w.items |> map …`と続けられる |
| `index` | 組の番号。0から数える |
| `start`、`end` | 組の始まりと終わり |

## 範囲 {#range}

`c3..c5`のような範囲からは、`start`と`end`で両端を取り出せます。

## 関連するページ {#related}

- [式と演算子](lang-expressions.md#with): `with`の書き方
- [Streamの演算](lang-streams.md): 項目を使う処理
