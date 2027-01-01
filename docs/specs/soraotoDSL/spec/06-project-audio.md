# プロジェクト / DAW / 音声 / 描画

**Soraoto DSL:** Draft v0.5  
**状態:** 規範  
**最上位:** `../soraotoDSL.md`

章番号は全仕様で共有し、`§N.M`参照はファイル境界を越えて有効。

---

# 32. 曲 / 編曲

曲の最上位には、曲全体の設定、ミックス(`track`、`group`、`bus`、`master`、`instrument`)、区間、演奏順、再利用する内容を書く。

```soraoto
title: "My Song"
artist: "My Name"
tempo: 124
meter: 4/4
key: C.major
sample_rate: 48khz
```

| 書く場所 | 内容 |
|---|---|
| `track`、`group`、`bus`、`master`、`instrument` | 音色とミックス(§34、§46) |
| `section` | その区間の音符、コード、歌詞、オートメーション |
| `arrangement` | 区間の演奏順 |
| `let` | 再利用する内容(§16) |

曲の正規の設定:

```text
ProjectConfigV1 {
    version: UInt32 = 1
    title: String = ""
    artist: String = ""
    composer: String = ""
    genre: String = ""
    copyright: String = ""
    comment: String = ""

    sample_rate: Hz = 48000hz
    bit_depth: BitDepth = 24bit
    tuning: Hz = 440hz

    tempo: Bpm = 120bpm
    meter: Meter = 4/4
    key: KeyContextV1?

    allow_plugin_transport_control: Bool = false
}
```

制約:

```text
version = 1
sample_rate > 0
tuning > 0
tempo > 0
```

曲の情報は、次の6つの文字列とする。音には影響しない。空の文字列は、書かないのと同じとする。

| 設定 | 意味 |
|---|---|
| `title` | 曲名 |
| `artist` | アーティスト |
| `composer` | 作曲者 |
| `genre` | ジャンル |
| `copyright` | 著作権の表示 |
| `comment` | コメント |

どれも、UTF-8で8,000バイトまでとし、U+0000を含めない。守らないとコンパイルエラーとする。

同じ設定を2回書くとコンパイルエラーとする。`version`と`allow_plugin_transport_control`は曲に書けない。後者は、曲を開く実行環境が決める。

`allow_plugin_transport_control`がtrueの場合も、Pluginからのtransportの要求は、曲の範囲とループの妥当性を満たさなければならない。

DSLのソースと、それが明示的にimportしたモジュールとassetが、曲の正となる入力である。コンパイルすると、`ProjectConfigV1`、編曲のデータ、`Resolved Project IR`をメモリ上に作る。これらの値は一時的で、ソースから作り直す。曲の保存、読み込み、復元の操作はなく、直列化したIRは実行環境を作る入力として使えない。ソースの読み込みとは、解析、コンパイル、assetの解決、新しい実行時のグラフの構築を意味する。診断用にIRを書き出すときは、使い捨ての確認用の出力とする。

## 32.1 時間軸の原点

最初に演奏する区間の先頭を原点とする。

```text
1小節目の先頭 = MusicalTime 0/1
```

最初の区間に`pickup`(§10.3)があれば、その音は負の`MusicalTime`を持つ。

```text
曲の始まり:
    最初の区間の`pickup`のうち、最も長いものの始まり
    なければ0
```

小節の番号は常に1から始まり、`pickup`は番号をずらさない。

## 32.2 区間と演奏順

```soraoto
section Verse 4 {
  chords { A | F#m7 | D | E7 | }
  Bass { loop { @8 root2:8 | } }
}
section Chorus 4 {
  chords { D | E | A | F#m7 | }
  Bass { loop { @8 root2:2*4 | } }
}
arrangement { Verse Chorus*2 Verse Chorus(key: +2) }
```

曲には、区間が1つ以上必要である。

区間の長さ:

```text
section 名前 N:
    N小節。N >= 1
section 名前:
    `loop`を除いた、最も長いパート、`chords`、曲線の小節数
    決まらなければコンパイルエラー
```

- パートが区間より長いとコンパイルエラーとする。短いとき、残りは無音とし、警告する。
- 同じ区間に、同じ名前のパート、または同じ対象の曲線を2回書くとコンパイルエラーとする。
- 区間のパートの名前は、`track`でなければならない。リニアなトラック(§41.1)のパートは書けない。

`arrangement`は、演奏する区間を順に並べる。省くと、`section`を書いた順に1回ずつ演奏する。2つ以上書くとコンパイルエラーとする。

| 書き方 | 意味 |
|---|---|
| `Chorus*2` | 全部で2回演奏する |
| `Chorus(key: +2)` | 2半音上げて演奏する |
| `Verse(lyrics: 2)` | 2番の歌詞を使う(§39.8) |

`key`は-24から24の整数とする。音符とコード、`KeyContextV1.tonic`、弦とフレットのフレットを移す。ドラムと音声クリップは変えない。フレットが楽器の範囲を越えるとコンパイルエラーとする。

演奏する区間ごとに、次を作る。

```text
StructureSectionV1 {
    name: String
    occurrence: UInt32
    transpose: Int
    lyrics: UInt32

    start_bar: UInt32
    bars: UInt32

    start: MusicalTime
    end: MusicalTime
}
```

規則:

```text
occurrence:
    同じ名前の区間の、0からの番号
lyrics:
    既定は1

最初のstart_bar = 1
start_bar = previous.start_bar + previous.bars
```

`start/end`はMeter Map(§33.2)から解決する。区間の範囲は`[start, end)`とする。

## 32.3 曲の終わり

```text
arrangement_end = 最後に演奏する区間のend
```

エフェクトの余韻は編曲の長さに含めず、描画の余韻の規則(§52.1)で扱う。

## 32.4 派生

```soraoto
section Chorus 2 {
  chords { D | E | }
  Lead { @8 a4:8 | b4:8 | }
  Keys { loop { @8 chord:8 | } }
}
section LastChorus = Chorus {
  Lead { bar 2 { @8 e5:8 | } }
  Keys { }
  Lead.gain: +2db
}
section Bridge 2 {
  chords = Chorus.chords
  Lead = Chorus.Lead
  Keys = Lead |> Transpose(12st)
}
```

`section 名前 = 元 { ... }`は、元の区間のすべての内容を写し、書いたものだけを差し替える。

- 差し替えの単位は、パート、曲線、`chords`、歌詞の番、区間の`tempo`、`meter`、`let`とする。
- `bar`だけを書いたパートは、元のパートの指定した小節だけを差し替える。元のパートの`|>`は残る。
- 空のパート`Keys { }`は無音とする。
- 長さは元と同じとし、書けない。元の派生も書けるが、循環はコンパイルエラーとする。

`名前 = 元`は、パートの内容を写す。

```text
区間.パート、区間.chords:
    別の区間の内容
パート:
    同じ区間の別のパートの内容
chords:
    同じ区間のコード。Macroが必要(§15)
```

写すのは、元のパートの`|>`まで済ませる前の、書かれた内容と`|>`の並びである。`root`と`chord`は写した先のコードで決まる。元のTrackの`apply:`と`humanize`は写さない。循環はコンパイルエラーとする。

---

# 33. テンポ / 拍子 / 調

曲の既定値は最上位に、区間だけの値は区間に書く。

```soraoto
tempo: 126
meter: 4/4
key: A.major

section Verse 4 { Lead { loop { @4 a4 b c#5 d | } } }
section Bridge 2 { meter: 3/4  Lead { loop { @4 a4 b c#5 | } } }
section Ending 2 { tempo { 126 -> 80 | % | }  Lead { @4 a4:4 | ~ | } }
```

区間の値は、その区間の終わりで曲の値に戻る。

- `tempo`は、一定の値か、§47の曲線で書く。曲線の値はBpmとし、`~`は直前の値を保つ。
- `meter`は、区間の途中では変えられない。
- 調は曲に1つとし、演奏順の`key`(§32.2)で移る。

## 33.1 Tempo Map

曲と、演奏する区間ごとの`tempo`から、次の並びを作る。

正規の形:

```text
TempoSegmentV1 {
    start: MusicalTime
    end: MusicalTime

    start_bpm: Bpm
    end_bpm: Bpm

    curve:
        step
        linear
        ease_in
        ease_out
        ease_in_out
}
```

規則:

```text
segments sorted by start
no overlap
start < end
BPM > 0
```

一定の値は`start_bpm = end_bpm`、`curve = step`の区間とする。曲線の`A -> B`は1つの区間とし、`curve`は§47.2の変わり方とする。

ランプの区間は半開とする。

```text
[start, end)
```

`pickup`の部分のテンポは、1小節目の先頭のテンポとする。

### テンポの曲線の評価

次のように置く。

```text
u =
    (beat - start_beat)
    / (end_beat - start_beat)
```

`u`は`0..1`とする。

曲線の形は§62.20を使う。

```text
v = curve(u)

bpm(beat) =
    lerp(start_bpm, end_bpm, v)
```

音楽の拍から秒への変換:

```text
seconds(a,b) =
    integral from beat=a to b of:
        60 / bpm(beat) dbeat
```

HostまたはCompilerの数値積分は、時間軸のサンプルの位置を、次の誤差以内で求めなければならない。

```text
<= 0.25 sample error
```

プロジェクトのサンプルレートでの値とする。

`step`の積分は、一定テンポの正確な算術とする。`linear`では、解析的な対数の積分を使ってよい。ease系の曲線では、誤差の上限を満たす、決定的な適応積分を使ってよい。

## 33.2 Meter Map

演奏する区間ごとの`meter`(なければ曲の`meter`)から、次の並びを作る。

正規の形:

```text
MeterPointV1 {
    bar: UInt32
    at: MusicalTime
    numerator: UInt16
    denominator: UInt16
}
```

規則:

```text
bar >= 1
numerator >= 1
denominator power-of-two in 1..64
strictly increasing bar
meter changes only at bar boundaries
```

四分音符の拍で表した小節の長さ:

```text
bar_beats =
    numerator * 4 / denominator
```

小節の位置は順に解決し、Meter Mapだけに依存する。Tempo Mapには依存しない。

## 33.3 Key / Scale Map

曲の`key`と、演奏する区間ごとの`key`の移調から、次の並びを作る。移調した区間では、`tonic`を同じ半音数だけ移す。

正規の形:

```text
KeyContextV1 {
    tonic: PitchClass
    scale_mask: UInt16
    name: String
}

KeyPointV1 {
    at: MusicalTime
    key: KeyContextV1
}
```

`scale_mask`は、主音からのピッチクラスの差を保存する。

```text
bit 0  = unison
bit 1  = minor second
...
bit 11 = major seventh
```

ビット0は必須とする。

標準の音階の登録簿:

```text
major:
    0 2 4 5 7 9 11

minor / natural_minor:
    0 2 3 5 7 8 10

harmonic_minor:
    0 2 3 5 7 8 11

melodic_minor:
    0 2 3 5 7 9 11

dorian:
    0 2 3 5 7 9 10

phrygian:
    0 1 3 5 7 8 10

lydian:
    0 2 4 6 7 9 11

mixolydian:
    0 2 4 5 7 9 10

locrian:
    0 1 3 5 6 8 10

major_pentatonic:
    0 2 4 7 9

minor_pentatonic:
    0 3 5 7 10

chromatic:
    0..11
```

`A.minor`は`A.natural_minor`の別名とする。

Keyの点は段階的な変化である。

ローマ数字とナッシュビルの和声の解決では、各コードの開始で有効なKeyContextV1を使う。

---

# 34. Track

`track`は、音源とミックスの設定を持つ。音符は`section`に書く。

```soraoto
track Lead {
  sound: SoraotoSynth.mono_lead { portamento: 25ms }
  gain: -8db
  pan: -0.1
  effects { ChannelStrip { hpf_freq: 110hz } }
  send { Room: -13db }
}
track LeadDouble = Lead { pan: 0.3 }

section Chorus 1 {
  Lead { @8 c5:2 d e f:2 _:2 | }
  LeadDouble = Lead
}
```

正規の形:

```text
TrackV1 {
    id: String
    name: String

    gain: Db = 0db
    pan: Pan = 0

    channel_layout: ChannelLayout?

    instrument: PluginRef?
    shared_instrument: InstrumentRef?
}
```

## 34.1 設定

| 項目 | 書ける所 | 内容 |
|---|---|---|
| `sound` | track、instrument | 音源。trackでは共有音源(§34.4)の名前も書ける |
| `performance` | track | 奏法の系統(§35.1) |
| `gain`、`mute` | 全部 | 音量とミュート |
| `pan`、`balance`、`width` | 全部 | 位置と幅(§4) |
| `effects { ... }` | 全部 | エフェクトの並び(§34.2) |
| `send { ... }` | master以外 | センド(§46.3) |
| `outputs { ... }` | track、instrument | 音源の出力の行き先(§46.2) |
| `duck { ... }` | 全部 | ほかの音に合わせて音量を下げる(§44) |
| `modulate { ... }` | 全部 | LFOやエンベロープによる変化(§48) |
| `apply` | track、group | Macro(§19) |
| `humanize { ... }` | track | 揺らぎ(§34.5) |
| `audio { ... }`、`takes { ... }` | track | 曲の先頭からの位置に置く音声(§41.1) |
| `same_key` | instrument | 同じ鍵の扱い(§34.4) |

