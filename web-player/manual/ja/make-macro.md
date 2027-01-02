# Macroを作る

自分のMacroを、短いものから順に作ります。どの例も、アプリで開いて試せます。

Macroは、演奏を受け取り、変えた演奏を返します。元のノートは残るので、いつでも外せます。

## 1. いくつかの処理をまとめる {#combine}

よく一緒に使うMacroに、1つの名前を付けます。

```soraoto example=make-macro-combine
title: "Macroを作る 1"
tempo: 96

macro Groove($input: Notes) -> Notes {
  return $input |> Swing(amount: 0.5) |> Humanize(timing: 6ms, velocity: 0.05, seed: 1)
}

track Drums { sound: SoraotoDrums.pop }
section A 4 {
  Drums { loop { Kick: x.....x.x....... |  Snare: ....X.......X... |  Hat: x.x.x.x.x.x.x.x. | } } |> Groove()
}
```

聞こえ方: 跳ねたリズムになり、機械らしさが減ります。

- `$input`は、受け取った演奏です。最初の引数に入ります。
- `Notes`はノートの並びで、`-> Notes`は、返すものもノートであることを示します。
- `return`の後が、返す演奏です。
- 使うときは、引数がなくても`Groove()`と`( )`を付けます。

## 2. 引数を付ける {#arguments}

掛けるたびに変えたい値を、引数にします。

```soraoto example=make-macro-arguments
title: "Macroを作る 2"
tempo: 96

macro Groove($input: Notes, $swing: Norm = 0.5, $loose: Norm = 0.05) -> Notes {
  return $input |> Swing(amount: $swing) |> Humanize(timing: 6ms, velocity: $loose, seed: 1)
}

track Drums { sound: SoraotoDrums.pop }
section A 4 {
  Drums { loop { Kick: x.....x.x....... |  Snare: ....X.......X... |  Hat: x.x.x.x.x.x.x.x. | } } |> Groove(swing: 0.8)
}
```

聞こえ方: 1の例より、強く跳ねます。

- `Norm`は、0〜1の数です。ほかの型は、[型と単位](lang-types.md)にあります。
- `= 0.5`は、省いたときの値です。
- 渡すときの名前には、`$`を付けません。

## 3. ノートを1つずつ変える {#change}

`map`は、ノートを1つずつ取り出して、変えたものを返します。

```soraoto example=make-macro-change
title: "Macroを作る 3"
tempo: 100
key: C.major

macro SoftOffbeats($input: Notes, $level: Norm = 0.5) -> Notes {
  return $input |> map |$n, $i| {
    if $i % 2 == 0 { $n } else { $n with { velocity: $n.velocity * $level } }
  }
}

track Keys { sound: SoraotoSynth.ep_keys }
section A 4 {
  Keys { @8 loop { c4 e g e a g e g | } } |> SoftOffbeats(0.4)
}
```

聞こえ方: 1つおきに、音が弱くなります。

- `|$n, $i|`は、取り出したノートと、その番号の名前です。番号は0から始まります。
- `$i % 2 == 0`は、「番号が2で割り切れる」という条件です。
- `$n with { velocity: … }`は、ベロシティだけを変えたノートを作ります。ピッチは`pitch`、長さは`duration`、始まりは`time`です。
- `if`には、いつも`else`が要ります。変えないときは、`$n`をそのまま返します。

## 4. ノートを増やす、減らす {#more}

`flat_map`は、1つのノートから、いくつでも返せます。減らすには、`filter`を使います。

```soraoto example=make-macro-more
title: "Macroを作る 4"
tempo: 100
key: A.minor

macro Echo($input: Notes, $delay: BeatDuration = 1/8, $level: Norm = 0.4) -> Notes {
  return $input |> flat_map |$n| {
    [$n, $n with { time: $n.time + $delay  velocity: $n.velocity * $level }]
  }
}
macro OnlyHigh($input: Notes, $from: Pitch) -> Notes {
  return $input |> filter |$n| { $n.pitch >= $from }
}

track Lead { sound: SoraotoSynth.soft_pluck }
track Bell { sound: SoraotoSynth.kalimba  gain: -8db }
section A 4 {
  Lead { @4 loop { a4 c5 e4 g4 | } } |> Echo(delay: 3/16)
  Bell = Lead |> OnlyHigh(a4) |> Transpose(12st)
}
```

聞こえ方: 旋律の後ろに、弱い音が付いてきます。高い2つの音だけに、弱い音も含めて、鐘のような音が重なります。

- `[ … ]`の中のノートが、すべて鳴ります。空の`[]`を返すと、そのノートは消えます。
- `filter`は、条件に合うノートだけを残します。
- ドラムの音には、ピッチがありません。種類で選ぶには、`$n.lane == Hat`のように書きます。

## 5. 決まったばらつきを付ける {#random}

`rand`は、ノートごとに違う数を返します。同じ`seed`なら、いつも同じ演奏になります。

