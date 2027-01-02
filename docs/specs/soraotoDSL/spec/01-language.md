# 言語 / Core DSL

**Soraoto DSL:** Draft v0.5  
**状態:** 規範  
**最上位:** `../soraotoDSL.md`

章番号は全仕様で共有し、`§N.M`参照はファイル境界を越えて有効。

---

# 4. 基本型

代表型:

```text
Pitch
PitchClass
Interval
Chord
ChordContext

Duration
Beat
Bar
BeatDuration
MusicalTime
MusicalDuration
Time
Meter
BitDepth
Norm

Bpm
Hz
Db
Cent
Semitone

Velocity
Expression
Pan
Balance
Width

Int
Float
Bool
String

Notes
Chords
Curve<T>
Audio
AudioMono
AudioStereo

TrackRef
BusRef
HarmonyRef
AudioSourceRef
EffectRef
PluginRef
ParameterRef
AudioBusRef
EventBusRef
PresetRef

Range<T>
Stream<T>

EventFragment<T>
NotesFragment
DrumFragment
ChordFragment
PerformanceFragment<T>
```

参照の識別には2つの段階がある。

### ソース上の参照

DSLのソースの名前解決では、コンパイラ専用の次の型を使う。

```text
SourceObjectRef {
    kind:
        track
        instrument
        bus
        harmony
        plugin
        parameter
        audio_bus
        event_bus
        preset

    module_uri: String
    qualified_name: String
}
```

この型は**Resolved Project IRへ直列化しない**。

`module_uri`:

```text
§62.8.1 normalized project-root-relative module URI
```

`qualified_name`:

```text
source identifiers joined by "."
Unicode NFC
case-sensitive
```

例:

```text
song/main.soraoto::Lead
song/main.soraoto::chords
song/main.soraoto::Lead.sound
```

### 解決済みの参照(wire)

Project IR、Clipboard、Componentに渡す永続的な参照は、すべて次を使う。

```text
ObjectRefV1 {
    kind:
        track
        instrument
        bus
        harmony
        plugin
        parameter
        audio_bus
        event_bus
        preset

    id: String
}
```

`ObjectRefV1.id`は常に次の形とする。

```text
exactly 32 lowercase hexadecimal characters
```

これは、安定した128ビットのobject IDを表す。

型付きの別名:

```text
TrackRef      = ObjectRefV1(kind=track)
InstrumentRef = ObjectRefV1(kind=instrument)
BusRef        = ObjectRefV1(kind=bus)
HarmonyRef    = ObjectRefV1(kind=harmony)
PluginRef     = ObjectRefV1(kind=plugin)
ParameterRef  = ObjectRefV1(kind=parameter)
AudioBusRef   = ObjectRefV1(kind=audio_bus)
EventBusRef   = ObjectRefV1(kind=event_bus)
PresetRef     = ObjectRefV1(kind=preset)

AudioSourceRef = TrackRef | InstrumentRef | BusRef | PluginRef
EffectRef      = PluginRef
```

ソースに書かれたオブジェクトのID:

```text
resolved-id =
    lowercase-hex(
        SHA-256(
            Deterministic-CBOR([
                "soraoto-project-object-v1",
                kind,
                normalized-module-uri,
                qualified-source-name
            ])
        )[0..16]
    )
```

Componentが作るオブジェクトのIDには、§20.5のComponentの全体IDの導出をそのまま使う。コンパイラが作るオブジェクトのIDには、それを定義するIRの節にある、領域を分けたグラフ/オブジェクトの生成規則を使う。

したがって、直列化したResolved Project IRは、ファイルシステムの絶対パスや変更できる表示名に依存しない。

`AudioSourceRef` は audio output を持つ object のみ参照可能。
`PluginRef` が generator/instrument/effect 等どの kind かは resolved Project IR で type-checkする。

### ParameterRefの識別

パラメータのobject IDは、実行時のUInt32のパラメータIDとは独立に導く。

```text
Host Track/Bus parameter:

    SHA-256(
      Deterministic-CBOR([
        "soraoto-parameter-ref-v1",
        owner_object_id,
        standard_parameter_semantic_path
      ])
    )[0..16]

WASM Plugin parameter:

    SHA-256(
      Deterministic-CBOR([
        "soraoto-parameter-ref-v1",
        plugin_instance_object_id,
        ParameterDescriptor.path
      ])
    )[0..16]

External Plugin parameter:

    SHA-256(
      Deterministic-CBOR([
        "soraoto-parameter-ref-v1",
        external_adapter_instance_id,
        stable_semantic_mapping_path
      ])
    )[0..16]
```

小文字の32桁の16進数の`ObjectRefV1.id`として保存する。

実行時の`parameter_id: UInt32`は、ABIの中だけで使う検索のキーであり、それだけで永続的なProjectの識別になることはない。

スカラー値の正規の意味:

```text
Int       = signed 64-bit integer
Float     = IEEE-754 binary64 finite value

Norm      = Float in 0..1
Velocity  = Norm
Expression= Norm

Pan       = Float in -1..1
Balance   = Float in -1..1
Width     = Float in 0..2

Db        = Float, decibels
Hz        = Float, hertz
Bpm       = Float > 0, beats/minute
Semitone  = Float, 12-TET semitone distance
Cent      = Float, 1/100 semitone

Pitch     = Float semitone position, C-1 = 0
PitchClass= UInt8 0..11, C=0
```

ステレオの制御:

```text
Pan:
    mono source position
    -1 = hard left
     0 = center
    +1 = hard right

Balance:
    stereo channel balance
    -1 = right muted
     0 = unchanged
    +1 = left muted

Width:
    0 = mono sum
    1 = unchanged stereo width
    2 = maximum standard widening
```

Mid/Sideの幅の基準:

```text
M = (L + R) / sqrt(2)
S = (L - R) / sqrt(2)

S' = S * Width

L' = (M + S') / sqrt(2)
R' = (M - S') / sqrt(2)
```

モノラルのPanは等パワーとする。

```text
theta = (Pan + 1) * pi / 4

L = mono * cos(theta)
R = mono * sin(theta)
```

したがって、中央のPanは各出力チャンネルで約`-3.0103 dB`になる。

ステレオのBalance:

```text
if Balance < 0:
    L' = L
    R' = R * (1 + Balance)

else:
    L' = L * (1 - Balance)
    R' = R
```

Widthも使うステレオの音源は、次の順に処理する。

```text
Width
then Balance
```

モノラルの音源にはPanを使う。先にステレオへ変換していないモノラルの音源にBalanceを適用することは、型または設定のエラーとする。

`Duration` は note/event context では `MusicalDuration` のalias。
`Beat` は resolved IR では `MusicalTime` を使用する。
source-level `Bar` locator は meter map で `MusicalTime` へ compile-time resolveし、Resolved Project IRには残さない。

単位付き値は型安全に扱う。

```text
gain: -6db
cutoff: 2.5khz
attack: 5ms
velocity: 0.8
```

```text
velocity: -6db   // type error
```

`Interval` / `Semitone`:

```text
Interval {
    semitones: Float
}
```

12-TETで:

```text
+1 semitone = 100 cent
+12 semitone = 1 octave
```

`Pitch` は C-1=0 を基準とする semitone position を保持し、microtonal pitch は fractional value を許可する。

`Meter`:

```text
Meter {
    numerator: UInt16
    denominator: UInt16
}
```

制約:

```text
numerator >= 1
denominator = power of two
1 <= denominator <= 64
```

`BitDepth`のソースリテラル:

```text
16bit
24bit
32bit
```

PCM integer render では 16/24bit、float render では 32bit を使用する。

---

# 5. 音符

音符は、区間のパート(§32)と`let`の断片(§16)に書く。長さは§6、小節は§7、強さは§8、文法は§62.7とする。

```soraoto pattern
{
  @8 !mf
  a4:2 b c#5 d:2 _ e |
  [c4 e g]:4 ~:2 _:2 |
}
```

## 5.1 音高

音高は、小文字の音名、任意の変化記号、オクターブで書く。

```text
c4  f#4  bb3  c##5  c-1
```

音符では、オクターブを省ける。

```text
省略した音:
    同じ小節の、直前に書いた音のオクターブの番号を使う
各小節の最初の音:
    番号が必要。なければコンパイルエラー
和音の中:
    最初の音は直前の番号を、2つ目からは和音の中の直前の音の番号を使う
和音の後:
    和音の最初の音の番号を使う
```

番号は音の近さでは決めない。`b4 c`の`c`はC4である。

休符、持続、`chord`は番号を変えない。`$名前`の断片は、呼び出し側と番号をやり取りしない(§16.3)。`( ... | )*N`の2回目からも、書かれた小節をそのまま使う。

## 5.2 休符 `_`

`_`は音を鳴らさずに時間を進める。直前の音は、そこで終わる。

## 5.3 持続 `~`

`~`は、直前に鳴らした音符か和音を、打ち直さずに延ばす。小節線を越えてよい。

次はコンパイルエラーとする。

```text
直前に鳴る音がない、または直前が休符
パート、`loop`、`voice`、断片の先頭
```

区間の先頭を`~`で始めることもエラーとする。区間を越えて延ばすときは、前の区間の最後に書く(§10.4)。

---

# 6. 長さ

## 6.1 単位 `@`

`@N`は、後に続く音符の1単位の長さを決める。

```text
@N:
    N > 0
    単位 = 4/N 拍
@Nd:
    単位 = 6/N 拍
@Nt:
    単位 = 8/(3N) 拍
@N(A:B):
    単位 = 4/N * B/A 拍
    A > 0、B > 0
```

`@16(5:4)`は、16分音符4つ分の時間に5つ入れる。

有効な範囲:

```text
最初の小節より前の`@`:
    そのパート、`loop`、`voice`、断片の全小節
小節の中の`@`:
    次の`@`か、その小節の終わりまで
```

各小節は、先頭で必ず前者に戻る。前者がないときは、音符は`@4`、ドラムのレーン(§40)は`@16`とする。`@`は呼び出し側と断片の間で引き継がない。

## 6.2 倍率 `:N`

音符の後の`:N`は、単位のN倍の長さを表す。省くと1とする。

```text
:2      2倍
:1.5    3/2倍
:1/3    1/3倍
```

小数は、書かれた10進数を正確な有理数として扱う。長さは§62.16の有理数で計算し、丸めない。`N > 0`とする。

音名と`:N`の間に空白を置けない。

---

# 7. 小節 `|`

`|`は小節の終わりを表す。小節の長さは、その位置の拍子(§33.2)で決まる。

```text
不足:
    残りは休符とし、警告する
一致:
    有効
超過:
    コンパイルエラー
```

次の不足は警告しない。

```text
`pickup`で始まる曲の、最後の小節
`_`か`~`だけの小節
```

`_`か`~`の1つだけを、`:N`なしで書いた小節は、小節全体の休符か持続とする。

## 7.1 直前の小節の繰り返し `%`

`%`だけの小節は、直前の小節を繰り返す。`%*N`はN小節分繰り返す。

```soraoto pattern
{ @8 c4 e g e c e g e | %*3 | }
```

写すのは、書かれた内容である。`root`や`chord`は、写した先のコードで決まる(§14)。Macroは写した後に実行する。

パート、`loop`、`voice`、断片の最初の小節には書けない。

---

# 8. 強さ

音の強さ(ベロシティ)は、音符が始まるときの強さであり、音量(gain)とは別である。

```text
!0.8    0から1の数
!mf     強弱記号
```

強弱記号:

```text
pp  0.20
p   0.35
mp  0.50
mf  0.65
f   0.85
ff  1.00
```

ほかの記号はコンパイルエラーとする。

強さは、次の順で最初に見つかったものを使う。

```text
1. 音符の`!`
2. 区間の`dynamics`(§47)
3. 最初の小節より前に書いた`!`
4. mf
```

音符の`!`は、その音符だけに効く。ドラムのセルの強さは§40.3とする。

---

# 9. 和音

`[ ... ]`は、同時に始まり同時に終わる音のまとまりである。長さ、記号、強さ、属性は、全部の音に効く。

```soraoto pattern
{ @4 [c4 e g]:2 [b3 d4 g]!0.9 _ | }
```

同じ音高を2つ書くとコンパイルエラーとする。

`[ ... ]`は発音するイベントで、`chords`(§12)のコードは発音しない和声のイベントである。

---

# 10. パートの構成

パートは、最初に`@`と`!`、続けて小節を並べる。次の構文を加えてよい。

| 書き方 | 意味 |
|---|---|
| `loop { ... }` | 中身を、その位置から区間の終わりまで繰り返す |
| `bar 4 { ... }`、`bar 3..4 { ... }` | 指定した小節を差し替える |
| `pickup { ... }` | 区間の直前に鳴らす |
| `voice 名前 { ... }` | 独立に進む声部 |
| `voicing: 値` | `chord`の配置(§14) |
| `free { ... }` | 格子に合わせない音符 |
| `audio { ... }` | 音声クリップ(§64)。`sound`のないtrackだけ(§41) |
| `takes { ... }` | テイクとcomp(§64.10)。`sound`のないtrackだけ(§41) |

パートの内容は、書いた順に、区間の先頭から並べる。`bar`、`pickup`、`voice`、`free`、`audio`、`takes`は、並べる位置を進めない。

1つのパートに、音符の小節とドラムのレーン(§40)を混ぜて書けない。

## 10.1 `loop`

`loop`の長さは1小節以上とする。区間の残りが割り切れないときは、最後の回を区間の終わりで打ち切る。`loop`の後ろに小節を書くとコンパイルエラーとする。

## 10.2 `bar`

- 番号は1から数え、範囲は両端を含む。中身の小節数は範囲と一致しなければならない。
- `loop`、`%`、`( ... )*N`、断片を展開した後に差し替える。
- ドラムでは、書いたレーンだけを差し替える。ほかでは、その声部の小節全体を差し替える。
- 中身は`~`で始められない。範囲の外から延びてきた音は、範囲の先頭で終わる。
- 同じ小節(ドラムでは同じレーン)を2回差し替えるとコンパイルエラーとする。

