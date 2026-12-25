# 言語 / Core DSL

**soraotoDSL:** Draft v0.5  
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
PerformanceFragment<T>
PatternFn<Args, Result>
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
song/main.soraoto::Harmony
song/main.soraoto::Lead.instrument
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

# 5. Core Note DSL

## 5.1 絶対音高

```text
c4
d4
f#4
bb3
c#5
```

## 5.2 相対音高

`+N/-N` は直前 pitch cursor からの半音差。

```text
c4 +2 +2 +1
```

```text
C4 D4 E4 F4
```

省略:

```text
+   // +1 semitone
-   // -1 semitone
```

Key / Scale には依存しない。

## 5.3 打ち直し `.`

`.` は現在の Note Group を再発音する。

```text
@4:
c4 . . .,
```

Chord にも適用できる。

```text
[c4 +4 +7] . . .,
```

休符は Note Group / pitch cursor を消去しない。

## 5.4 休符 `_`

```text
@8:
c4 . _ +2,
```

1回だけの指定:

```text
@4_
```

## 5.5 持続 `~`

直前 sounding event を再発音せず延長する。

```text
@4:
c4 ~ ~ ~,
```

有効な sounding event がない `~` は compile error。

---

# 6. 長さ

既定値:

```text
@1:
@2:
@4:
@8:
@16:
@32:
```

1回だけの指定:

```text
@4c4
@16+2
@2_
```

付点は `d`:

```text
@4d
@8d
```

三連 shorthand:

```text
@8t
```

一般 tuplet:

```text
tuplet 5:4 {
    @16:
    c4 +2 +2 +1 +2
}
```

`tuplet A:B`:

```text
A > 0
B > 0

effective duration of every event/rest/sustain segment
    = authored duration * B / A
```

nested tuplet は scale factor を乗算する。

```text
tuplet 3:2 inside tuplet 5:4
    total scale = 2/3 * 4/5
```

bar accounting は scaled effective duration を使用する。

小節に対する相対:

```text
@bar:
```

正確な意味:

```text
@N:
    N > 0
    duration = 4/N quarter-note beats

@Nd:
    numeric @N only
    duration *= 3/2

@Nt:
    numeric @N only
    duration *= 2/3

@bar:
    duration = one full meter bar at event onset
    = meter.numerator * 4 / meter.denominator beats
```

`@bar` に `d` / `t` modifier は compile error。

event が bar midpoint から `@bar` を使用して current bar boundary を越え、`,` commit 時に overrun する場合は通常の bar overrun error。

Meter change は bar boundary にのみ配置できる。

---

# 7. 小節 `,`

`,` は bar terminator / bar commit。

4/4:

```text
@4:
c4 . .,
```

不足は trailing rest、超過は compile error。

```text
short -> trailing rest
exact -> valid
over  -> compile error
```

弱起:

```text
pickup {
    @8:
    g4 a4
}
```

---

# 8. ベロシティ / 表情

Velocity は Note On 強度。Audio Gain とは別。

```text
!0.8:
!1.0c4
@16!0.9c4
```

正規の順序:

```text
@duration !velocity event
```

強弱の別名:

```text
dynamics {
    p: 0.35
    mp: 0.50
    mf: 0.65
    f: 0.85
}
```

Expression は継続的演奏表現として別に扱う。

---

# 9. Note DSLの和音

```text
[c4 +4 +7]
```

Chord 内の相対 interval は先頭 root 基準であり累積しない。

```text
[c4 +4 +7 +11]
```

Note DSL Chord は発音イベント、Harmony Timeline の `Chord` は非発音和声イベント。

---

# 10. 声部 / 多声

```text
notes {
    voice Right {
        @8:
        c5 . +2 .,
    }

    voice Left {
        @2:
        c3 +7,
    }
}
```

各 voice は独立 cursor / timeline を持つ。

---

# 11. 音符の属性 / アーティキュレーション

Coreの音符イベントは、属性ブロックを持ってよい。

```text
c4 {
    gate: 0.8
    articulation: staccato
    expression: 0.9
    pressure: 0.4
}
```

共通の属性:

```text
gate: Float = 1.0

articulation: String?

expression: Norm = inherited/default expression
pressure: Norm?
timbre: Norm?
pan: Pan?

pitch_curve: NoteCurve<Semitone>?
```

`gate`:

```text
0 < gate <= 2

performance duration =
    authored note duration * gate
```

音符のカーソルは、ゲートを掛けた発音の長さではなく、**書かれた**長さだけ進む。したがって、`gate > 1`は次の音符と重なってよい。

ゲートを掛けた長さが、囲んでいるclip/section/followの固定の境界を越えるときは、その入れ物のはみ出しの方針を適用する。

`articulation`は意味を表すIDである。意味の列挙値または文字列を期待する文脈では、次のような標準の裸の識別子を使える。

```text
staccato
legato
tenuto
accent
```

これは、対応するNFC文字列の、文脈による省略形である。引用符付きの文字列は常に使える。

アーティキュレーションのscope:

```text
articulation staccato {
    c4 . +2 +2
}
```

次の属性を適用することと同じである。

```text
articulation: "staccato"
```

対象は、ブロック内で発音するイベントのうち、明示的に上書きしていないものすべてである。

入れ子のアーティキュレーションのscope:

```text
inner scope wins
```

楽器固有の属性は、選んだPerformanceの系統(§35–39)が定義し、§63へ変換する。

有効なPerformanceの系統にとって未知の属性:

```text
compile error
```

未知の音符の属性を、黙ってPlugin固有のメタデータへ写してはならない。

アーティキュレーションの対応先は、Instrument Performance Compiler、WASM Pluginの意味によるアーティキュレーション、External Plugin Adapterのいずれかとする。Core DSLに固定のMIDIキースイッチを書かない。

---

# 12. Harmony Timeline / Chord Track

`chords` は非発音 Harmonic Timeline。

```text
chords Harmony {
    C,
    G/B,
    Am7,
    Fmaj7,
}
```

区間:

```text
chords Harmony {
    Verse {
        C,
        G/B,
        Am7,
        Fmaj7,
    }

    Chorus {
        C,
        G,
        F,
        G,
    }
}
```

1小節1コードは duration 省略可。

```text
C,
G,
```

1小節複数コードは duration 必須。

```text
@2:
C G,
Am F,
```

コード記号:

```text
C
Cm
C7
Cmaj7
Cm7
Cdim
Caug
Csus2
Csus4
Cadd9
Cm7b5
C7#9
F#m7
Bbmaj7
C/E
G/B
```

Roman / Nashville も typed `Chord` へ解決する。

```text
key: C.major

chords Harmony {
    I,
    V/vi,
    vi,
    IV,
}
```

```text
chords Harmony {
    1,
    5,
    6m,
    4,
}
```

解決の規則は§62.21とする。

---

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
```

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
requires active KeyContextV1V1

ordered scale =
    set bits of KeyContextV1.scale_mask
    in ascending semitone offset from tonic

1 <= n <= ordered scale tone count

result =
    (tonic + ordered_scale[n-1]) mod 12
```