- ほかの項目、書けない所の項目、同じ項目の2回目は、コンパイルエラーとする。
- `sound`のないtrackをオーディオトラックとする。音声クリップだけを鳴らせ、音符を書くとコンパイルエラーとする。
- `sound`のあるtrackに音声クリップ(§41)を書くと、コンパイルエラーとする。共有音源(§34.4)を鳴らすtrackも同じである。
- 音源は、対応するイベント入力と音声出力を公開しなければならない。
- `gain`、`mute`、`pan`、`balance`、`width`は、オートメーションできる、Hostの標準のパラメータとする。

`track 名前 = 元 { ... }`は、元のtrackの設定を写し、書いた項目を差し替える。ブロックは、中身全体を差し替える。音符、オートメーション、`audio`、`takes`は写さない。循環はコンパイルエラーとする。

## 34.2 音源とエフェクトの指定

```text
名前
名前.プリセット
名前 { 項目: 値 ... }
名前.プリセット { 項目: 値 ... }
```

- 値は、プリセットの値、なければPluginの既定値から始め、書いた項目で上書きする。
- 項目は、Pluginのパラメータの`path`とする。`filter { cutoff: 2khz }`は`filter.cutoff`と同じである。
- 値の型は、パラメータの型に合わせる。列挙値は名前だけを書く。
- 内蔵の音源とエフェクトはimportしない。外部のPluginは`import plugin`(§51.6)で読み込む。同じ名前なら、importしたものを使う。
- 未知の名前、プリセット、項目、範囲の外の値は、コンパイルエラーとする。

`effects { ... }`は、書いた順に直列につなぐ。`$名前`で`effects`か音源・エフェクトの`let`を差し込める。

## 34.3 音の重なり

1つのtrackの中の声部、`pickup`、`free`の音は、Streamの正規の順序(§19.4)でまとめて鳴らす。

同じtrackの音声クリップは加算する。ただし、comping(§64.10)が1つのtakeだけを選ぶときを除く。

単音にするための暗黙の競合の解決は行わない。単音の動作は、受け取る音源か奏法の系統が担当する。

## 34.4 共有音源

複数のtrackから1つの音源へ入力するには、最上位に`instrument`を宣言し、trackの`sound`で指す。

```soraoto
instrument Grand {
  sound: SoraotoSynth.concert_grand
  gain: -6db
  send { Hall: -12db }
}
track RightHand { sound: Grand }
track LeftHand { sound: Grand }
bus Hall { effects { Reverb.hall { mix: 1.0 } } }

section Verse 1 {
  RightHand { @4 c5 e g e | }
  LeftHand { @1 [c3 g] | }
  LeftHand.sustain { 1 | }
}
```

正規の形:

```text
SharedInstrumentV1 {
    id: String
    name: String

    instrument: PluginRef

    gain: Db = 0db
    pan: Pan = 0
    balance: Balance?
    width: Width?

    same_key:
        merge
        independent = merge
}
```

trackの`sound`に音源を直接書くと、そのtrack専用の実体を作る。同じ音源を書いても、自動的に共有することはない。

### 音の経路

共有音源は、trackと同じ信号の流れ(§46.1)で、エフェクト、gain、pan/balance/width、センド、main outputを持つ。オートメーション、モジュレーション、`duck`の元には、音源の名前を書く。

共有音源を指すtrackはイベントだけを出し、音声の出力を持たない。次はコンパイルエラーとする。

```text
そのtrackの中:
    gain、mute、pan、balance、width、effects、send、outputs、duck、modulate
    音声クリップ
そのtrackの名前を書く所:
    `duck`の元
    ペダル以外のオートメーション
    ステムの描画
```

trackごとの音量の差は、音の強さで表す。`group`の中に置いても、音は共有音源の経路を通る。

### trackごとに効くもの

| 項目 | 規則 |
|---|---|
| 編集画面のミュートとソロ | そのtrackの音符だけを止める。ペダルは止めない |
| ピッチベンドと音符ごとの表情 | そのtrackの音符だけに効く |
| ペダル(`sustain`、`sostenuto`、`una_corda`、`half_pedal`) | 指している全trackの値の最大を音源へ送る |
| その他の、音源全体に効くCC | コンパイルエラー。音源のオートメーションで書く |

### 同じ鍵

`same_key`は、同じ高さの音が重なったときの扱いを決める。

```text
merge:
    one physical key

    struck together:
        one note
        velocity = maximum
        end      = latest

    struck while held:
        the held note ends right before the new note
        new end = latest of both ends

independent:
    every note sounds on its own
```

`merge`は、1つのtrackの中の音にも適用する。編集画面でミュートしたtrackの音は数えない。

省略したときは`merge`とする。音源の種類や名前で変えてはならない(MUST NOT)。

### グラフへの変換

共有音源は、音声のチャンネルを表す`TrackNodeV1`と、`role = instrument`の`PluginNodeV1`になる。指しているtrackは`output_layout = null`の`TrackNodeV1`になり、それぞれの`event_out`から、音源のイベント入力busへ`EventEdgeV1`でつなぐ。イベントは§42.14の順序で統合する。

## 34.5 `humanize`

```soraoto
track Hat { sound: SoraotoDrums.pop  humanize { timing: 3ms  velocity: 0.06  seed: 23 } }
```

```text
HumanizeV1 {
    timing: Time | BeatDuration = 0
    velocity: Norm = 0
    seed: UInt64 = 0
}
```

計算は標準Macroの`Humanize`(§19.8.1)と同じで、必ず最後に掛ける(§19)。ロールとフラムを展開した後の打点が、それぞれのEventIdで独立に揺れる。区間の一部だけを揺らすときは、`|> Humanize(...)`を使う。

---

# 41. 音声クリップ

```soraoto
track VocalAudio { gain: -3db }
section Verse 2 {
  VocalAudio {
    audio {
      1.1 "audio/verse.wav" { gain: -2db  fade_in { duration: 5ms } }
      2.3+1/16 "audio/shout.wav"
    }
  }
}
```

`audio`と`takes`(§64.10)は、オーディオトラック(`sound`のないtrack、§34.1)のパートか、オーディオトラックそのもの(§41.1)にだけ書ける。

位置は`free`(§10.6)と同じ`小節.拍`で書く。続けて、ファイルのパス(§51.1)と、クリップの設定を書く。設定の項目と意味は§64とする。

パートでは、クリップの始まりは区間の中になければならない。終わりは区間を越えてよく、曲の終わりより後は余韻として扱う。余韻の上限(`tail_limit`)はクリップにも効く。

- 同じトラックで重なったクリップは、すべて加算する。自動のクロスフェードはしない。いくつかのテイクから選んでつなぐには、`takes`を使う。
- `mute: true`のクリップは鳴らない。位置と設定はそのまま残る。
- ファイルの途中で切った端には、雑音を防ぐごく短いフェードが付く(§64.9)。
- テンポが変わっても、音声の速さと高さは変わらない。クリップの始まりだけが、その拍の時刻に合う。`source_tempo`(§64.5)か`warp`(§64.6)を書いたクリップだけは、曲のテンポに合わせて伸縮する。このときも高さは変わらない。
- 曲や区間の移調(`key`、`transpose`)は、音声の高さを変えない。クリップの高さを変えるのは、クリップの`transpose`(§64.7)だけである。

## 41.1 リニアなトラック

`track`に直接`audio`か`takes`を書いたtrackを、リニアなトラックとする。音声は区間に属さず、曲の先頭からの位置に置く。

```soraoto
track Vocal {
  gain: -2db
  audio {
    4.4+1/8 "audio/verse-1.wav"
    12.1 "audio/verse-2.wav" { fade_out { duration: 20ms } }
  }
}
section Verse 8 { }
arrangement { Verse*2 }
```

位置の`小節.拍`は、§41のパートと同じ書き方で、次のとおりに数える。

```text
小節:
    演奏する順に並べた曲の、1から始まる番号(§32.1、start_bar)
    2回演奏する区間は、2回分を数える
拍:
    その小節の拍子で、1から数える
```

- `audio`と`takes`は、1つのtrackにそれぞれ1回まで書ける。両方を書いてよく、鳴る音は加算する。
- 中身のない`audio { }`だけを書いたtrackも、リニアなトラックとする。
- リニアなトラックのパートを区間に書くと、コンパイルエラーとする。区間の曲線(§47)の対象にはできる。
- クリップと`comp`の行の位置が曲の始まり(§32.1)より前にあると、コンパイルエラーとする。
- 区間の境目は、音に影響しない。境目をまたぐクリップは、切れずに鳴る。
- `length`の`bars`、`source_tempo`、`warp`は、曲の同じ位置に置いたパートのクリップと同じに働く。

曲の終わり(`arrangement_end`)から後の位置には、次の規則を使う。区間を外しても、置いた音声が誤りにならないようにするためである。

```text
小節と拍:
    最後に演奏する区間の、最後の拍子が続くとして数える
始まりがarrangement_end以後のクリップ:
    鳴らさず、曲の終わりも延ばさない。警告する
arrangement_endより前に始まるクリップ:
    パートのクリップと同じく、終わりは余韻として扱う
arrangement_end以後のcompの行:
    書いた位置で効く。誤りにしない
```

曲の先頭からの位置が同じなら、パートに書いた音声と、リニアなトラックに書いた音声は、同じに鳴る。

---

# 42. 音声 / イベント / 制御のグラフ

コンパイラは、リアルタイムの実行の前に、書かれたProjectを型付きの`ResolvedGraphV1`へ変換する。

```text
Composition / Performance IR
    ↓
Track / Bus / Component lowering
    ↓
ResolvedGraphV1
    ↓
Plugin binding / standard processors
    ↓
Runtime scheduler
```

## 42.1 グラフのschema

```text
ResolvedGraphV1 {
    nodes: List<GraphNodeV1>
    edges: List<GraphEdgeV1>

    master_node_id: String
}
```

両方の一覧は、直列化の前に、安定したIDのバイト順で並べる。

`GraphNodeV1`は、閉じたタグ付きの共用体とする。

```text
GraphNodeV1 =
    TrackNodeV1
  | BusNodeV1
  | PluginNodeV1
  | StandardProcessorNodeV1
  | AudioSourceNodeV1
```

`GraphEdgeV1`:

```text
GraphEdgeV1 =
    AudioEdgeV1
  | EventEdgeV1
  | ControlEdgeV1
  | SidechainEdgeV1
```

未知のノードやエッジの種類は、Project IRの版のエラーとする。

## 42.2 グラフの安定したID

グラフのIDは次とする。

```text
32 lowercase hex characters
128-bit prefix of domain-separated SHA-256
```

ソースに書かれたオブジェクト:

```text
payload =
    Deterministic-CBOR([
        "soraoto-graph-node-v1",
        source_id_bytes,
        node_kind
    ])

node_id =
    lowercase-hex(
        SHA-256(payload)[0..16]
    )
```

Componentが作るノードには、§20.5のComponentの全体IDをそのまま使う。

コンパイラが挿入するノード:

```text
payload =
    Deterministic-CBOR([
        "soraoto-generated-graph-node-v1",
        parent_origin_id,
        purpose,
        ordinal
    ])
```

`purpose`の例:

```text
channel-mixer
sample-format-converter
interleave-converter
send-gain
standard-bypass
feedback-delay
```

`ordinal`は、同じ親と目的で生成したノードの中での、正規の変換の順序による0からの番号とする。

## 42.3 ノードの共通のフィールド

```text
GraphNodeHeaderV1 {
    id: String
    name: String?

    origin:
        source
        component
        generated

    provenance: Provenance?
}
```

`id`は、グラフ全体で一意とする。

### TrackNodeV1

```text
TrackNodeV1 {
    kind: "track"
    header: GraphNodeHeaderV1

    input_layout: ChannelLayout?
    output_layout: ChannelLayout?     // null: event-only track (§34.4)

    gain: Db
    pan: Pan?

    balance: Balance?
    width: Width?
}
```

### BusNodeV1

```text
BusNodeV1 {
    kind: "bus"
    header: GraphNodeHeaderV1

    input_layout: ChannelLayout
    output_layout: ChannelLayout

    gain: Db
    balance: Balance?
    width: Width?

    is_master: Bool
}
```

ちょうど1つのBusNodeが、次を持つ。

```text
is_master = true
id = ResolvedGraphV1.master_node_id
```

### PluginNodeV1

```text
PluginNodeV1 {
    kind: "plugin"
    header: GraphNodeHeaderV1

    implementation:
        {
            "kind": "wasm",
            "plugin_id": String,
            "package_digest": String
        }
      | {
            "kind": "external",
            "adapter_id": String,
            "target_id": String
        }

    role:
        instrument
        effect
        generator
        analyzer
        event_effect
        hybrid

    configuration: PluginConfigurationV1
}
```

グラフのノードの安定した`id`が、Pluginの実体を識別する。Hostは`configuration`だけから実体を設定する。

### StandardProcessorNodeV1

```text
StandardProcessorNodeV1 {
    kind: "standard_processor"
    header: GraphNodeHeaderV1

    processor:
        gain
        pan
        balance
        width
        channel_mixer
        eq
        compressor
        limiter
        delay
        standard_bypass
        feedback_delay
        sample_format_converter
        interleave_converter

    config: Value
}
```