## 10.3 `pickup`

- 終わりを区間の先頭に揃える。長さは直前の区間より短くなければならない。
- 直前の区間の音は消さずに重ねる。同じトラックの音と時間が重なるときは警告する。
- コードと調は、これから始まる区間の先頭のものを使う。
- 曲の先頭では、始まりを前へ延ばす(§32.1)。小節の番号は変わらない。
- 1つのパートか声部に1つだけ書ける。中身に`|`を書いてよい。

## 10.4 区間を越える持続

パートの最後の`|`の後に`~:N`を書くと、最後に鳴っている音を、区間の終わりからN単位延ばす。

```soraoto section
section Chorus 2 {
  Lead { @8 a4:4 b:4 | e5:8 | ~:2 }
}
```

次はコンパイルエラーとする。

```text
最後が休符
`loop`、`bar`、`pickup`、断片の中
```

延びた音と、次の区間の同じ高さの音が重なるときは、次の音の直前で終える。

## 10.5 `voice`

声部は、それぞれ`@`、`!`、`loop`、`bar`、`pickup`、オクターブの番号を持つ。`voice`を使うパートでは、小節と`loop`をすべて`voice`の中に書く。`voice`は入れ子にできない。同じ名前は1回だけ使える。

## 10.6 `free`

`free`は、格子に合わない音符を1つずつ書く。

```soraoto section
section Solo 4 {
  Lead {
    free {
      1.1 c4 1/4
      2.3+1/32 [e4 g4] 1/8 !0.8
      2.4-1/64 a4 1/8t !0.6{ technique: hammer }
    }
  }
  Drums { free { 1.1 Kick 1/16 !0.9 } }
}
```

位置は`小節.拍`に、任意のずれを足す。

```text
小節:
    区間の中で1から数える
拍:
    1から数える。1拍は拍子の分母の音符
ずれ:
    音の長さ(§62.4)。前にも後ろにも書ける
```

`2.10`は2小節目の10拍目であり、小数ではない。

続けて、オクターブ付きの音高、和音、ドラムのレーン名のいずれかと、長さを書く。始まりは区間の中になければならず、終わりが区間を越えるとコンパイルエラーとする。同じパートの小節の音符とは重ねて鳴らす。

---

# 11. 音符の属性

音符、和音、`chord`は、後ろに属性を持ってよい。

```soraoto pattern
{ @8 c4:2{ gate: 0.8 } f5{ grace: e5 } e4:2{ technique: hammer } _:3 | }
```

書く順序は次のとおりとする。空白は置けない。

```text
音  :長さ  記号  !強さ  { 属性 }  *回数
```

記号は、1つだけ書ける。

| 記号 | 意味 |
|---|---|
| `>` | `articulation: accent`。強さを1.15倍し、1で止める |
| `'` | `articulation: staccato`。`gate`を書かないとき、`gate: 0.5` |

`c4*4`と`[c4 e]:2*4`は、同じ音符を4回、続けて鳴らす。長さは1回分の長さである。

共通の属性:

```text
gate: Float = 1.0
articulation: String?
expression: Norm = inherited/default expression
pressure: Norm?
timbre: Norm?
pan: Pan?
pitch_curve: NoteCurve<Semitone>?
grace: Pitch | List<Pitch>
```

`gate`:

```text
0 < gate <= 2

performance duration =
    authored note duration * gate
```

音符の位置は、`gate`を掛けた長さではなく、**書かれた**長さだけ進む。したがって、`gate > 1`は次の音符と重なってよい。`gate`を掛けた長さが区間の終わりを越えるときは、§19.7に従う。

`articulation`は意味を表す名前である。次の標準の名前は、引用符なしで書ける。

```text
staccato
legato
tenuto
accent
```

`NoteCurve`の属性には、`curve { ... }`か、`let`で名前を付けた曲線を書く。どちらも意味は同じである。

```soraoto
let up = curve { 0st -> 2st }
section A 1 { Vocal { @2 c4{ pitch_curve: $up } d4{ pitch_curve: curve { 0st -> 0.6st:3 0.6st -> 0st } } | } }
```

曲線は音符の長さ全体(§63.2)に当てはめ、`:N`の比で分ける。小節がないので、`|`と`@`は使えない。`curve { ... }`を、`NoteCurve`でない属性に書くとコンパイルエラーとする。

楽器に固有の属性は、選んだPerformanceの系統(§35–39)が定義し、§63へ変換する。未知の属性はコンパイルエラーとし、黙ってPluginへ渡してはならない。

アーティキュレーションの対応先は、Instrument Performance Compiler、WASM Pluginの意味によるアーティキュレーション、External Plugin Adapterのいずれかとする。Core DSLに固定のMIDIキースイッチを書かない。

## 11.1 前打音 `grace`

`grace`は、音符の直前に短い音を鳴らす。本体の位置と長さは変わらない。

```text
n = 前打音の数
g = min(1/32音符, 本体の書かれた長さ / 4)

i番目(0から)の前打音:
    始まり = 本体の始まり - (n - i) * g
    長さ   = g
    強さ   = 本体の強さ * 0.8
```

始まりが曲の始まりより前になるときは、曲の始まりに収める。長さが0になった前打音は出さない。

---

# 12. コード進行 `chords`

`chords`は、発音しない和声の時間軸である。区間ごとに書く。

```soraoto section
section Verse 4 {
  chords { C | G/B | Am7:3 Am7/G | F G | }
}
```

- 1小節に長さなしで並べたコードは、小節を均等に分ける。
- `:N`を1つでも書いた小節では、`@4`を単位とし、省いたものは1とする。合計が小節の長さと違うときは、§7と同じ扱いとする。
- `N.C.`は、コードのない範囲を表す。
- `~`は、直前のコードを延ばす。
- `%`、`( ... | )*N`、`loop { ... }`、`$名前`を、パートと同じ意味で使える。

`chords`を書かない区間と、`chords`が足りない部分には、コードがない。

`chords |> ...`のように名前として書いた`chords`は、その区間の、移調した後のコードの列を表す。

コード記号:

```text
C  Cm  C7  Cmaj7  CM7  Cm7  CmM7  C6  C6/9
Cdim  Caug  Csus2  Csus4  C7sus4  Cadd9
Cm7b5  C7#9  F#m7  Bbmaj7
C/E  G/B
```

ローマ数字とナッシュビルの数字も、型付きの`Chord`へ解決する。

```soraoto section
section Verse 4 { chords { I | V/vi | vi | IV | } }
```

```soraoto section
section Verse 4 { chords { 1 | 5 | 6m | 4 | } }
```

文法は§62.18、解決の規則は§62.21とする。未知のコード記号はコンパイルエラーとする。

# 13. Chord / Chord Context

正規の和声の値は、鳴るピッチクラスと、構造上のコードの度数の両方を保つ。

```text
ChordToneV1 {
    degree: UInt8?

    alteration: Int8?
    semitones: Int16
}

Chord {
    root: PitchClass
    bass: PitchClass

    tones: List<ChordToneV1>

    pitch_class_mask: UInt16
    symbol: String?
}
```

`ChordToneV1.degree`:

```text
1..13:
    known structural diatonic degree

null:
    structural degree unknown
    used for imported/external pitch-set-only harmony
```

度数が分かっているとき:

```text
alteration is required

base semitones:
    1  -> 0
    2  -> 2
    3  -> 4
    4  -> 5
    5  -> 7
    6  -> 9
    7  -> 11
    8  -> 12
    9  -> 14
    10 -> 16
    11 -> 17
    12 -> 19
    13 -> 21

semitones =
    base_semitones(degree)
    + alteration
```

現在、ソースのコード修飾が作る変化:

```text
-1, 0, +1
```

プログラムで作るChordの値では、次を許す。

```text
-2..+2
```

`degree=null`のとき:

```text
alteration = null
0 <= semitones <= 11
```

正規の根音の構成音:

```text
degree = 1
alteration = 0
semitones = 0
```

これがちょうど1つ必要である。

構成音の正規の順序:

```text
1. known degree ascending
2. same degree: alteration ascending
3. unknown degree after known tones
4. unknown: semitones ascending
```

`(degree, alteration, semitones)`が完全に同じ重複は取り除く。

`pitch_class_mask`は導く値であり、独立には書かない。

```text
mask = 0

for tone in tones:
    pc =
        (root + tone.semitones) mod 12

    set bit pc
```

ビット`0..11 = C..B`。

したがって、`root`は常にこのマスクに含まれなければならない。

分数コード:

```text
bass may differ from root
bass need not be present in pitch_class_mask
```

`symbol`は、あれば、書かれた、または表示用のコードの綴りを保つ。意味の識別には使わない。

## 13.1 ChordContext

```text
ChordContext {
    current: Chord
    previous: Chord?
    next: Chord?

    start: MusicalTime
    end: MusicalTime
    duration: MusicalDuration

    index: UInt32
}
```

補助関数:

```text
root(ctx)        -> PitchClass
bass(ctx)        -> PitchClass

third(ctx)       -> PitchClass
fifth(ctx)       -> PitchClass
seventh(ctx)     -> PitchClass
ninth(ctx)       -> PitchClass

tone(ctx, n)     -> PitchClass
degree(ctx, n)   -> PitchClass
tones(ctx)       -> List<Tone>
```

`ctx`には、`Chords`の項目か、`Chord`の値(`next`や、ノートの`chord`)を渡す。

パートのMacroでは、区間の最後のコードの`next`を、演奏順で次の区間の先頭のコードとする。その区間の移調(§32.2)も済ませる。次の区間がないか、その区間の先頭の位置から始まるコードがなければ`null`とする。`chords`に掛けるMacroと、断片の中のMacroでは、区間の中のコードだけが見え、最後のコードの`next`は`null`である。

`root/bass`は直接のフィールドである。

構造を調べる補助関数:

```text
third   -> degree 3
fifth   -> degree 5
seventh -> degree 7
ninth   -> degree 9
```

その構造上の度数の構成音がないとき:

```text
compile error
```

`b9`と`#9`の両方があるなど、求めた度数の変化した構成音が複数あるとき:

```text
ambiguous chord-tone error
```

代わりに、`tone(ctx,n)`か、Macroでの明示的な絞り込みを使う。

`tone(ctx,n)`:

```text
n is 1-based
indexes canonical Chord.tones order
returns:
    (root + selected.semitones) mod 12
```

範囲外はコンパイルエラーとする。

`degree(ctx,n)`は**音階の度数**であり、コードの構成音の度数ではない。

```text
requires active KeyContextV1

ordered scale =
    set bits of KeyContextV1.scale_mask
    in ascending semitone offset from tonic

1 <= n <= ordered scale tone count

result =
    (tonic + ordered_scale[n-1]) mod 12
```

KeyContextV1がないか、度数が範囲外ならコンパイルエラーとする。

`tones(ctx)`は、正規の順序の`Chord.tones`を、次の項目の並びとして返す。

```text
Tone {
    degree: Int
    alteration: Int
    semitones: Semitone
    pitch_class: PitchClass      (root + semitones) mod 12
}
```

`ScaleEvent.pitch_class_mask`とは異なり、`KeyContextV1.scale_mask`は**主音からの音程の差**を保存する(§33.3)。

---

# 14. コードへの追従

音符の位置に次の語を書くと、その音符が始まる瞬間のコードから音高を決める。

```text
root  third  fifth  seventh  ninth  bass  chord
```

```soraoto section
section Verse 2 {
  chords { A | F#m7 | }
  Bass { loop { @8 root2:2 root fifth:2 root bass:2 | } }
  Keys { voicing: close(c4)  @4 _ chord _ chord | % | }
}
```

オクターブの番号は、**根音の高さ**を決める。省略の規則は§5.1と同じで、音名と番号を共有する。

```text
root_pitch =
    12 * (octave + 1)
    + chord.root

third / fifth / seventh / ninth =
    root_pitch
    + 度数3 / 5 / 7 / 9の構成音のsemitones

bass =
    chord.bassと同じピッチクラスで、root_pitch以下の最も高い音
```

`2`の例:

```text
C:
    root  = C2
    fifth = G2

G/B:
    root  = G2
    bass  = B1
```

度数の構成音がないとき、または変化した構成音が複数あるときは、§13.1の補助関数と同じくコンパイルエラーとする。

コードのない所で使うとコンパイルエラーとする。音の途中でコードが変わっても、鳴っている音は変わらない。

## 14.1 `chord`と`voicing`

`chord`は、コードの構成音を和音として鳴らす。番号は付けられない。配置は、パートの`voicing`で決める。省くと`close(c4)`とする。

```text
close(P):
    構成音のピッチクラスを、P以上の最も低い音に置く

open(P):
    close(P)の、下から2番目の音を1オクターブ上げる
    構成音が3つ未満なら、close(P)と同じ
```

どちらも、分数コードのベース音は加えない。声部のつながりを考えた配置には、Macroの`ChordVoicing`(§19.8.9)を使う。

---

# 15. 和声からの生成

`chords`を入力にして、Macroで音符を作る。

```soraoto section
section Verse 8 {
  chords { C | G/B | Am7 | Fmaj7 | C | G/B | F | G | }
  Bass = chords |> BassLine("1...1.8.")
  Piano = chords |> ChordVoicing(style: open)
  Guitar = chords |> GuitarVoicing(style: open) |> GuitarStrum("D.DU.UD.")
}
```

Compilerは依存関係を保持し、コードを変えたときは、それに依存する部分だけを作り直す。

---

# 16. `let`と断片

`let`は、値、音楽のまとまり(断片)、計算に名前を付ける。

```soraoto
let lead_gain = -3db
let groove = drums {
  @16
  Kick:  x...x...x...x... |
  Snare: ....X.......X... |
}
let motif($root) = { @8 $root:2 e4 $root }
let boost($v, $amount) = clamp($v * $amount, 0, 1)
let answer = $motif(g4) |> Transpose(12st)
```

## 16.1 種類

`=`の右の形で種類が決まる。

