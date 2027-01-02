# 標準のMacro

用意してある12種類のMacroの、引数と例です。使い方の手順は、[Macroで演奏を変える](macros.md)にあります。

`|>`の後ろに書きます。引数は`名前: 値`で渡し、既定値のあるものは省けます。

## ノートを変えるMacro {#from-notes}

### Humanize {#humanize}

始まりとベロシティを、少しずつばらつかせます。同じ`seed`なら、いつも同じばらつきになります。

::macro Humanize
| `timing` | 始まりをずらす幅。`10ms`や`1/64`のように書く |
| `velocity` | ベロシティを変える幅。0〜1 |
| `seed` | ばらつきを決める番号。ほかの2つのどちらかを使うときは必要 |

```soraoto example=macro-humanize
title: "Humanize"
tempo: 96
track Keys { sound: SoraotoSynth.ep_keys }
section A 4 { Keys { @8 loop { [c4 e g]*8 | } } |> Humanize(timing: 12ms, velocity: 0.1, seed: 3) }
```

### Quantize {#quantize}

音の始まりを、近い格子へ寄せます。音の長さは変わりません。

::macro Quantize
| `grid` | グリッド。`1/16`など |
| `strength` | 寄せる強さ。1でぴったり、0.5で半分だけ |

```soraoto example=macro-quantize
title: "Quantize"
tempo: 100
track Lead { sound: SoraotoSynth.soft_lead }
section A 1 { Lead { free { 1.1+1/64 c4 1/8  1.2-1/64 e4 1/8  1.3+1/48 g4 1/8  1.4 c5 1/8 } } |> Quantize(grid: 1/16) }
```

### Swing {#swing}

裏拍を後ろへずらし、跳ねたリズムにします。

::macro Swing
| `grid` | 跳ねさせるノート。`1/8`か`1/16`をよく使う |
| `amount` | 跳ね方。0でまっすぐ、1で三連符と同じ |

```soraoto example=macro-swing
title: "Swing"
tempo: 120
track Drums { sound: SoraotoDrums.lofi }
section A 2 { Drums { loop { @8 Kick: x...x... |  Snare: ..X...X. |  Hat: xxxxxxxx | } } |> Swing(amount: 0.7) }
```

### Transpose {#transpose}

ピッチを動かします。キーに合わせず、全部の音を同じだけ動かします。

::macro Transpose
| `by` | 半音の数。`12st`で1オクターブ上、`-5st`で5つ下 |

```soraoto example=macro-transpose
title: "Transpose"
tempo: 108
track Lead { sound: SoraotoSynth.soft_lead }
track High { sound: SoraotoSynth.glockenspiel  gain: -8db }
section A 2 {
  Lead { @8 c4 e g e a g e d | c4:4 g4:4 | }
  High = Lead |> Transpose(12st)
}
```

### Accent {#accent}

決めた数ごとに、音を強くします。

::macro Accent
| `every` | 何音ごとに強くするか |
| `amount` | ベロシティに掛ける数。1より小さいと弱くなる |
| `offset` | 何番目の音から数えるか。0が最初の音 |

```soraoto example=macro-accent
title: "Accent"
tempo: 112
track Arp { sound: SoraotoSynth.soft_pluck }
section A 2 { Arp { @16 !mp loop { c4 e g c5 g4 e c4 e g c5 g4 e c4 e g c5 | } } |> Accent(every: 3, amount: 1.6) }
```

## コードから作るMacro {#from-chords}

`chords`を書いたセクションで、`chords`の後ろに書きます。

### Arpeggio {#arpeggio}

コードの音を、1つずつ順に鳴らします。

::macro Arpeggio
| `rate` | 1つの音の長さ |
| `order` | 順番。`up`は上へ、`down`は下へ、`up_down`は往復、`as_chord`はコードの音の順。`"1324"`のように、下から何番目の音かを数字で書くこともできる |
| `octave` | 一番低い音のオクターブ |
| `octaves` | 何オクターブに広げるか |

```soraoto example=macro-arpeggio
title: "Arpeggio"
tempo: 112
track Arp { sound: SoraotoSynth.arp_sparkle }
section A 4 { chords { C | Am | F | G | }  Arp = chords |> Arpeggio(rate: 1/16, order: up_down, octaves: 2) }
```

### BassLine {#bass-line}

コードの低い音を弾きます。リズムを書かなければ、コード1つにつき1音を伸ばします。