`config`は、選んだ処理器の§65の約束に対する検査を通らなければならない。

### AudioSourceNodeV1

```text
AudioSourceNodeV1 {
    kind: "audio_source"
    header: GraphNodeHeaderV1

    asset: AssetRef
    clip_id: String

    output_layout: ChannelLayout
}
```

AudioClipのDSPの意味は引き続き§64とする。このノードは、描画したStreamの、グラフ上の音源としての識別である。

## 42.4 端点

```text
GraphEndpointV1 {
    node_id: String

    port: GraphPortV1
}
```

`GraphPortV1`は、`"kind"`による閉じたタグ付きの共用体とする。

```text
GraphPortV1 =
    {
        "kind": "host",
        "name": String
    }
  | {
        "kind": "plugin_audio_bus",
        "bus_id": UInt32
    }
  | {
        "kind": "plugin_event_bus",
        "bus_id": UInt32
    }
  | {
        "kind": "plugin_parameter",
        "parameter_id": UInt32
    }
  | {
        "kind": "control_output",
        "name": String
    }
```

Hostの標準のportの名前:

```text
audio_in
audio_out
event_in
event_out
control_in
control_out
pre_fader
post_fader
```

対応するノードの種類が定義した名前だけを有効とする。

PluginのbusとパラメータのIDは、結び付けたPluginのdescriptorに存在しなければならない。

## 42.5 AudioEdgeV1

```text
AudioEdgeV1 {
    kind: "audio"
    id: String

    source: GraphEndpointV1
    target: GraphEndpointV1

    layout: ChannelLayout
}
```

元と先は、どちらも音声の端点でなければならない。

宣言した`layout`は、次と等しくなければならない。

```text
source output layout
target input layout
```

明示したChannelMixerがあれば、その後の配置と比べる。

## 42.6 EventEdgeV1

```text
EventEdgeV1 {
    kind: "event"
    id: String

    source: GraphEndpointV1
    target: GraphEndpointV1

    dialect: EventDialect
}
```

元と先の方言が異なるときは、明示のAdapterまたは変換のノードを挿入しなければならない。生のEventEdgeに、暗黙のMIDI変換はない。

## 42.7 ControlEdgeV1

```text
ControlEdgeV1 {
    kind: "control"
    id: String

    source: GraphEndpointV1
    target: GraphEndpointV1

    rate:
        block
        control
        audio
}
```

先は通常、次とする。

```text
plugin_parameter
or
host control_in
```

レートの変換は、対象のパラメータのモジュレーションの能力(§48)に従わなければならない。

## 42.8 SidechainEdgeV1

```text
SidechainEdgeV1 {
    kind: "sidechain"
    id: String

    source: GraphEndpointV1
    target: GraphEndpointV1

    layout: ChannelLayout
}
```

先は、次を持つPluginのAudioBusでなければならない。

```text
direction = input
role = sidechain
```

SidechainEdgeは、AudioEdgeと同じくPDCの対象とする。

## 42.9 エッジのID

ソースに書かれたエッジ:

```text
payload =
    Deterministic-CBOR([
        "soraoto-graph-edge-v1",
        routing_source_id_bytes,
        edge_kind,
        ordinal
    ])
```

ComponentのGraphPatchのエッジ:

```text
payload =
    Deterministic-CBOR([
        "soraoto-component-edge-v1",
        invocation_id,
        graph_patch_operation_index
    ])
```

生成したエッジ:

```text
payload =
    Deterministic-CBOR([
        "soraoto-generated-edge-v1",
        parent_origin_id,
        edge_kind,
        ordinal
    ])
```

すべて次を使う。

```text
lowercase-hex(SHA-256(payload)[0..16])
```

エッジIDの重複はコンパイルエラーとする。

## 42.10 Sendの変換

記述用の`SendV1`(§46)は、不透明な実行時のエッジとしては残さない。

次へ変換する。

```text
source pre/post fader endpoint
    ↓ AudioEdge
Gain standard processor
    ↓ AudioEdge
target Bus
```

生成したGainノードが、sendのgainのパラメータを持ち、安定した生成ノードのIDを持つ。

## 42.11 Pluginの結び付け

Performance/Event IRから音源のPluginへ:

```text
Performance/Event IR
    ↓
Event binding
    ↓
EventEdge
    ↓
Plugin event input bus
    ↓
Plugin audio output bus
    ↓
AudioEdge
```

エフェクト:

```text
AudioEdge
    ↓
Plugin main input bus
    ↓
Plugin process
    ↓
Plugin main output bus
    ↓
AudioEdge
```

## 42.12 検査の順序

コンパイラは次の順に検査する。

```text
1. unique node IDs
2. unique edge IDs
3. endpoint node existence
4. port existence
5. media/domain compatibility
6. channel layout compatibility
7. EventDialect compatibility
8. required Plugin bus connectivity
9. one Master
10. main-route constraints
11. cycle validation
12. PDC/latency graph construction
13. realtime scheduling feasibility
```

どの段階で失敗しても、Resolved Project IRの作成を中止する。

## 42.13 グラフの循環

明示した`FeedbackDelay`の出力を、遅れた依存の境界として扱った後、Audio/Event/Controlのグラフには循環があってはならない。

遅延のない循環:

```text
compile error
```

イベントや制御の循環は、FeedbackDelayでは決して有効にならない。音声の循環だけがこれを使える。ただし、後のABIのmajorの版が、将来の型付きの遅延ノードを明示的に定義したときを除く。

## 42.14 処理の正規の順序

同じ処理の単位の中で、互いに依存しないノード:

```text
sort by node ID unsigned byte order
```

入ってくる音声の加算:

```text
sort by edge ID unsigned byte order
```

イベントの統合:

```text
event sample offset
canonical event-kind priority (§29.6)
source edge ID
event_id
```

この順序は、deterministic_dspモードでは規範とし、それ以外では推奨とする。

---

# 43. チャンネルの形式 / Busの配置

Project IR の channel format は WASM Plugin `ChannelLayout` と同一 model を使う。

```text
speakers
ambisonic
custom
```

標準の別名:

```text
mono
stereo
lcr
quad
5.0
5.1
7.1
7.1.4
```

最大 64 channels / bus。

Host は layout mismatch を暗黙に無視しない。

必要なら ResolvedGraphV1 に explicit `StandardProcessorNodeV1` を挿入する。

```text
ChannelMixer
SampleFormatConverter
InterleaveConverter
```

処理器の正確な約束は§65.2 / §65.9 / §65.10とする。

WASM Plugin ABI は常に planar。

Project internal native processor が interleaved format を使用する場合、Plugin boundary で `InterleaveConverter` を明示的に入れる。

モノラルのtrackでは`pan`を、ステレオのtrackでは`balance`と`width`を書く。

```soraoto
track Voice { pan: -0.2 }
track Pad { sound: SoraotoSynth.warm_pad  balance: 0.0  width: 0.9 }
```

Surround pan / ambisonic spatial operation は channel layout aware processor として表現する。

---

# 44. `duck`

`duck`は、ほかの音が鳴っている間、書いたチャンネルの音量を下げる。

```soraoto
track Drums { sound: SoraotoDrums.pop }
track Bass {
  sound: SoraotoSynth.picked_bass
  duck { Drums.Kick: -6db { attack: 3ms  release: 190ms } }
}
```

```text
元: 量 { 設定 }

元:
    track、instrument、またはtrack.レーン
量:
    Db <= 0db
設定:
    attack: Time
    release: Time
```

1行ごとに、内蔵エフェクト`Sidechain`([標準エフェクト仕様](../../plugins/effects/standard-effects-spec.md)の§5)を1つ、`effects`の後ろに、書いた順に加える。量は`amount`、設定は同名の項目へ渡し、省いた設定はエフェクトの既定値とする。元の信号は、そのチャンネルのPOST_FADER(§46.1)から、`role: sidechain`の入力へつなぐ。

`track.レーン`の信号は、同じ音源でそのレーンの打点だけを鳴らし、同じエフェクトとフェーダーを通した音とする。この信号は、ミックスへ出さない。`outputs`(§46.2)で行き先を分けた打楽器も、この信号に入る。

次はコンパイルエラーとする。

```text
自分自身を元にする
循環する経路を作る(§46.7)
共有音源を指すtrackを元にする
そのtrackが使わないレーンを元にする
```

サイドチェーンの経路は、遅延補正の対象とする。

---

# 45. `StereoDelay`

内蔵エフェクトの1つである。

```soraoto
bus Echo { effects { StereoDelay { time: 1/8d  feedback: 0.35  mix: 1.0  mode: ping_pong } } }
```

```text
StereoDelay {
    time: Time | BeatDuration
    feedback: Norm = 0.35
    mix: Norm = 0.25

    mode:
        stereo
        ping_pong = stereo

    feedback_filter: {
        high_pass: Hz? = null
        low_pass: Hz? = null
    }?
}
```

制約:

```text
0 <= feedback < 1
0 <= mix <= 1
```

`stereo`:

```text
L delay -> L feedback
R delay -> R feedback
```

`ping_pong`:

```text
L delay -> R feedback
R delay -> L feedback
```

wet/dry:

```text
output =
    dry * (1-mix)
    + wet * mix
```

tempo-synced `time` は block 内 tempo change に対して sample-accurate delay target を生成する。

フィードバックのフィルタの順序:

```text
delay output
 -> high-pass if present
 -> low-pass if present
 -> feedback gain
 -> feedback routing
```

---

# 46. 経路 / Send

```soraoto
group Band {
  gain: -1db
  track Guitar { sound: SoraotoSynth.clean_guitar  send { Room: -14db  Echo: -18db pre } }
  track Keys { sound: SoraotoSynth.ep_keys }
}
bus Room { effects { Reverb.plate { mix: 1.0 } } }
bus Echo { effects { StereoDelay { mix: 1.0 } }  send { Room: -20db } }
master { effects { Limiter } }
```

`group`は、中の`track`と`group`の音をまとめるbusである。`bus`は、センドを受けるbusである。

## 46.1 信号の正規の流れ

Trackの音声の経路:

```text
source clips / instrument main output
    ↓
track insert effects
    ↓
PRE_FADER tap
    ↓
track gain
    ↓
track pan / balance / width
    ↓
POST_FADER tap
    ↓
main output routing
```

Bus:

```text
summed inputs
    ↓
bus insert effects
    ↓
PRE_FADER tap
    ↓
bus gain
    ↓
bus pan/balance/width where applicable
    ↓
POST_FADER tap
    ↓
main output routing
```

`Master`は、唯一の最後の音声busであり、main outputを持たない。

## 46.2 主な経路

出力先は、書かれた場所で決まる。

```text
groupの中のtrackとgroup:
    -> そのgroup
最上位のtrack、group、bus、instrument:
    -> Master
共有音源を指すtrack:
    no audio route
Master:
    no default route
```

各track、group、bus、共有音源のmain outputの経路は、ちょうど1つとする。並列の経路にはセンドを使う。

### 音源の出力の行き先

main以外の出力(§25.1の`role: aux`)を持つ音源では、出力ごとに行き先を書ける。

```soraoto
track Drums {
  sound: SoraotoDrums.pop
  outputs { kick: KickBus  snare: SnareBus }
}
bus KickBus { effects { Compressor } }
bus SnareBus { effects { EQ } }
```

```text
outputs { 出力名: 行き先  出力名: 行き先 }
```

- 左には音源の出力の`path`を、右には`bus`か`group`の名前を書く。複数の出力を同じ行き先へ送れる。
- 行き先を書いた出力はmainから除き、書いていない出力はmainに入る。
- 行き先を書いた出力は、書いたチャンネルのinsert effects、gain、pan/balance/width、センド、`duck`、エフェクトのモジュレーションを通らず、行き先のinsert effectsの前で加算する。
- 書いたチャンネルの`mute`とそのオートメーション、演奏する画面のミュートとソロは、行き先を書いた出力にも効く。
- 遅延補正は、すべての出力を対象とする。

次はコンパイルエラーとする。

```text
音源にない出力(ある出力の中の近い名前を示す)
`main`
同じ出力の2回目
`bus`と`group`のほかの行き先
`sound`のないtrack
```

`master { ... }`は1つだけ書ける。省くと、設定のないMasterとする。

## 46.3 Send

```text
send { bus名: 量  bus名: 量 pre }
```

センドは、主な経路を置き換えない。

Schema:

```text
SendV1 {
    source: AudioSourceRef
    target: BusRef

    gain: Db = 0db

    mode:
        pre_fader
        post_fader
}
```

取り出す位置:

```text
pre_fader(`pre`を書いたとき):
    after source inserts
    before source gain/pan

post_fader(既定):
    after source gain/pan
```

センドの量は、取り出した後、先のbusで加算する前に適用する。

先は`bus`でなければならない。1つの元から同じ`bus`へのセンドを2回書くとコンパイルエラーとする。

## 46.4 イベントの経路

曲のソースでは、イベントの経路はtrackからその音源への1つだけである。

音声の端点とイベントの端点を直接つなぐことは、明示の変換ノードがない限り、向きを問わずコンパイルエラーとする。

## 46.5 サイドチェーン

サイドチェーンは、独立したエッジの種類とする。`duck`(§44)が次へ変換する。

```text
AudioEdge source
    -> target Plugin AudioBus(role=sidechain)
```