```soraoto example=make-macro-random
title: "Macroを作る 5"
tempo: 92

macro Sparse($input: Notes, $keep: Norm, $seed: Int = 1) -> Notes {
  return $input
    |> filter |$n| { $n.lane != Hat || rand_bool($seed, [$n.id, "keep"], $keep) }
    |> map |$n| { $n with { time: $n.time + 1/128 * rand($seed, [$n.id, "time"]) } }
}

track Drums { sound: SoraotoDrums.lofi }
section A 4 {
  Drums { loop { Kick: x.......x.x..... |  Snare: ....X.......X... |  Hat: xxxxxxxxxxxxxxxx | } } |> Sparse(keep: 0.6, seed: 4)
}
```

聞こえ方: ハイハットがところどころ抜け、打つたびに、ごくわずかに遅れ方が変わります。

気に入る演奏になるまで、`seed`の数を変えてみてください。

## 6. コードから演奏を作る {#chords}

最初の引数を`Chords`にすると、コード進行を受け取れます。中で標準のMacroを使うと、簡単にノートにできます。

```soraoto example=make-macro-chords
title: "Macroを作る 6"
tempo: 104
key: C.major

macro Stabs($input: Chords, $length: BeatDuration = 1/8) -> Notes {
  return $input |> PianoVoicing(range: c3..c5) |> flat_map |$n| {
    [$n with { duration: $length }, $n with { time: $n.time + 3/8  duration: $length  velocity: 0.5 }]
  }
}

track Keys { sound: SoraotoSynth.ep_keys }
section A 4 {
  chords { Cmaj7 | Am7 | Dm7 | G7 | }
  Keys = chords |> Stabs(1/16)
}
```

聞こえ方: 小節の頭と、2拍目の裏に、短い和音が鳴ります。

## 7. コードの音から、自分で組み立てる {#build}

`tones`でコードの音を取り出し、`note`でノートを作ります。`hits`を使うと、リズムを文字で書けます。

```soraoto example=make-macro-build
title: "Macroを作る 7"
tempo: 96
key: C.major

let wide($c, $low) = {
  let all = tones($c)
  let root = above(root($c), $low)
  return [$root] + stack($all |> drop(1), $root + 12st)
}
macro Wide($input: Chords, $low: Pitch = c3) -> Notes {
  return $input |> ahead |> flat_map |$c| {
    $wide($c, $low) |> map |$p| { note($p, $c.time, $c.duration, chord: $c) }
  }
}
macro Pattern($input: Notes, $rhythm: String) -> Notes {
  return $input |> hits($rhythm, letters: "bc") |> flat_map |$h| {
    let level = if $h.accent { 0.9 } else { 0.6 }
    return $h.items
      |> filter |$n| { ($n.degree == 1) == ($h.letter == "b") }
      |> map |$n| { $n with { time: $h.time  duration: $h.duration  velocity: $level } }
  }
}

track Keys { sound: SoraotoSynth.ep_keys }
section A 4 {
  chords { Cmaj7 | Am7 | Dm7 | G7 | }
  Keys = chords |> Wide() |> Pattern("b~c~b~^c~")
}
section B 2 {
  chords { Fmaj7 | C | }
  Keys = chords |> Wide() |> Pattern(">b~~~>c~~~")
}
```

聞こえ方: 低いルートと、その上の和音が、交互に鳴ります。和音は、小節の最後で次のコードに早めに変わります。

- `let`の`{ }`に途中の計算を並べると、1つの関数のように使えます。
- `stack`は、音を下から順に積みます。
- `chord: $c`を付けておくと、後のMacroが`$n.degree`で、コードの何度の音かを調べられます。
- `hits`の`b`と`c`の意味は、このMacroが決めたものです。`^`は、次のコードを先に鳴らします。
- `ahead`があるので、Aの最後の音は、Bの最初のコードになります。

## うまく動かないとき {#trouble}

| 起きること | 直し方 |
|---|---|
| 「Macroがない」というエラー | 名前の大文字と小文字を確かめる。中に別のエラーがあると、Macroが作られないこともある |
| `velocity`が範囲の外 | `min($x, 1)`か`clamp($x, 0, 1)`で収める |
| 同じイベントを2回返すというエラー | 音を写すときは`merge`ではなく、`flat_map`で写す |
| `return`か`else`がないというエラー | どちらも省けない |
| 最後の音が切れる、鳴らない | セクションの終わりを越えた分は鳴らない。始まりを早めるか、セクションを長くする |

## 関連するページ {#related}

- [macroの定義](lang-macro.md): 書ける場所と、掛かる順番
- [Streamの演算](lang-streams.md): `map`や`filter`の全部
- [ノートとコードの項目](lang-events.md): `$n.`の後に書けるもの
- [標準のMacro](standard-macros.md): 組み合わせに使える12種類