KeyContextV1がないか、度数が範囲外ならコンパイルエラーとする。

`ScaleEvent.pitch_class_mask`とは異なり、`KeyContextV1.scale_mask`は**主音からの音程の差**を保存する(§33.3)。

---

# 14. `follow`

`follow`は、1つの音符のパターンの本体を、Harmony Timelineの区間ごとに繰り返す。

正規の例:

```text
track Bass {
    follow Harmony(octave: 2) {
        @4:
        root . fifth .,
    }
}
```

## 14.1 呼び出し

```text
follow <HarmonyRef>(
    octave: Int
) {
    ...
}
```

本体が、コードから暗黙に導く音高の束縛を1つでも使うなら、`octave`が必要である。

明示した絶対の`Pitch`の値だけを含む本体では、`octave`を省いてよい。

`ChordEvent`ごとに次を行う。

```text
ctx.current  = current chord
ctx.previous = previous chord or null
ctx.next     = next chord or null

local timeline origin = chord event start
local span            = chord event duration
```

コードの各反復は、新しい音符の状態から始める。

```text
duration cursor:
    inherited from follow declaration entry

velocity cursor:
    inherited from follow declaration entry

pitch cursor:
    unset until first sounding Pitch

note group:
    unset
```

1つの反復の中の状態の変化は、次の反復へ漏れない。

## 14.2 暗黙の束縛

`follow`の本体では、次があらかじめ定義されている。

```text
ctx
current
previous
next

root
bass
third
fifth
seventh
ninth

tone(n)
```

これらは定義済みの名前である。

`current/previous/next`はChordの値である。

コードから導く音符の束縛は**Pitch**であり、PitchClassではない。

根音の持ち上げ:

```text
root_pitch =
    12 * (octave + 1)
    + current.root
```

soraotoのPitchは次を使うためである。

```text
C-1 = 0
```

構成音の持ち上げ:

```text
third/fifth/seventh/ninth/tone(n) =
    root_pitch
    + selected ChordToneV1.semitones
```

分数コードのベース音の持ち上げ:

```text
bass =
    highest Pitch with pitch class current.bass
    such that bass <= root_pitch
```

`bass == root pitch class`なら、bassは`root_pitch`と等しい。

`octave:2`の例:

```text
C:
    root  = C2
    fifth = G2

G/B:
    root  = G2
    bass  = B1
```

持ち上げたPitchではなくPitchClassが必要なときは、§13の`root(ctx)`などを使える。

## 14.3 区間の規則

本体は、コードの区間ごとに独立して展開する。

```text
body duration < chord duration:
    trailing remainder = rest

body duration == chord duration:
    exact

body duration > chord duration:
    compile error
```

コードの境界を越える音符、打ち直し、持続は、はみ出しとして扱い、黙って切り詰めない。

`follow`の本体の`,`は、外側のProjectの小節ではなく、**現在のコードの区間**に対して確定する。

したがって、長さが1小節でないコードでも`,`を使える。確定の対象は、そのコードの正確な長さである。

## 14.4 空または長さ0のコード

`follow`が使うとき、Harmonyの`ChordEvent.duration`は0より大きくなければならない。

長さ`0`の、クリップボード専用の瞬間的な和声の印は、編曲の文脈で明示の長さを与えるまで、`follow`の入力に使えない。

---

# 15. 和声からの生成

```text
track Bass {
    Harmony
    |> BassRoot(octave: 2, mode: chord_bass)
}
```

```text
track Piano {
    Harmony
    |> PianoVoicing(range: c3..c5, voice_leading: nearest)
}
```

```text
track Guitar {
    Harmony
    |> GuitarVoicing(style: open, voice_leading: nearest)
    |> GuitarStrum(style: pop8)
}
```

Compiler は dependency graph を保持し、Harmony 変更時は依存生成物のみ再コンパイルする。

---

# 16. Pattern / Event Fragment

`pattern`は、コンパイル時に再利用できる、音楽の断片を返す純粋な関数である。

正規の断片の型:

```text
EventFragment<T> {
    events: Stream<T>
    duration: MusicalDuration
}

NotesFragment         = EventFragment<NoteEvent>
DrumFragment          = EventFragment<DrumPerformance>
PerformanceFragment<T> = EventFragment<T>
```

断片の中のイベントの時刻は、すべて断片の開始からの相対とする。

```text
0 <= event.at < fragment.duration
```

イベントは、ちょうど`fragment.duration`で終わってよい。それを越えるイベントは、断片を作る構文が余韻を許す方針を明示しない限り、不正とする。

基本のpattern:

```text
pattern Motif(root: Pitch) {
    notes {
        @8:
        root . +2 +2 -3 .,
    }
}
```

呼び出し:

```text
Motif(c4)
```

`EventFragment<NoteEvent>`を返す。

patternの本体は、主となる有限の音楽の断片をちょうど1つ作らなければならない。

```text
notes { ... }              -> NotesFragment
drums { ... }              -> DrumFragment
Performance<T> pipeline    -> PerformanceFragment<T>
```

グラフ、Track、Busを`pattern`で組み立てることはできない。その目的にはComponentを使う。

## 16.1 Patternの呼び出せる値 / 別名

名前付きの`pattern`は、コンパイル時の、変更できない呼び出し可能な値である。

概念上の推論型:

```text
PatternFn<Args, ResultFragment>
```

例:

```text
pattern Beat() -> DrumFragment {
    drums {
        @16:
        Kick  "x...x...x...x..."
        Snare "....X.......X..."
    }
}

let VersePattern = Beat

track Drums {
    VersePattern() * 8
}
```

Patternの別名は、定義を複製も変更もしない。別名を通した呼び出しは、元のシンボルでの呼び出しと意味が同じである。ただし、展開した場所の識別は、生成するEventIdに反映される。

戻り値の型は明示してもよい。

```text
pattern Motif(root: Pitch) -> NotesFragment {
    ...
}
```

省くと、コンパイラが本体から断片の結果の型をちょうど1つ推論する。

2つのPatternの値を`if`/`match`式で選べるのは、呼び出しの型全体が同一のときだけである。

Patternの値は、実行時のPlugin ABIを越えられず、Project IRにも保存できない。コンパイル中だけに存在する。

## 16.2 Patternのカーソルの分離

patternは、呼び出し側の音高や音符のグループのカーソルを読みも変更もしない。

本体が`,`や小節に対する相対の構文を含むとき、patternはMeter Mapなどの音楽のコンパイル文脈を明示的に必要としてよい。この依存は、隠れた変更可能な状態ではなく、呼び出しのコンパイル文脈の一部である。

呼び出しは毎回、新しい内部の音符の状態から始まる。

```text
pitch cursor:
    unset

note group:
    unset

duration cursor:
    inherited from values explicitly captured in pattern definition/arguments only

velocity cursor:
    inherited from values explicitly captured in pattern definition/arguments only
```

したがって、それより前に絶対または局所のPitchがなく、最初に鳴るイベントが相対である断片は不正である。