通常の主な経路が、暗黙にサイドチェーンになることはない。

## 46.6 チャンネル配置

すべてのAudioEdgeで、次が

```text
source output layout
target input layout
```

一致しなければならない。

明示した標準の変換が不一致に対応できるときは、コンパイラが次を挿入する。

```text
ChannelMixer
```

これは、Resolved Project IRに見えるノードとする。

チャンネルを隠れて捨てたり、増やしたりしてはならない。

## 46.7 グラフの妥当性

必須:

```text
all endpoint refs exist
media types match
required Plugin buses connected where required
one main output per Track/Bus
Master unique
```

遅延が1サンプル以上の、明示した`FeedbackDelay`(§31.13)を通すときを除き、循環を禁止する。

経路の宣言の順序は、決定的な加算の順序を決めるときを除き、DSPの結果を変えない。

加算の順序:

```text
incoming edges sorted by stable edge ID
```

Hostは、浮動小数点の加算にこの順序を使い、結果の再現性を高める。

---

# 47. オートメーション

オートメーションは、書かれた、値の曲線である。区間の中に`名前.項目`で書く。

```soraoto section
section Chorus 4 {
  Lead.gain: -2db
  Lead.sound.filter_cutoff { 1.2khz -> 4.5khz ease_in | ~ | 2khz -> 6khz | ~ | }
  Lead.dynamics { mf | % | mf -> f | f | }
  Piano.sustain { 0 | %*2 | @8 1:3 0:5 | }
}
```

## 47.1 対象

| 対象 | 意味 |
|---|---|
| `Lead.gain`、`.mute`、`.pan`、`.balance`、`.width` | Hostの標準のパラメータ |
| `Lead.send.Room` | センドの量 |
| `Lead.sound.項目` | 音源のパラメータ |
| `Lead.effects.名前.項目` | エフェクトのパラメータ |
| `Lead.dynamics` | 音の強さ(§47.3) |
| `Lead.sustain`など | ペダルと楽器の奏法(§35.3) |

`Lead`の所には、`track`、`group`、`bus`、`instrument`の名前を書く。`effects`の中に同じ名前が2つ以上あるときに、その名前を指すとコンパイルエラーとする。

対象は、ちょうど1つの型付きのパラメータへ解決する。Pluginのパラメータには、次が必要である。

```text
automation = sample_accurate
```

`automation = none`ならコンパイルエラーとする。

## 47.2 曲線

`対象: 値`は、区間全体でその値とする。

`対象 { ... }`は、値を順に並べる。

| 書き方 | 意味 |
|---|---|
| `-6db` | その値を保つ |
| `-12db -> -6db` | 直線で変わる |
| `-12db -> -6db ease_in` | 変わり方を付ける。`linear`、`ease_in`、`ease_out`、`ease_in_out`、`step`(§62.20) |
| `~` | 直前の値を保つ |
| `:N`、`@N`、`%`、`( ... \| )*N` | 音符と同じ |

長さ:

```text
`|`を1つも書かない:
    区間全体を、`:N`の比で分ける。省いた`:N`は1
`:N`も有効な`@`もない小節:
    小節を均等に分ける
それ以外の小節:
    `@`の単位(省くと`@4`)で数える。過不足は§7と同じ
```

`|`を書かない曲線に`@`を書くとコンパイルエラーとする。曲線が区間より短いとき、残りは最後の値を保つ。

区間の先頭の`~`は、trackに書いた値を使う。区間が終わると、trackに書いた値に戻る。別の区間の曲線は引き継がない。

真偽値、列挙値、整数のパラメータには、`->`を使えない。

正規の形:

```text
AutomationCurveV1<T> {
    target: ParameterRef
    points: List<AutomationPointV1<T>>
}

AutomationPointV1<T> {
    at: MusicalTime
    value: T
    interpolation:
        step
        linear
        ease_in
        ease_out
        ease_in_out
}
```

演奏する区間ごとの曲線を、1つの対象につき1本にまとめる。

```text
値Aを保つ部分 [s, e):
    point at s: A, step
A -> B [s, e) 変わり方C:
    point at s: A, C
    point at e: B, step
曲線のある区間の終わり:
    次の区間に曲線がなければ、trackに書いた値, step
同じ時刻の点:
    後の部分の点を使う
```

`A -> B step`は、終わりまでAを保つ。

最初の点より前は、trackに書いた値とする。最後の区間の値は、余韻の間も保つ。

## 47.3 `dynamics`

`Lead.dynamics`は、音の強さ(§8)を決める。値は、0から1の数か、§8の強弱記号とする。各音符は、始まりの位置の値を使う。音の途中では変わらない。`Lead`は`track`でなければならない。

## 47.4 型付きの補間の領域

書かれた補間は、Pluginの正規化した領域ではなく、パラメータの**型付きの値の領域**で行う。

例:

```text
800hz -> 4000hz
```

これはHzで補間する。

あるサンプルの型付きの値を求めた後、Hostは、`ParameterDescriptor.scale`によって正規化した`0..1`へ変換する。

したがって、対数の目盛りのパラメータが、書かれた音楽の曲線を黙って変えることはない。

## 47.5 音楽の時間からサンプルの格子へ

書かれた各MusicalTime `t`について:

```text
seconds =
    TempoMap.integrate(project_origin, t)

sample_position_real =
    seconds * sample_rate

sample_index =
    round_ties_even(sample_position_real)
```

弱起の負の時刻も、プロジェクトのサンプルの原点に対して、同じ規則で変換する。

書かれた2つの変化が、同じサンプルへ量子化されたとき:

```text
later canonical automation point wins
```

## 47.6 Pluginの待ち行列への変換

流れ:

```text
DSL Curve
    ↓
typed Automation IR
    ↓
sample-grid evaluation
    ↓
normalize typed parameter value
    ↓
SoraotoParameterPointV1
```

変換:

```text
step curve:
    one point at each transition

linear typed curve + linear parameter scale:
    endpoints are sufficient

all other curve/scale combinations:
    evaluate every affected sample
    and emit the exact sample-grid normalized value
```

Hostが連続する点を損失なくまとめてよいのは、Pluginの定められた補間が、省いたすべてのサンプルを正確に再現するときだけである。

点の容量が足りないとき:

```text
split process block
```

オートメーションの点を捨てたり、許容差で間引いたりしてはならない。

## 47.7 オートメーションと、Pluginから始まる編集

入力のオートメーションでは、次を使う。

```text
SoraotoParameterPointV1.gesture_id = 0
```

PluginまたはHostの対話的な連動する編集は、0以外のgesture ID(§29.3 / §29.6)を使い、書かれた再生用のオートメーションとは分ける。

オートメーションの記録中は、記録したHost/Pluginの編集を型付きのパラメータの値へ戻し、記録の終了後に、書かれた新しいAutomationCurveとする。

---

# 48. モジュレーション

オートメーションは、絶対の基準値である。モジュレーションは、その基準の周りの、リアルタイムの両極性の差分である。

```soraoto
track Lead {
  sound: SoraotoSynth.mono_lead
  modulate { sound.filter_cutoff: 500hz { lfo: sine  rate: 1/8 } }
}
```

```text
対象: 量 { 元の設定 }
```

対象は§47.1の表から、`dynamics`と楽器の奏法を除いたもので、先頭の`Lead.`を付けずに書く。

正規の形:

```text
ModulationBindingV1 {
    target: ParameterRef
    source: ModulationSource
    amount: Value
}
```

## 48.1 能力

パラメータのdescriptorの`modulation.kind`:

```text
none
control
audio
```

`none`のパラメータをモジュレーションの対象にすると、コンパイルエラーとする。

`control`には、次が必要である。

```text
max_quantum_samples >= 1
```

`audio`では、プロジェクトの音声の1フレームにつき1サンプルを使う。

## 48.2 LFO

```text
{ lfo: sine  rate: 1/8  phase: 0 }
```

Schema:

```text
LfoSourceV1 {
    shape:
        sine
        triangle
        saw
        square
        sample_hold

    rate:
        Hz | BeatDuration

    phase: Norm = 0

    seed: UInt64?
}
```

`rate: Hz`:

```text
cycles per second
```

`rate: BeatDuration`:

```text
one LFO cycle per specified musical duration
tempo-synchronized sample accurately
```

位相:

```text
p = fractional(cycle_position + phase)
0 <= p < 1
```

波形の出力は`-1..1`とする。

```text
sine:
    sin(2*pi*p)

triangle:
    1 - 4*abs(p - 0.5)

saw:
    2*p - 1

square:
    -1 for p < 0.5
    +1 otherwise

sample_hold:
    2 * rand(seed, ("lfo-sample-hold", cycle_index)) - 1
```

`sample_hold`には`seed`が必要である。ほかの波形は`seed`を無視する。

LFOの位相は、次で初期化する。

```text
project transport epoch start
```

トランスポートの移動や不連続では、プロジェクトの絶対の音楽の位置またはサンプルの位置から位相を計算し直す。前の処理ブロックの履歴には依存しない。

## 48.3 エンベロープ

```text
{ envelope { attack: 10ms  decay: 100ms  sustain: 0.7  release: 200ms } }
{ envelope { attack: 10ms  decay: 100ms  sustain: 0.7  release: 200ms  trigger: single } }
```

Schema:

```text
EnvelopeSourceV1 {
    attack: Time
    decay: Time
    sustain: Norm
    release: Time
    trigger: multi | single = multi
}
```

これは、持ち主のトラックの音符のStreamで駆動する、全体で1つのADSRである。

```text
first active NoteOn:
    start/retrigger attack from current envelope value

additional NoteOn while notes active:
    trigger multi:
        retrigger attack from current value
    trigger single:
        continue unchanged

when active note count becomes 0:
    enter release

attack:
    linear current -> 1

decay:
    linear 1 -> sustain

sustain:
    held until release

release:
    linear current -> 0
```

`trigger`は、アタックを始める音符を選ぶ。

- `multi`: すべての音符が始める。
- `single`: 鳴っている音符がないときに始まる音符だけが始める。`release`の途中で始まる音符も、これに当たる。

音符の終わりと別の音符の始まりが同じ時刻のときは、その間に`release`へ入らない。`single`では、続いているとみなし、アタックを始めない。同じ時刻に始まる複数の音符は、1回だけアタックを始める。

時間はすべて0以上とする。音符やイベントのStreamを持たないトラックは、このエンベロープを使えない。

共有音源(§34.4)に書いたエンベロープは、それを指す全trackの音符を合わせたStreamで駆動する。音符を持たない`group`、`bus`、`master`では、コンパイルエラーとする。

## 48.4 参照による元

ComponentのGraphPatchは、制御の出力を元にできる。曲のソースには書けない。

サンプルごとに、有限の両極性のスカラーを1つ作る、ControlEdgeの元へ解決しなければならない。

```text
-1..1
```

範囲外の値は、範囲に収める。

## 48.5 量

正規化したパラメータへの、単位のない量:

```text
amount = Norm
```

型付きの量:

```text
cutoff base = 1000hz
amount = 500hz
```

`-1..1`の元`m`について:

```text
typed_target =
    base + m * amount

normalized_delta =
    normalize(clamp_to_parameter_range(typed_target))
    - normalize(base)
```

最終値:

```text
normalized_final =
    clamp(
        normalized_automation_base
        + sum(all normalized modulation deltas),
        0,
        1
    )
```

複数のモジュレーションの元は、結び付けの安定したIDの順に加算する。

## 48.6 制御レートへの変換

対象:

```text
modulation.kind = control
```

Hostの刻み:

```text
q =
    min(
        descriptor.max_quantum_samples,
        PluginConfig.control_quantum_samples
    )
```

Hostは、刻みの境界ごとに元を読み、得られた最終の正規化した値を、`SoraotoParameterPointV1`として出す。

パラメータの補間が線形なら、Pluginが刻みの点の間を補間する。段階なら、値は各刻みの境界で変わる。

## 48.7 オーディオレートへの変換

対象:

```text
modulation.kind = audio
```

Hostは、1つの対象へのすべての元を、1つの`SoraotoModulationBufferV1`へ先にまとめる。

バッファの各サンプル:

```text
-1..1 source-domain signal
```

`depth_norm`は、1つの対称な正規化した量で表せるときだけ、正規化した深さを運ぶ。型付き、非線形、複数の元のモジュレーションでは、Hostが最終の正規化した差分をバッファに先に計算し、次を設定する。

```text
depth_norm = 1
```

サンプルごとのモジュレーションのイベントが、Audio Threadでメモリを確保したり、待ったりしてはならない。

---

# 51. Asset / 外部のPlugin

## 51.1 音声ファイルの指定

`audio { }`のパスと、Pluginの資源のパスは、書いたモジュールのフォルダからの相対で解決する。曲が外部のassetの最上位を明示的に許可しない限り、曲の最上位のフォルダの中にとどまらなければならない。

コンパイラは、ファイルのバイト列をそのまま読み、次を登録する。

```text
AssetEntryV1 {
    ref: AssetRef

    source_uri: String
    byte_size: UInt64

    media_type: String

    audio: AudioAssetInfoV1?
}
```

`AssetRef`は§20.5のとおりとする。

```text
sha256:
    SHA-256 of exact file bytes

logical_name:
    null
```

PluginのURIの正規の形:

```text
asset://<64-lowercase-hex-sha256>
```

バイト列が変わらなければ、Projectを移動してもassetの識別は変わらない。

## 51.2 Assetの解決

```text
1. resolve file
2. read exact bytes
3. compute SHA-256
4. register/deduplicate AssetEntryV1 by content hash
```

異なるパスから参照しても、内容が同じなら、`sha256`による識別は同じである。

曲のコンパイル入力のdigestには、解決したすべてのassetの内容のハッシュを含める。そのため、キャッシュの有効性は、時計やファイルの時刻に依存しない。

存在しない、または読めないパスは、コンパイルエラーとする。

## 51.3 音声のassetのメタデータ

```text
AudioAssetInfoV1 {
    sample_rate: Hz
    channel_layout: ChannelLayout

    frames: UInt64

    sample_encoding:
        pcm_s16
        pcm_s24
        pcm_s32
        float32
        float64
        flac
}
```

長さ:

```text
seconds =
    frames / sample_rate
```

復号したサンプルは、すべて、オフラインと参照の処理では有限の正規化したFloat64のサンプル値へ、実行時にはFloat32/Float64のグラフの形式へ変換する。

整数PCMの対応:

```text
signed_min -> -1.0
0          ->  0.0
signed_max -> signed_max / 2^(bits-1)
```

したがって、正の最大の整数は+1.0よりわずかに小さく、2の補数のPCMの標準の正規化と一致する。

## 51.4 必須の音声の復号

適合するSoraoto DSLの実装は、すべて次に対応する。

```text
RIFF/WAVE
RF64/WAVE

PCM:
    16-bit
    24-bit
    32-bit signed integer

IEEE float:
    32-bit
    64-bit
```

必須のチャンネルのメタデータ:

```text
mono
stereo
WAVE_FORMAT_EXTENSIBLE speaker mask layouts representable by ChannelTag
```

任意の復号の機能として、次を加えてよい。

```text
FLAC
AIFF/AIFC
AAC
MP3
Opus
other
```

現在のHostが対応しない任意の媒体の種類は、コンパイルまたは読み込みのエラーとし、黙って置き換えない。

可逆の形式では、復号したPCMが、形式の仕様による正確な符号化済みのサンプル値を表さなければならない。非可逆の復号について、独立したライブラリの間でのサンプル単位の一致は求めない。時間軸、フレーム数、チャンネルのメタデータの意味は必須とする。

## 51.5 Assetの完全性

DSLをコンパイルし、参照するassetを解決するとき:

```text
actual SHA-256 != AssetRef.sha256
    -> asset integrity error
```

assetがないとき:

```text
compile error
```

Hostは、候補のバイト列が必要なハッシュと一致するときだけ、見つからないソースのパスを結び直してよい。ファイル名だけによる結び直しは禁止する。

## 51.6 Pluginのパッケージのimport

```soraoto
import plugin MySynth from "./plugins/MySynth.soraotoplug"
import plugin TinySynth from "./plugins/tiny-synth.wasm"
import plugin SuiteSynth from "./Suite.soraotobundle#net.vendor.soraoto-synth"
import plugin Singer from net.vendor.singer
```

順に、資源を持つPlugin、単独のバイナリ、Bundle、検索パスから探すPluginである。引用符で囲んだものは場所、囲まないものはPluginの`id`とする。パッケージの形式とdigestは§22.1とする。

### 検索パス

検索パスは、HostがPluginを`id`で探す場所の並びである。場所とその順序は、Hostが決める。曲には含めない。

- Hostは、場所を順に調べる。1つの場所の中では、`<id>.soraotoplug`、`<id>.wasm`の順に探し、最初に見つかったものを使う。
- 見つかったPluginの記述子の`id`が、書いた`id`と違うときは誤りとする。続きを探さない。
- どこにもないときは、`id`を示す誤りとする。別のPluginで代用しない。
- `Plugins`フォルダを持つHostは、これを検索パスに含めなければならない(MUST)。
- 音源サーバーの音源は、検索パスに含めない。

### インストール済みのPlugin

Hostは、利用者が取り込んだPluginを`Plugins`フォルダで管理できる。形式は、`.wasm`と`.soraotoplug`とする。合成器を持つPluginは、Hostが示す追加プラグインの一覧にあるSHA-256と一致する場合を除き取り込めない(§31.16)。曲からは、`id`だけを書くか、`./Plugins/`に続けて`id`と拡張子を書く。

```soraoto
import plugin Singer from net.vendor.singer
import plugin Singer2 from "./Plugins/net.vendor.singer.soraotoplug"
```

- どちらの書き方でも、Hostは`id`で探す。拡張子は`.wasm`か`.soraotoplug`とし、取り込んだものと違っていてもよい。
- 1つの`id`には、1つのPluginだけをインストールできる。更新すると、使っている曲は新しい版で鳴る。
- ないか、利用者が無効にしているときは、そのことを示す誤りとする。別のPluginで代用しない。
- Hostは、取り込むとき、コードを動かさずに、記述子、import、パッケージ(§22.1)を検査する。
- インストール済みのPluginは、専用のメモリ(§22.2.1の`isolated`)で動かす。

Hostに付属する標準のPluginは、`import`なしで名前で使う。Hostは、これを`Plugins`フォルダへ自動でダウンロードし、保存したものを使ってよい。そのときは、Hostの一覧にあるSHA-256との一致を、使う前に確かめる。

Hostは、標準のPluginとは別に、利用者が任意で取得できる「追加プラグイン」の一覧を示してよい。追加プラグインは利用者が選んだときにだけ取得し、SHA-256を確かめて`Plugins`フォルダへ保存する。自動でダウンロードしてはならない(MUST NOT)。追加プラグインは、曲からほかのインストール済みのPluginと同じ書き方で使い、まだ入っていない追加プラグインを使う曲を開いたときは、自動でダウンロードせず、未導入であることと入手方法を示す。一覧のSHA-256と一致するファイルは、利用者が手元から取り込んだ場合も合成器(§31.16)の実行を許してよい。

Hostは、`Plugins`の中を「標準」と「ユーザー」に分けて示す。「標準」には自動でダウンロードしたPluginだけを入れ、いつでも取り直せるため、ほかの端末やクラウドへのバックアップに含めない。利用者が取り込んだPlugin、追加プラグイン、枠のファイル、ユーザープリセットは「ユーザー」に入れ、バックアップの対象とする。標準のPluginに利用者が追加したファイルとプリセットも「ユーザー」に入れる。曲に書く場所は、この分け方で変わらない。

### 音源サーバーの音源

このコンピューターの音源サーバー(§71)の音源は、`server:`に続けて`id`を書く。

```soraoto
import plugin Voicevox from "server:voicevox"
```

- 書いたサーバーの場所や鍵を、曲に含めない。
- サーバーにつながらないときは§71.7に従う。別のPluginで代用しない。1度も見たことのない音源は、そのことを示す誤りとする。

---

# 52. 描画 / 書き出し

## 52.1 音声ファイルの描画

```soraoto
render Main {
  format: wav
  sample_rate: 48khz
  bit_depth: 24bit
  normalize: off
}
```

`sample_rate`と`bit_depth`を省くと、曲の値を使う。

Schema:

```text
RenderV1 {
    name: String

    format:
        wav
        flac
        wavpack
        = wav

    sample_rate: Hz
    bit_depth: BitDepth

    normalize:
        off
        overload_only
        on
        = off

    dither:
        none
        tpdf
        = tpdf
    dither_seed: UInt64 = 0

    deterministic_dsp: Bool = false

    tail_limit: Time = 10s

    tracks: List<Name>?          // 書くと、ステムの描画(§52.5)になる
    tap:
        post_fader
        pre_fader
        pre_effects
        = post_fader
}
```

`format`は、ファイルの形式を決める。どれも可逆で、同じサンプルを持つ。非可逆の形式は`format`に書けない。

`format: flac`で、使うビット深度(省いたときは曲の値)が`32bit`なら、コンパイルエラーとする。FLACは浮動小数点を持たないためである。

`tracks`のない`render`は、曲全体を1つのファイルにする。`tap`は`tracks`と一緒にだけ書け、`tracks`がなければコンパイルエラーとする。

描画の区間:

```text
project_start
through
arrangement_end + required finite tails
```

余韻が無限のPlugin:

```text
render at most tail_limit after arrangement_end
```

`tail_limit >= 0`。

すべてのPluginを、次で設定する。

```text
process_mode = offline
```

Audio/Event/Automation/Sidechain/PDCの意味は、リアルタイムのグラフの意味と同じままとする。

## 52.2 サンプルの形式

| `format` | 入れ物 | ビット深度 | 拡張子 |
|---|---|---|---|
| `wav` | RIFF/WAVE、RF64 | 16、24、32 | `.wav` |
| `flac` | FLAC(RFC 9639) | 16、24 | `.flac` |
| `wavpack` | WavPack(バージョン4と5の形式、可逆) | 16、24、32 | `.wv` |

曲の情報(§32)は、FLACではVorbis Comment、WavPackではAPEv2のタグとして入れる。空の情報は入れない。`comment`などを入れるかは、書き出す側が選んでよい。WAVには入れない。

| 曲の情報 | Vorbis Comment | APEv2 |
|---|---|---|
| `title` | `TITLE` | `Title` |
| `artist` | `ARTIST` | `Artist` |
| `composer` | `COMPOSER` | `Composer` |
| `genre` | `GENRE` | `Genre` |
| `copyright` | `COPYRIGHT` | `Copyright` |
| `comment` | `COMMENT` | `Comment` |

ステム(§52.5)の`title`は、`曲名 - channelの名前`とする。曲名がなければ、channelの名前だけとする。情報の有無で、サンプルを変えてはならない。

FLACとWavPackを復号したサンプルは、同じ設定のWAVのサンプルと、すべてのビットが等しい。WavPackの32ビットは浮動小数点とし、最大値を超えた値も保つ。圧縮の強さは、サンプルを変えないため、定めない。

WAVのサンプル:

```text
16bit:
    signed little-endian PCM

24bit:
    signed little-endian PCM

32bit:
    IEEE-754 little-endian float
```

WAVの入れ物:

```text
RIFF/WAVE when file fits RIFF 32-bit chunk limits
RF64 automatically when it does not
```

3チャンネル以上の標準のスピーカー配置では、WAVE_FORMAT_EXTENSIBLEと、`ChannelLayout`のチャンネル順を使う。

アンビソニックスと独自の配置では、チャンネル順をProject IRの順のままとし、`soraoto`のメタデータのchunkに、Deterministic CBORのChannelLayoutを保存する。

## 52.3 正規化

```text
normalize: off
    no gain normalization

normalize: overload_only
    if max absolute sample > 1.0 (0 dBFS):
        gain so max absolute sample = 1.0
    else:
        no gain normalization

normalize: on
    gain so max absolute sample = -1.0 dBFS
```

`on`は、小さい音を上げ、大きい音を下げる。`overload_only`は、下げるだけで、上げない。

無音は無音のままとし、gainを掛けない。

正規化のgainは、Masterの処理の後、整数のディザーと量子化の前に適用する。

## 52.4 整数の量子化 / ディザー

16/24ビットの出力では、`dither: tpdf`のとき、決定的なTPDFディザーを使う。`dither: none`では、ディザーを足さずに丸める。可逆の形式(WAV、FLAC、WavPack)は、どれも同じ量子化の後のサンプルを書く。非可逆の形式へ書き出すときは、ディザーと量子化の前の音から符号化する。

乱数は、サンプルごとに計算できる軽いものとし、§19.6の`rand`は使わない。`(channel, sample_index)`ごとに次とする。`channel`は0から始める。整数の計算は、すべて2^32を法とする。

```text
mix(x):
    x = x xor (x >> 16)
    x = x * 0x85ebca6b
    x = x xor (x >> 13)
    x = x * 0xc2b2ae35
    x = x xor (x >> 16)

key = mix(mix(mix(dither_seed mod 2^32) + floor(dither_seed / 2^32)) + channel)

noise(n) = mix(mix(n) + key) / 2^32

u1 = noise(2 * sample_index)
u2 = noise(2 * sample_index + 1)

tpdf = u1 - u2
```

ディザーの幅は±1 LSBとする。

```text
one_lsb = 1 / 2^(bit_depth - 1)

quantized_input =
    (sample + tpdf * one_lsb) * 2^(bit_depth - 1)
```

丸め:

```text
round_ties_even
```

その後、整数PCMの範囲に収める。

範囲に収める前に、正規化していない元が最大値を超えていたら、切り取ったサンプル数を付けて描画の警告を出す。

32ビット浮動小数点の出力:

```text
no dither
no hard clipping required
finite Float32 conversion
```

NaN/Infは、Plugin Hostの規則によって、すでに取り除かれていなければならない。

## 52.5 ステムの描画

```soraoto
render Stems { tracks: [Drums, Bass, Lead, Vocal]  format: wav }
```

`tracks`には、track、group、bus、共有音源の名前を書く。書いた1つごとに、1つのファイルを作る。

ステムを取り出す位置は、`tap`で決める(§46.1)。

| `tap` | 位置 | 含むもの |
|---|---|---|
| `post_fader`(既定) | faderの後、main outputの前 | 音源(groupとbusでは、入ってくる音の和)、insert effects、gain、pan/balance/width |
| `pre_fader` | insert effectsの後 | 音源、insert effects |
| `pre_effects` | insert effectsの前 | 音源 |

