# ドラムの書き方

打楽器ごとに1行を使い、1文字を1つのマスとして書きます。

## 例 {#example}

```soraoto example=dsl-drums
title: "ドラムの書き方"
tempo: 104

track Drums { sound: SoraotoDrums.rock }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Drums {
    @16
    Kick:  x...x...x.x..... | %*3 |
    Snare: ....X..g....X... | %*2 | ....X..g.r.xXXXX |
    Hat:   x.x.x.x.x.x.x.o. | %*3 |
    Crash: X............... | _ | _ | _ |
  }
}
```

聞こえ方: ロックの基本のリズムです。4小節目の後半は、スネアを連打して盛り上げます。

## マスの文字 {#cells}

| 文字 | 意味 | ベロシティ |
|---|---|---|
| `.` | 休み | |
| `x` | 普通に打つ | 0.8 |
| `X` | 強く打つ | 1 |
| `g` | 弱く打つ(ゴーストノート) | 0.35 |
| `o` | 開いて打つ。ハイハットに使う | 0.8 |
| `c` | 閉じて打つ | 0.8 |
| `r` | 1マスに2回打つ | 0.75 |
| `f` | 直前に軽い音を付けて打つ(フラム) | 0.8 |

1マスは、書かないと16分音符です。4/4の1小節は16マスになります。`@8`と書けば8分音符、`@8t`なら三連符です。小節の中の空白は無視するので、4つずつ区切って書けます。

全体を弱くするときは、行の前に`!mp`のように書きます。

## 使える打楽器 {#lanes}

| 種類 | 名前 |
|---|---|
| 基本 | `Kick`、`Snare`、`Rim`、`Clap` |
| ハイハット | `Hat`、`OpenHat`、`PedalHat` |
| タム | `HighTom`、`MidTom`、`LowTom`、`FloorTom` |
| シンバル | `Crash`、`Ride`、`RideBell`、`Splash`、`China` |
| 手で鳴らす物 | `Cowbell`、`Tambourine`、`Shaker`、`Cabasa`、`Maracas`、`Guiro`、`Claves` |
| 手でたたく太鼓 | `HighBongo`、`LowBongo`、`MuteConga`、`HighConga`、`LowConga`、`HighTimbale`、`LowTimbale` |
| そのほか | `HighAgogo`、`LowAgogo`、`HighBlock`、`LowBlock`、`MuteTriangle`、`Triangle` |

大文字と小文字は区別します。

## 一部だけ変える {#change}

- 直前の小節と同じ: `%`。`%*3`は3小節分です。
- 小節の休み: `_`だけを書きます。
- 4小節目のスネアだけを変える: `bar 4 { Snare: ....X...xxxxXXXX | }`
- 変数を元にする: `$groove`の後に行を書くと、同じ名前の行だけが置き換わります。

## 注意 {#notes}

- 同じ打楽器の行を、1つの`{ }`に2回書くとエラーになります。
- 1つのトラックの演奏に、ノートとドラムの行を混ぜられません。

## 決まりのすべて {#reference}

- [ドラム](lang-drums.md)