```text
pattern Bad() {
    notes {
        +2
    }
}
```

呼び出し側:

```text
notes {
    c4
    Motif(g4)
    +2
}
```

`Motif`の後の`+2`は、`Motif`が最後に出した音高ではなく、呼び出し側の直前の`c4`に対する相対である。

## 16.3 第一級の断片の値

断片は、コンパイル時の変更できない値である。

モジュールの水準:

```text
let ROOT = c4

let IntroRiff = notes {
    @8:
    ROOT . +2 -2
}
```

局所:

```text
notes {
    let answer = notes {
        @8:
        g4 . -2 +4,
    }

    use answer
    use answer
}
```

Patternの結果も保存できる。

文脈に依存しない例:

```text
pattern Cell(root: Pitch) {
    notes {
        @8:
        root . +2 -2
    }
}

let Hook = Cell(c4)
```

モジュールの水準の断片の値は、展開に次を必要としないことを静的解析で証明できるときだけ有効である。

```text
active Meter Map
section identity
Track/voice identity
caller timeline bounds
```

文脈に依存するPatternの呼び出しは、使う場所の文脈で、局所の`let`に保存する。

```text
notes {
    let hook = Motif(c4)

    use hook * 4
}
```

モジュールの水準で、文脈に依存する断片を初期値にすることは、環境を後から暗黙に取り込むのではなく、コンパイルエラーとする。

型の規則:

```text
Pitch / PitchClass variable:
    may be used where a note pitch expression is expected

EventFragment<T> variable:
    may be expanded only into a compatible event destination

NotesFragment:
    notes / note-event track destination

DrumFragment:
    drums / drum-event track destination

PerformanceFragment<T>:
    matching Performance<T> destination
```

互換性のない断片の差し込みはコンパイルエラーとする。

## 16.4 断片リテラルの式

構文上、式を期待する位置では、`notes { ... }`と`drums { ... }`は式である。

```text
let Fill = drums {
    @16:
    Snare "....r..."
}
```

構造としてのTrackの文脈では、同じトークンは通常の`notes` / `drums`文のままである。

構文解析器は位置で区別するため、曖昧さはない。

## 16.5 断片の展開

現在の局所の時間軸のカーソル`t`で断片を展開すると、次のようになる。

```text
for each event e:
    emit e with:
        at = t + e.at

advance local timeline cursor by:
    fragment.duration
```

展開しても、呼び出し側の音高のカーソル、音符のグループのカーソル、断片の値は変わらない。

断片は意味の上で複製され、変更可能なイベントとして共有されない。展開のたびに、次から新しい決定的なEventIdを導く。

```text
original fragment EventId
expansion site source_id
expansion ordinal
```

§19のEventIdの導出規則を使う。

---

# 17. 繰り返し

コンパイル時の汎用の繰り返し:

```text
fragment * N
```

条件:

```text
fragment: EventFragment<T>
N: Int
N >= 0
```

結果:

```text
EventFragment<T>
```

長さ:

```text
duration =
    fragment.duration * N
```

反復`i`は次だけずらす。

```text
i * fragment.duration
```

例:

```text
// at a structural use site with an active meter context:
Motif(c4) * 4

// context-free stored fragment:
let Hook = Cell(c4)
Hook * 2
```

`N = 0`では、長さ0の空の断片になる。

各反復は新しい展開であり、反復ごとに決定的なEventIdを受け取る。

ソースの音符のグループの省略形:

```text
(c4 . +2 -2) * 4
```

グループにした音符の列を、無名の`NotesFragment`として扱う。

省略形がその場で完結するよう、グループの省略形は次を含んではならない。

```text
bar commit `,`
section block
voice block
lyrics block
```

その場合は、明示の`notes { ... }`断片かpatternを使う。各反復は、繰り返しに入った時点の**内部の断片の**カーソルから始まり、前の反復の音高のカーソルの変化を引き継がない。

繰り返した断片は、呼び出し側の音高のカーソルを変えない。

## 17.1 ドラムのレーンの繰り返し

`drums {}`の中では、レーンのパターンを直接繰り返せる。

```text
Kick  "x...x...x...x..." * 4
Snare "....X.......X..." * 4
Hat   "x.x.x.x.x.x.x.x." * 4
```

これは、打点を展開する前に、復号したレーンのセル列を`N`回繰り返すことと同じである。

コンパイル時のString変数を使える。

```text
let FourOnFloor = "x...x...x...x..."

drums {
    @16:
    Kick FourOnFloor * 4
}
```

ここでの乗算はドラムのレーンの文法の操作であり、一般の`String * Int`の算術ではない。

## 17.2 ドラムパターン全体の繰り返し

複数のレーンからなるドラムパターンの全体は、通常、`pattern`/`DrumFragment`として分ける。

```text
pattern Beat() {
    drums {
        @16:
        Kick  "x...x...x...x..."
        Snare "....X.......X..."
        Hat   "x.x.x.x.x.x.x.x."
    }
}

track Drums {
    Beat() * 8
}
```

これにより、各反復の中ではレーンの重なりを保ち、繰り返した断片を順に並べる。

---

# 18. 関数

`fn` は Value -> Value の純粋関数。

```text
fn octave(p: Pitch) -> Pitch {
    p + 12
}
```

```text
fn fade(t: Norm) -> Db {
    lerp(-18db, -6db, ease_in(t))
}
```

Track / Bus / Graph を生成しない。

---

# 19. Macro

`macro` は **finite typed Event Stream -> finite typed Event Stream** の純粋変換である。

```text
Stream<T>

Notes              = Stream<NoteEvent>
Chords             = Stream<ChordEvent>
AutomationEvents<T> = Stream<AutomationEvent<T>>
Performance<T>     = Stream<T>
```

概念型:

```text
macro Humanize(input: Notes, ...) -> Notes
macro BassRoot(input: Chords, ...) -> Notes
macro GuitarVoicing(input: Chords, ...) -> Performance<GuitarPerformance>
```

パイプライン:

```text
source
|> MacroA(...)
|> MacroB(...)
```

標準 Macro:

```text
Humanize
Quantize
Swing
Transpose
Arpeggio
Accent
BassRoot
WalkingBass
PianoVoicing
GuitarVoicing
GuitarStrum
PadVoicing
```

Macro は compile-time のみで実行し、Audio Thread では実行しない。

## 19.1 Event Streamのモデル

すべての stream item は論理的に以下を持つ。

```text
StreamItem<T> {
    id: EventId
    time: MusicalTime
    value: T
    provenance: Provenance
}
```

`EventId` は 128-bit の安定 ID。

Compiler が生成する ID は次の入力から決定論的に生成する。

```text
source-id
macro-invocation-id
input-event-id
emission-ordinal
```

`EventId128`の導出:

```text
payload =
    Deterministic-CBOR([
        "soraoto-event-id-v1",
        source_id,
        macro_invocation_id,
        input_event_id_bytes_or_null,
        emission_ordinal
    ])

digest = SHA-256(payload)

EventId128 = digest[0..16]
```