行き先を書いた音源の出力(§46.2)は、そのtrackと共有音源のステムに入らず、行き先のステムに入る。

どの位置でも、曲に書いた`mute`とそのオートメーションに従う。演奏する画面のミュートとソロには従わない。

どの位置でも、次は含まない。

```text
shared downstream Bus effects
Master effects
other Track signals
```

共有音源(§34.4)のステムは、音源の名前で指定する。共有音源を指すTrackは音声を持たないため、ステムに指定するとコンパイルエラーとする。

処理後のBusのステムを描画するには、そのBusを明示的に挙げる。

groupと、その中のtrackを両方挙げると、同じ音が両方のファイルに入る。

各ステムのファイルは同じ開始と終了のサンプルの範囲を使い、Pluginの遅延を補償して、サンプル単位で揃う。

正規化(§52.3)のgainは、すべてのステムを通した最大の絶対値から1つだけ求め、すべてのファイルに同じ値を掛ける。したがって、ステムの間の音量の比は変わらない。

groupを使わない曲で、Masterへ直接入るすべてのchannelの`post_fader`のステムを、正規化とディザーなしの32ビットで描画して足すと、丸めの誤差の範囲で、Masterのinsert effectsへの入力と一致する。

ディザー(§52.4)の`channel`は、`tracks`の順に、すべてのステムのチャンネルを通して0から数える。ステムを足し合わせたときに、同じノイズが重ならないようにするためである。

ファイル名は、`曲名-renderの名前-channelの名前`に、形式の拡張子(§52.2)を付けたものとする。1つのファイルにまとめて渡す場合は、ZIPとしてよい。1つでも描画に失敗したら、どのファイルも出力しない。

## 52.6 MIDIの書き出し

```soraoto
export midi { tracks: [Piano, Bass, Drums]  ppq: 960  mpe: auto }
```

`tracks`を省くと、音符のある全trackを、書いた順に書き出す。

ABIに依存しない書き出しの形式:

```text
Standard MIDI File Type 1
MIDI 1.0 channel voice messages
```

音声クリップはMIDIにならないため、書き出しに含めない。書き出すtrackにクリップがあるときは、含めないことを警告する。

Schema:

```text
MidiExportV1 {
    tracks: List<TrackRef>

    ppq: UInt16 = 960

    mpe:
        off
        on
        auto
}
```

制約:

```text
96 <= ppq <= 32767
```

MusicalTimeからtickへ:

```text
tick_real =
    beat_position * ppq

tick =
    round_ties_even(tick_real)
```

`quarter note = ppq ticks`。

NoteOffが、NoteOnのtickかそれより前へ量子化されるとき:

```text
note_off_tick =
    note_on_tick + 1
```

### 共有音源の書き出し

共有音源(§34.4)を指すTrackは、別々のMIDIトラックのまま書き出す。音量、パン、プログラムは音源のものを使う。

```text
same_key = merge:
    share one MIDI channel
    apply the merge rule of §34.4 across the tracks

same_key = independent, or the track has pitch bend:
    use a channel of its own
```

チャンネルが1つなのに同じ鍵のNoteOnとNoteOffが別々のMIDIトラックに現れると、受け手によって順序が変わる。そのため`merge`では、先の音のNoteOffを、次のNoteOnより1 tick以上前に置く。ただし、NoteOnより後とする。

ペダル(CC 64、66、67)は、指している全Trackの値の最大を、チャンネルごとに1回だけ出す。

## 52.7 MIDIのテンポ / 拍子 / 調のメタデータ

書き出しに含めるもの:

```text
track 0:
    Copyright Notice meta event when `copyright` is not empty. It is the first event
    Sequence/Track Name meta event with `title`
    Set Tempo meta events
    Time Signature meta events
    Key Signature meta events when representable
```

テンポのランプは、拍から時刻へ復元した位置の誤差が次になるよう、テンポのメタイベントへ標本化する。

```text
<= 0.5 ms
```

曲の情報(§32)のうち、MIDIに入れるのは`copyright`と`title`だけとする。文字コードはUTF-8とする。

書かれた各テンポの区間の境界には、少なくとも1つのテンポのイベントを置く。

長調と短調以外の音階には、標準のSMFの調号の表現がない。調号を省き、音符は変えずに残す。

## 52.8 MIDIの音符 / 表情の変換

音符ごとの表情がない、12平均律の整数の音符:

```text
normal MIDI NoteOn/NoteOff
```

半端な音高、または音符ごとの音高/音色/圧力:

```text
mpe = off:
    export error unless an explicit MIDI Adapter supplies lowering

mpe = on:
    use MPE lowering

mpe = auto:
    use MPE only when required
```

MPEのゾーン:

```text
channel 1:
    master

member channels:
    2..16
    excluding channel 10 when a drum Track shares the same MIDI port
```

音符ごとのチャンネルは、NoteOnからNoteOffまで保持する。

同時に鳴らせるメンバーの音符の最大数は、使えるメンバーチャンネルの数とする。超えたときは書き出しのエラーとし、音符を黙って奪わない。

既定のピッチベンドの範囲:

```text
±48 semitones
```

書き出し処理は、必要なRPNの設定をトラックの先頭に出す。

対応:

```text
Pitch expression:
    channel Pitch Bend

pressure:
    Channel Pressure

timbre:
    CC74
```

その他の音符ごとの表情には、External MIDI Adapterが必要で、なければ書き出しのエラーとする。

ドラムの意味による音は、Adapterが上書きしない限り、§40.7のGeneral MIDIの対応を使う。

## 52.8.1 MIDIの歌詞のメタデータ

§63.13の`VocalLyricV1`を含むTrackでは、書き出し処理は、Standard MIDI Fileの次を出す。

```text
Lyric Meta Event:
    FF 05
```

位置は、次を満たす最初のVocalPerformanceの音符のtickとする。

```text
melisma_index = 0
```

`lyric_unit_id`ごとに1つ出す。

メタイベントの文字列のバイト列はUTF-8とする。

文字列の内容:

```text
payload =
    lyric.surface
    + (
        lyric.word_boundary_after
        ? " "
        : ""
      )
    + (
        lyric.phrase_end
        ? "\n"
        : ""
      )
```

次のとき:

```text
surface = ""
word_boundary_after = false
phrase_end = false
```

その単位にはLyric Meta Eventを出さない。

メリスマの続きの音符:

```text
melisma_index > 0
```

歌詞の文字列を重複して出さない。

Standard MIDI FileのLyricイベントは、次を運ばない。

```text
reading
language
phoneme_alphabet
phoneme timing
lyric_unit_id
```

それらのフィールドは、SoraotoのネイティブのProject/Performance IRか、明示した拡張のMIDI/DAW Adapterの形式だけで使える。

利用者がそのようなAdapterや書き出しの方針を明示的に選ばない限り、MIDIの書き出しで、表示用の`surface`を`reading`に置き換えてはならない。

## 52.9 決定的なオフライン描画

次のとき:

```soraoto
render Main { deterministic_dsp: true }
```

Hostは、§60.3の決定的なDSPの条件を適用する。

時刻を含む出力のメタデータは、省くか、プロジェクトの明示したメタデータから固定しなければならない。現在の時計の時刻が、音声のバイト列や、決定的な描画のdigestに影響してはならない。

---

# 53. GUI / AIによる編集

ソースだけを正とする。

```text
GUI / AI
   ↓
source edit
   ↓
Dependency invalidation
   ↓
Incremental compile
   ↓
Performance IR / Timeline / Graph IR
```

編集するツールは、次を守らなければならない(MUST)。

- 変える箇所だけを書き換え、ほかの文字、コメント、整形を残す。
- 編集の結果を、§62.7の文法に合うソースとして書く。
- 画面の拡大率や選択など、曲の内容でないものをソースに書かない。Pluginの画面の値は`.soraoto.user`(§70.11)に書く。

1つの操作で書き換えてよい範囲:

| 操作 | 範囲 |
|---|---|
| 音の高さ、強さ、属性 | その音符。同じ小節で番号を省いた次の音には、同じ高さになるよう番号を書いてよい |
| 音の長さ、追加、削除、移動 | その音符がある小節。小節を越える移動では、移る前と後の小節 |
| ドラムの打点 | そのレーンの、その小節 |
| コード | `chords`のその小節 |
| つまみ、フェーダー | その項目の値。なければ1項目を加える |
| Pluginのステート | そのPluginの設定の`state`、`files`、`slots` |
| オートメーションの点 | その曲線の、その小節 |
| 区間の並べ替え、区間の長さ | `arrangement`(なければ加える)か、区間の長さ。リニアなトラック(§41.1)の音声を一緒に動かすときは、その位置とクリップの分割 |
| 音声クリップ | そのクリップ。分割と複製では、足すクリップ |

元に戻す操作の履歴は、テキストの編集とGUIの編集で1つにすべきである(SHOULD)。

`%`、`loop`、断片、派生した区間、Macroから作られた音符は、provenance(§63.17)から元の場所が分かる。それを直接編集するとき、ツールは次から選ばせるべきである(SHOULD)。

| 操作 | ソースの変化 |
|---|---|
| 元を直す | 元の小節か`let`を変える。使う所すべてに効く |
| この回だけ直す | `bar`か、派生した区間を加える |
| 展開する | 繰り返しか参照を、普通の小節に置き換える |

Macroを掛けた後の音符は、展開したときだけ直せる。展開した後は、元のコード、断片、Componentの変更に追従しない。

格子に合わない音符は`free`(§10.6)に書く。

Pluginの専用の画面は§70が定める。専用の画面がなくても、Hostはdescriptorから汎用のパラメータの画面を作れる。

---

# 54. 決定性 / 安全性

Core DSL に含めない:

```text
mutable variables
while
runtime thread
async arbitrary task
unbounded runtime recursion
```

乱数は、必ず`seed`から決定的に求める(§19.6)。

```text
Component
    sandboxed compile-time code

WASM Plugin
    sandboxed constrained realtime/offline code
```

この2つを混同しない。

Pluginの決定性の意味は§60.3が担当する。

既定のリアルタイムのモードでは、実行環境やCPUをまたぐビット単位の一致を求めない。`deterministic_dsp: true`を求めたときの、より強い再現性の正確な約束は§60.3とし、ここで再定義してはならない。

---

# 64. 音声クリップの規範の意味

§41の音声クリップの意味を定める。次の`AudioClip`の項目を、`audio`の設定に書ける。`asset`と`at`は、パスと位置から決まる。

`warp_markers`は、取り込み(§66)と、ComponentのGraphPatch(§20)で使う。曲のソースでは、代わりに`warp`(§64.6)を書く。`warp_markers`と書くとコンパイルエラーとする。

設定の中での書き方:

```soraoto
section Verse 4 {
  Vocal {
    audio {
      1.1 "audio/verse.wav" {
        length: 4bars  source_start: 0.5s  transpose: 2st
        stretch: 1.25
        loop { source_start: 1s  source_end: 3s  repeat: 4  crossfade: 5ms }
        fade_out { duration: 20ms  curve: equal_power }
      }
    }
  }
}
```

```text
stretchの数:
    ratio
source_tempoの数:
    元のテンポ
repeatの数:
    finiteのcount
repeat: infinite
    infinite
```

## 64.1 クリップのschema

```text
AudioClip {
    asset: AssetRef

    at: MusicalTime
    length: MusicalDuration?

    source_start: Time = 0s
    source_end: Time?

    gain: Db = 0db
    mute: Bool = false

    reverse: Bool = false

    transpose: Semitone = 0st
    formant: Semitone = 0st

    stretch:
        {
            "kind": "none"
        }
      | {
            "kind": "ratio",
            "ratio": Float64
        }
      | {
            "kind": "tempo",
            "source_tempo": Float64
        }
      | {
            "kind": "warp"
        }

    warp_markers: List<WarpMarker> = []

    loop: LoopSpec?

    fade_in: FadeSpec?
    fade_out: FadeSpec?

}
```

## 64.2 元の範囲

元の区間:

```text
[source_start, source_end)
```

`source_end`を省いたとき:

```text
asset duration
```

不正:

```text
source_start < 0
source_end <= source_start
source_end > decoded asset duration
```

これらはコンパイルエラーとする。

`length`は、クリップの始まりの拍から数えた拍の長さで、鳴る長さの上限である。省くと、§64.3の5までの処理でできた音の終わりまで鳴らす。できた音が`length`より短いときは、残りを無音とする。

時刻は、描画のサンプルレートで最も近いサンプルへ丸める。

`mute: true`のクリップは、再生にも書き出しにも音を出さず、曲の終わりの余韻も延ばさない。設定の検査は、鳴るクリップと同じに行う。

## 64.3 処理の順序

正規の順序:

```text
1. decode asset
2. select source region
3. reverse if enabled
4. loop-source construction
5. time-stretch / warp
6. pitch transpose
7. formant shift
8. clip gain
9. fades
10. track processing/routing
```

renderer はこの semantic order を変えてはならない。

## 64.4 逆再生

`reverse: true` は selected source region の sample order を反転する。

`warp`のマーカーの左側は、`reverse: true`のときも元のファイルの時刻で書く。逆にした後の対応する場所へ変換してから使うので、時刻は後のマーカーほど小さくなる。