::macro BassLine
| `pattern` | リズムの型。`1`は一番低い音、`8`はその1オクターブ上、`3`、`5`、`7`はコードの3度、5度、7度。`.`などの記号は[`hits`](lang-streams.md#hits)と同じ |
| `octave` | ルートのオクターブ。ベースなら2か1 |
| `cell` | 型の1文字の長さ |
| `mode` | `1`で弾く音。`G/B`では、`chord_bass`はBを、`root`はGを弾く |

型は小節の頭から当てはめ、くり返します。コードにない度数は、近い役割の音で補います。たとえば`Csus4`の`3`は4度になります。

```soraoto example=macro-bass-line
title: "BassLine"
tempo: 100
track Bass { sound: SoraotoSynth.fretless_bass }
section A 4 { chords { C | G/B | Am7 | F | }  Bass = chords |> BassLine("1~.15~~^1") }
```

### WalkingBass {#walking-bass}

ルート、3度、5度、次のコードへつなぐ音の順に歩く、ジャズのベースを作ります。

::macro WalkingBass
| `octave` | 中心になるオクターブ |
| `rate` | 1つの音の長さ |

```soraoto example=macro-walking-bass
title: "WalkingBass"
tempo: 132
track Bass { sound: SoraotoSynth.upright_bass }
section A 4 { chords { Dm7 | G7 | Cmaj7 | A7 | }  Bass = chords |> WalkingBass(octave: 2) }
```

### ChordVoicing {#chord-voicing}

コードの音を、鍵盤で弾きやすい並びの和音にします。前の和音から、音があまり動かない形を選びます。

::macro ChordVoicing
| `range` | 使う音域。`c3..c5`のように書く。入らないコードは、一番近い形で鳴らし、警告を出す |
| `style` | 並べ方。`close`は隙間なく並べる。`open`は下から2番目の音を1オクターブ上げて広げ、パッドに向く。`drop2`は上から2番目、`drop3`は上から3番目の音を1オクターブ下げる |
| `tones` | 使う音。`full`は全部で、多すぎるときは5度から省く。`rootless`はルートを省き、ベースがいる曲の7thや9thのコードに向く。`shell`はルート、3度、7度だけ、`power`はルートと5度だけ |
| `voices` | 同時に鳴らす音の数。書かないと、`full`では4つ |
| `bass` | コードの一番低い音を、このオクターブに1つ足す。左手のベースに使う |
| `voice_leading` | 和音のつなぎ方。`smooth`は、前の和音から最も動きの少ない形にする。`fixed`は、一番下の音の度数を最初の和音とそろえ、同じ転回形を保つ |

```soraoto example=macro-chord-voicing
title: "ChordVoicing"
tempo: 80
track Piano { sound: SoraotoSynth.concert_grand }
section A 4 { chords { Cmaj7 | Am7 | Dm7 | G7 | }  Piano = chords |> ChordVoicing(style: drop2, bass: 2) }
```

### Rhythm {#rhythm}

伸ばした和音を、リズムの型で弾き直します。ChordVoicingの後ろに続けます。

::macro Rhythm
| `pattern` | リズムの型。`a`は全部の音、`b`は一番低い音、`c`は残りの音。`.`は休み、`~`は伸ばす、`>`は強く、`^`は次の和音を先に弾く |
| `cell` | 型の1文字の長さ |

型は小節の頭から当てはめ、くり返します。長さは、ちょうど小節の整数倍にします。4/4拍子で`cell`が`1/8`なら、8文字か16文字です。記号の詳しい決まりは[`hits`](lang-streams.md#hits)にあります。

```soraoto example=macro-rhythm
title: "Rhythm"
tempo: 104
track Piano { sound: SoraotoSynth.ep_keys }
section A 4 { chords { Cmaj7 | Am7 | Dm7 | G7 | }  Piano = chords |> ChordVoicing(bass: 2) |> Rhythm("b.>c~b.c^a") }
```

### GuitarVoicing {#guitar-voicing}

ギターで押さえられる形を選び、使う弦とフレットを決めます。トラックには`performance: guitar`を書きます。

::macro GuitarVoicing
| `style` | `open`は、開放弦を使う、よく知られた形。同じコードはいつも同じ形になる。`compact`は開放弦を使わない、バレーコードのような形。ずらしても同じ形で弾け、前の形の近くを選ぶ |
| `tuning` | 弦のピッチ。1弦(細い弦)から順に並べる |
| `frets` | 使えるフレットの数 |
| `max_fret_span` | 押さえる指を広げられるフレットの数 |

どちらも、コードの一番低い音を、一番低い弦で鳴らします。

```soraoto example=macro-guitar-voicing
title: "GuitarVoicing"
tempo: 84
track Guitar { sound: SoraotoSynth.nylon_guitar  performance: guitar }
section A 4 { chords { G | D | Em | C | }  Guitar = chords |> GuitarVoicing(style: open) }
```

### GuitarStrum {#guitar-strum}

GuitarVoicingの形を、弦を順に鳴らすストロークにします。必ずGuitarVoicingの後ろに続けます。

::macro GuitarStrum
| `rhythm` | リズムの型。`D`がダウン、`U`がアップ、`.`が休み。`~`で伸ばし、`>`で強く弾く。書かないと`D.DU.UD.`で、拍子に合う長さにする |
| `cell` | 型の1文字の長さ |
| `spread` | 最初の弦から最後の弦までの時間 |

型は小節の頭から当てはめます。1小節に2つコードがあっても、ストロークの速さは変わりません。

```soraoto example=macro-guitar-strum
title: "GuitarStrum"
tempo: 104
track Guitar { sound: SoraotoSynth.acoustic_guitar  performance: guitar }
section A 4 { chords { G | D | Em:2 D:2 | C | }  Guitar = chords |> GuitarVoicing() |> GuitarStrum("D.DUDUDU") }
```