SHA-256 は FIPS 180-4。
`input_event_id_bytes_or_null` は 16-byte Bytes または CBOR null。

同一 stream 内 collision を検出した場合 compile error。
collision 時に別saltで黙って再生成してはならない。

wireの表現:

```text
EventId = EventId128
EventId128 = Bytes length exactly 16
```

`EventId` は `EventId128` の完全なaliasであり別型ではない。

Macro の前後で不要に EventId を変えてはならない。

- `map` は原則として入力 EventId を保持する。
- `filter` は残存 item の EventId を保持する。
- `flat_map` で 1 個目の派生 item は入力 EventId を継承できる。
- 2 個目以降は `input-event-id + emission-ordinal` から派生 ID を生成する。
- Stream 全体を新規生成する Macro は invocation ID と output ordinal から生成する。

## 19.2 Macroの本体の構文

Macro body は immutable `let` と `return` のみを持つ純粋式ブロックである。

```text
macro AccentEvery(
    input: Notes,
    every: Int,
    amount: Float
) -> Notes {
    let out =
        input
        |> map |e, i| {
            match e {
                Note n if i % every == 0 =>
                    e with {
                        velocity: clamp(n.velocity * amount, 0.0, 1.0)
                    }

                _ => e
            }
        }

    return out
}
```

可変変数、I/O、thread、async、wall clock は使用できない。

### Macroの文法

Macro の parser-level grammar は **§62.7–§62.8 の formal EBNF** を唯一の定義とする。

この章では stream operator の意味論だけを定義する。

```text
macro:
    pure compile-time transform

body:
    immutable let*
    one final return

pipeline target:
    stream_operator or ordinary callable postfix expression
```

early return はない。

### 変更しない更新

```text
value with {
    field: expression
    ...
}
```

は元 value を mutation せず、新しい value を返す。

### Match

```text
match value {
    Pattern [if guard] => expression
    ...
    _ => expression
}
```

case は上から評価。

exhaustive でない `match` は compile error。

## 19.3 Streamの演算

以下を language built-in として固定する。

### `map`

```text
stream |> map |item, index| expression
```

1 input item につき 1 output item。

### `filter`

```text
stream |> filter |item, index| predicate
```

`predicate == true` の item のみ残す。

### `flat_map`

```text
stream |> flat_map |item, index| [item0, item1, ...]
```

0 個以上の item を生成できる。

削除:

```text
input
|> flat_map |e, i| {
    if should_drop(e) { [] } else { [e] }
}
```

複数生成:

```text
input
|> flat_map |e, i| {
    [e, e with { time: e.time + @8 }]
}
```

### `enumerate`

```text
stream |> enumerate
```

`Stream<(Int, T)>` を返す。index は canonical stream order に対する 0-based index。

### `take` / `drop`

```text
stream |> take(8)
stream |> drop(4)
```

### `merge`

```text
a |> merge(b)
```

両 stream の絶対 time を維持したまま overlay し、canonical order に再整列する。

### `shift`

```text
stream |> shift(@8)
stream |> shift(-20ms)
```

全 item の time を同量移動する。

### `window(count: ...)`

```text
stream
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
stream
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

### `group_by_time`

```text
stream |> group_by_time()
```

同一 logical time の item を 1 `Window<T>` にまとめる。

### `fold`

```text
let total =
    stream
    |> fold(0) |state, item, index| {
        state + 1
    }
```

`fold` は Stream ではなく最終 accumulator value を返す。

### `scan`

```text
stream
|> scan(0) |state, item, index| {
    state + 1
}
```

各 step の accumulator を `Stream<S>` として返す。

各 output item:

```text
time = corresponding input item time
id = derived(input.id, "scan")
```

### `sort_within_time`

```text
stream
|> sort_within_time |item| item.pitch
```

同一 time bucket 内だけを key の昇順で安定 sort する。

異なる time 間の順序を変更してはならない。

## 19.4 Streamの正規の順序

各 Macro operator の出力は次の順で canonicalize する。

```text
1. logical time
2. source order
3. emission ordinal
4. EventId
```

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

`repeat` / `window` / `flat_map` の expansion 数は Compiler が静的または実行時 compile budget 内で上限検査する。

Compiler の既定 expansion 上限:

```text
1 macro invocation:
    1,000,000 output items

1 project compile:
    10,000,000 generated items
```

明示 project option で上限を増やせるが、無限 expansion は常に error。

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

## 19.7 時刻の妥当性

Macro output は自身の許可された span を超えてよいが、最終 Timeline Resolution 時に次を適用する。

```text
project time < pickup start
    compile error

event end > explicitly bounded clip end
    clip policy に従う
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
    timing: BeatDuration = 0beat,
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

`deterministic_random_musical_time_offset`は§62.16のとおりとする。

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
        as_chord = up,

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

`rate`ごとに1音を出し、並べた列を、コードの区間の終わりまで繰り返す。

各イベント:

```text
duration =
    min(rate, chord_end - onset)

velocity =
    0.8
```

どのイベントも、コードの終わりを越えてはならない。

### 19.8.7 BassRoot

```text
BassRoot(
    input: Chords,

    octave: Int,

    mode:
        root
        chord_bass = chord_bass
) -> Notes
```

ChordEventごとに次とする。

```text
mode=root:
    pc = chord.root

mode=chord_bass:
    pc = chord.bass
```

音高:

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

出力:

```text
one NoteEvent
onset = chord.at
duration = chord.duration
velocity = 0.8
articulation = null
```

### 19.8.8 WalkingBass

```text
WalkingBass(
    input: Chords,

    octave: Int,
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

### 19.8.9 PianoVoicing

```text
PianoVoicing(
    input: Chords,

    range: Range<Pitch>,

    voices: UInt8 = 4,

    voice_leading:
        nearest
        smooth = nearest
) -> Notes
```

このAPIでは、`range`の両端を含む。

制約:

```text
voices >= 1
range.start <= range.end
```

Chordごとに、範囲内で、ピッチクラスが`chord.pitch_class_mask`に含まれるPitchを候補とする。

ボイシングの候補:

```text
exactly `voices` pitches
strictly ascending
duplicate pitch prohibited
```

必要な構成音の優先順位:

```text
root
degree 3 when present
degree 7 when present
degree 5 when present
remaining canonical tones
```

`voices`が必要な構成音の数より少なければ、優先順位の高い順に`voices`個を残す。多ければ、必要に応じて、コードのピッチクラスを別のオクターブで重ねる。

残した必要なピッチクラスは、それぞれ1回以上現れなければならない。

候補の費用:

最初のコード:

```text
1. total span
2. sum abs(pitch - range midpoint)
3. pitch vector lexicographic ascending
```

後のコード:

```text
match voice index low->high