## 64.5 タイムストレッチ

高さとフォルマントを変えずに、長さを変える。曲のソースでは、`stretch`と`source_tempo`のどちらか片方だけを書ける。両方を書くとコンパイルエラーとする。

比率(`stretch: 1.25`):

```text
output_duration =
    source_duration * ratio
```

元のテンポ(`source_tempo: 100`): 元の音は、1分に`source_tempo`拍(四分音符)で一定に進むとみなし、曲の拍に合わせて伸縮する。

```text
source_seconds(b) = b * 60 / source_tempo
    b: クリップの始まりから数えた、曲の拍
```

クリップの途中でテンポが変わるとき(曲線を含む)も、すべての拍でこの式を満たす。その場所の比率は`source_tempo / 曲のテンポ`になる。

検査:

```text
0.5 <= ratio <= 2
source_tempo > 0
0.5 <= source_tempo / 曲のテンポ <= 2    クリップが鳴る間のすべての場所
```

外れるとコンパイルエラーとする。`transpose`は、伸縮の後の別の処理である。

## 64.6 ワープ

```text
WarpMarker {
    source: Time
    target: MusicalDuration
}
```

曲のソースでは、`warp`にマーカーを並べて書く。

```soraoto
section Verse 4 {
  Drums {
    audio {
      1.1 "audio/drums.wav" {
        source_tempo: 98
        warp { 0.63s: 1/4  1.21s: 1/2  2.47s: 1/1 }
      }
    }
  }
}
```

左側は元のファイルの時刻、右側はその音を鳴らす所で、クリップの始まりから数えた長さで書く。クリップを動かしても、マーカーは書き直さない。

```text
- 元の区間の始まりは、書かなくても、クリップの始まりに固定する
- となり合うマーカーの間(クリップの始まりと最初のマーカーの間を含む)は、曲の拍に対して一定の速さで進む。クリップの途中でテンポが変わっても、すべての拍でこれを満たす
- 最後のマーカーの後は、stretchかsource_tempoの速さ、どちらもなければ元の速さで進む
- 元の区間の終わりを動かさないためには、終わりにもマーカーを書く
```

ループ(§64.8)では、マーカーは元の区間を1回鳴らすときの位置を表す。くり返しの各回で、ループの範囲を同じようにずらす。1回の拍の長さは、ループの範囲の終わりの拍から始まりの拍を引いたものになる。

`length`は、ずらした後の長さに働く。`length`の後のマーカーは、書いてよく、鳴らない。

検査(外れるとコンパイルエラーとする):

```text
- マーカーの時刻は、元の区間の中にある
- マーカーの時刻は、元の区間の始まりより後で、前のマーカーより後にある(reverse: trueでは、鳴る順に数える)
- マーカーの右側は、0より大きく、前のマーカーより大きい
- 鳴る部分のどの場所でも、長さの比率は0.5〜2
- 速さが変わる場所は、ループの各回を数えて20000より少ない
```

`warp`の中が空のときは、`warp`を書かないのと同じにする。

schemaの`warp_markers`では、始まりと終わりのマーカーを省かずに持つ。

書いた時刻の丸め(小数点以下6桁)だけによるずれは、速さの変化とみなさない。

マーカーの位置の誤差:

```text
<= 0.25 sample at marker positions
```

## 64.7 移調 / フォルマント

```text
transpose:
    spectral pitch shift in semitones

formant:
    spectral-envelope shift in semitones
```

`transpose`だけを書いたとき、フォルマントは動かない。どちらも、長さを変えない。

```text
-12st <= transpose <= 12st
-12st <= formant <= 12st
```

`0.3st`のような、半音より細かい値も書ける。範囲の外はコンパイルエラーとする。

適合の試験:

```text
steady sinusoid pitch target:
    realtime <= ±5 cents
    offline  <= ±2 cents

synthetic vowel spectral-envelope peak target under formant shift:
    realtime <= ±5 %
    offline  <= ±3 %
```

transient/texture quality はこの誤差条件を満たす範囲で permitted implementation variation とする。

## 64.8 ループ

```text
LoopSpec {
    source_start: Time
    source_end: Time

    repeat:
        {
            "kind": "finite",
            "count": UInt32
        }
      | {
            "kind": "infinite"
        }

    crossfade: Time = 0ms
}
```

検査:

```text
source_start >= selected source region start
source_end <= selected source region end
source_start < source_end

finite count >= 1

infinite repeat:
    explicit AudioClip.length required
```

`count`は、最初の再生を含む、ループの範囲の再生の総回数とする。

`source_start`と`source_end`は、元のファイルの時刻で書く。`reverse: true`のときも同じで、ループの範囲は、逆にした後の対応する範囲になる。

鳴らす順序:

```text
1. (逆にした後の)元の区間の先頭から、ループの範囲の終わりまで
2. ループの範囲を、合計がcount回になるまで繰り返す
3. ループの範囲の後から、元の区間の終わりまで
```

`infinite`では2を`length`まで続け、3はない。

クロスフェード:

```text
0 <= crossfade <= loop_length / 2
```

等パワーのクロスフェードとする。繰り返しの間隔は、クロスフェードがあってもループの範囲の長さと等しい。継ぎ目では、次の回の先頭の`crossfade`の間、次の回を`sin(pi/2 * u)`で上げながら、前の回の続き(ループの範囲の後の音)を`cos(pi/2 * u)`で下げて足す。元の区間に続きがない所は無音とする。


## 64.9 フェード

```text
FadeSpec {
    duration: Time
    curve:
        linear
        equal_power
        ease_in
        ease_out
}
```

検査:

```text
duration >= 0
duration <= rendered clip duration
```

`rendered clip duration`は、`length`で切った後の、音のある長さとする。

フェードのgain:

```text
linear:
    g(u) = u

equal_power:
    g(u) = sin(pi/2 * u)

ease_in:
    g(u) = u^2

ease_out:
    g(u) = 1 - (1-u)^2
```

切り口のフェード: `fade_in`を書かないクリップの始まりと、`fade_out`を書かないクリップの終わりは、次の両方に当てはまるとき、`linear`の3 msのフェードを付ける。クリップの鳴る長さの半分が3 msより短いときは、その半分とする。

```text
1. その端で鳴るファイルの場所が、ファイルの始まりでも終わりでもない
2. 同じトラックに、その端から同じ音をそのまま続けるクリップがない
```

「同じ音をそのまま続ける」とは、次のすべてを満たすことをいう。

```text
- 前のクリップが鳴り終わる時刻と、後のクリップが鳴り始める時刻が同じ
- 前のクリップが鳴り終わるファイルの場所と、後のクリップが鳴り始めるファイルの場所が同じ
- ファイルの内容、reverse、stretch、source_tempo、transpose、formantが同じ(warpは違っていてよい)
- 前のクリップに0sより長いfade_outがなく、後のクリップに0sより長いfade_inがない
- どちらもmute: trueではない
```

時刻と場所は、0.1 ms以内の差を同じとみなす。続くクリップの`stretch`、`source_tempo`、`warp`、`transpose`、`formant`は、1つの音として続けて計算する。このため、ループのないクリップは、2つに分けただけでは音は変わらない。ループするクリップを分けると、つなぎ目が切り口になり、切り口のフェードが付く。

`duration: 0ms`と書いた端には、切り口のフェードを付けない。ループの中のつなぎ目は切り口ではない。

フェードアウトでは`u = remaining / duration`を使い、gainを1から0へ動かす。

フェードインとフェードアウトの重なり:

```text
both gains multiply
```

## 64.10 テイクとcomp

同じ所を録ったいくつかのテイクから、区間ごとに1つを選んでつなぐ。

```soraoto
track Vocal { }
section Verse 8 {
  Vocal {
    takes {
      take A { 1.1 "audio/vocal-1.wav" }
      take B { 1.1 "audio/vocal-2.wav" { source_start: 0.2s } }
      take C { 1.1 "audio/vocal-3.wav" { gain: -2db } }
      crossfade: 10ms
      comp { 1.1 A  3.1 B  4.3 C  5.1 A  8.1 _ }
    }
  }
}
```

| 書き方 | 意味 |
|---|---|
| `take 名前 { ... }` | テイク。中身は`audio`(§41)と同じ |
| `comp { ... }` | 使うテイク。`小節.拍`と、テイクの名前か`_`(無音)を並べる。必ず書く |
| `crossfade: 値` | つなぎ目の長さ。0 ms以上。書かないときは5 ms |

`takes`は、1つのパート、または1つのリニアなトラック(§41.1)に、1つだけ書ける。リニアなトラックでは、この節の「区間(section)」を曲全体と読み、位置は§41.1に従う。`audio`と一緒に書いてよく、鳴る音は加算する。`take`、`comp`、`crossfade`は`takes`の中だけの語であり、名前にも使える。

`comp`の1行は、その位置から次の行の位置までの区間を決める。

- 位置は区間(section)の中になければならず、前の行より後でなければならない。
- 最初の行より前は無音とする。最後の行には終わりがなく、クリップは区間の終わりを越えて鳴ってよい(§41)。
- 続く2行が同じテイクのときは、1つの区間とみなす。その境目では、音は変わらない。
- 選んだテイクのクリップが鳴っていない所は、無音とする。区間の中で少しも鳴らないクリップは、境目のまわりでも鳴らない。
- 選んでいない所の音は鳴らず、曲の終わりも延ばさない。どこにも使わないテイクも、書き方の検査は受ける。

次はコンパイルエラーとする。

```text
compがない、または1行もない
takes、comp、crossfadeが2つある
同じ名前のtakeが2つある
ないテイクの名前をcompに書いた
```

### 境目

テイク(または無音)が変わる境目の時刻を`t`、`crossfade`の秒数を`x`とし、次の`h`を求める。

```text
h = min(x / 2, 前の区間の長さ / 2, 後の区間の長さ / 2)
```

最初の行より前と、最後の行の区間は、長さに限りがないとみなす。

前のテイクは`t + h`まで鳴って`equal_power`(§64.9)でフェードアウトし、後のテイクは`t - h`から鳴って`equal_power`でフェードインする。どちらの長さも`2h`とする。`h`が0なら、フェードせずに`t`で切り替える。

クリップが区間に入る端は、次のとおりとする。クリップの中の位置は、`audio`に書いたときとどこでも同じである。

```text
クリップが t - h より前から鳴っている:
    クロスフェードで始まる。そのクリップのfade_inは使わない

クリップが t - h 以後に鳴り始める:
    クリップの始まりのまま。fade_inと切り口のフェード(§64.9)もそのまま

クリップが t + h より後まで鳴る:
    クロスフェードで終わる。そのクリップのfade_outは使わない

クリップが t + h 以前に鳴り終わる:
    クリップの終わりのまま。fade_outと切り口のフェードもそのまま
```

クロスフェードと、端に残るクリップのフェードは、区間の中で鳴る長さより長いとき、その長さまで短くする。

1つのテイクだけを選んだ`comp`の音は、最初の行がどのクリップよりも遅くなければ、同じクリップを`audio`に書いた音と等しい。

## 64.11 描画の品質

```text
realtime:
    low-latency algorithm allowed

offline:
    higher-quality algorithm allowed
```

両者で timeline mapping / pitch target / gain / fade semantics は一致必須。

---

# 65. 標準の処理器の約束

Standard Prelude processor 名は vendor-specific implementation 名ではなく、以下の parameter contract を意味する。

DSP実装は許容誤差内で異なってよい。
従って **behavioral conformance contract** として固定する。

## 65.1 Gain

```text
Gain {
    gain: Db = 0db
}
```

サンプルごと:

```text
y = x * 10^(gain_db / 20)
```

automation は sample-accurate。

## 65.2 ChannelMixer

```text
ChannelMixer {
    input: ChannelLayout
    output: ChannelLayout

    matrix: Float[out_channels][in_channels]
}
```

サンプルごと:

```text
y[o] = sum_i matrix[o][i] * x[i]
```

検査:

```text
matrix rows = output channel count
each row columns = input channel count
all coefficient values finite Float64
1 <= input channels <= 64
1 <= output channels <= 64
```

加算の順序:

```text
for each output channel:
    input channels in increasing channel index
```

グラフのサンプルの形式がf32でも、基準の加算にはFloat64を使う。最終の出力サンプルは、加算の後でグラフのサンプルの形式へ変換する。

行列のオートメーションは、ブロックの境界だけとする。変わった行列は、次の処理ブロックのサンプル0から効く。

標準のモノラルからステレオ:

```text
L = M
R = M
```

ステレオからモノラル:

```text
M = (L + R) / sqrt(2)
```

その他 layout conversion は explicit matrixをProject IRに保存する。

## 65.3 EQ

```text
EQ {
    bands: List<EQBand>
}

EQBand {
    enabled: Bool = true

    type:
        high_pass
        low_pass
        peak
        low_shelf
        high_shelf
        notch

    frequency: Hz
    q: Float = 0.7071067811865476
    gain: Db = 0db

    slope_db_oct:
        6 | 12 | 18 | 24
}
```

制約:

```text
10hz <= frequency < sample_rate/2

0.1 <= q <= 24

-60db <= gain <= +60db

slope_db_oct:
    used only by high_pass / low_pass
    for other band types it must be 12 or is ignored after canonicalization to 12
```