| 形 | 種類 |
|---|---|
| `{ ... }`、`notes { ... }` | 音符の断片 |
| `drums { ... }` | ドラムの断片 |
| `chords { ... }` | コードの断片 |
| `lyrics { ... }` | 歌詞の断片 |
| `curve { ... }` | 値の曲線(§47) |
| `effects { ... }` | エフェクトの並び(§34) |
| `名前 { 項目: 値 }` | 設定した音源かエフェクト |
| それ以外 | 式(§62.8) |

代入の書き方は`=`だけとする。`tab`と`strum`は予約し、使うとコンパイルエラーとする。

## 16.2 参照と呼び出し

- 参照は、常に`$名前`と書く。`$`のない名前は、組み込みの語、`track`、`instrument`、`bus`、`section`、音源、エフェクト、Macroを指す。
- 引数付きの`let`は`$名前(値, ...)`と呼ぶ。引数は順番か、`名前: 値`で渡す。数と型が合わなければコンパイルエラーとする。
- 引数の型は使い方から決める。1つに決まらなければコンパイルエラーとする。
- 使う場所より後ろで定義してよい。循環はコンパイルエラーとする。
- 種類の合わない場所で参照するとコンパイルエラーとする。

## 16.3 音符とドラムの断片

断片は、書かれた場所ではなく、使う場所の小節の長さ、コード、調で解決する。

次は、断片と呼び出し側の間で引き継がない。

```text
`@`の単位
`!`の強さ
オクターブの番号
持続`~`の対象
```

使える場所:

```text
`|`を含まない断片:
    小節の中の、音符を書ける所。長さは中身の合計
`|`を含む断片:
    `|`から次の`|`までに、単独で置く。中身の小節をそのまま並べる
```

```soraoto pattern
{ $riff | $riff*2 | c4:4 | }
```

`$名前`が`}`の直前で単独のときは、最後の`|`を省ける。

```soraoto pattern
{ loop { $groove } }
```

ドラムでは、レーンの前に`$名前`を1つ書ける。書いたレーンは、断片の同じ名前のレーンを置き換える。

`$名前:N`と記号は、引数か`let`の値が音高のときだけ書ける。

断片の中に、`voice`、`bar`、`pickup`、`voicing`、`free`、`audio`、`takes`は書けない。

---

# 17. 繰り返し

| 書き方 | 繰り返すもの |
|---|---|
| `%`、`%*N` | 直前の小節(§7.1) |
| `( ... \| ... \| )*N` | 小節のまとまり |
| `$名前*N` | 断片 |
| `c4*N`、`[c4 e]*N` | 1つの音符か和音(§11) |
| `loop { ... }` | 区間の終わりまで(§10.1) |
| `Chorus*N` | 演奏順の中の区間(§32.2) |

`N`は1以上の整数で、全部で鳴らす回数を表す。

`( ... )*N`は入れ子にできる。`)`の前には`|`が必要である。中身は書かれた内容として繰り返し、`root`や`chord`は繰り返した先のコードで決まる。

ドラムでは、レーンごとに`%`と`( ... )*N`を使う。

---

# 18. 計算する`let`

右が式の`let`は、値を返す純粋な計算である。

```soraoto
let half($x) = $x * 0.5
let fade($t) = lerp(-18db, -6db, ease_in($t))
```

途中の値に名前を付けるときは、`{ let … return … }`と書く。`{`の次が`let`のときだけ、この形として読む。

```soraoto
let by_degree($c, $order) = {
  let all = tones($c)
  return $order |> flat_map |$d| { $all |> filter |$t| { $t.degree == $d } }
}
```

- Track、Bus、グラフ、断片の構造は作れない。
- 自分自身を直接または間接に呼ぶとコンパイルエラーとする。
- 組み込みの関数(§62.20)には`$`を付けない。

---

# 19. Macro

`macro`は、**有限の型付きのEvent Streamから、有限の型付きのEvent Streamへの**純粋な変換である。

```text
Stream<T>

Notes              = Stream<NoteEvent>
Chords             = Stream<ChordEvent>
AutomationEvents<T> = Stream<AutomationEvent<T>>
Performance<T>     = Stream<T>
```

標準Macro(§19.8):

```text
Humanize
Quantize
Swing
Transpose
Arpeggio
Accent
BassLine
WalkingBass
ChordVoicing
Rhythm
GuitarVoicing
GuitarStrum
```

Macroはコンパイル時だけに実行し、Audio Threadでは実行しない。

### 掛け方

```soraoto
section Verse 4 {
  Arp { @8 c4 e g c5 g4 e c e | %*3 | } |> Swing(amount: 0.6)
  Keys = chords |> ChordVoicing()
  Double = Lead |> Transpose(12st)
}
track Arp {
  sound: SoraotoSynth.soft_pluck
  apply: Swing(amount: 0.6) |> Accent(every: 4)
}
```

| 書く場所 | 入力 |
|---|---|
| パートの`}`の後ろ | そのパートの全声部。`pickup`と`free`を含む |
| `名前 = 元 \|> ...` | 元の内容(§32.4) |
| `let`の断片か`$名前`の後ろ | その断片 |
| `track`と`group`の`apply:` | そのトラック、またはグループの中の各トラックの、区間1つ分の内容 |

最初の引数には、入力のStreamを渡す。書くのは2つ目の引数からとする。`|>`は左から順に掛ける。

### 実行の順番

区間の演奏1回ごとに、パートごとに次を行う。

```text
1. `loop`、`bar`、`%`、`( ... )*N`、断片を展開する
2. 演奏順の`key`(§32.2)で、音符とコードを移調する。ドラムは変えない
3. 音の強さを決める(§8)
4. 区間の`|>`を掛ける
5. `track`の`apply:`、続けて内側から順に`group`の`apply:`を掛ける
6. ドラムのロールとフラム、音符の`grace`を展開する
7. `humanize { }`(§34)を掛ける
```

したがって、`range`やフレットの範囲は、移調した後の音高に対して守られる。

`let`の中の`|>`は、使う場所の手順1で実行する。

## 19.1 Event Streamのモデル

すべての要素は、論理的に次を持つ。

```text
StreamItem<T> {
    id: EventId
    time: MusicalTime
    value: T
    provenance: Provenance
}
```

`time`は区間の始まりからの相対とする。

`EventId`は128ビットの安定したIDである。

```text
EventId = EventId128
EventId128 = Bytes length exactly 16
```

`EventId`は`EventId128`の完全な別名であり、別の型ではない。

### 書かれたイベントのID

```text
payload =
    Deterministic-CBOR([
        "soraoto-event-id-v1",
        section_name,
        occurrence,
        part_name,
        voice_name,
        region,
        lane_name,
        bar,
        index,
        tone
    ])

EventId128 = SHA-256(payload)[0..16]
```

| 項目 | 値 |
|---|---|
| `section_name` | 演奏する区間の名前。派生した区間では、派生した側の名前 |
| `occurrence` | 演奏順の中で、その区間が何回目か。0から数える |
| `part_name` | トラックの名前。コードは`chords` |
| `voice_name` | 声部の名前。なければ空文字列 |
| `region` | `main`、`pickup`、`free`、`audio` |
| `lane_name` | ドラムのレーン名。なければ空文字列 |
| `bar` | 展開した後の小節の番号。1から数える。`free`と`audio`では0 |
| `index` | その小節(`free`と`audio`ではそのブロック)の中で、発音するイベントが何番目か。0から数える |
| `tone` | 和音の中で、低い方から何番目の音か。0から数える |

- `index`は、休符と持続を数えない。`c4*4`は4つと数える。ドラムではセルの番号とする。
- 断片の音符は、使った場所の小節の音符として数える。
- `bar`で差し替えた小節も、その小節の番号を使う。
- ファイルの中の文字の位置を使わない。したがって、コメント、空白、別の区間、別のパート、別の小節の中身を編集しても、IDは変わらない。
- 小節の中に音符を加えると、同じ小節の後ろの音符のIDが変わる。小節を加えると、同じパートの後ろの小節のIDが変わる。

### Macroが作るイベントのID

```text
payload =
    Deterministic-CBOR([
        "soraoto-derived-event-id-v1",
        macro_name,
        stage,
        input_event_id_or_null,
        ordinal
    ])
```

`stage`は、そのパートに掛けるMacroの並びの中での番号、`ordinal`は同じ入力から作った要素の番号で、どちらも0から数える。入力のない全体の生成では、`input_event_id_or_null`をnullとし、`ordinal`を出力の番号とする。

- `map`、`filter`は、入力のIDを保つ。
- `flat_map`の1個目は入力のIDを継ぎ、2個目からは導く。
- 関数`note`(§19.6.1)の値は、まだIDを持たない。Streamの`map`か`flat_map`の結果になったときに、上の規則でIDが付く。それより前に`id`を読むと、コンパイルエラーとする。
- 同じ入力の要素から作った`note`の値のうち、同じ位置のものは、1つの和音とする。
- `fold`のように複数の入力から作る要素は、最初に使った入力のIDから導く。

同じパートの1回の演奏の中でIDが重複したときは、コンパイルエラーとする。別の値を混ぜて黙って作り直してはならない。

SHA-256はFIPS 180-4とする。

### ノートのコード

ノートは、項目`chord`と`degree`を持つ。どちらも読むだけで、`with`では変えられない。

| 項目 | 値 |
|---|---|
| `chord` | そのノートを作ったコード。なければ`null` |
| `degree` | `chord`の中での度数。`chord`がないか、今の音の高さがコードの構成音でなければ`null`。同じ音が2つあれば、小さい度数 |

- 標準Macroが`Chords`から作るノートには、そのコードを付ける。関数`note`では、引数`chord`の値とする。`with`で変えたノートは、`chord`を引き継ぐ。
- `degree`は、読むたびに`chord`と今の音の高さから求める。音の高さを変えても、古い度数は残らない。
- 移調(§32.2)では、ノートの`chord`も一緒に移す。

## 19.2 Macroの本体の構文

本体は、`let`と、最後の`return`だけを持つ純粋な式のブロックである。

```soraoto
macro AccentEvery($input: Notes, $every: Int, $amount: Float) -> Notes {
  let out = $input |> map |$n, $i| {
    if $i % $every == 0 {
      $n with { velocity: clamp($n.velocity * $amount, 0, 1) }
    } else {
      $n
    }
  }
  return $out
}
```

- 引数、`let`、処理の変数は、すべて`$名前`で参照する。
- `map`などの処理は、必ず`{ }`で囲む。`{ }`の中で`let`を使うときは、最後の値に`return`を付ける。使わないときは、式を1つだけ書く。
- `if`には`else`が必要である。
- 途中で抜ける`return`はない。
- 変更できる変数、I/O、thread、async、wall clockは使えない。

構文は§62.7、演算の意味は§19.3とする。

### 変更しない更新

```text
値 with { 項目: 式  ... }
```

は、元の値を変えず、新しい値を返す。

### `match`

```text
match 値 {
    値の形 [if 条件] => { 式 }
    ...
    _ => { 式 }
}
```

上から順に評価する。すべての場合を網羅しない`match`は、コンパイルエラーとする。

## 19.3 Streamの演算

次の演算を、言語の組み込みとして定める。例の`$stream`、`$input`は入力の`Stream<T>`である。

`map`、`filter`、`flat_map`、`take`、`drop`、`fold`、`scan`、`count`、`sum`、`rotate`、`sort`、`unique`、`min_by`は、`List`にも使える。

- `List`に使うと、結果も`List`になる。`fold`、`count`、`sum`、`min_by`は1つの値になる。`map`と`scan`のブロックは、どの値を返してもよい。`flat_map`のブロックは、並びを返す。
- 両端が整数の範囲`a..b`を渡すと、`a`から`b - 1`までの整数の`List`として扱う。`a >= b`なら空とする。
- `count`、`sum`、`rotate`、`sort`、`unique`、`min_by`にStreamを渡すと、項目の`List`として扱う。

### `map`

```text
$stream |> map |$item, $index| { 式 }
```

1 input item につき 1 output item。

### `filter`

```text
$stream |> filter |$item, $index| { 条件 }
```

`predicate == true` の item のみ残す。

### `flat_map`

```text
$stream |> flat_map |$item, $index| { [$item0, $item1, ...] }
```

0 個以上の item を生成できる。

削除:

```text
$input
|> flat_map |$e, $i| {
    if $e.velocity < 0.1 { [] } else { [$e] }
}
```

複数生成:

```text
$input
|> flat_map |$e, $i| {
    [$e, $e with { time: $e.time + 1/8 }]
}
```

### `enumerate`

```text
$stream |> enumerate
```

`Stream<(Int, T)>` を返す。index は canonical stream order に対する 0-based index。

### `take` / `drop`

```text
$stream |> take(8)
$stream |> drop(4)
```

### `merge`

```text
$a |> merge($b)
```

両 stream の絶対 time を維持したまま overlay し、canonical order に再整列する。

### `shift`

```text
$stream |> shift(1/8)
$stream |> shift(-20ms)
```

全 item の time を同量移動する。

### `window(count: ...)`

```text
$stream
|> window(
    count: 4,
    step: 2,
    partial: keep
)
```

返り値:

```text
Stream<Window<T>>
```

```text
Window<T> {
    index: Int
    items: List<StreamItem<T>>
    start: MusicalTime
    end: MusicalTime
}
```

`partial`:

```text
keep
drop
```

### `window(time: ...)`

```text
$stream
|> window(
    time: 1bar,
    step: 1bar,
    align: bar,
    partial: keep
)
```

`align`:

```text
stream_start
bar
project
```

最初の組の始まりを決める。省くと`stream_start`とする。

- `stream_start`: 最初の項目の位置
- `bar`: 最初の項目がある小節の先頭
- `project`: 曲の始まりから`step`ごとの位置のうち、最初の項目以前で最も近い位置

### `group_by_time`

```text
$stream |> group_by_time()
```

同一 logical time の item を 1 `Window<T>` にまとめる。

### `fold`

```text
let total =
    $stream
    |> fold(0) |$state, $item, $index| {
        $state + 1
    }
```

`fold` は Stream ではなく最終 accumulator value を返す。

### `scan`