1. sum abs(new[i] - previous[i])
2. maximum abs(new[i] - previous[i])
3. total span
4. sum pitch
5. pitch vector lexicographic
```

将来の拡張で声部の数が変わるときは、短い方の長さまでの番号を先に比べる。Draft v0.5では`voices`が固定なので、この場合は起こらない。

同時のNoteEventを出力する。

```text
onset = chord.at
duration = chord.duration
velocity = 0.75
```

有効な候補がなければ、コンパイルエラーとする。

### 19.8.10 PadVoicing

```text
PadVoicing(
    input: Chords,

    range: Range<Pitch>,
    voices: UInt8 = 4,

    voice_leading:
        smooth
        nearest = smooth
) -> Notes
```

`PianoVoicing`の候補の生成と費用の規則をそのまま使う。

異なるのは、既定で出力するベロシティだけである。

```text
velocity = 0.65
```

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

    max_fret_span: UInt8 = 5,

    voice_leading:
        nearest
        smooth = nearest
) -> Performance<GuitarPerformance>
```

§36と同じく、1弦を最も高い弦とする。

コードごとに、弦ごとの状態を列挙する。

```text
mute
or
fret 0..frets
```

鳴る弦は、出る音のピッチクラスがChordのマスクに含まれるときに有効である。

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

`style=open`の費用、最初のコード:

```text
1. maximum fret
2. fret span
3. number of muted strings
4. sum fret
5. string/fret state vector lexicographic
```

後のコードでは、最優先の項を加える。

```text
sum absolute fret movement
for strings sounding in both old and new voicing
```

次に優先する項:

```text
number of string mute/sound state changes
```

その後に、最初のコードの費用の並びを続ける。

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

    style:
        pop8
        custom = pop8,

    rhythm: String? = null,

    spread: BeatDuration = 1/128
) -> Performance<GuitarPerformance>
```

入力のイベントは、同じ`(start,duration)`ごとに、コードのボイシングとしてまとめる。

リズムの指定:

```text
style=pop8 and rhythm=null:
    "D.DU.UD."

rhythm!=null:
    use rhythm exactly
```

リズムの文字:

```text
D:
    down stroke

U:
    up stroke

.:
    no stroke
```

リズムの文字列の中に空白は書けない。1つ以上のストロークが必要である。

パターンは、入力のグループの長さに合わせて均等に伸ばす。

```text
cell_duration =
    group.duration / rhythm.length
```

各ストロークは、そのセルの開始で、グループの音を鳴らし直す。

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
        cell_duration / 2
    )

N <= 1:
    offset = 0

N > 1:
    offset_i =
        effective_spread * i/(N-1)
```

したがって、かき鳴らした音はすべて、ストロークのセルの前半に収まる。テンポに依存する再度の変換は行わない。

鳴らし直した音の長さ:

```text
min(
    cell_duration - offset_i,
    group_end - note_start
)
```

Timeline Resolutionまでの算術は、すべて正確なMusicalDurationの有理数の算術とする。

生成した`GuitarPerformance`は、弦、フレット、奏法を保ち、ベロシティを拡大縮小する。

```text
D: 1.00
U: 0.92
```

結果を`0..1`に収める。

入力のコードのグループのイベントは、生成したストロークで置き換え、残さない。

---

# 55. コメントと空白

通常は空白と改行に構文上の意味を持たせない。

```text
@8: c4 . +2 +2,
```

と:

```text
@8:
c4 . +2 +2,
```

は同一。

```text
// single line
/* multi line */
```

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

UPPER_CASE  lexer/meta terminal defined by prose
lower_case  grammar nonterminal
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

```ebnf
ident_start = "_" | Unicode-XID-Start ;
ident_cont  = "_" | Unicode-XID-Continue ;
ident       = ident_start { ident_cont } ;
```

NFC normalized identity で比較する。

Keyword は identifier として使用不可。

大文字と小文字を区別する。

## 62.4 リテラル

字句の基本要素:

```ebnf
digit       = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" ;
hex_digit   = digit | "a".."f" | "A".."F" ;
sign        = "+" | "-" ;
exponent    = ("e" | "E") [sign] digit { digit | "_" } ;
```

数値と文字列:

```ebnf
int_lit     = digit { digit | "_" } ;

float_lit   =
      digit { digit | "_" } "." digit { digit | "_" } [exponent]
    | digit { digit | "_" } exponent ;

number      = int_lit | float_lit ;

string_lit  = '"' { STRING_CHAR | escape } '"' ;

escape =
    "\\" ( "\\" | '"' | "n" | "r" | "t"
          | "u{" hex_digit { hex_digit } "}" ) ;

bool_lit    = "true" | "false" ;
null_lit    = "null" ;
percent_lit = number "%" ;
```

`STRING_CHAR` は unescaped `"`、`\`、U+0000..U+001F を除く Unicode scalar。

`\u{...}`:

```text
1..6 hex digits
Unicode scalar value only
surrogate U+D800..U+DFFF prohibited
> U+10FFFF prohibited
```

leading/trailing underscore in numeric literalは禁止。
consecutive underscoreは禁止。

文字列の文字:

```text
all Unicode scalar values except unescaped:
    "
    \
    U+0000..U+001F
```

エスケープ:

```text
\\
\"
\n
\r
\t
\u{HEX}
```

単位付きリテラル:

```ebnf
unit_lit =
    number unit_suffix ;

unit_suffix =
      "db"
    | "hz"
    | "khz"
    | "ms"
    | "s"
    | "bpm"
    | "st"
    | "cent"
    | "bar"
    | "beat"
    | "bit" ;
```

`bar` は project meter map に依存する position/duration unit。
`bit` は BitDepth。

百分率:

```text
50%
```

Norm は unitless Float constrained `0..1` by target type。

音楽の分数リテラル:

```ebnf
musical_fraction =
    int_lit "/" int_lit ["d" | "t"] ;
```

target type が `BeatDuration` の場合:

```text
1/4  = 1 quarter-note beat
1/8  = 1/2 beat
1/8d = 3/4 beat
1/8t = 1/3 beat
```

計算式:

```text
base = 4 * numerator / denominator beats

d -> base * 3/2
t -> base * 2/3
```

拍子のリテラル:

```ebnf
meter_lit = int_lit "/" int_lit ;
```

target type `Meter` でのみ meter と解釈する。

同じ token sequence が `BeatDuration` / `Meter` / division expression の複数候補になる場合は **expected target type** で解決する。
expected type が無く複数解釈可能なら compile error。

## 62.5 音高のトークン

```ebnf
pitch =
    note_name [ pitch_accidental ] octave ;

note_name =
    "c" | "d" | "e" | "f" | "g" | "a" | "b"
  | "C" | "D" | "E" | "F" | "G" | "A" | "B" ;

pitch_accidental =
    "#" | "b" | "##" | "bb" ;

octave =
    ["-"] digit { digit } ;
```

正規の内部の値:

```text
C-1 = 0 semitones
C4  = 60
A4  = 69
```

enharmonic spelling は AST に保持するが pitch equality は sounding pitch で行う。

## 62.6 長さのトークン

```ebnf
duration =
    "@" duration_base [ duration_modifier ] ;

duration_base =
    int_lit
  | "bar" ;

duration_modifier =
    "d"
  | "t" ;
