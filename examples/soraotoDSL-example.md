# 例 / 早見表

**Soraoto DSL:** Draft v0.5 / **状態:** 規範でない例 / **最上位:** `../docs/specs/soraotoDSL/soraotoDSL.md`

章番号は全仕様で共有し、`§N.M`参照はファイル境界を越えて有効。この文書は説明用で、規範の章と食い違うときは規範を優先する。

---

# 56. 完全な例

```soraoto
title: "Soraoto DSL Example"
tempo: 124
meter: 4/4
key: C.major

let beat = drums {
  @16
  Kick:  x...x...x...x... |
  Snare: ....X.......X... |
  Hat:   x.x.x.x.x.x.x.x. |
}
let phrase($root) = { @8 $root:2 e5 $root }

group Band {
  gain: -1db
  track Lead {
    sound: SoraotoSynth.mono_lead { portamento: 25ms }
    gain: -10db
    send { Echo: -14db }
    modulate { sound.filter_cutoff: 500hz { lfo: sine  rate: 1/4 } }
  }
  track Piano { sound: SoraotoSynth.concert_grand  gain: -8db }
  track Guitar { sound: SoraotoSynth.clean_guitar  gain: -9db }
  track Bass {
    sound: SoraotoSynth.picked_bass
    gain: -8db
    duck { Drums.Kick: -8db { attack: 4ms  release: 110ms } }
  }
}
track Drums { sound: SoraotoDrums.pop  humanize { timing: 3ms  velocity: 0.035  seed: 200 } }
track Vocal { sound: SoraotoSynth.vocal_ah  performance: vocal { language: "ja-JP" } }
bus Echo { effects { StereoDelay { time: 1/8d  feedback: 0.38  mix: 1.0 } } }
master { effects { Compressor { threshold: -10db  ratio: 2 }  Limiter { ceiling: -1db } } }

section Verse 4 {
  chords { C | G/B | Am7 | Fmaj7 | }
  Bass = chords |> BassRoot(octave: 2, mode: chord_bass)
  Piano = chords |> PianoVoicing(range: c3..c5, voice_leading: smooth)
  Drums { loop { $beat } }
  Vocal { @8 c5 b4 a g a:2 g:2 | g4 e d c d:4 | e4:8 | ~ | }
  Vocal.lyrics { "きみのこえが" "きこえてる" "よ" }
}

section Chorus 4 {
  chords { C | G | F | G | }
  Lead {
    pickup { @8 g4 a b }
    @8
    c5:2 d e:2 d c:2 | $phrase(g4) g4:4 | a4:2 c5 f:2 e d:2 | b4:6 _:2 |
  }
  Lead.sound.filter_cutoff { 1.2khz -> 4.5khz ease_in }
  Guitar = chords |> GuitarVoicing(style: open) |> GuitarStrum(style: pop8)
  Bass { loop { @8 root2:2 root fifth:2 root bass:2 | } }
  Drums { loop { $beat }  bar 4 { @16 Snare: ....X..xx.xxXXXX | } }
}

section LastChorus = Chorus { Lead.gain { -10db -> -6db } }

arrangement { Verse Chorus*2 Verse LastChorus(key: +2) }

render Main { format: wav  sample_rate: 48khz  bit_depth: 24bit }
```

---

# 57. 早見表

## 音符

| 書き方 | 意味 |
|---|---|
| `@8`、`@8t`、`@8d`、`@16(5:4)` | 1単位の長さ。3連、付点、5連 |
| `c4:3`、`c4:1/3` | 単位のN倍の長さ。`:`の前後に空白を置かない |
| `d` | 同じ小節の直前の音のオクターブを継ぐ |
| `[c4 e g]:2` | 和音 |
| `_`、`~` | 休み、伸ばし |
| `c4>`、`c4'`、`c4!0.8`、`c4!mf` | アクセント、スタッカート、強さ |
| `c4*4` | 同じ音を4回 |
| `e4{ technique: hammer }` | 奏法などの属性 |
| `\|` | 小節の終わり |
| `%`、`%*3`、`( ... \| )*4` | 直前の小節、小節のまとまりの繰り返し |
| `root2`、`third`、`fifth`、`bass`、`chord` | その時のコードから決まる音 |

## 区間のパート

```soraoto section
section Chorus 4 {
  chords { C | G | F | G | }
  Lead { pickup { @8 e5 f# }  @8 g5:8 | %*3 | }
  Bass { loop { @8 root2*8 | }  bar 4 { @1 root2 | } }
  Piano {
    voice Right { @4 c5 e g e | %*3 | }
    voice Left { @1 [c3 g] | %*3 | }
  }
  Solo { free { 2.3+1/32 c5 1/8 !0.8 } }
  Lead.dynamics { mp -> f | f | % | f -> p | }
  Piano.sustain { 1 | 1:3 0:1 | %*2 | }
}
```

## `let`

```soraoto
let quiet = -12db
let riff = { @8 c4 e g e c e g e | }
let boost($v, $amount) = clamp($v * $amount, 0, 1)
let fast = $riff |> Swing(amount: 0.5)
```

使うときは`$riff`、`$riff*4`、`$boost(0.5, 1.2)`と書く。

## 歌詞

| 書き方 | 意味 |
|---|---|
| `"きみのこえ"` | かなは1文字を1音に割り当てる |
| `"Hel lo / world"` | 空白で単位を分け、`/`で単語を分ける |
| `_` | 前の音を伸ばす |
| 単独の`.` | 歌詞のない音 |
| `\|` | フレーズの区切り |
| `今日{きょう}` | 読みを付ける。1音になる |

## Macro

```soraoto
macro Soften($input: Notes, $by: Float = 0.8) -> Notes {
  return $input |> map |$n, $i| { $n with { velocity: $n.velocity * $by } }
}
track Pad { sound: SoraotoSynth.warm_pad  apply: Soften(by: 0.7) }
section Verse 1 { Pad { @1 [c4 e g] | } |> Transpose(12st) }
```

---

# 58. 役割の案内

| 用語 | 規範の担当 |
|---|---|
| 音符、小節、和音、コード | §5〜14 |
| `let`、断片、繰り返し | §16〜18 |
| `macro`、`Stream<T>` | §19 |
| 形式文法、名前解決 | §62 |
| 区間、演奏順、`track`、ミックス | §32〜34、§44〜46 |
| オートメーション、モジュレーション | §47、§48 |
| 楽器の奏法、歌詞、ドラム | §35〜40 |
| 正規のPerformance IR | §63 |
| 音声クリップ | §41、§64 |
| 描画、書き出し | §52 |
| GUIでの編集 | §53 |
| Component | §20〜21 |
| WASM Plugin | §22〜31 |
| 適合、完全性 | §67〜68 |