```text
$stream
|> scan(0) |$state, $item, $index| {
    $state + 1
}
```

各 step の accumulator を `Stream<S>` として返す。

各 output item:

```text
time = corresponding input item time
id = 入力のidから§19.1で導く
```

### `sort_within_time`

```text
$stream
|> sort_within_time |$item| { $item.pitch }
```

同一 time bucket 内だけを key の昇順で安定 sort する。

異なる time 間の順序を変更してはならない。

### `count`、`sum`、`rotate`、`sort`、`unique`、`min_by`

```text
[3, 1, 2] |> count                      3
[3, 1, 2] |> sum                        6
[3, 1, 2] |> rotate(1)                  [1, 2, 3]
[3, 1, 2] |> sort                       [1, 2, 3]
[3, 1, 2] |> sort |$x, $i| { -$x }      [3, 2, 1]
[3, 1, 3] |> unique                     [3, 1]
[3, 1, 2] |> min_by |$x, $i| { $x }     1
```

| 演算 | 結果 |
|---|---|
| `count` | 項目の数 |
| `sum` | 先頭から順に`+`で足した値。空の並びはコンパイルエラー |
| `rotate(by)` | 先頭の`by`個を後ろへ回した並び。`by`は負でもよく、項目の数で割った余りを使う |
| `sort` | 小さい順。ブロックを書くと、その値の小さい順。同じなら元の順 |
| `unique` | 同じ値の2つ目からを除いた並び。残りは元の順 |
| `min_by` | ブロックの値が最も小さい項目。同じなら先のもの。空なら`null` |

`sort`、`unique`、`min_by`は、§62.8の大小の比較を使う。比べられない値があれば、コンパイルエラーとする。

### `ahead`

```text
$chords |> ahead
```

パートに掛けるMacroで、`Chords`の終わりに、次の区間の先頭のコード(§13.1)を足す。次のコードがなければ、何も足さない。

- 足した項目の`time`は区間の長さ、`duration`は次の区間での長さとする。IDは、最後のコードから§19.1で導く。
- 足した項目と、それから作った項目は、`hits`だけが使う。手順4と5(§19)のMacroをすべて掛けた後に取り除く。したがって、途中で位置が前へずれても鳴らない。

### `hits`

```text
$stream |> hits(rhythm, letters, cell: 1/8)
```

コードかノートに、文字で書いたリズムを当てはめ、`Stream<Hit>`を返す。文字の意味は、その後の処理が決める。

```text
Hit {
    index: Int
    letter: String
    time: MusicalTime
    duration: MusicalDuration
    end: MusicalTime
    accent: Bool
    items: Stream<T>
}
```

同じ位置で始まる項目を1組とする。組は、次の組が始まるか、中の項目がすべて終わるまで続く。

| `rhythm`の文字 | 意味 |
|---|---|
| `letters`にある文字 | `cell`の長さの音 |
| `.` | 休み |
| `~` | 前の文字を`cell`だけ延ばす。休みの後なら休みのまま |
| `>` | 次の文字を強くする。その`Hit`の`accent`が`true`になる |
| `^` | 次の文字で、次の組を先に鳴らす |

- `>`と`^`は長さに数えず、1つの文字に両方付けてよい。
- 最初の組がある小節の頭から始め、区間の終わりまで繰り返す。区間の終わりを越える分は切る。
- 文字が鳴っている間の組を`items`とする。組がない間は`Hit`を作らない。
- 延ばす途中で次の組が始まれば、そこで前の`Hit`を終え、新しい`Hit`を作る。`accent`は最初の`Hit`だけを`true`とする。
- `^`の付いた文字は、その始まりより後、延ばした終わり以前に始まる最初の組を使う。なければ、今の組を使う。`ahead`で足した項目も、次の組になる。
- `Hit`のIDは、`items`の最初の項目から§19.1で導く。

次はコンパイルエラーとする。

```text
rhythmが空
rhythmの長さ(文字の数 * cell)が小節の整数倍でない
lettersになく、. ~ > ^ でもない文字
> か ^ の次が、lettersの文字でない
1つの文字に、同じ印が2つある
lettersに . ~ > ^ がある
cellが0以下
```

```soraoto
macro Rhythm($input: Notes, $rhythm: String, $cell: BeatDuration = 1/8) -> Notes {
  return $input |> hits($rhythm, letters: "abc", cell: $cell) |> flat_map |$h| {
    let low = ($h.items |> min_by |$n| { $n.pitch }).pitch
    return $h.items
      |> filter |$n| { match $h.letter { "a" => { true } "b" => { $n.pitch == $low } _ => { $n.pitch != $low } } }
      |> map |$n| { $n with { time: $h.time, duration: $h.duration } }
  }
}
```

## 19.4 Streamの正規の順序

各 Macro operator の出力は次の順で canonicalize する。

```text
1. logical time
2. source order
3. emission ordinal
4. EventId
```

`source order`は、ソースに書かれた順とする。和音の中は低い音から、`sort_within_time`などの演算の出力は入力の順とする。

`sort_within_time` を使用した場合のみ 2 の前に user key を入れる。

同一 stream 内に duplicate `EventId` が残った場合は compile error。

これにより同一 source / seed / input に対する結果を完全に再現可能にする。

## 19.5 Streamの有限性

Macro input は compile 時に有限範囲へ解決されていなければならない。

禁止:

```text
infinite stream
unbounded recursion
while
runtime waiting
async stream
```

`window` / `flat_map` の expansion 数は Compiler が静的または実行時 compile budget 内で上限検査する。

Compiler の既定 expansion 上限:

```text
1 macro invocation:
    1,000,000 output items

1 project compile:
    10,000,000 generated items
```

処理系の設定で上限を増やせるが、無限 expansion は常に error。

`List`を作る演算、`List`の`+`、範囲から作る並び、`steps`、`fingerings`が作る項目も、この上限に数える。

## 19.6 決定的な乱数

stateful global RNG は使用しない。

標準 random は key-based。

```text
rand(seed: UInt64, key: Hashable) -> Norm
rand_range(seed, key, min, max)
rand_bool(seed, key, probability)
```

`Hashable`:

```text
Bool
Int
String
Bytes
EventId128
enum value
tuple/list of Hashable
```

Hashableの正規のwire:

```text
Bool:
    {"t":"bool","v":Bool}

Int:
    {"t":"int","v":Int64}

String:
    {"t":"string","v":String}

Bytes:
    {"t":"bytes","v":Bytes}

EventId128:
    {"t":"event_id","v":Bytes length 16}

enum:
    {
      "t":"enum",
      "type": fully-qualified-type-name,
      "case": case-name
    }

tuple:
    {"t":"tuple","v":List<Hashable>}

list:
    {"t":"list","v":List<Hashable>}
```

これを §61 profile の Deterministic CBOR で encode する。
異なる Hashable type が同じ byte sequence になってはならない。

`rand`のアルゴリズム:

```text
payload =
    Deterministic-CBOR([
        "soraoto-rand-v1",
        seed,
        key
    ])

digest = SHA-256(payload)

u64be =
    digest[0] << 56 |
    digest[1] << 48 |
    ...
    digest[7]

u53 = u64be >> 11

rand = Float64(u53) / 9007199254740992.0
```

範囲:

```text
0.0 <= rand < 1.0
```

`rand_bool`:

```text
0 <= probability <= 1
result = rand(seed,key) < probability
```

`rand_range`:

```text
min <= max required
result = min + rand(seed,key) * (max - min)
```

unit付き scalar は同じdimensionのcanonical base unitへ変換して計算し、元target unitへ戻す。

JS Component `soraoto.rand` / `soraoto.randRange` もこの algorithm を使用する。

同一 `(seed,key)` は同一 Norm を返す。
他イベントの追加・削除で既存 EventId-based key の random 値は変化しない。

## 19.6.1 音を作る関数

```text
pitch_class(pitch)            -> PitchClass
above(tone, pitch)            -> Pitch
below(tone, pitch)            -> Pitch
near(tone, pitch, range)      -> Pitch?
stack(tones, from)            -> List<Pitch>
steps(start, end, by)         -> List<MusicalTime>
fingerings(ctx, tuning, frets, span, open, gaps, bass) -> List<Shape>
fingering(ctx, tuning, before, by, frets, span, open, gaps, bass) -> Shape?
note(pitch, time, duration, velocity, chord, string, fret) -> NoteEvent
```

`tone`には、`tones`の項目(§13.1)か`PitchClass`を渡す。

| 関数 | 結果 |
|---|---|
| `pitch_class` | 音の高さの、オクターブを除いた名前 |
| `above` | `pitch`以上で、最も低い`tone` |
| `below` | `pitch`以下で、最も高い`tone` |
| `near` | `pitch`に最も近い`tone`。同じ近さなら低い方。`range`(省くと`null`)は両端を含み、その中で最も近いものを選ぶ。中になければ`null` |
| `stack` | `tones`を順に、1つ目は`from`以上、2つ目からは前の音より上で、最も低い位置に置いた音の並び |
| `steps` | `start`から`by`ごとの、`end`より前の位置。`by`は0より大きい |

`fingerings`は、§19.8.11の候補の条件に合う押さえ方を、すべて返す。

| 引数 | 既定 | 意味 |
|---|---|---|
| `tuning` | なし | 開放弦の音。1弦から、高い順に書く |
| `frets` | `12` | 使う一番高いフレット |
| `span` | `4` | 押さえるフレットの幅の上限 |
| `open` | `true` | 開放弦を使う |
| `gaps` | `true` | 鳴る弦の間に、鳴らさない弦があってよい |
| `bass` | `false` | `true`なら、一番低い弦の音をコードのベース音に限る。ベース音が構成音でなければ、一番低い弦だけで鳴らす |

```text
Shape {
    frets: List<Int?>     1弦から。鳴らさない弦はnull
    low: Int              押さえる一番低いフレット。なければ0
    high: Int             押さえる一番高いフレット。なければ0
    muted: Int            鳴らさない弦の数
    sum: Int              フレットの合計
}
```

順序は、`frets`の辞書順とし、`null`を最小とする。

`fingering`は、同じ条件に合う押さえ方から、最もよい1つを返す。なければ`null`とする。`frets`から後の引数と既定は`fingerings`と同じである。

- `before`: 前の`Shape`か`null`(既定)。弦の数は`tuning`と同じでなければならない。
- `by`: 費用の名前の`List<String>`。前にあるものから比べ、小さい方を選ぶ。`"muted+high"`のように`+`でつなぐと、その和を1つの費用とする。すべて同じなら、`fingerings`の順序で先のものを選ぶ。知らない名前はコンパイルエラーとする。

| 名前 | 費用 |
|---|---|
| `move` | `before`と今の両方で鳴る弦の、フレットの差の合計。`before`がなければ0 |
| `changes` | 鳴る、鳴らないが`before`から変わった弦の数。`before`がなければ0 |
| `shift` | `before`と今の`low`の差。`before`がなければ0 |
| `high` | 押さえる一番高いフレット |
| `width` | `high`と`low`の差 |
| `muted` | 鳴らさない弦の数 |
| `sum` | フレットの合計 |
| `lost` | 鳴らないコードの構成音の数 |

`by`の既定は`["high", "width", "muted", "sum"]`とする。`before`があれば、その前に`"move"`、`"changes"`を置く。

`note`は新しいノートを作る。`velocity`の既定は`0.8`、`chord`、`string`、`fret`の既定は`null`とする。`string`と`fret`は、両方書くか、両方省く。IDは§19.1で決まる。

## 19.7 時刻の妥当性

書かれた音符が区間の終わりを越えると、コンパイルエラーとする(§7、§10.6)。`~`で延ばした音(§10.4)と`pickup`は除く。

Macro、`humanize`、`gate`、`grace`の結果には、次を適用する。

```text
始まりが曲の始まりより前:
    曲の始まりに収める

始まりが区間の終わり以後:
    出さない

終わりが区間の終わりより後:
    Clipの方針に従う
```

Clipの方針:

```text
clip
allow_tail
error
```

既定:

```text
notes/performance -> clip
automation       -> clip
effect tail      -> allow_tail
```

## 19.8 標準Macroライブラリ v1

§19でStandard Macroとして挙げた名前は、次の規範の組み込みである。

```text
soraoto:stdlib@1
```

実装は最適化してよいが、出力するEventの値、EventIdと順序、診断は、この節と同等でなければならない。

生成するEventIdは、すべて§19の決定的な導出を使う。範囲は、特に断らない限り、半開のMusicalTimeの区間とする。

### 19.8.1 Humanize

```text
Humanize(
    input: Notes,
    timing: BeatDuration | Time = 0beat,
    velocity: Norm = 0,
    seed: UInt64
) -> Notes
```

制約:

```text
timing >= 0
0 <= velocity <= 1

if timing > 0 or velocity > 0:
    seed required
```

イベント`e`ごとに次とする。

```text
dt =
    deterministic_random_musical_time_offset(
        timing,
        seed,
        (e.id, "humanize-time")
    )

dv =
    rand_range(
        seed,
        (e.id, "humanize-velocity"),
        -velocity,
        +velocity
    )

time' =
    e.time + dt

velocity' =
    clamp(e.velocity + dv, 0, 1)
```

`deterministic_random_musical_time_offset`は§62.16のとおりとする。`timing`が時間のとき、`timing_in_beats`は、イベントの位置のテンポで求める。

```text
timing_in_beats =
    timing(秒) * bpm / 60
```

計算は、値を正確な有理数として行う。

長さ、音高、その他の属性は変えない。

最後に、Streamの正規の順序を適用し直す。時間軸の境界の違反は§19.7に従う。

### 19.8.2 Quantize

```text
Quantize(
    input: Notes,
    grid: BeatDuration,
    strength: Norm = 1
) -> Notes
```

制約:

```text
grid > 0
```

格子の原点:

```text
project bar-1 origin = MusicalTime 0
```

四分音符の拍で表したイベントの時刻`t`について:

```text
q =
    t / grid

lower =
    floor(q)

upper =
    lower + 1

nearest_index =
    lower
    when abs(q-lower) <= abs(upper-q)
    else upper

target =
    nearest_index * grid

w =
    time_weight(strength)   // §62.16

time' =
    t + (target - t) * w
```