```

検査:

```text
numeric duration_base > 0
duration_modifier permitted only for numeric duration_base
```

`@N`:

```text
whole note / N
```

`d`:

```text
x 3/2
```

`t`:

```text
x 2/3
```

## 62.7 宣言 / 構造の文法

```ebnf
module =
    { import_decl
    | let_decl
    | type_decl
    | fn_decl
    | pattern_decl
    | macro_decl
    | project_decl
    } ;

import_decl =
      "import" string_lit
    | "import" "component" ident "from" string_lit
    | "import" "plugin" ident "from" string_lit ;

let_decl =
    "let" ident "=" expr ;

type_decl =
      struct_decl
    | enum_decl ;

struct_decl =
    "struct" ident "{"
        [ struct_field { [","] struct_field } [","] ]
    "}" ;

struct_field =
    ident ":" type_ref ;

enum_decl =
    "enum" ident "{"
        [ ident { [","] ident } [","] ]
    "}" ;

fn_decl =
    "fn" ident "(" [ param_list ] ")" "->" type_ref fn_block ;

pattern_decl =
    "pattern" ident "(" [ param_list ] ")"
    [ "->" type_ref ]
    block ;

macro_decl =
    "macro" ident "(" [ param_list ] ")" "->" type_ref macro_block ;

project_decl =
    "project" block ;

param_list =
    param { "," param } ;

param =
    ident ":" type_ref [ "=" expr ] ;

type_ref =
    type_atom [ "?" ] ;

type_atom =
      qualified_name [ generic_args ]
    | "(" type_ref "," type_ref { "," type_ref } ")" ;

generic_args =
    "<" type_ref { "," type_ref } ">" ;

qualified_name =
    ident { "." ident } ;
```

Function / Macroの値のブロック:

```ebnf
fn_block =
    "{"
        { let_stmt }
        [ "return" ] expr
    "}" ;

macro_block =
    "{"
        { let_stmt }
        "return" expr
    "}" ;

expr_block =
    "{"
        { let_stmt }
        expr
    "}" ;

let_stmt =
    "let" ident "=" expr ;
```

`fn` は final expression または final `return expression` を返す。
`macro` は final `return` 必須。
early return はない。

構造のブロック:

```ebnf
block =
    "{" { statement } "}" ;

statement =
      specialized_statement
    | fragment_statement
    | field_statement
    | assignment_statement
    | named_block_statement
    | routing_statement
    | pipeline_statement ;

fragment_statement =
    expr ;

specialized_statement =
      notes_statement
    | drums_statement
    | lyrics_statement
    | chords_statement
    | follow_statement
    | tempo_map_statement
    | meter_map_statement
    | key_map_statement
    | routing_block_statement
    | automation_statement ;

notes_statement =
    "notes" note_block ;

drums_statement =
    "drums" drum_block ;

lyrics_statement =
    "lyrics" [ qualified_name ] lyrics_block ;

chords_statement =
    "chords" [ qualified_name ] chord_timeline_block ;

follow_statement =
    "follow" qualified_name [ "(" named_args ")" ] note_block ;

tempo_map_statement =
    "tempo" tempo_map_block ;

meter_map_statement =
    "meter" meter_map_block ;

key_map_statement =
    "key" key_map_block ;

routing_block_statement =
    "routing" routing_block ;

automation_statement =
    "automation" ref_expr automation_block ;

field_statement =
    qualified_name ":" expr ;

assignment_statement =
    qualified_name "=" expr ;

named_block_statement =
    qualified_name [ block_label ] block ;

block_label =
      qualified_name
    | string_lit ;

routing_statement =
    ref_expr "->" ref_expr [ block ] ;

ref_expr =
    qualified_name ;

pipeline_statement =
    logical_or "|>" pipeline_target { "|>" pipeline_target } ;

timeline_locator =
      unit_lit
    | qualified_name ;

value_ramp_statement =
    expr "->" expr ;

tempo_map_block =
    "{"
        { tempo_map_entry }
    "}" ;

tempo_map_entry =
      timeline_locator ":" unit_lit
    | timeline_locator "->" timeline_locator tempo_ramp_block ;

tempo_ramp_block =
    "{"
        value_ramp_statement
        [ "curve" ":" ident ]
    "}" ;

meter_map_block =
    "{"
        { timeline_locator ":" meter_lit }
    "}" ;

key_map_block =
    "{"
        { timeline_locator ":" key_literal }
    "}" ;

routing_block =
    "{"
        { routing_statement }
    "}" ;

automation_block =
    "{"
        { automation_entry }
    "}" ;

automation_entry =
      timeline_locator ":" expr
    | qualified_name automation_section_block ;

automation_section_block =
    "{"
        value_ramp_statement
        [ "curve" ":" ident ]
    "}" ;
```

どの種類の文が有効かは、専用のブロックの意味が決める。

```text
project:
    project fields + structure/chords/track/shared instrument/bus/automation/modulation/
    routing/master/render/assets blocks

track:
    fields + performance/instrument/effects/section/notes/lyrics/pipeline/clip
    + compatible EventFragment<T> expansion
    + at most one `instrument -> Name` routing_statement (§34.4)

shared instrument (`instrument Name { ... }`, §34.4):
    one plugin block + gain/pan/same_key fields + stereo/effects blocks

bus/master:
    fields + effects/routing-compatible blocks

notes:
    §62.17 note-sequence grammar

chords:
    §62.18 chord grammar + duration/bar rules

routing:
    routing_statement only

automation:
    typed curve statements

modulation:
    modulation source statements

assets:
    assignment_statement

render:
    declared render fields
```

構文解析器の振り分けの規則:

```text
when the first identifier is:
    notes / drums / chords / follow / tempo / meter / key / routing / automation

the corresponding specialized_statement production is attempted before generic named_block_statement。
```

次のようなスカラーのフィールド:

```text
tempo: 120bpm
meter: 4/4
key: C.major
```

これらは通常の`field_statement`のままとする。

構文として正しくても、その意味の種類を許さないブロックにある文は、コンパイルエラーとする。

## 62.8 式 / パイプラインの文法

優先順位(高い順):

```text
postfix/member/call/index
immutable `with`
unary
* / %
+ -
range `..`
comparison
equality
&&
||
|>
```

二項演算子は左結合とする。ただし、範囲の演算子は結合しない。

```ebnf
expr =
    pipeline_expr ;

pipeline_expr =
    logical_or { "|>" pipeline_target } ;

logical_or =
    logical_and { "||" logical_and } ;

logical_and =
    equality { "&&" equality } ;

equality =
    comparison { ("==" | "!=") comparison } ;

comparison =
    range_expr { ("<" | "<=" | ">" | ">=") range_expr } ;

range_expr =
    additive [ ".." additive ] ;

additive =
    multiplicative { ("+" | "-") multiplicative } ;

multiplicative =
    unary { ("*" | "/" | "%") unary } ;

unary =
      ("!" | "+" | "-") unary
    | update_expr ;

update_expr =
    postfix { "with" update_block } ;

