# letと断片

`let`は、値、計算、音楽のまとまりに名前を付けます。名前は、`$`を付けて使います。

```syntax
let 名前 = 値
let 名前($引数, $引数: 型 = 既定値) = 値
```

## 例 {#example}

```soraoto example=lang-let
title: "letと断片"
tempo: 104
key: A.minor

let level = -8db
let half($x: Float) = $x * 0.5
let riff($top, $low: Pitch = a2) = { @8 $low $low c3 $low $top:2 g2:2 | }
let lift = $riff(e3) |> Transpose(5st)

track Bass { sound: SoraotoSynth.synth_bass  gain: $level }
track Pad { sound: SoraotoSynth.warm_pad  gain: ($level - 4db)  pan: $half(0.4) }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  let turn = { @4 a2 c3 d3 e3 | }
  Bass { $riff(e3) | $riff(top: g3, low: e2) | $lift | $turn | }
  Pad { @1 [a3 c4 e4] | [e3 g3 b3] | [d4 f4 a4] | [e3 g#3 b3] | }
}
```

聞こえ方: ベースのリフが、1小節ごとに形を変えます。3小節目は、完全4度(半音5つ)上がります。

## 入れられるもの {#kinds}

`=`の右の形で、種類が決まります。

| `=`の右 | 種類 | 使う場所 |
|---|---|---|
| `{ … }`、`notes { … }` | ノートの断片 | パートの`{ }`の中 |
| `drums { … }` | ドラムの断片 | ドラムのパートの`{ }`の中 |
| `chords { … }` | コードの断片 | `chords { }`の中 |
| `lyrics { … }` | 歌詞の断片 | `Lead.lyrics { }`の中 |
| `curve { … }` | 値の動き | オートメーションの`Lead.gain: $名前`、ノートの`pitch_curve` |
| `effects { … }` | エフェクトの並び | `effects { }`の中 |
| `SoraotoSynth.ep_keys { … }` | パラメータを決めた音源やエフェクト | `sound:`、`effects { }`の中 |
| `{ let … return … }` | [計算](lang-let.md#block) | 設定、引数、式の中 |
| それ以外 | 値か計算 | 設定、引数、式の中 |

ノート、ドラム、コードの断片は、`|> Transpose(5st)`のように、Macroを通した結果にも名前を付けられます。

## 引数 {#arguments}

- 引数は、`$riff(e3)`のように順番で渡すか、`$riff(top: g3, low: e2)`のように名前で渡します。名前には`$`を付けません。
- `= a2`のように既定値を決めた引数は、省けます。
- 引数を決めた`let`は、必ず`( )`を付けて使います。
- ノートの断片の中の`$top:2`のように、引数のピッチには、長さや記号を付けられます。

## 途中の値に名前を付ける {#block}

計算が長いときは、`{ }`の中に`let`を並べ、最後に`return`で値を返します。

```soraoto example=lang-let-block
title: "計算のlet"
tempo: 92
key: C.major

let middle($low, $high) = {
  let width = $high - $low
  return $low + $width / 2
}

track Pad { sound: SoraotoSynth.warm_pad  gain: $middle(-12db, -4db) }
section A 2 {
  Pad { @1 [c4 e4 g4] | [f3 a3 c4] | }
}
```

聞こえ方: パッドが、−12dBと−4dBの真ん中の、−8dBで鳴ります。

`{`のすぐ後が`let`のときだけ、計算になります。ほかの`{ … }`は、ノートの断片です。

## 断片の中と外 {#inside}

断片は、使う場所の小節の長さ、コード、キーに合わせて鳴ります。次のものは、断片の中と外で伝わりません。必要なものを中に書きます。

- `@8`のような長さの単位
- `!mf`のようなベロシティ
- 省いたオクターブの数字
- `~`で延ばす音

断片の中に、`voice`、`bar`、`pickup`、`voicing`、`free`は書けません。

`|`のない断片は、ノートと同じように小節の中に並べます。`|`のある断片は、`$riff(e3) |`のように、`|`と`|`の間に単独で置きます。くり返すには、`$turn*2 |`のように書きます。

## 名前の範囲 {#scope}

| 書く場所 | 使える範囲 |
|---|---|
| ファイルの一番外側 | 曲全体。使う所より後ろに書いてもよい |
| `section { }`の中 | そのセクションの中だけ |
| Macroの中 | そのMacroの中の、書いた行より後ろだけ |

同じ名前があるときは、内側のものを使います。同じ範囲に同じ名前は2つ作れません。後から値を変えることもできません。

## エラーになる場合 {#mistakes}

| 書いたもの | 直し方 |
|---|---|
| `gain: level` | `let`の名前には`$`を付け、`$level`と書く |
| `gain: $level + 2db` | 設定の計算は、`($level + 2db)`のように`( )`で囲む |
| 引数のある`$riff` | `$riff(e3)`のように、引数を渡す |
| `let a = $b`と`let b = $a` | 互いを使う名前や、自分を使う名前は作れない |
| 使っていない`let` | 鳴り方は変わらないが、警告が出る。要らなければ消す |

## 関連するページ {#related}

- [ループと使い回し](dsl-reuse.md): 目的から見た使い方
- [式と演算子](lang-expressions.md): `=`の右に書ける計算
- [共有モジュール](modules.md): ほかの曲でも使う