ちょうど中間なら、早い方の格子点とする。長さは変えない。

### 19.8.3 Swing

```text
Swing(
    input: Notes,
    grid: BeatDuration = 1/8,
    amount: Norm = 1
) -> Notes
```

制約:

```text
grid > 0
```

プロジェクトの原点に対する分割の番号:

```text
i =
    floor(time / grid)
```

偶数番目:

```text
unchanged
```

奇数番目:

```text
w =
    time_weight(amount)   // §62.16

delay =
    grid * w / 3

time' =
    time + delay
```

したがって:

```text
amount=0:
    straight

amount=1:
    exact 2:1 triplet swing
```

動くのはイベントの開始だけで、長さは変えない。

### 19.8.4 Transpose

```text
Transpose(
    input: Notes,
    by: Semitone
) -> Notes
```

```text
pitch' =
    pitch + by
```

音高の曲線のずれは変えない。

`pitch`フィールドを持つPerformanceのStreamでは、物理的なメタデータが有効なままでいられるときだけ、多重定義された標準関数が同じ変換を適用する。Guitar/Bass/PedalSteelに弦とフレットの明示のメタデータがあるとき、汎用のTransposeはコンパイルエラーとする。その系統のボイシングとコンパイラを使い直す。

### 19.8.5 Accent

```text
Accent(
    input: Notes,
    every: UInt32,
    amount: Float = 1.15,
    offset: UInt32 = 0
) -> Notes
```

制約:

```text
every >= 1
amount >= 0
```

イベントは、Streamの正規の順序で数える。

```text
if (index - offset) mod every == 0:
    velocity' =
        clamp(velocity * amount, 0, 1)
else:
    unchanged
```

`offset`は`every`を法として解釈する。

### 19.8.6 Arpeggio

```text
Arpeggio(
    input: Chords,

    rate: BeatDuration = 1/8,

    order:
        up
        down
        up_down
        as_chord
        or String = up,

    octave: Int = 4,

    octaves: UInt8 = 1
) -> Notes
```

制約:

```text
rate > 0
octaves >= 1
```

Chordの区間ごとに次とする。

```text
base tones =
    distinct sounding pitch classes from Chord.tones
    ordered by Chord canonical tone order
```

各構成音を、次の最も低いPitchへ持ち上げる。

```text
>= C(octave)
```

ピッチクラスは、その構成音のものとする。

`octaves`の範囲で上へ複製し、完全に同じPitchの重複を取り除く。

並べ方:

```text
up:
    ascending Pitch

down:
    descending Pitch

up_down:
    ascending then descending interior pitches
    endpoints not duplicated

as_chord:
    Chord canonical tone order after octave lift
```

`order`には、`"1324"`のような、`1`から`9`の数字の文字列も書ける。数字は、`octaves`で複製した音の、低い方からの番号である。音の数`N`を超える番号は、先頭に戻り、`octaves`オクターブ上の音とする。ほかの文字と、空の文字列は、コンパイルエラーとする。

`rate`ごとに1音を出し、並べた列を、コードの区間の終わりまで繰り返す。

各イベント:

```text
duration =
    min(rate, chord_end - onset)

velocity =
    0.8
```

どのイベントも、コードの終わりを越えてはならない。

### 19.8.7 BassLine

```text
BassLine(
    input: Chords,

    pattern: String? = null,

    octave: Int = 2,

    cell: BeatDuration = 1/8,

    mode:
        root
        chord_bass = chord_bass
) -> Notes
```

`1`の音の高さ:

```text
root_pitch =
    12*(octave+1) + chord.root

mode=root:
    pitch = root_pitch

mode=chord_bass:
    pitch =
        highest pitch with pitch class chord.bass
        <= root_pitch
```

`pattern=null`では、ChordEventごとに、`1`の音を1つ、コードの長さで出す。

`pattern`を書くと、`hits`(§19.3)と同じ規則で、`letters: "13578"`として当てはめ、文字ごとに1音を出す。

```text
1: 上の音
8: 1の1オクターブ上
3, 5, 7: 1より高く、最も低い、その度数の音
```

コードにその度数がないときは、次で補う。

```text
3: 4度、なければ2度、なければルート
5: ルート
7: 6度、なければルート
```

ベロシティは`0.8`とし、`>`の付いた文字は1.25倍して`1`以下に収める。

### 19.8.8 WalkingBass

```text
WalkingBass(
    input: Chords,

    octave: Int = 2,
    rate: BeatDuration = 1/4
) -> Notes
```

制約:

```text
rate > 0
```

Chordの区間ごとに、0からの番号`k`について:

```text
k mod 4 = 0:
    root

k mod 4 = 1:
    degree 3 if unambiguous
    else lowest non-root canonical chord tone

k mod 4 = 2:
    degree 5 if unambiguous
    else highest canonical chord tone

k mod 4 = 3:
    chromatic approach to next chord root/bass
```

次のコードへの接近:

```text
target =
    next chord bass when slash bass differs
    else next chord root

choose target-1 or target+1 pitch class
whose lifted Pitch minimizes absolute distance
from previous emitted Pitch

tie:
    lower Pitch
```

次のない最後のChordでは:

```text
k mod 4 = 3:
    chord seventh if present
    else root
```

コードの構成音の持ち上げは、すべて、直前に出したPitchに最も近いPitchを次の範囲から選ぶ。

```text
C(octave-1) .. B(octave+1)
```

最初のイベントは、§19.8.7の根音の持ち上げを使う。

どのイベントも、コードの区間を越えない。

### 19.8.9 ChordVoicing

```text
ChordVoicing(
    input: Chords,

    range: Range<Pitch> = c3..c5,

    style:
        close
        open
        drop2
        drop3 = close,

    tones:
        full
        rootless
        shell
        power = full,

    voices: UInt8? = null,

    bass: Int? = null,

    voice_leading:
        smooth
        fixed = smooth
) -> Notes
```

`range`の両端を含む。制約:

```text
1 <= voices <= 12
range.start <= range.end
```

**使う音。** コードの構成音を次の順に並べ、同じピッチクラスは1つにする。

```text
full:
    root, third, 7, the other tones in canonical order, 5

rootless:
    full without the root
    a chord without degree 6 and 7 is the same as full

shell:
    root, third, and the first of degree 7, 6, 5 that is present

power:
    root, 5

third = the first of degree 3, 4, 2 that is present
```

`voices`の既定は次とする。

```text
full:     4
rootless: min(4, number of pitch classes), or 4 when it is the same as full
shell:    min(4, number of pitch classes)
power:    3
```

並びの先頭から`voices`個のピッチクラスを残す。`voices`が残した数より多ければ、オクターブ上で重ねる。

**形の候補。** 残したピッチクラスの音だけを低い方から並べ、続く`voices`個を取ったものを、すべての位置で作る。次に、`style`で1つの音を動かす。

```text
close: そのまま
open:  下から2番目の音を1オクターブ上げる(3音以上のとき)
drop2: 上から2番目の音を1オクターブ下げる(3音以上のとき)
drop3: 上から3番目の音を1オクターブ下げる(4音以上のとき)
```

同じ高さの音が2つできる候補は除く。`shell`と`power`では、一番低い音がルートの候補だけを使う。

**選び方。** 次の費用を前から比べ、最も小さいものを選ぶ。

```text
outside = 音ごとに、rangeから外れた半音数の合計

最初のコード:
1. outside
2. total span
3. sum abs(pitch - range midpoint)
4. pitch vector lexicographic ascending

後のコード(低い方から同じ番号の音を比べる。前の音の数を超える番号は、前の一番高い音と比べる):
1. outside
2. sum abs(new[i] - previous[i])
3. maximum abs(new[i] - previous[i])
4. total span
5. sum pitch
6. pitch vector lexicographic ascending
```

選んだものの`outside`が0でなければ、その形で鳴らし、警告を出す。警告は、Macroを1回掛けるごとに1つまでとする。

`voice_leading`は、後のコードの候補を決める。最初のコードには影響しない。

- `smooth`: すべての候補から選ぶ。
- `fixed`: 最初のコードの一番低い音の度数を調べ、後のコードでは、一番低い音がその度数である候補だけから選ぶ。その度数が、残した音にないコードでは、ルートを一番低い音とする。

`bass`を書くと、`C(bass)`から`B(bass)`までの、コードのベース音を1つ足す。同じ高さの音が既にあれば、1つにする。`bass`の音は、選び方と`voices`に数えない。

同時のNoteEventを出力する。

```text
onset = chord.at
duration = chord.duration
velocity = 0.75
```

入力の最後が区間の最後のコードで、次の区間の最初のコードが決まっていれば、`ahead`(§19.3)と同じく、その和音も後ろの段に渡す。これにより、区間の終わりの`^`は、次の区間の和音を鳴らす。最後の段の後に残ったものは出力しない。`GuitarVoicing`も同じである。

### 19.8.10 Rhythm

```text
Rhythm(
    input: Notes,

    pattern: String,

    cell: BeatDuration = 1/8
) -> Notes
```

`hits`(§19.3)と同じ規則で、`letters: "abc"`として、入力の音に`pattern`を当てはめる。入力の音は、文字の位置で鳴らし直した音に置き換える。

```text
a: 組のすべての音
b: 組の一番低い音
c: 一番低い音を除いた残り
```

`>`の付いた文字は、ベロシティを1.25倍して`1`以下に収める。ほかの値は変えない。

### 19.8.11 GuitarVoicing

```text
GuitarVoicing(
    input: Chords,

    style:
        open
        compact = open,

    tuning: List<Pitch> =
        [e4, b3, g3, d3, a2, e2],

    frets: UInt16 = 24,

    max_fret_span: UInt8 = 5
) -> Performance<GuitarPerformance>
```

§36と同じく、1弦を最も高い弦とする。

コードごとに、弦ごとの状態を列挙する。

```text
mute
or
fret 0..frets
```

鳴る弦は、出る音のピッチクラスがChordのマスクに含まれるときに有効である。一番低い弦は、コードのベース音でもよい。

候補の条件:

```text
at least 3 sounding strings
no more than 6 sounding strings

root pitch class present

degree 3 present when structurally available
degree 7 present when structurally available

fretted-note span:
    max positive fret - min positive fret
    <= max_fret_span

open strings are excluded from fret-span calculation
```

**`style=open`。** ギターでよく使う、見慣れた形を選ぶ。前のコードには左右されず、同じコードはいつも同じ形になる。

次のすべてに当てはまるときは、下の表の形を使う。

- ベース音がルートである。
- 弦が6本で、弦どうしの音の間隔が標準の調弦と同じである。全体が高い、低いのは構わない。
- 構成音の、ルートからの半音の集まりが表にある。

| 種類 | 半音 | 6弦から1弦の形 |
|---|---|---|
| メジャー | 0 4 7 | E `022100`、A `x02220`、D `xx0232`、C `x32010`、G `320003` |
| マイナー | 0 3 7 | E `022000`、A `x02210`、D `xx0231` |
| `7` | 0 4 7 10 | E `020100`、A `x02020`、D `xx0212`、C `x32310`、G `320001`、B `x21202` |
| `maj7` | 0 4 7 11 | E `021100`、A `x02120`、D `xx0222`、C `x32000`、G `320002` |
| `m7` | 0 3 7 10 | E `020000`、A `x02010`、D `xx0211` |
| `sus4` | 0 5 7 | E `022200`、A `x02230`、D `xx0233`、C `x33011`、G `330013` |
| `sus2` | 0 2 7 | A `x02200`、D `xx0230` |
| `add9` | 0 2 4 7 | C `x32030`、G `320203` |

E、A、Dの形は、すべてのフレットを同じだけ上げて、ほかのルートにも使う。ルートが合う形のうち、上げる数が最も小さいものを選ぶ。選んだ形のフレットが`frets`を超えるか、`max_fret_span`が3より小さければ、表を使わない。

表を使わないコードは、`fingering`(§19.6.1)の次の呼び出しと同じ形にする。

```text
fingering(chord, tuning, null, ["lost", "muted+high", "muted", "sum"],
          frets, max_fret_span, open: true, gaps: false, bass: true)
```

結果が`null`なら、`gaps: true, bass: false`でもう一度選ぶ。

**`style=compact`。** 開放弦を使わず、ずらしても同じ形で弾ける押さえ方にする。最初のコードは次で選ぶ。

```text
fingering(chord, tuning, null, ["high", "width", "muted", "sum"],
          frets, max_fret_span, open: false, gaps: false, bass: true)
```

後のコードは、前の形を`before`に渡し、`by`を次とする。

```text
["shift+width", "width", "muted", "high", "sum"]
```

鳴る弦ごとに、1つの`GuitarPerformance`を出力する。

```text
start = chord.at
duration = chord.duration
string/fret exact
technique = normal
velocity = 0.75
```

有効な運指がなければ、コンパイルエラーとする。

### 19.8.12 GuitarStrum

```text
GuitarStrum(
    input: Performance<GuitarPerformance>,

    rhythm: String? = null,

    cell: BeatDuration = 1/8,

    spread: BeatDuration = 1/128
) -> Performance<GuitarPerformance>
```

弦の決まっていない音が入力にあれば、コンパイルエラーとする。

`hits`(§19.3)と同じ規則で、`letters: "DU"`として、`rhythm`を小節の頭から当てはめる。1小節にコードがいくつあっても、ストロークの速さは変わらない。

```text
D:
    down stroke

U:
    up stroke
```

`rhythm=null`では、`D.DU.UD.`の繰り返しを、1小節の長さまで使う。1小節が`cell`の整数倍でなければ、小節ごとに`D`を1つ弾く。

各ストロークは、`hits`の時刻と長さで、組の音を鳴らし直す。

弦の順序:

```text
D:
    low-pitched string -> high-pitched string
    therefore descending numeric string number

U:
    high-pitched string -> low-pitched string
    ascending numeric string number
```

1つのストロークの中の、音ごとのずれ:

```text
N = sounding string count

effective_spread =
    min(
        spread,
        hit.duration / 2
    )

N <= 1:
    offset = 0

N > 1:
    offset_i =
        effective_spread * i/(N-1)
```

したがって、かき鳴らした音はすべて、ストロークの長さの前半に収まる。テンポに依存する再度の変換は行わない。

鳴らし直した音の長さ:

```text
hit.duration - offset_i
```

Timeline Resolutionまでの算術は、すべて正確なMusicalDurationの有理数の算術とする。

生成した`GuitarPerformance`は、弦、フレット、奏法を保ち、ベロシティを拡大縮小する。

```text
D: 1.00
U: 0.92
```

結果を`0..1`に収める。`>`の付いた文字は、さらに1.25倍して`1`以下に収める。

入力のコードのグループのイベントは、生成したストロークで置き換え、残さない。

---

# 55. コメントと空白

空白と改行は、区切りとしての意味だけを持つ。小節は`|`で区切り、改行では区切らない。

```text
// 1行のコメント

/* 複数行の
   コメント */
```

`~`を付けた文法の要素(§62.7)の直前には、空白もコメントも置けない。

`:`の前後の空白は、次のとおりとする。

| 書き方 | 空白 |
|---|---|
| 音符などの長さ`c4:2` | 前にも後ろにも置けない |
| 設定と属性`gate: 0.8`、ドラムのレーン`Kick: x...` | あってもなくてもよい |

---

# 62. 言語の字句文法 / Scope / 型の規則

この章は parser / compiler 間で source 解釈が分岐しないための normative language layer。

## 62.1 ソースの符号化

```text
UTF-8 without BOM preferred
BOM accepted only at byte 0
line ending:
    LF
    CRLF
```

§62で使うEBNFのメタ記法:

```text
"token"     literal terminal
A B         sequence
A | B       alternative
[ A ]       optional (zero or one)
{ A }       repetition (zero or more)
( A )       grouping

UPPER_CASE  lexer/meta terminal; those of the formal grammar are defined in §62.7
lower_case  grammar nonterminal
~           no blank or comment before the next terminal
```

この仕様では、後置の`?`、`*`、`+`をEBNFのメタ演算子として使わない。ソース言語の`?`は、常に引用符付きの`"?"`と書く。

Compiler は source text を Unicode NFC に正規化せず、identifier/string comparison 時のみ NFC canonicalization する。

tab は whitespace。

## 62.2 コメント

```ebnf
line_comment  = "//" { LINE_CHAR } ;
block_comment = "/*" { block_comment | BLOCK_CHAR } "*/" ;
```

字句のメタ終端:

```text
LINE_CHAR:
    any Unicode scalar except CR or LF

BLOCK_CHAR:
    any Unicode scalar, consumed by the nested-comment scanner
    except that "/*" opens a nested block_comment
    and "*/" closes the current block_comment
```

block comment は nest 可能。

unterminated comment は lexical error。

## 62.3 識別子

識別子は§62.7の`IDENT`とする。

NFC normalized identity で比較する。

予約語と音名(§62.7)は名前に使えない。

大文字と小文字を区別する。

## 62.4 リテラル

数、単位、文字列の形は§62.7の終端が定める。

数値:

```text
整数: 12  48_000
小数: 0.5  1.25
百分率: 50%
```

`_`は数字の間に1つだけ置ける。指数の表記はない。

文字列は`"`で囲み、改行を直接含められない。

```text
\\  \"  \n  \r  \t
\u{HEX}:
    1..6 hex digits
    Unicode scalar value only
    surrogate U+D800..U+DFFF prohibited
    > U+10FFFF prohibited
```

U+0000..U+001Fは、エスケープなしでは書けない。未知のエスケープはコンパイルエラーとする。

単位:

```text
db  hz  khz  ms  s  bpm  st  cent  bar  bars  beat  beats  bit
```

`bar`は拍子の並びに依存する位置と長さの単位、`bit`はBitDepthである。`bars`と`beats`は、`bar`と`beat`の別の綴りである。

`tempo`では単位を省け、bpmとする。

`true`、`false`、`null`は、定義済みの値である。

Normは、単位のないFloatで、対象の型が`0..1`に制限する。

音の長さ:

```text
1/4  = 1拍(四分音符)
1/8  = 1/2拍
1/8d = 3/4拍
1/8t = 1/3拍

base = 4 * numerator / denominator beats
d -> base * 3/2
t -> base * 2/3
```

空白のない`整数/整数`は、常に1つのリテラルである。対象の型が`Meter`なら拍子、それ以外は音の長さとする。数どうしを割るときは、`1 / 8`のように空白を入れる。

## 62.5 音高のトークン

```text
音名:   c d e f g a b
変化:   #  b  ##  bb
番号:   -1から始まる整数
```

音名は小文字とする。大文字はコード記号に使う。

正規の内部の値:

```text
C-1 = 0 semitones
C4  = 60
A4  = 69
```

異名同音の綴りはASTに保つが、音高の比較は鳴る音高で行う。

式の中の音高にはオクターブの番号が必要である。音名だけの省略は、音符の列(§5.1)でだけ使える。

## 62.6 長さのトークン

`@N`の意味は§6が定める。`@`は音符、コード、曲線の列でだけ使え、設定と式の中の長さは`1/8`の形で書く。

## 62.7 形式文法

文法は、次の2つのブロックだけが定める。ほかの節は意味を定め、文法を重複して書かない。

`"語"`と大文字の名前は終端、小文字の名前は規則を表す。終端の前の`~`は、直前の終端との間に空白とコメントを置けないことを示す。

```ebnf song
file = { top } ;
top = top_setting | let | track | group | bus | master | instrument | section
    | arrangement | macro | import | render | export ;
top_setting = ( "title" | "artist" | "composer" | "genre" | "copyright" | "comment" ) ":" STRING | "tempo" ":" simple | "meter" ":" FRACTION | "key" ":" KEY
    | ( "tuning" | "sample_rate" | "bit_depth" ) ":" simple ;
import = "import" STRING | "import" "plugin" NAME "from" ( STRING | PLUGIN_ID ) ;
render = "render" NAME settings ;
export = "export" "midi" settings ;

(* 設定 *)
settings = "{" { setting | kept } "}" ;
setting = KEY_NAME ":" value | KEY_NAME settings ;
kept = "state" record | "files" file_names | "slots" "{" { WORD file_names } "}" ;
file_names = "{" { STRING ":" STRING } "}" ;
record = "{" { ( WORD | STRING ) ":" data } "}" ;
data = DATA_NUMBER | STRING | "true" | "false" | "null" | record | "bytes" ~"(" STRING ")"
    | "[" [ data { "," data } ] "]" ;
value = component | simple ;
component = PATH settings ;
simple = atom [ ".." atom ] ;
atom = SIGNED | FRACTION | PITCH | STRING | PATH | call | ref | list | "(" expr ")" ;
list = "[" [ simple { "," simple } ] "]" ;
call = NAME ~"(" [ args ] ")" ;
ref = REF [ ~"(" [ args ] ")" ] ;
args = arg { "," arg } ;
arg = [ WORD ":" ] expr | WORD ":" "bar" ;

(* ミックス *)
track = "track" NAME [ "=" NAME ] "{" { mix_item } "}" ;
group = "group" NAME "{" { track | group | mix_item } "}" ;
bus = "bus" NAME "{" { mix_item } "}" ;
master = "master" "{" { mix_item } "}" ;
instrument = "instrument" NAME "{" { mix_item } "}" ;
mix_item = KEY_NAME ":" value | "humanize" settings | "apply" ":" call { pipe } | "effects" effects
    | "send" "{" { NAME ":" amount [ "pre" ] } "}"
    | "outputs" "{" { WORD ":" NAME } "}"
    | "duck" "{" { PATH ":" amount [ settings ] } "}"
    | "modulate" "{" { CONTROL ":" amount settings } "}"
    | "audio" audio | "takes" takes ;
amount = SIGNED | ref | "(" expr ")" ;
effects = "{" { component | PATH | ref } "}" ;
pipe = "|>" call ;

(* 再利用 *)
let = "let" NAME [ ~"(" parameter { "," parameter } ")" ] "=" let_value ;
let_value = [ "notes" | "drums" ] pattern { pipe } | "chords" chords { pipe } | "lyrics" lyrics
    | "curve" curve | "effects" effects | component | expr | let_block ;
let_block = "{" local { local } "return" expr "}" ;
parameter = REF [ ":" type ] [ "=" expr ] ;
type = NAME [ "<" type ">" ] ;

(* 区間 *)
section = "section" NAME [ INT | "=" NAME ] "{" { section_item } "}" ;
section_item = let
    | NAME pattern { pipe } | NAME "=" ( PATH | "chords" ) { pipe }
    | "chords" chords { pipe } | "chords" "=" PATH { pipe }
    | TARGET ":" simple | TARGET curve | LYRICS_OF [ INT ] lyrics
    | "tempo" ":" simple | "tempo" curve | "meter" ":" FRACTION ;
arrangement = "arrangement" "{" { NAME [ ~"(" args ")" ] [ TIMES ] } "}" ;

(* 音符とドラム *)
pattern = "{" { common } [ head { common } ] [ notes | lanes ] "}" ;
head = ( UNIT | STRENGTH ) { UNIT | STRENGTH } ;
common = "loop" pattern | "bar" BAR_RANGE pattern | "pickup" pattern | "voice" NAME pattern
    | "voicing" ":" simple | "free" free | "audio" audio | "takes" takes ;
notes = ( first_bar | repeat ) { bar | repeat | common } [ run ] | first_run ;
first_bar = ( again | first_run ) "|" ;
bar = ( again | run ) "|" ;
repeat = "(" ( bar | repeat ) { bar | repeat } ")" TIMES ;
first_run = element { element | UNIT } ;
run = ( element | UNIT ) { element | UNIT } ;
again = "%" [ TIMES ] ;
element = ( PITCH_REL | TONE | "chord" | stack | ref ) [ DURATION ] [ MARK ] [ ~STRENGTH ] [ attributes ] [ TIMES ]
    | ( "_" | "~" ) [ DURATION ] ;
stack = "[" PITCH_REL { PITCH_REL } "]" ;
attributes = ~"{" { KEY_NAME ":" "curve" "{" curve_run "}" | setting } "}" ;
lanes = [ ref ] lane { lane | common } ;
lane = LANE ":" ( cell_bar | cell_repeat ) { cell_bar | cell_repeat } ;
cell_bar = ( CELLS { CELLS } | "_" | again ) "|" ;
cell_repeat = "(" ( cell_bar | cell_repeat ) { cell_bar | cell_repeat } ")" TIMES ;
free = "{" { POSITION ( PITCH | stack | LANE ) FRACTION [ STRENGTH ] [ attributes ] } "}" ;
audio = "{" { POSITION STRING [ clip_settings ] } "}" ;
clip_settings = "{" { warp | KEY_NAME ":" value | CLIP_KEY settings | kept } "}" ;
warp = "warp" "{" { simple ":" simple } "}" ;
takes = "{" { "take" NAME audio | "comp" comp | "crossfade" ":" simple } "}" ;
comp = "{" { POSITION ( NAME | "_" ) } "}" ;

(* コード、曲線、歌詞 *)
chords = "{" { chord_bar | chord_repeat | "loop" chords } [ chord_run ] "}" ;
chord_run = chord_item { chord_item } ;
chord_bar = ( again | chord_run ) "|" ;
chord_repeat = "(" ( chord_bar | chord_repeat ) { chord_bar | chord_repeat } ")" TIMES ;
chord_item = ( CHORD | "~" | ref ) [ DURATION ] ;
curve = "{" { curve_bar | curve_repeat } [ curve_run ] "}" ;
curve_run = curve_item { curve_item } ;
curve_bar = ( again | curve_run ) "|" ;
curve_repeat = "(" ( curve_bar | curve_repeat ) { curve_bar | curve_repeat } ")" TIMES ;
curve_item = UNIT | "~" [ DURATION ] | level [ "->" level ] [ DURATION ] [ EASE ] ;
level = SIGNED | LEVEL_NAME | ref ;
lyrics = "{" { STRING | ref | setting } "}" ;

(* Macroと式 *)
macro = "macro" NAME "(" parameter { "," parameter } ")" "->" type "{" { local } "return" expr "}" ;
local = "let" NAME "=" expr ;
expr = or_expr { "|>" stage } ;
stage = NAME [ ~"(" [ args ] ")" ] [ "|" REF { "," REF } "|" block ] ;
block = "{" ( expr | local { local } "return" expr ) "}" ;
or_expr = and_expr { "||" and_expr } ;
and_expr = compare { "&&" compare } ;
compare = range [ COMPARE range ] ;
range = sum [ ".." sum ] ;
sum = product { ( "+" | "-" ) product } ;
product = unary { ( "*" | "/" | "%" ) unary } ;
unary = [ "-" | "+" | "!" ] postfix ;
postfix = ( ( ref | "(" expr ")" ) { FIELD | ~"[" expr "]" } | primary ) [ "with" updates ] ;
updates = "{" { WORD ":" expr [ "," ] } "}" ;
primary = NUMBER | FRACTION | PITCH | STRING | PATH | call
    | "[" [ expr { "," expr } ] "]" | if | match ;
if = "if" expr block "else" ( block | if ) ;
match = "match" expr "{" arm { arm } "}" ;
arm = ( "_" | NAME | NUMBER | STRING ) [ "if" expr ] "=>" block ;
```

終端は、UnicodeのモードのECMAScriptの正規表現で定める。`{名前}`は、前の行の内容を差し込む。`~=`の終端は、直前の終端との間に空白とコメントを置けない。読み取る位置で、最も長く一致した文字列を1つの終端とする。`BOUNDARY`から`UNIT_NAME`までは、ほかの終端を組み立てるための部品である。