postfix =
    primary {
        "." ident
      | "(" [ argument_list ] ")"
      | "[" expr "]"
    } ;

primary =
      note_fragment_literal
    | drum_fragment_literal
    | object_expr
    | key_literal
    | int_lit
    | float_lit
    | string_lit
    | bool_lit
    | null_lit
    | percent_lit
    | pitch
    | duration
    | unit_lit
    | musical_fraction
    | ident
    | list_lit
    | record_lit
    | "(" expr ")"
    | if_expr
    | match_expr ;

argument_list =
    argument { "," argument } ;

argument =
      expr
    | ident ":" expr ;

list_lit =
    "[" [ expr { "," expr } [","] ] "]" ;

record_lit =
    "{"
        [ record_field { "," record_field } [","] ]
    "}" ;

record_field =
    ident ":" expr ;

note_fragment_literal =
    "notes" note_block ;

drum_fragment_literal =
    "drums" drum_block ;

object_expr =
    qualified_name object_block ;

object_block =
    "{"
        { field_statement }
    "}" ;

update_block =
    "{"
        [ update_field { [","] update_field } [","] ]
    "}" ;

update_field =
    ident ":" expr ;

if_expr =
    "if" expr expr_block
    [ "else" (expr_block | if_expr) ] ;

match_expr =
    "match" expr "{"
        match_arm { match_arm }
    "}" ;

match_arm =
    match_pattern [ "if" expr ] "=>" expr_or_block ;

match_pattern =
      "_"
    | literal_pattern
    | qualified_name [ ident ] ;

literal_pattern =
      int_lit
    | float_lit
    | string_lit
    | bool_lit
    | null_lit
    | pitch ;

expr_or_block =
      expr
    | expr_block ;
```

Streamのパイプラインの対象:

```ebnf
pipeline_target =
      stream_operator
    | postfix ;

stream_operator =
      "map" closure2
    | "filter" closure2
    | "flat_map" closure2
    | "enumerate"
    | "take" "(" expr ")"
    | "drop" "(" expr ")"
    | "merge" "(" expr ")"
    | "shift" "(" expr ")"
    | "window" "(" named_args ")"
    | "group_by_time" "(" ")"
    | "fold" "(" expr ")" closure3
    | "scan" "(" expr ")" closure3
    | "sort_within_time" closure1 ;

closure1 =
    "|" ident "|" expr_or_block ;

closure2 =
    "|" ident "," ident "|" expr_or_block ;

closure3 =
    "|" ident "," ident "," ident "|" expr_or_block ;

named_args =
    named_arg { "," named_arg } [","] ;

named_arg =
    ident ":" expr ;
```

Streamの演算子の型と意味は§19.3が定める。

範囲:

```text
a..b
```

使うAPIが両端を含むと明示しない限り、半開の`Range<T>` `[a,b)`とする。音高のボイシングの範囲のAPIは、両端を含むと明示している。

比較と等価には、互換性のある型の被演算子が必要である。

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

## 62.8.1 ソースの識別

Compiler internal `source-id` / source node identity は同一 source tree で implementation 間一致しなければならない。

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
        syntactic_kind,
        start_utf8_byte_offset,
        end_utf8_byte_offset
    ])

source_id =
    SHA-256(payload)[0..16]
```

offset は BOM除去後の UTF-8 source bytes に対する half-open byte range。

synthetic compiler node は親 source_id + deterministic child ordinal から同様に domain-separated SHA-256 で生成する。

### ExpansionPath

compile-time expansion の位置:

```text
ExpansionPath = List<UInt32>
```

各要素は外側から内側への 0-based expansion ordinal。

例:

```text
pattern repeat iteration
macro flat_map emission branch
nested generated section
```

### Macroの呼び出しID

```text
payload =
    Deterministic-CBOR([
        "soraoto-macro-invocation-v1",
        call_source_id_bytes,
        fully_qualified_macro_name,
        expansion_path
    ])

macro_invocation_id =
    SHA-256(payload)[0..16]
```

### Componentの呼び出しID

ソースに書かれたComponent:

```text
payload =
    Deterministic-CBOR([
        "soraoto-component-invocation-v1",
        call_source_id_bytes,
        fully_qualified_component_name,
        expansion_path
    ])

invocation_id =
    lowercase-hex(
        SHA-256(payload)[0..16]
    )
```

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

同一 parent invocation 内で nested component `local_id` は unique 必須。

## 62.9 Scope

scopeの入れ子:

```text
module
  project
    section/track/bus/etc.
      local block
        closure
```

同じscopeでのシンボルの重複:

```text
compile error
```

`let`は、soraotoDSLで唯一の、変更できない束縛の形である。

```text
let NAME = expr
```

モジュールのscopeと、コンパイル時の処理ができるブロックで有効である。

意味:

```text
immutable:
    rebinding/assignment to the same binding is forbidden

evaluation:
    compile-time

shadowing:
    inner local `let` may shadow an outer `let`

runtime mutation:
    not represented by `let`
```

Draft v0.5に、別の`const`キーワードはない。

`let`は次の場所で有効である。

```text
fn/macro expression blocks
notes blocks
drums blocks
```

`notes` / `drums`の中の`let`はコンパイル時だけのもので、次を束縛できる。

```text
scalar/value
Pitch/PitchClass
EventFragment<T>
Pattern invocation result
```

有効な期間は、それを囲む音楽のブロックの終わりまでである。

以下は shadow 禁止:

```text
imported component
imported plugin
track
bus
harmony/chords
project/module binding
type
```

Qualified reference は lexical scope より優先。

## 62.10 Namespace

型と値の名前空間を分ける。

```text
Type namespace:
    struct
    enum
    built-in type

Value namespace:
    let
    fn
    pattern
    macro
    track
    instrument
    bus
    chords
    component symbol
    plugin symbol
```

same namespace 同一 scope の duplicate は error。

## 62.11 名前解決の順序

修飾のない値:

```text
1. innermost local
2. enclosing block local
3. project declaration
4. module declaration
5. explicit import
6. standard prelude
```

ambiguous import は error。

wildcard import はない。

`()`を付けずに参照した`pattern`のシンボルは、コンパイル時の`PatternFn`の値へ解決する。`()`を付けると呼び出す。

```text
let P = Beat   // alias
P()              // invocation
```

## 62.11.1 断片の式の型付け

コンパイル時の断片の型:

```text
EventFragment<T>
NotesFragment
DrumFragment
PerformanceFragment<T>
```

演算子:

```text
EventFragment<T> * Int
    -> EventFragment<T>

pattern symbol:
    PatternFn<Args, EventFragment<T>>

let/let alias of pattern symbol:
    same PatternFn type/signature
```

繰り返しには、コンパイル時の`Int >= 0`が必要である。

Track、Section、Patternの構造の水準では、裸の`EventFragment<T>`の式は、現在の出力先の時間軸のカーソルへの差し込みと展開を意味する。

`notes {}` / `drums {}`の中では、次の明示のキーワードが必要である。

```text
use <fragment-expression> [* N]
```