すべてのフィルタは、Transposed Direct Form IIか、次の伝達関数と数学的に同等の実現を使う。

正規化したbiquadについて:

```text
H(z) =
    (b0 + b1 z^-1 + b2 z^-2)
    /
    (1 + a1 z^-1 + a2 z^-2)
```

係数は、パラメータが変わるサンプルで、Float64で計算する。

### 65.3.1 biquadの共通の項

```text
w0 =
    2*pi*frequency/sample_rate

c =
    cos(w0)

s =
    sin(w0)

alpha =
    s/(2*q)

A =
    10^(gain_db/40)
```

生の係数は、処理の前に`a0`で割る。

### 65.3.2 12 dB/octのローパス

```text
b0 = (1-c)/2
b1 =  1-c
b2 = (1-c)/2

a0 = 1+alpha
a1 = -2*c
a2 = 1-alpha
```

### 65.3.3 12 dB/octのハイパス

```text
b0 = (1+c)/2
b1 = -(1+c)
b2 = (1+c)/2

a0 = 1+alpha
a1 = -2*c
a2 = 1-alpha
```

### 65.3.4 ピーク

```text
b0 = 1 + alpha*A
b1 = -2*c
b2 = 1 - alpha*A

a0 = 1 + alpha/A
a1 = -2*c
a2 = 1 - alpha/A
```

### 65.3.5 ノッチ

```text
b0 = 1
b1 = -2*c
b2 = 1

a0 = 1+alpha
a1 = -2*c
a2 = 1-alpha
```

### 65.3.6 シェルフ

シェルフは、次の傾きのパラメータを使う。

```text
S = 1
```

係数の生成では`q`を無視する。

```text
alpha_shelf =
    sin(w0)/2
    * sqrt(
        (A + 1/A)*(1/S - 1)
        + 2
      )

beta =
    2*sqrt(A)*alpha_shelf
```

ローシェルフ:

```text
b0 = A*((A+1) - (A-1)*c + beta)
b1 = 2*A*((A-1) - (A+1)*c)
b2 = A*((A+1) - (A-1)*c - beta)

a0 =     (A+1) + (A-1)*c + beta
a1 = -2*((A-1) + (A+1)*c)
a2 =     (A+1) + (A-1)*c - beta
```

ハイシェルフ:

```text
b0 = A*((A+1) + (A-1)*c + beta)
b1 = -2*A*((A-1) + (A+1)*c)
b2 = A*((A+1) + (A-1)*c - beta)

a0 =     (A+1) - (A-1)*c + beta
a1 = 2*((A-1) - (A+1)*c)
a2 =     (A+1) - (A-1)*c - beta
```

### 65.3.7 6 dB/octの1次のローパス / ハイパス

```text
K =
    tan(pi*frequency/sample_rate)
```

ローパス:

```text
b0 = K/(1+K)
b1 = b0

a1 = (K-1)/(K+1)
```

ハイパス:

```text
b0 = 1/(1+K)
b1 = -b0

a1 = (K-1)/(K+1)
```

伝達関数:

```text
H(z) =
    (b0 + b1 z^-1)
    /
    (1 + a1 z^-1)
```

### 65.3.8 HP/LPの傾きの構成

```text
6:
    one first-order section

12:
    one 12dB biquad using band q

18:
    one first-order section
    followed by one 12dB biquad using band q

24:
    two identical 12dB biquads
    each using band q
```

縦続の順序は、正確に上の順とする。

### 65.3.9 帯域の順序

有効な帯域は、ソースの一覧の順に処理する。

一覧の順序の変更は、意味として観察できる。理想の線形時不変の乗算が交換できても、最小位相フィルタの浮動小数点の状態の変化は、一般に同一にならないためである。

### 65.3.10 パラメータのオートメーション

`frequency`、`q`、`gain`は、サンプル精度にしてよい。

係数を決めるパラメータがオートメーションで変わるサンプルごとに、次を行う。

```text
recompute coefficients in Float64
retain existing filter delay state
process that sample with the new coefficients
```

`enabled`、`type`、`slope_db_oct`の変化は、サンプルの境界で起こる。クリックを避けるため、Hostまたは処理器は、新旧のフィルタの構成の間で、64サンプルの等パワーのクロスフェードを行う。

### 65.3.11 適合

基準の振幅は、実装が選んだアナログのモデルではなく、**上の係数の式**とする。

係数が一定のとき、測った振幅は次を満たす。

```text
<= 0.05 dB error
```

次による数学的な伝達関数に対する値とする。

```text
max(20hz, 2hz)
through
min(20khz, sample_rate/2 - 20hz)
```

基準の振幅が`-120 dB`を下回る周波数は除く。

位相は、上の因果的なIIRの各段が定める最小位相とする。

## 65.4 Compressor

```text
Compressor {
    threshold: Db = -18db
    ratio: Float = 4
    knee: Db = 6db

    attack: Time = 10ms
    release: Time = 100ms

    detector:
        peak
        rms

    rms_window: Time = 10ms

    makeup: Db = 0db
    mix: Norm = 1
    lookahead: Time = 0ms

    max_reduction: Db? = null

    sidechain_high_pass: Hz? = null
    sidechain_low_pass: Hz? = null
}
```

検査:

```text
ratio >= 1
knee >= 0db

attack >= 0s
release >= 0s
rms_window > 0s when detector=rms

0 <= mix <= 1
lookahead >= 0s

max_reduction:
    if present, value <= 0db or positive magnitude accepted and canonicalized to negative reduction magnitude

sidechain_high_pass:
    if present, 10hz <= value < sample_rate/2

sidechain_low_pass:
    if present, 10hz < value < sample_rate/2

if both sidechain filters present:
    high_pass < low_pass
```

検出器の前のフィルタ:

```text
input =
    connected sidechain bus
    else main input

if sidechain_high_pass present:
    apply §65.3 12dB high-pass
    q = 0.7071067811865476

if sidechain_low_pass present:
    apply §65.3 12dB low-pass
    q = 0.7071067811865476

detector uses the filtered result
```

サイドチェーンのフィルタの係数の規則と状態の保持は§65.3に従う。

検出器の定義:

```text
peak:
    detector_power[n] = max_c(abs(sidechain_or_main[c][n]))^2

rms:
    x2[n] = max_c(sidechain_or_main[c][n]^2)

    a = exp(-1 / (rms_window_seconds * sample_rate))

    detector_power[n] =
        a * detector_power[n-1]
        + (1-a) * x2[n]
```

detector=rmsのときは`rms_window > 0`とする。

レベルの変換:

```text
level_linear = sqrt(max(detector_power, 1e-16))
x_db = 20 * log10(level_linear)
```

Multi-channel detector は channel-linked maximum を使用する。
sidechain が multi-channel の場合も同じ。

静的な曲線はdBで表す。

次のように置く。

```text
x = detector level dB
T = threshold
R = ratio
W = knee
```

ハードニー(`W=0`):

```text
y = x                    if x <= T
y = T + (x-T)/R          if x > T
```

ソフトニー:

```text
x < T-W/2:
    y = x

x > T+W/2:
    y = T + (x-T)/R

otherwise:
    y = x + (1/R - 1) * (x-T+W/2)^2 / (2W)
```

ゲインリダクションの目標:

```text
g_db = y - x
```

`max_reduction` が存在する場合:

```text
g_db = max(g_db, -abs(max_reduction))
```

ゲインを平滑化する領域:

```text
target = g_db

if target < smoothed_gain_db:
    tau = attack
else:
    tau = release

tau == 0:
    smoothed_gain_db = target

tau > 0:
    a = exp(-1 / (tau_seconds * sample_rate))

    smoothed_gain_db[n] =
        a * smoothed_gain_db[n-1]
        + (1-a) * target[n]
```

この定義で step response は指定 time constant 後に `1-e^-1` 到達。

wetのgain:

```text
wet = delayed_main * 10^(smoothed_gain_db / 20) * 10^(makeup / 20)
```

先読み:

```text
latency_samples = ceil(lookahead_seconds * sample_rate)
```

main signal を `latency_samples` delayし、detector は undelayed input/sidechainを使用する。

混合:

```text
dry_aligned =
    main input delayed by latency_samples

equal-amplitude:
y =
    dry_aligned*(1-mix)
    + wet*mix
```

dryの経路は、先読みするwetの経路と遅延を揃える。

Sidechain bus が接続されていれば detector input に使用、なければ main input。

## 65.5 Limiter

```text
Limiter {
    ceiling: Db = -1db
    release: Time = 100ms
    lookahead: Time = 1ms
    true_peak: Bool = true
}
```

検査:

```text
ceiling <= 0db
release >= 0s
lookahead >= 0s
```

Limiterは、チャンネルを連動させて音量を下げるリミッターとする。

```text
target_gain =
    min(
        1,
        ceiling_linear / max_detected_peak
    )
```

設定した先読みの範囲で、アタックは即時とする。リリースは、§65.4と同じ、ゲインの領域の1次の時定数の規約を使う。

`true_peak = false`:

```text
max_detected_peak =
    max absolute sample across channels
```

`true_peak = true`:

```text
minimum 4x oversampled peak estimation
```

output reconstructed true peak は ceiling + 0.1 dB を超えてはならない。

遅延:

```text
lookahead + implementation resampling latency
```

として正確に report。

## 65.6 StandardBypass

§31.3 の仕様を使用。

クロスフェード:

```text
64 samples
equal-power
```

## 65.7 標準のDelayの基本要素

```text
Delay {
    time: Time | BeatDuration
    feedback: Norm
    mix: Norm
    interpolation:
        linear
        cubic
}
```

制約:

```text
time > 0
0 <= feedback < 1
0 <= mix <= 1
```

plain `Delay` は各 channel 独立 feedback。

```text
feedback input[channel] =
    dry[channel] + delayed[channel] * feedback
```

wet/dry:

```text
output =
    dry * (1-mix)
    + delayed * mix
```

tempo-sync BeatDuration は timeline tempo map から event/sample位置ごとに解決する。

delay time 変更時:

```text
linear:
    linear fractional-delay interpolation

cubic:
    Catmull-Rom 4-point interpolation
```

time jump による pitch glide / phase behavior は上記 variable-delay read-head interpolation の結果とする。

## 65.8 FeedbackDelay

`FeedbackDelay`は、明示した音声のフィードバックの循環を有効にする、唯一の標準のノードである。

```text
FeedbackDelay {
    delay_samples: UInt32
    layout: ChannelLayout
}
```

検査:

```text
delay_samples >= 1
```

チャンネルごとに次とする。

```text
y[n] =
    0                         when n < delay_samples
    x[n - delay_samples]      otherwise
```

遅延線は、トランスポートまたはresetの開始で0から始まる。

連続した再生では、状態は処理ブロックをまたいで続く。`soraoto_plugin_reset`に相当するグラフのreset、またはグラフの状態をresetするよう設定したトランスポートの不連続では、遅延線を消す。

`FeedbackDelay`は、次を報告する。

```text
latency_samples = delay_samples
tail_samples    = delay_samples
```

フィードバックのループの中で使うとき、グラフの処理の意味は、Hostのブロック長によらず、サンプル単位で正確とする。Hostは、ブロックを分けても、フィードバックに対応したスケジューラーを使ってもよいが、結果は上の漸化式と等しくなければならない。

## 65.9 SampleFormatConverter

```text
SampleFormatConverter {
    input:
        f32 | f64

    output:
        f32 | f64
}
```

`f32 -> f64`:

```text
exact IEEE-754 widening conversion
```

`f64 -> f32`:

```text
round-to-nearest ties-to-even

if finite magnitude > Float32 max finite:
    clamp to signed Float32 max finite
```

NaN/Infは、有効なグラフのサンプルではない。上流のPluginの障害の処理(§31)は、形式の変換の前に行う。

符号付きの0:

```text
-0.0 -> +0.0
```

グラフの正規の出力に適用する。

変換器は次を持つ。

```text
latency = 0
tail = 0
```

## 65.10 InterleaveConverter

WASM PluginのABIは、常にplanarとする。インターリーブの格納を使うネイティブの処理器や裏側は、明示した`InterleaveConverter`を通らなければならない。

planarからインターリーブへ:

```text
dst[frame * channel_count + channel]
    =
src[channel][frame]
```

インターリーブからplanarへは、正確な逆の対応とする。

数値のサンプルの変換は行わない。

制約:

```text
same sample format on both sides
same channel count/layout
```

遅延と余韻:

```text
0
```

## 65.11 TrackのPan / Balance / Width

HostのTrack/Busの空間の制御は、§4の法則を正確に使う。

```text
mono:
    Pan equal-power law

stereo:
    Width M/S transform
    then Balance
```

これらは、次を持つHostの標準の処理器とする。

```text
latency = 0
tail = 0
sample-accurate parameter updates
```

モノラルからステレオへのPanは、Resolved Project IRの中で、配置をモノラルからステレオへ明示的に変える。

ステレオのWidth/Balanceの操作は、ステレオの配置を保つ。

## 65.12 適合の許容差

浮動小数点 processor は bit-exact を要求しない。

必須:

```text
no NaN/Inf for finite valid input
declared latency exact
parameter semantics exact
static response/ceiling tolerance満足
deterministic_dsp=true時は§60.3条件を満足
```

---