```terminals
BOUNDARY = (?!\p{XID_Continue})
IDENT = [\p{XID_Start}_]\p{XID_Continue}*
RESERVED = (?:title|artist|composer|genre|copyright|comment|tempo|meter|key|tuning|sample_rate|bit_depth|import|render|export|track|group|bus|master|instrument|section|arrangement|macro|let|notes|drums|chords|lyrics|curve|effects|tab|strum|voicing|loop|bar|pickup|voice|free|audio|takes|humanize|apply|send|outputs|duck|modulate|return|if|else|match|with|chord|component|plugin|from|_){BOUNDARY}
LETTER = [a-g](?:##?|bb?)?
EASING = (?:ease_in_out|ease_in|ease_out|linear|step){BOUNDARY}
DIGITS = \d+(?:_\d+)*
UNIT_NAME = khz|hz|db|ms|s|st|cent|bpm|bit|bars?|beats?|%
STRING = "(?:[^"\\\x00-\x1f]|\\(?:["\\nrt]|u\{[0-9A-Fa-f]{1,6}\}))*"
PLUGIN_ID = [A-Za-z0-9][\w-]*(?:\.[\w-]+)*(?![\p{XID_Continue}.-])
NAME = (?!{RESERVED})(?!{LETTER}-?\d+{BOUNDARY}){IDENT}
KEY_NAME = (?!(?:apply|state|files|slots){BOUNDARY}){IDENT}
CLIP_KEY = (?!(?:warp|apply|state|files|slots){BOUNDARY}){IDENT}
WORD = {IDENT}
LANE = (?!{LETTER}{BOUNDARY}){NAME}
PATH = {NAME}(?:\.{IDENT})*
CONTROL = (?:(?:effects|send)\.)?{PATH}
TARGET = {NAME}(?!\.lyrics{BOUNDARY})(?:\.{IDENT})+
LYRICS_OF = {NAME}\.lyrics{BOUNDARY}
REF = \${IDENT}
NUMBER = {DIGITS}(?:\.{DIGITS})?(?:{UNIT_NAME})?{BOUNDARY}(?!/\d)
SIGNED = [+-]?{NUMBER}
FRACTION = \d+/\d+[dt]?{BOUNDARY}
INT = \d+{BOUNDARY}
BAR_RANGE = \d+(?:\.\.\d+)?{BOUNDARY}
POSITION = \d+\.\d+(?:[+-]\d+/\d+[dt]?)?{BOUNDARY}
KEY = [A-G][#b]?\.{IDENT}
PITCH = {LETTER}-?\d+{BOUNDARY}
PITCH_REL = {LETTER}(?:-?\d+)?{BOUNDARY}
TONE = (?:root|third|fifth|seventh|ninth|bass)(?:-?\d+)?{BOUNDARY}
ROOT = [A-G](?:[#b]|(?![#b]))
EXTENSION = (?:maj|M)(?:7|9|11|13)|6/9|13|11|9|7|6
CHORD_BODY = (?:min|m|dim|aug|maj)?(?:{EXTENSION})?(?:sus[24])?(?:add(?:11|13|2|4|6|9)|[b#](?:5|9|11|13))*
CHORD = (?:N\.C\.|{ROOT}{CHORD_BODY}(?:/{ROOT})?|[#b]?(?:VII|VI|V|IV|III|II|I|vii|vi|v|iv|iii|ii|i|[1-7]){CHORD_BODY}(?:/[#b]?(?:VII|VI|V|IV|III|II|I|vii|vi|v|iv|iii|ii|i))?)(?![\p{XID_Continue}#])
UNIT = @\d+[dt]?(?:\(\d+:\d+\))?(?![\p{XID_Continue}(])
STRENGTH = !(?:\d+(?:\.\d+)?|[mfp]+){BOUNDARY}
DURATION ~= :\d+(?:\.\d+|/\d+)?{BOUNDARY}
MARK ~= [>']
TIMES ~= \*\d+{BOUNDARY}
CELLS = [.xXgocrf]+(?![\p{XID_Continue}:])
LEVEL_NAME = (?!{EASING}){NAME}
EASE = {EASING}
COMPARE = ==|!=|<=|>=|<|>
FIELD ~= \.(?!\.){IDENT}
DATA_NUMBER = -?\d+(?:\.\d+(?:e-?\d+)?)?{BOUNDARY}
```

`RESERVED`の語と、`c4`のような番号付きの音名は、名前に使えない。ただし、`modulate`の対象の`effects.`と`send.`(§48)と、名前を書いた引数の値の`bar`(§19.3)は、文法が別に許す。ドラムのレーンの名前には、`c`や`bb`のような番号のない音名も使えない。`tab`と`strum`と`component`は、後の版のために予約する。使うとコンパイルエラーとする。

次の各行は、文法の誤りである。

```soraoto invalid pattern
{ c4 :2 | }
{ c4: 2 | }
{ c4{ gate: 0.8 }:2 | }
{ c4>:2 | }
{ h4 | }
{ c4 | | }
{ ( c4 | ) }
{ c4 | Snare: x... | }
{ e: x... | }
```

```soraoto invalid
let riff { c4 | }
let f($x) = $x |> map |$n, $i| $n
track Lead { sound SoraotoSynth }
track e4 { }
fn half(x: Norm) -> Norm { x }
```

文法に合っても、次のような意味の誤りはコンパイルエラーとする。

```text
種類や型の違う値、断片、設定
未知の名前、項目、プリセット、Macro
この仕様の各節がコンパイルエラーと定めるもの
```

## 62.8 式

優先順位(高い順):

```text
. [ ]  項目と添字
with
単項の - + !
* / %
+ -
範囲 ..
比較 == != < <= > >=
&&
||
|>
```

二項演算子は左結合とする。範囲と比較は、続けて書けない。

設定の値では、`+`などの計算を`( )`で囲む。

```soraoto
let base = -3db
track Lead { sound: SoraotoSynth.mono_lead  gain: ($base + 2db) }
```

`PATH`は、`名前.名前`の全体を1つの名前として解決する。`$名前`の後の`.名前`は項目を表す。

範囲:

```text
a..b
```

使うAPIが両端を含むと明示しない限り、半開の`Range<T>` `[a,b)`とする。音高のボイシングの範囲のAPIは、両端を含むと明示している。

比較と等価には、互換性のある型の値が必要である。

`List`どうしは、先頭から順に比べ、最初に違った項目で決める。短い方の項目がすべて同じなら、短い方を小さいとする。

`List + List`は、2つをつないだ並びとする。

論理演算子:

```text
Bool only
left-to-right short circuit
```

算術:

```text
Int op Int -> Int where exact
Float involvement -> Float
```

除算:

```text
Int / Int -> Float
```

コンパイル時の評価での0による除算は、コンパイルエラーとする。

コンパイル時の浮動小数点の評価:

```text
IEEE-754 binary64
round-to-nearest ties-to-even
```

Streamの演算子の型と意味は§19.3が定める。

## 62.8.1 ソースの識別

コンパイラが作るIDは、同じソースから、どの実装でも同じ値にならなければならない(MUST)。文字の位置には依存しない。

モジュールの識別:

```text
module_uri =
    project-root-relative normalized UTF-8 path
```

正規化:

```text
separator = "/"
"." removed
".." resolved without escaping project root
Unicode NFC
case preserved
```

ソースのノードID:

```text
payload =
    Deterministic-CBOR([
        "soraoto-source-node-v1",
        module_uri,
        path
    ])

source_id =
    SHA-256(payload)[0..16]
```

`path`は、最上位からその要素までの名前を並べたリストである。

```text
名前のある要素:
    種類, 名前
同じ所に並ぶ、名前を書かない要素(エフェクト、duck、modulateなど):
    種類, 書かれた音源・エフェクト・対象の名前, 同じ名前の中での0からの番号
```

例:

```text
track Leadの1つ目のCompressor:
    ["track", "Lead", "effects", "Compressor", 0]
section VerseのLeadのパート:
    ["section", "Verse", "part", "Lead"]
```

コンパイラが作るノードは、親の`source_id`と、決定的な子の番号から、用途ごとの名前を先頭に付けたSHA-256で同様に作る。

音符などのイベントのIDは§19.1とする。名前を変えると、その要素と、その中の要素のIDが変わる。

### Componentの呼び出しID

ソースに書かれたComponent:

```text
payload =
    Deterministic-CBOR([
        "soraoto-component-invocation-v1",
        source_id,
        fully_qualified_component_name,
        occurrence
    ])

invocation_id =
    lowercase-hex(
        SHA-256(payload)[0..16]
    )
```

`occurrence`は、区間の中の呼び出しでは§19.1と同じ演奏の番号、それ以外では0とする。

入れ子の`InstantiateComponent`:

```text
payload =
    Deterministic-CBOR([
        "soraoto-nested-component-invocation-v1",
        parent_invocation_id,
        local_id
    ])

invocation_id =
    lowercase-hex(
        SHA-256(payload)[0..16]
    )
```

同じ親の呼び出しの中で、入れ子のComponentの`local_id`は重複してはならない。

## 62.9 Scope

```text
module
  section
    let of the section
  macro / 計算するlet
    parameters, local let
      parameters of a block
```

`let`は、変更できない束縛であり、再代入はできない。コンパイル時に評価する。

- 最上位の`let`は、モジュール全体で使える。区間の`let`は、その区間の中だけで使える。
- 内側の`let`と引数は、外側の`let`を隠してよい。
- 同じscopeで名前が重複するとコンパイルエラーとする。
- 書いた順序に関係なく参照できる。ただし、Macroとブロックの中の`let`は、書いた行より後でだけ使える。

## 62.10 名前空間

次の2つを分ける。

```text
`$`付きで参照する名前:
    let、引数、ブロックの変数

`$`なしで参照する名前:
    track、instrument、bus、group、section、macro、
    音源、エフェクト、標準Macro、組み込みの関数と語
```

`$`なしの名前の中では、`track`、`instrument`、`bus`、`group`の名前は互いに重複してはならない。`section`どうし、`macro`どうしも同じとする。標準Macroと組み込みの関数の名前は、`macro`に使えない。

## 62.11 名前解決の順序

`$名前`:

```text
1. innermost block / parameter
2. section
3. module
4. imported module
```

複数のimportしたモジュールに同じ名前があり、このモジュールに定義がないときは、参照した所でコンパイルエラーとする。

`$`なしの名前は、書かれた場所が期待する種類の中から探す。

| 場所 | 期待する種類 |
|---|---|
| パートの名前、`名前.項目` | `track`、`instrument`、`bus`、`group` |
| `send` | `bus` |
| `outputs` | 左は音源の出力、右は`bus`、`group` |
| `duck` | `track`、`track.レーン` |
| `sound:` | 音源、`instrument` |
| `effects` | エフェクト |
| `arrangement`、派生元 | `section` |
| `\|>`の後ろ | 標準Macro、`macro`、Streamの演算子 |
| 列挙値を期待する設定と引数 | その列挙値の名前 |

見つからないときはコンパイルエラーとし、同じ種類の中の近い名前を示す。

## 62.11.1 断片の型付け

コンパイル時の断片の型:

```text
EventFragment<T> {
    events: Stream<T>
    duration: MusicalDuration
}

NotesFragment         = EventFragment<NoteEvent>
DrumFragment          = EventFragment<DrumPerformance>
ChordFragment         = EventFragment<ChordEvent>
PerformanceFragment<T> = EventFragment<T>
```

断片はコンパイル中だけに存在し、実行時のPlugin ABIを越えられず、Project IRにも保存できない。

使える場所は§16.3が定める。互換性のない場所での参照は、コンパイルエラーとする。

## 62.12 型変換

暗黙の変換:

```text
Int -> Float
integer literal -> range-compatible typed integer
numeric literal -> target unit type only when suffix/unit semantics match
```

implicit conversion 禁止:

```text
Float -> Int
Db <-> Float
Hz <-> Float
Time <-> Float
Pitch <-> Int
Norm <-> Float
```

explicit conversion functionsを使用:

```text
float(x)
int(x, rounding: ...)
normalize(value, descriptor)
denormalize(value, descriptor)
```

## 62.13 単位の計算

許可:

```text
same-unit + same-unit
same-unit - same-unit
unit * scalar
unit / scalar
Time * Float
Hz * Float
Pitch + Semitone、Pitch - Semitone
PitchClass + Semitone、PitchClass - Semitone
```

`PitchClass`の結果は、12で割った余りとする。

禁止:

```text
Hz + Db
Time + Hz
Db * Db
```

ratio / percent / Norm は dimensionlessだが暗黙相互変換しない。

## 62.14 評価の順序

function arguments、list item、record field expression は source left-to-right で評価。

言語は純粋である。例外は、コンパイル時の決定的なComponentの展開だけである。
pure language内では評価順序で結果が変わってはならないが、diagnostic/provenance ordering のため固定する。

## 62.15 エラーの分類

```text
LEX
PARSE
NAME
TYPE
TIME
GRAPH
COMPONENT
PLUGIN
ASSET
RENDER
LIMIT
```

診断コード:

```text
SORAOTO-<CATEGORY>-<4 digit number>
```

Compiler は同一 source に対して diagnostic ordering も deterministic にする。

### 誤りの扱い

| 重さ | 対象 |
|---|---|
| エラー | 文法の誤り。未知の名前、音、コード、プリセット。小節の超過。書いた音符の区間からのはみ出し。参照の誤り。各節がコンパイルエラーと定めるもの |
| 警告 | 小節と区間の不足(§7、§32.2)。使っていない`let`と`section`。`pickup`の重なり(§10.3) |

- 診断は、モジュール、行、列、範囲を示す。
- 名前の誤りでは、近い名前の候補を示す。
- 誤った音符を飛ばして、後ろを詰めてはならない(MUST NOT)。
- 誤りは、それを含む最も内側の小節、設定、ブロックに閉じ込める。構文解析器は、次の`|`か、対応する`}`から読み取りを続ける。

エラーのある曲も、編集中の再生のために、誤りのない部分をコンパイルしてよい(MAY)。そのとき:

```text
誤りのある小節:
    小節の長さの休符
誤りのある設定:
    書かれていないものとして扱う
誤りのあるパート、区間:
    無音。長さは保つ
```

書き出し(§52)は、エラーのある曲を拒否する。

## 62.16 音楽の時間の表現