これにより、通常のPitchや値の式との曖昧さを避ける。

裸の通常のスカラーの式は、有効な`fragment_statement`では**ない**。したがって:

```text
track X {
    123
}
```

これは、何もしない文ではなく、型エラーとする。

`notes`の中のPitch変数は、音符イベントの期待する型付けで別に扱う。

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
```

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

## 62.17 音符列の文法

`notes { ... }` 内は expression grammar ではなく musical-event grammar。

```ebnf
note_body =
    { note_item } ;

note_item =
      note_let
    | duration_default
    | velocity_default
    | fragment_expand
    | grouped_note_repeat
    | note_event
    | chord_event
    | retrigger
    | rest
    | sustain
    | performance_control
    | bar_commit
    | voice_block
    | tuplet_block
    | articulation_block
    | section_block ;

note_let =
    "let" ident "=" expr ;

fragment_expand =
    "use" postfix [ "*" int_lit ] ;

grouped_note_repeat =
    "(" note_body ")" "*" int_lit ;

performance_control =
    "control" qualified_name ":" expr ;

duration_default =
    duration ":" ;

velocity_default =
    "!" number ":" ;

event_prefix =
    [duration] ["!" number] ;

note_event =
    event_prefix pitch_or_relative [attribute_block] ;

pitch_or_relative =
      relative_pitch
    | postfix ;

relative_pitch =
      "+" [ int_lit ]
    | "-" [ int_lit ] ;

chord_event =
    event_prefix "[" pitch { relative_pitch } "]" [attribute_block] ;

retrigger =
    event_prefix "." ;

rest =
    event_prefix "_" ;

sustain =
    event_prefix "~" ;

bar_commit =
    "," ;

voice_block =
    "voice" ident note_block ;

tuplet_block =
    "tuplet" int_lit ":" int_lit note_block ;

articulation_block =
    "articulation" ident note_block ;

section_block =
    qualified_name note_block ;

note_block =
    "{" note_body "}" ;

attribute_block =
    "{"
        { field_statement }
    "}" ;
```

音符の音高の式として使う`postfix`は、`Pitch`か`PitchClass`として型検査を通らなければならない。`PitchClass`の持ち上げの規則は§14が定める。

### 62.17.1 ドラムパターンの文法

```ebnf
drum_block =
    "{"
        { drum_item }
    "}" ;

drum_item =
      drum_let
    | duration_default
    | drum_lane
    | drum_fragment_expand
    | drum_section
    | drum_humanize ;

drum_let =
    "let" ident "=" expr ;

drum_lane =
    ident drum_lane_source [ "*" int_lit ] ;

drum_lane_source =
      string_lit
    | ident ;

drum_fragment_expand =
    "use" postfix [ "*" int_lit ] ;

drum_section =
    qualified_name drum_block ;

drum_humanize =
    "humanize" object_block ;
```

`drum_lane_source`の識別子は、コンパイル時の`String`として型検査を通らなければならない。

`drum_fragment_expand`は、`DrumFragment`として型検査を通らなければならない。`String`の式はDrumFragmentではなく、レーンの識別子の後でだけ有効である。

ドラムの文字列と繰り返しの意味は§40とする。

### 62.17.2 歌詞の文法

```ebnf
lyrics_block =
    "{"
        { lyrics_item }
    "}" ;

lyrics_item =
      lyrics_field
    | lyrics_line
    | lyrics_section ;

lyrics_field =
      "language" ":" string_lit
    | "voice" ":" (ident | string_lit)
    | "alignment" ":" ("exact" | "prefix")
    | "phoneme_alphabet" ":" string_lit ;

lyrics_line =
    string_lit ;

lyrics_section =
    qualified_name lyrics_block ;
```

`lyrics`の文字列の内容は、通常のStringのエスケープを復号した後、§39.8が定める小さな言語で解析する。

相対音高:

```text
+N  +N semitone
-N  -N semitone
+   +1 semitone
-   -1 semitone
```

長さとベロシティの前置の、正規の順序:

```text
@duration !velocity event
```

Parser は互換入力として逆順を受理してはならない。

`pickup {}` は `notes` container を包む timeline construct で、note event tokenではない。

## 62.18 Chord / Keyの文法

コードの時間軸の構文解析:

```ebnf
chord_timeline_block =
    "{"
        { chord_timeline_item }
    "}" ;

chord_timeline_item =
      duration_default
    | chord_timeline_event
    | bar_commit
    | chord_section ;

chord_timeline_event =
    [ duration ] chord_symbol ;

chord_section =
    qualified_name chord_timeline_block ;
```

Chord / Keyのトークン:

```ebnf
chord_symbol =
    chord_root [ chord_body ] [ slash_bass ] ;

chord_root =
    note_letter [ chord_accidental ] ;

note_letter =
    "A" | "B" | "C" | "D" | "E" | "F" | "G" ;

chord_accidental =
    "#" | "b" ;

slash_bass =
    "/" chord_root ;

chord_body =
    [ quality ] [ extension ] { chord_modifier } ;

quality =
    "m"
  | "min"
  | "maj"
  | "dim"
  | "aug"
  | "sus2"
  | "sus4" ;

extension =
    "6"
  | "7"
  | "9"
  | "11"
  | "13"
  | "maj7"
  | "maj9"
  | "maj11"
  | "maj13" ;

chord_modifier =
    "add" ("2"|"4"|"6"|"9"|"11"|"13")
  | ("b"|"#") ("5"|"9"|"11"|"13") ;
```

特別な正規の別名:

```text
m7b5
```

は:

```text
minor + 7 + b5
```

`Cmaj7` は quality `maj` + extension `7` ではなく longest-token rule により extension `maj7` と parse。

ローマ数字:

```ebnf
roman =
    [ chord_accidental ]
    roman_degree
    [ chord_body ]
    [ "/" roman_target ] ;

roman_degree =
      "I" | "II" | "III" | "IV" | "V" | "VI" | "VII"
    | "i" | "ii" | "iii" | "iv" | "v" | "vi" | "vii" ;

roman_target =
    [ chord_accidental ] roman_degree ;
```

ナッシュビル:

```ebnf
nashville =
    [ chord_accidental ] ("1"|"2"|"3"|"4"|"5"|"6"|"7") [ chord_body ] ;

key_literal =
    note_letter [ chord_accidental ] "." scale_name ;

scale_name =
      "major"
    | "minor"
    | "natural_minor"
    | "harmonic_minor"
    | "melodic_minor"
    | "dorian"
    | "phrygian"
    | "lydian"
    | "mixolydian"
    | "locrian"
    | "major_pentatonic"
    | "minor_pentatonic"
    | "chromatic" ;
```

Roman/Nashville は active Key Context が必須。
Key 未定義では compile error。

## 62.19 入口のモジュール

入口のモジュール:

```text
exactly one project declaration
```

importした`.soraoto`モジュール:

```text
project declaration prohibited
```

モジュールの循環import:

```text
compile error
```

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

custom curve は `fn(Norm)->Norm` で、pure / deterministic / finite でなければならない。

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