Compiler / Project IR の musical time は floating point ではなく reduced rational。

```text
MusicalTime {
    numerator: Int64
    denominator: UInt32
}

MusicalDuration {
    numerator: UInt64
    denominator: UInt32
}

BeatDuration = MusicalDuration
```

`MusicalDuration` / `BeatDuration` の単位は quarter-note beat。

例:

```text
quarter note = 1/1
eighth note  = 1/2
whole note   = 4/1
```

制約:

```text
denominator > 0
gcd(abs(numerator), denominator) = 1
```

コンパイル時の有理数の算術は、上限のない符号付き整数を中間値に使う。

外から見えるMusicalTime/MusicalDurationの結果ごとに、次を行う。

```text
1. reduce by gcd
2. require:
       MusicalTime numerator fits Int64
       MusicalDuration numerator fits UInt64
       denominator fits UInt32
3. otherwise:
       compile error E_TIME_RANGE
```

どの実装も、固定幅の整数の中間値をあふれさせたり、折り返させたりしてはならない。

### Float/Normから音楽の時間の重みへの変換

規範の操作が、音楽の時間の量に`Norm`を明示的に掛けるときの変換は、次とする。

```text
Q = 16,777,216  // 2^24

q =
    round_ties_even(
        clamp(norm,0,1) * Q
    )

time_weight(norm) =
    q / Q
```

その後、有理数を約分する。

Draft v0.5で、Float/Normから音楽の時間への暗黙の変換はこれだけである。任意のFloatをMusicalTimeに加えることはできない。

### 音楽の時間の決定的な乱数のずれ

負でない最大の`BeatDuration timing`について:

```text
Q = 2^24

max_tick =
    floor(
        timing_in_beats * Q
    )

u =
    rand(seed,key)

bucket_count =
    2*max_tick + 1

tick =
    floor(u * bucket_count)
    - max_tick

offset =
    tick / Q beats
```

`offset`は符号付きの約分した有理数で、次を満たす。

```text
abs(offset) <= timing
```

`max_tick = 0`なら、ずれは正確に0とする。

四分音符:

```text
1/1
```

全音符:

```text
4/1
```

`@N`の長さ:

```text
4/N quarter notes
```

テンポが一定の区間でのサンプルへの変換:

```text
exact_samples =
    quarter_notes
    * 60
    / bpm
    * sample_rate
```

timeline boundary sample index は round-to-nearest ties-to-even。

Tempo ramp では tempo curve の integral を使用し、boundary error:

```text
< 0.5 sample
```

を満たす。

## 62.17 音楽の列の意味

| 文法の規則 | 意味 |
|---|---|
| `pattern` | §5〜11、§14、§16、ドラムは§40 |
| `chords` | §12 |
| `curve` | §47 |
| `lyrics` | §39.8 |
| `free` | §10.6 |
| `audio` | §64 |
| `takes` | §64.10 |

`@`、`!`、`:N`、`|`、`%`、`~`、`( ... )*N`の意味は、コードと曲線の列でも同じとする。

コードと曲線では、最後の小節の`|`を省ける。曲線に`|`が1つもないときは、§47.2とする。パートでは省けない。最後の`|`の後に書けるのは、`~:N`(§10.4)だけである。

## 62.18 コードと調の記号

コード記号は、§62.7の終端`CHORD`の全体を、次の順の部分に分けて読む。

```text
絶対のコード:
    根音  [種類]  [テンション]  [sus]  { 修飾 }  [ "/" ベース音 ]
ローマ数字:
    [変化記号]  数字  [種類]  [テンション]  [sus]  { 修飾 }  [ "/" 対象の数字 ]
ナッシュビル:
    [変化記号]  1から7  [種類]  [テンション]  [sus]  { 修飾 }
```

| 部分 | 綴り |
|---|---|
| 根音、ベース音 | `A`〜`G`と、任意の`#`か`b` |
| 種類 | `m`、`min`、`maj`、`dim`、`aug` |
| テンション | `6`、`6/9`、`7`、`9`、`11`、`13`、`maj7`、`maj9`、`maj11`、`maj13` |
| sus | `sus2`、`sus4` |
| 修飾 | `add`と`2`、`4`、`6`、`9`、`11`、`13`のどれか。`b`か`#`と`5`、`9`、`11`、`13`のどれか |

- 各部分は、最も長く一致する綴りを選ぶ。`Cmaj7`は、種類`maj`と`7`ではなく、テンション`maj7`と読む。`Bb5`の根音は`Bb`であり、残りの`5`が読めないのでコンパイルエラーとする。
- `M7`、`M9`、`M11`、`M13`は、`maj7`などの別の綴りである。`CmM7`は、種類`m`とテンション`maj7`と読む。
- `N.C.`はコードのない範囲を表し、`Chord`を作らない。
- ナッシュビルの数字の直後の数字は、テンションである。`17`は1度のセブンスコードと読む。

調は`音名.音階`と書く。音階:

```text
major
minor
natural_minor
harmonic_minor
melodic_minor
dorian
phrygian
lydian
mixolydian
locrian
major_pentatonic
minor_pentatonic
chromatic
```

ローマ数字とナッシュビルには、有効なKey Contextが必要である。調がなければコンパイルエラーとする。

## 62.19 モジュール

```soraoto
import "patterns/bass.soraoto"
import plugin MySynth from "./plugins/my-synth.wasm"
import plugin Singer from net.vendor.singer
```

- コンパイルを始めるファイルを、入口のモジュールとする。
- 入口以外のモジュールには、`let`、`macro`、`import`だけを書ける。ほかがあればコンパイルエラーとする。
- importしたモジュールの最上位の`let`と`macro`を、名前のまま使える。importしたモジュールがさらにimportしたものは使えない。
- モジュールの循環importはコンパイルエラーとする。
- `import plugin`は外部のPluginだけに使う。内蔵の音源とエフェクトはimportしない。
- 引用符で囲んだものは場所、囲まないもの(`PLUGIN_ID`)はPluginの`id`である。`id`は、Hostの検索パス(§51.6)から探す。

## 62.20 標準の曲線関数

正規化した`t`:

```text
0 <= t <= 1
```

```text
step(t):
    0 for t < 1
    1 at t = 1

linear(t):
    t

ease_in(t):
    t^2

ease_out(t):
    1 - (1-t)^2

ease_in_out(t):
    2*t^2                       if t < 0.5
    1 - ((-2*t + 2)^2)/2       otherwise
```

`abs(x)`:

```text
x >= 0 ? x : -x
```

数値と単位の型を保つ。

`min(a,b)` / `max(a,b)`:

```text
same compatible type required
returns one operand by ordinary ordering
```

`clamp(x,lo,hi)`:

```text
lo <= hi required

min(
    max(x, lo),
    hi
)
```

3つの被演算子は、すべて同じか互換性のある型と単位でなければならない。

`lerp(a,b,t)`:

```text
a + (b-a) * t
```

制約:

```text
a / b:
    same typed linear unit

t:
    Norm
```

戻り値の型は`a/b`の型とする。

Automation `curve` は上記関数を interval-local t に適用する。

自作の曲線は、引数と戻り値が`Norm`の`let`で、pure / deterministic / finite でなければならない。

## 62.21 コードの解決の意味

解析したコードは、すべて、§13の正規の`Chord`の構造上の構成音のモデルへ解決する。

### 62.21.1 絶対の根音

```text
C  = 0
C# = 1
Db = 1
...
B  = 11
```

異名同音の綴りは、ソースのASTと、`Chord.symbol`の出所の情報にだけ残す。

### 62.21.2 基本の三和音の種類

最初の構成音:

```text
default / maj:
    degree 1 alt  0 -> 0 st
    degree 3 alt  0 -> 4 st
    degree 5 alt  0 -> 7 st

m / min:
    degree 1 alt  0 -> 0 st
    degree 3 alt -1 -> 3 st
    degree 5 alt  0 -> 7 st

dim:
    degree 1 alt  0 -> 0 st
    degree 3 alt -1 -> 3 st
    degree 5 alt -1 -> 6 st

aug:
    degree 1 alt  0 -> 0 st
    degree 3 alt  0 -> 4 st
    degree 5 alt +1 -> 8 st

sus2:
    degree 1 alt 0 -> 0 st
    degree 2 alt 0 -> 2 st
    degree 5 alt 0 -> 7 st

sus4:
    degree 1 alt 0 -> 0 st
    degree 4 alt 0 -> 5 st
    degree 5 alt 0 -> 7 st
```

`sus2/sus4`に、暗黙の3度を加えない。

### 62.21.3 テンションの展開

```text
6:
    add degree 6 alt 0

7:
    add degree 7 alt -1
    except quality=dim:
        degree 7 alt -2

maj7:
    add degree 7 alt 0

9:
    apply 7 rule
    add degree 9 alt 0

maj9:
    apply maj7
    add degree 9 alt 0

11:
    apply 9
    add degree 11 alt 0

maj11:
    apply maj9
    add degree 11 alt 0

13:
    apply 11
    add degree 13 alt 0

maj13:
    apply maj11
    add degree 13 alt 0
```

`6/9`は、次のとおりとする。

```text
6/9:
    add degree 6 alt 0
    add degree 9 alt 0
```

テンションの後の`sus2`と`sus4`は、次のとおりとする。種類と両方は書けない。

```text
sus2:
    remove degree 3
    add degree 2 alt 0

sus4:
    remove degree 3
    add degree 4 alt 0
```

したがって:

```text
C9:
    1 3 5 b7 9

Cm11:
    1 b3 5 b7 9 11

Cdim7:
    1 b3 b5 bb7
```

### 62.21.4 `addN`

```text
add2   -> degree 2  alt 0
add4   -> degree 4  alt 0
add6   -> degree 6  alt 0
add9   -> degree 9  alt 0
add11  -> degree 11 alt 0
add13  -> degree 13 alt 0
```

`addN`は、それより低いテンションを含意しない。

例:

```text
Cadd9:
    1 3 5 9
```

### 62.21.5 変化の修飾

対応するもの:

```text
b5  #5
b9  #9
b11 #11
b13 #13
```

構造上の度数`D`への修飾のアルゴリズム:

```text
1. remove an unaltered tone (D, alteration=0) if present
2. retain already-present other altered variants of D
3. add:
       bD -> alteration -1
       #D -> alteration +1
4. exact duplicate structural tone is canonicalized away
```

したがって:

```text
C7#9:
    1 3 5 b7 #9

C7b9#9:
    1 3 5 b7 b9 #9
```

### 62.21.6 `m7b5`

特別な正規の別名:

```text
m7b5
```

これは、正確に次と等しい。

```text
quality = min
extension = 7
modifier = b5
```

結果:

```text
1 b3 b5 b7
```

### 62.21.7 分数コードのベース音

絶対のコード:

```text
G/B
```

次のように解決する。

```text
root = G
bass = B
```

分数コードのベース音は、構造上の構成音を加えも除きもしない。

ベースのピッチクラスが構成音でなくても、構成音以外の有効なベース音のままとする。

### 62.21.8 正規の構造上の構成音

種類、テンション、修飾を処理した後:

```text
sort tones according to §13 canonical ordering
remove exact structural duplicates
derive pitch_class_mask from tones
```

ピッチクラスが同じだからという理由だけで、異なる2つの構造上の度数を1つに**まとめてはならない**。

例:

```text
Cadd2add9
```

次の両方を残せる。

```text
degree 2 -> D
degree 9 -> D
```

ピッチクラスのマスクには、Dが1回だけ入る。

### 62.21.9 ローマ数字の解決

ローマ数字とナッシュビルには、音階が順序付きのピッチクラスをちょうど7個含む、有効な`KeyContextV1`が必要である。

音階の音程の並び:

```text
take all set bits from KeyContextV1.scale_mask
in ascending semitone order from tonic
```

ちょうど7個でなければならない。

ローマ数字の根音:

```text
I/i     -> scale degree 1
II/ii   -> degree 2
...
VII/vii -> degree 7
```

数字の前に付く根音の変化記号:

```text
b -> -1 semitone
# -> +1 semitone
```

種類を明示しないときの、ローマ数字の既定の種類:

```text
uppercase numeral -> major triad
lowercase numeral -> minor triad
```

明示した`quality`のトークンは、数字の大文字と小文字による指定に優先する。

その後のテンションと修飾の処理は§§62.21.3–62.21.5に従う。

### 62.21.10 副次的なローマ数字の機能

例:

```text
V/vi
```

`roman_target`を、まず有効なKeyContextで解決する。

その対象を主音とする、一時的な**長調**の7音音階を作る。

次に、左のローマ数字を、その一時的な長音階に対して解決する。

ハ長調の例:

```text
vi = A
V/vi = E major
```

対象に付いた変化記号は、一時的な長音階を作る前に適用する。

次のような入れ子の構文:

```text
V/V/ii
```

これはDraft v0.5の文法に含まれず、構文解析のエラーとする。

### 62.21.11 ナッシュビルの解決

```text
1 .. 7
```

有効なKeyContextV1の、順序付きの音階の度数へ対応させる。

根音の変化記号:

```text
b -> -1 semitone
# -> +1 semitone
```

コードの種類を明示しないとき、ナッシュビルの三和音の種類は、音階の度数から全音階的に導く。

```text
root = degree N
third = degree N+2
fifth = degree N+4

indices wrap modulo 7
octave is raised as required to preserve ascending interval order
```

得られた3度と5度の半音数が、3度と5度に対する正規の構造上の変化を決める。

ハ長調の例:

```text
1  -> C major
2  -> D minor
5  -> G major
6  -> A minor
7  -> B diminished
```

明示した種類は、この推論した全音階的な三和音に優先する。

### 62.21.12 構造の補助関数が使える条件

ピッチの集合だけの外部形式から取り込んだChordは、`ChordToneV1.degree=null`を含んでよい。

そのようなコードでは:

```text
tone(ctx,n):
    available

third/fifth/seventh/ninth:
    available only if an exact structural degree is known

pitch_class_mask:
    always available
```

ピッチクラスだけから度数を推測しない。
---
