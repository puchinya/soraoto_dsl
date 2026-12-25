# 楽器の演奏 / 歌詞

**soraotoDSL:** Draft v0.5  
**状態:** 規範  
**最上位:** `../soraotoDSL.md`

章番号は全仕様で共有し、`§N.M`参照はファイル境界を越えて有効。

---

# 35. 楽器の演奏の層

Performance IRはPluginに依存しない。正規のschemaは§63とする。

ソース言語は、楽器ごとに別の構文解析の文法を**定義しない**。音高のある楽器は、すべてCore Noteの構文を共有し、次を使う。

```text
performance <family> {
    ... family configuration ...
}

notes {
    pitch {
        ... common/family attributes ...
    }

    control <semantic.path>: value
}
```

`performance <family> {}`は、Trackのscopeでの、専用の`named_block_statement`である。

対応する標準の系統:

```text
note
guitar
bass
bowed_string
harp
accordion
organ
pedal_steel
wind
piano
vocal
```

系統を宣言しないときは、`note`を既定とする。

Trackの元のStreamごとに、有効な標準のPerformanceの系統はちょうど1つとする。その系統の下で、Trackは、独立した複数の`voice`ブロックを持ってよい。

## 35.1 系統の設定

```text
PerformanceConfigV1 {
    family: String
    options: Value.Record
}
```

`options`は、選んだ系統のschemaで型を検査する。未知の選択肢はコンパイルエラーとする。

版を持つ外部のInstrument Performance Compilerは、独自の系統を加えてよい。

```text
vendor:<reverse-dns-id>:<name>
```

ただし、コンパイルの前に、型付きのソースの選択肢と属性のschemaを公開しなければならない。型のない任意のデータの素通しは許さない。

## 35.2 音符の変換

鳴るCoreの音符ごとに次を行う。

```text
1. resolve authored Pitch
2. resolve common attributes (§11)
3. resolve active family attributes
4. apply current family control state
5. validate physical constraints
6. emit exactly one or more canonical §63 Performance events
7. preserve provenance
```

系統のCompilerが、書かれた1つのイベントを複数の物理的なイベントへ展開してよいのは、系統の約束がその展開を明示的に定義しているときだけである。

出力する各イベントのEventIdには、安定した出力の番号を使う、§19の決定的な導出を使う。

## 35.3 時間軸の`control`

構文:

```text
control piano.sustain: 1.0
control organ.expression: 0.75
control accordion.bellows_pressure: 0.6
```

`control`は現在の音符のカーソルの位置で起こり、**時間を進めない**。

§63の`ControlPerformance`を出し、同じ`voice`/performanceのscopeの後の音符のために、決定的な現在の制御の状態を更新する。

scopeと状態の規則:

```text
each voice:
    independent control cursor/state by default

track-level control outside voice:
    applies to all voices from that timeline position

same-time controls:
    source order
```

系統の約束は、制御が次のどれかを示す。

```text
voice-local
track-global
```

別々の声部が、同じ時刻に、1つのトラック全体の制御へ矛盾する値を代入することは、コンパイルエラーとする。

## 35.4 `control`の文法

`note_body`の中では:

```ebnf
performance_control =
    "control" qualified_name ":" expr ;
```

これは音符の項目であり、長さを消費しない。

## 35.5 制御と値の共通の規則

制御の対象は、PluginのパラメータIDではなく、意味による安定したパスである。

標準のパスは、次を使う。

```text
<family>.<name>
```

ベンダー独自のパス:

```text
vendor.<reverse-dns-id>.<name>
```

制御の値は有限で、系統が宣言した型と一致しなければならない。

## 35.6 既定のNoteの系統

`performance note {}`、またはPerformanceの系統を省いたときは、Coreの音符を§63の`NotePerformance`へ変換する。

共通の対応:

```text
pitch       -> NotePerformance.pitch
pressure    -> pressure
timbre      -> timbre
pan         -> pan
pitch_curve -> pitch_curve
```

ヘッダーの値は、Coreの音符の時刻、声部、アーティキュレーション、ベロシティ、表情、出所から取る。

---

# 36. ギター

設定:

```text
performance guitar {
    tuning: [e4, b3, g3, d3, a2, e2]
    frets: 24
}
```

Schema:

```text
GuitarPerformanceConfigV1 {
    tuning: List<Pitch> =
        [e4, b3, g3, d3, a2, e2]

    frets: UInt16 = 24
}
```

弦の番号:

```text
1 = highest-pitched string
N = lowest-pitched string
```

したがって、上の標準の6弦の調弦は、次に対応する。

```text
string 1 -> e4
string 2 -> b3
string 3 -> g3
string 4 -> d3
string 5 -> a2
string 6 -> e2
```

`frets >= 1`。
`tuning`は空でなく、上の対応の後、弦の番号の順に厳密に下がらなければならない。

物理的に明示した音符:

```text
e4 {
    string: 1
    fret: 0
    technique: normal
}
```

系統の属性:

```text
string: UInt8?
fret: UInt16?

technique:
    normal
    hammer
    pull
    slide
    bend
    vibrato
    mute
    palm_mute
    harmonic
    dead_note

bend_curve: NoteCurve<Semitone>?
```

弦とフレットの両方を明示したときの、物理的な整合:

```text
expected_pitch =
    tuning[string] + fret

abs(expected_pitch - authored_pitch) <= 0.01 semitone
```

満たさなければコンパイルエラーとする。

弦とフレットを省いたとき、Compilerは可能な`(string,fret)`の組を選ぶ。

選択の費用(優先する順):

```text
1. minimum absolute fret movement from previous note in same voice
2. minimum fret number
3. lowest string number
```

和音または同時に始まるグループでは、弦が重複しない可能な割り当てをすべて評価し、次の辞書式の順序で選ぶ。

```text
1. minimum fret-span (max fret - min fret)
2. minimum sum absolute movement from previous assignment
3. minimum sum fret
4. lexicographic string-number vector
5. lexicographic fret vector
```

可能な運指がなければ、コンパイルエラーとする。

### ギターの和声のmacro

```text
Harmony
|> GuitarVoicing(...)
|> GuitarStrum(...)
```

規範の標準Macroの約束は§19.8とする。

---

# 37. ベースギター

```text
performance bass {
    tuning: [g2, d2, a1, e1]
    frets: 24
}
```

Schema:

```text
BassPerformanceConfigV1 {
    tuning: List<Pitch> =
        [g2, d2, a1, e1]

    frets: UInt16 = 24

    default_technique:
        finger
        pick
        slap
        pop
        = finger
}
```

弦の番号と、物理的な音高の整合は、ギターと同じとする。

系統の属性:

```text
string: UInt8?
fret: UInt16?

technique:
    finger
    pick
    slap
    pop
    mute
    harmonic
    slide

pitch_curve: NoteCurve<Semitone>?
```

弦とフレットがないときは、ギターと同じ、決定的な単音の選択の規則を使う。

標準の和声によるベースのmacroは§19.8とする。

---

# 38. 擦弦楽器

```text
performance bowed_string {
    tuning: [e5, a4, d4, g3]
}
```

Schema:

```text
BowedStringPerformanceConfigV1 {
    tuning: List<Pitch>
    max_position: UInt8 = 12
}
```

弦の番号:

```text
1 = highest string
```

系統の属性:

```text
string: UInt8?
position: UInt8?
finger: UInt8?

bow_direction:
    up
    down
    none

bow_pressure: Norm?
bow_speed: Norm?
vibrato: Norm?

pitch_curve: NoteCurve<Semitone>?
```

fingerがあるとき:

```text
0..4
```

ポジション:

```text
1..max_position
```

明示した`string/position/finger`が、選んだ楽器のモデルで、書かれた音高を出せないとき:

```text
compile error
```

物理的な運指を省いたときの、決定的な選択の優先順位:

```text
1. preserve previous string when feasible
2. minimum position movement
3. minimum position
4. lowest string number
5. lowest finger
```

弓の向き`none`は、向きを明示していないことを意味する。AdapterまたはPluginは、既定の奏法の動作を選んでよい。

制御:

```text
control bowed_string.bow_pressure: Norm
control bowed_string.bow_speed: Norm
control bowed_string.vibrato: Norm
```

これらは声部に限り、音符の属性で上書きしない限り、後の音符の既定値になる。

---

# 39. ハープ / アコーディオン / オルガン / ペダルスティール / 管楽器 / ピアノ / 歌

## 39.1 ハープ

```text
performance harp {
    range: c1..g7
}
```

系統の属性:

```text
string_index: UInt16?

pedals: List<HarpPedalStateV1>

technique:
    normal
    harmonic
    pres_de_la_table
    etouffe
    gliss
```

トラック全体の制御:

```text
control harp.pedal.C: flat | natural | sharp
...
control harp.pedal.B: flat | natural | sharp
```

現在の明示したペダルの状態では弾けない音符は、音符が一時的なペダルの一覧を明示しない限り、コンパイルエラーとする。

## 39.2 アコーディオン

系統の属性:

```text
manual:
    right
    left_bass
    left_chord

bellows_direction:
    push
    pull
    unspecified

bellows_pressure: Norm?
```

トラック全体の制御:

```text
control accordion.bellows_direction: push|pull|unspecified
control accordion.bellows_pressure: Norm
```

## 39.3 オルガン

系統の属性:

```text
manual: String
stops: List<String>
```

トラック全体の制御:

```text
control organ.expression: Norm
control organ.stop.<semantic-stop-id>: Bool
control organ.manual: String
```

有効なストップは、UTF-8のバイト順による正規の並びで、後の`OrganPerformance.stops`へ写し取る。

## 39.4 ペダルスティール

設定が公開するもの:

```text
tuning
named pedals
named knee levers
```

系統の属性:

```text
string: UInt8
fret: UInt16

active_pedals: List<String>
active_knee_levers: List<String>

pitch_curve: NoteCurve<Semitone>?
```

制御:

```text
control pedal_steel.pedal.<id>: Bool
control pedal_steel.knee.<id>: Bool
```

これらはトラック全体の制御とする。

未知のペダルまたはレバーのIDは、コンパイルエラーとする。

## 39.5 木管 / 金管

系統の属性:

```text
breath: Norm?

tonguing:
    none
    soft
    normal
    hard
    double
    triple

growl: Norm?
flutter: Norm?

pitch_curve: NoteCurve<Semitone>?
```

声部に限る制御:

```text
control wind.breath: Norm
control wind.growl: Norm
control wind.flutter: Norm
```

## 39.6 ピアノ

系統の属性:

```text
finger: UInt8?          // 1..5

sustain: Norm?
sostenuto: Norm?
una_corda: Norm?
half_pedal: Norm?
```

トラック全体の制御:

```text
control piano.sustain: Norm
control piano.sostenuto: Norm
control piano.una_corda: Norm
control piano.half_pedal: Norm
```

後の各`PianoPerformance`は、現在のペダルの値を写し取り、Performance IRがそれだけで完結するようにする。連続するペダルのイベントに対応する実行時の対象のために、`ControlPerformance`イベントも残して変換する。

## 39.7 歌

設定:

```text
performance vocal {
    language: "ja-JP"
    phoneme_alphabet: "ipa"
}
```

```text
VocalPerformanceConfigV1 {
    language: String = "und"
    phoneme_alphabet: String? = null

    phoneme_generation:
        none
        text
        reading
        = none
}
```

規則:

```text
language:
    canonical BCP 47 tag or "und"

phoneme_alphabet:
    null or "ipa" or vendor:<reverse-dns-id>:<alphabet>

phoneme_generation=text:
    target/compiler may generate phonemes from display lyric text

phoneme_generation=reading:
    target/compiler may generate phonemes from resolved reading

phoneme_generation=none:
    no automatic phoneme derivation
```

音素の生成は、コンパイラまたは対象が宣言する能力であり、同じ入力と同じコンパイラの版に対して決定的でなければならない。生成した音素は、保存や描画の再現性の検査の前に、§63.13の正規の明示した音素のデータにする。

音符ごとの低水準の形も使える。

```text
c4 {
    lyric: "Hello"
    reading: "hello"

    phonemes: [
        ...
    ]

    breath: 0.2
    vibrato: 0.35
}
```

系統の属性:

```text
lyric: String?
reading: String?

phonemes: List<VocalPhonemeV1>
phoneme_alphabet: String?

pitch_curve: NoteCurve<Semitone>?

breath: Norm?
vibrato: Norm?
```

`lyric`は、この歌詞の単位の表示用の文字列である。`reading`は発音の文字列で、表示の綴りと等しい必要はない。

`reading`がないとき:

```text
pronunciation source =
    lyric
```

`phonemes`が空でなければ、それが発音の明示した上書きとなり、`reading`はメタデータと表示の手掛かりとする。

音素の検査は§63.13とする。

制御:

```text
control vocal.breath: Norm
control vocal.vibrato: Norm
```

これらは声部に限る既定値とする。

対象に固有の音素の体系は、Performance Compilerの設定で選んでよい。選ばないときは、IPAのUnicodeを、明示した音素の正規の既定とする。

## 39.8 歌詞のDSL

歌の記述では、通常、歌詞を音符の記譜から分けるべきである。

例:

```text
track Vocal {
    performance vocal {}

    notes {
        @8:
        c4 d4 e4 g4 a4 g4,
        g4 e4 d4 c4,
    }

    lyrics {
        language: "ja-JP"

        "き み の こ え が | き こ え る"
    }
}
```

英語:

```text
lyrics {
    language: "en-US"

    "Hel lo / world _ | sing ing / now"
}
```

歌詞のブロックは、コンパイル時に、歌詞のトークンをTrackの歌の音符の枠へ合わせる。

### 39.8.1 歌詞の枠

**歌詞の枠**は、Vocalのソースの記譜の、鳴る元のイベントが作る。

1つの枠を使うもの:

```text
note_event
retrigger
chord_event
```

新しい枠を作らないもの:

```text
rest
sustain
performance control
duration/velocity default
bar commit
```

歌の和音のイベントは、**1つ**の歌詞の枠を作る。その元の和音から生成した、同時のVocalPerformanceの音符は、すべて同じ歌詞の割り当てを共有する。

各`voice {}`は、独立した歌詞の枠の列を持つ。

枠の順序:

```text
1. source timeline position
2. source order
3. source EventId
```

### 39.8.2 対象の声部

```text
lyrics {
    voice: Lead
    ...
}
```

または:

```text
lyrics {
    voice: "Lead"
    ...
}
```

対象のTrackの歌の声部がちょうど1つのとき:

```text
voice may be omitted
```

歌の声部が複数あるとき:

```text
voice is required
```

ただし、歌詞のブロックが、曖昧さのない区間や声部に固有の構文の中にあるときを除く。

未知の声部はコンパイルエラーとする。

### 39.8.3 区間に限った歌詞

```text
lyrics Chorus.A {
    language: "ja-JP"
    "き み が | す き"
}
```

次の中の歌詞の枠だけに合わせる。

```text
[Chorus.A.start, Chorus.A.end)
```

同等の入れ子の形:

```text
lyrics {
    language: "ja-JP"

    Chorus.A {
        "き み が | す き"
    }
}
```

入れ子の区間は、次を引き継ぐ。

```text
language
voice
alignment
phoneme_alphabet
```

これらは上書きしてよい。

### 39.8.4 歌詞の文字列の小さな言語

先に、通常のStringのエスケープの処理(§62.4)を行う。得られたUnicode文字列を、歌詞の小さな言語でトークンに分ける。

ASCIIの空白はトークンの区切りであり、それ自体は表示の文字列では**ない**。

単独で使う特別なトークン:

```text
_   melisma continuation
.   consume one lyric slot with no lyric
/   word boundary
|   phrase boundary
```

通常の歌詞のトークン:

```text
surface
surface{reading}
{reading}
```

例:

```text
"君{き} {み} の / 声{こえ}"
"Hel lo / world"
```

`{reading}`は、表示の`surface`が空で、表示の1語が複数の歌の単位にまたがるときに役立つ。

surface/readingの中の波括弧は、2つ重ねて書く。

```text
{{  -> literal {
}}  -> literal }
```

対応のない1つの波括弧は、コンパイルエラーとする。

予約した単独のトークンの文字を歌ったり表示したりするには、別の文字と一緒に通常のトークンの中に入れるか、解析の結果が予約した単独の形と正確には一致しないトークンの中で、Unicodeのエスケープを使う。

### 39.8.5 表示の語の復元

歌詞のソースの空白は、トークンの区切りだけを意味する。

表示の文字列は、次のように復元する。

```text
normal adjacent lyric units:
    concatenate with no inserted character

/:
    insert one U+0020 SPACE word boundary

|:
    end current phrase
    inserts no display character by itself
```

したがって、日本語では、音符に合わせるために空白を使いながら、表示を詰めたままにできる。

```text
"き み の こ え"
    -> display "きみのこえ"
```

英語の単語の区切り:

```text
"Hel lo / world"
    -> display "Hello world"
```

句読点は、surfaceのトークンに含める。

```text
"Hel lo, / world!"
```

### 39.8.6 読み

`surface{reading}`:

```text
surface:
    display lyric fragment

reading:
    pronunciation source
```

`{reading}`:

```text
surface = ""
reading = reading
```

`{reading}`がないとき:

```text
reading = surface
```

surface/readingの文字列は、すべてUTF-8 NFCとする。

歌詞のDSLは、辞書に依存する単語の分割や、漢字の読みの生成を黙って**行わない**。発音が表示の綴りと異なるときは、作者、Component、AIのツールが、`{reading}`か、音符の水準の明示した音素を与える。

これにより、コンパイルが決定的で、言語に依存しないものになる。

### 39.8.7 言語

```text
language: "ja-JP"
language: "en-US"
```

これは、有効なBCP 47 / RFC 5646の言語タグとする。

正規化:

```text
language subtags use BCP 47 canonical case conventions
semantic comparison is ASCII case-insensitive
```

`language`のない歌詞のブロックは、`VocalPerformanceConfigV1.language`を引き継ぐ。言語を解決できないとき:

```text
language = "und"
```

(`und` = 未確定)。

### 39.8.8 単語の境界 `/`

`/`は、音符の枠を使わない。

次を示す。

```text
previous lyric unit:
    word_boundary_after = true
```

規則:

```text
/ before any lyric unit:
    compile error

two consecutive /:
    compile error

/ immediately before |:
    allowed
```

### 39.8.9 フレーズの境界 `|`

`|`は、音符の枠を使わない。

次を示す。

```text
previous lyric unit:
    phrase_end = true

next non-melisma lyric unit:
    phrase_start = true
```

先頭と末尾の`|`は許し、選んだ範囲の端の、明示したフレーズの境界を表す。

連続する`|`は、正規のIRでは1つの境界にまとめる。

### 39.8.10 メリスマ `_`

`_`は、歌詞の枠をちょうど1つ使い、前の歌詞の単位を続ける。

例:

```text
notes:
    c4 d4 e4

lyrics:
    "love _ _"
```

意味:

```text
c4 -> lyric unit "love", melisma_index 0
d4 -> same lyric unit, melisma_index 1
e4 -> same lyric unit, melisma_index 2
```

規則:

```text
_ requires a previous lyric unit
_ cannot follow .
_ does not create display text
_ does not create a new reading
```

メリスマの音符は、すべて1つの安定した`lyric_unit_id`を共有する。

### 39.8.11 飛ばす `.`

`.`は、歌詞の枠をちょうど1つ使うが、歌詞を割り当てない。

使う場面:

```text
instrumental vocalise
pickup/noise note
explicit breath-like pitched event
untexted backing note
```

得られるVocalPerformanceは、次を持つ。

```text
lyric = null
```

ただし、音符の水準の歌詞の上書きがあるときを除く。

### 39.8.12 合わせ方のモード

既定値:

```text
alignment: exact
```

モード:

```text
exact:
    lyric slot count consumed by normal token / _ / .
    must equal available lyric-slot count in target range

prefix:
    consumed count may be <= available slots
    remaining slots receive no lyric
```

使う枠が多すぎるときは、常にコンパイルエラーとする。

`exact`を既定とするのは、歌詞と音符の意図しないずれを見つけるためである。

### 39.8.13 音符の水準の上書き

音符が次を持ち、

```text
lyric:
reading:
phonemes:
```

同じ枠を歌詞のブロックも対象とするとき:

```text
explicit note-level field wins for that field
```

歌詞のほかのメタデータは残る。

例:

```text
lyrics:
    surface/reading from block

note:
    explicit phonemes only

result:
    block surface/reading
    note phonemes
```

2つの歌詞のブロックが、同じ枠の同じフィールドへ代入することは、一方が、入れ子の区間によるより限定された上書きでない限り、コンパイルエラーとする。

### 39.8.14 音素の生成

歌詞を正規の形で合わせるために、音素の生成は必要ない。

歌詞を合わせた後:

```text
explicit phonemes present:
    use them

else:
    VocalPerformance.phonemes = []
    preserve lyric + reading + language
```

対象のVocal Performance CompilerまたはAdapterは、次を宣言してよい。

```text
phoneme_generation:
    none
    text
    reading
```

対象が明示した音素を必要とし、次のとき:

```text
phonemes empty
and
no compatible phoneme generator exists
```

結び付けはコンパイルエラーとする。

実装に依存するG2Pを、正規のProject/Performance IRへ黙って入れることはない。

### 39.8.15 音素の体系

```text
phoneme_alphabet: "ipa"
```

または、対象に固有の安定した識別子:

```text
vendor:<reverse-dns-id>:<alphabet>
```

明示した`phonemes`があり、体系を示していないとき:

```text
alphabet = "ipa"
```

文字列と読みだけの歌詞に、音素の体系は必要ない。

### 39.8.16 歌詞の正規の割り当て

合わせた後、歌う各枠は次を受け取る。

```text
VocalLyricV1
```

これは§63.13が定める。

メリスマでは、加わる各VocalPerformanceが、同じ`lyric_unit_id`と、それぞれの`melisma_index/melisma_count`を受け取る。

これにより、次を

```text
subtitle rendering
karaoke highlighting
MIDI lyric export
vocal synthesis
editor lyric-follow
```

同じ正規の割り当てから導ける。

## 39.9 文脈による列挙値

期待する型が閉じた列挙値である系統のフィールドでは:

```text
technique: palm_mute
manual: right
bow_direction: down
```

裸の識別子は、文脈による列挙値のリテラルであり、`let`の束縛を必要としない。

列挙値を期待する文脈の外では、束縛のない識別子は、引き続き名前解決のエラーとする。

---

# 40. ドラムのDSL

基本:

```text
drums {
    @16:

    Kick  "x...x...x...x..."
    Snare "....X.......X..."
    Hat   "x.x.x.x.x.x.x.x."
}
```

構文解析の文法は§62.17.1とする。

## 40.1 セルの格子

ドラムのscopeの`@N:`は、パターンの1文字の長さを定める。

```text
@16:
    one cell = 1/16 note = 1/4 quarter-note beat
```

既定は次とする。

```text
@16:
```

ただし、囲んでいるドラムのscopeが、すでに長さを与えているときを除く。

`@bar`は、ドラムのセルの長さには使えない。

各レーンの文字列は、同じ局所のscopeの原点から始まる。レーンは重なり、互いに時間を進めない。

レーンの長さ:

```text
number_of_cells * cell_duration
```

ドラムのブロックの長さ:

```text
max duration of all direct lanes / nested section span
```

短いレーンの残りは、暗黙の休符とする。

## 40.2 パターンの文字列

UTF-8を復号した後、意味を持つパターンの文字は次だけとする。

```text
. x X g o c r f
```

整形用の文字:

```text
ASCII space
ASCII tab
|
```

空白とタブは無視する。

`|`は、見た目の小節の区切りで、時間を使わない。有効なMeter Mapの、正確な小節の境界でだけ有効である。位置の違う`|`は、コンパイルエラーとする。

その他の文字は、コンパイルエラーとする。

## 40.2.1 レーンの繰り返し

```text
Kick "x...x...x...x..." * 4
```

繰り返しの回数:

```text
compile-time Int
>= 0
```

復号した意味のセルの列は、打点の展開と揺らぎの**前**に、`N`回連結する。

`N=0`は、空のレーンになる。

コンパイル時のString変数を使ってよい。

```text
let Kick4 = "x...x...x...x..."

drums {
    @16:
    Kick Kick4 * 8
}
```

Stringの値は、`drum_lane_source`として使うとき、ドラムのパターンとして検査する。

## 40.2.2 パターン全体の繰り返し

複数のレーンの繰り返しには、`DrumFragment`を使う。

```text
pattern BasicBeat() {
    drums {
        @16:
        Kick  "x...x...x...x..."
        Snare "....X.......X..."
        Hat   "x.x.x.x.x.x.x.x."
    }
}

track Drums {
    BasicBeat() * 8
}
```

1つのDrumFragmentの中では、すべてのレーンが、断片の同じ局所の原点で重なったままとする。断片の繰り返しは、複数のレーンを持つ断片全体を順に並べる(§17)。

断片は保存できる。

```text
let VerseBeat = BasicBeat() * 4
```

後で展開できる。

```text
track Drums {
    VerseBeat
    Fill()
    VerseBeat
}
```

## 40.2.3 DrumFragmentの局所の長さ

1つの`drums {}`の断片について:

```text
duration =
    max(
        every lane decoded duration,
        every explicitly expanded nested DrumFragment end
    )
```

レーンの直接の定義は、明示した順次の入れ子の断片の展開の中にない限り、断片の局所の時刻`0`から始まる。

短い直接のレーンの、断片の終わりまでの残りは休符とする。

ドラムの項目として使う、入れ子のDrumFragmentの展開は、順次とする。

```text
first nested fragment starts at local cursor 0
next nested fragment starts at previous nested fragment end
```

直接のレーンと、入れ子の断片の列は、意図する重なりが曖昧でないときだけ、一緒に使ってよい。

```text
direct lanes:
    anchored at time 0

nested fragment sequence:
    anchored at time 0 and advances its own sequence cursor

overall duration:
    max(direct-lane duration, nested-sequence duration)
```

これにより、固定のオスティナートのレーンを、フィルの列へ決定的に重ねられる。

## 40.3 打点の意味

生成する正規の型は、§63の`DrumPerformance`とする。

基本の記号:

```text
.   rest

x   normal hit
    velocity = 0.80

X   accent
    velocity = 1.00

g   ghost note
    velocity = 0.35

o   open articulation
    velocity = 0.80

c   closed articulation
    velocity = 0.80

r   two-hit roll inside one cell
    emit two DrumPerformance events
    hit = normal
    hit 1 at cell start
    hit 2 at cell start + cell_duration/2
    velocity = 0.75 each

f   flam
    emit two DrumPerformance events
    hit = normal
    main hit at cell start
    grace hit before main by:
        min(20ms, cell_duration/4)
    main velocity = 0.80
    grace velocity = 0.50
```

scopeの先頭のフラムでは、前打音の時刻をscopeの先頭に収める。量子化の後、前打音と主な打点が同じサンプルになるときは、主な打点だけを出す。

`o` / `c`は、次を設定する。

```text
articulation = "open" / "closed"
```

レーン`Hat`では:

```text
x / X / g default articulation = "closed"
```

ほかのレーンも、受け取るドラムの楽器が対応すれば、open/closedを使ってよい。

## 40.4 ドラムの音の識別

レーンの識別子が、意味による音の正規の名前になる。

標準の名前:

```text
Kick
Snare
Hat
Crash
Ride
LowTom
MidTom
HighTom
Rim
Clap
Cowbell
Tambourine
Shaker
```

未知の識別子は、意味による独自の音として許し、UTF-8 NFCの文字列として保つ。

音の比較は、NFCの正規化の後、大文字と小文字を区別して行う。

## 40.5 scopeと区間への配置

最上位のドラムの内容:

```text
track origin = 1bar
```

区間:

```text
drums {
    Verse.A {
        @16:
        Kick "x...x...x...x..."
    }
}
```

開始の位置:

```text
Verse.A.start
```

入れ子の区間のレーンの長さは、区間の範囲に収まらなければならない。はみ出しの方針は次とする。

```text
error
```

ドラムのレーンの文字列は、明示的に書かれた格子だからである。

`structure`があるとき、最上位のレーンは`arrangement_end`までに終わらなければならない。

## 40.6 揺らぎ

```text
humanize {
    timing: 3ms
    velocity: 0.035
    seed: 200
}
```

Schema:

```text
DrumHumanizeV1 {
    timing: Time = 0s
    velocity: Norm = 0
    seed: UInt64
}
```

制約:

```text
timing >= 0
timing < cell_duration / 2

0 <= velocity <= 1
seed required when timing > 0 or velocity > 0
```

EventId `id`を持つ、生成した打点ごとに次とする。

```text
dt =
    rand_range(
        seed,
        (id, "drum-timing"),
        -timing,
        +timing
    )

dv =
    rand_range(
        seed,
        (id, "drum-velocity"),
        -velocity,
        +velocity
    )

time' =
    clamp(
        base_time + dt,
        scope_start,
        scope_end
    )

velocity' =
    clamp(
        base_velocity + dv,
        0,
        1
    )
```

`rand_range`は、§19.6のアルゴリズムのとおりとする。

揺らぎは、ロールとフラムの展開の後に適用する。そのため、出力する各打点が、独立した安定したEventIdを持つ。

## 40.7 MIDIへの変換の既定

ネイティブのWASM Pluginは、可能な限り、意味による`DrumPerformance`を受け取るべきである。

MIDI 1 / Standard MIDI Fileへの書き出しで、General MIDIの打楽器への既定の対応は次とする。

```text
Kick        36
Snare       38
Hat closed  42
Hat open    46
LowTom      45
MidTom      47
HighTom     50
Crash       49
Ride        51
Rim         37
Clap        39
Cowbell     56
Tambourine  54
Shaker      82
```

MIDIのチャンネル:

```text
10 in human 1-based notation
9 in MIDI zero-based channel number
```

外部のPlugin/MIDI Adapterの対応付けがない独自の音は、書き出しのエラーとする。

Adapterが与える対応付けは、General MIDIの既定に優先する。

---

# 63. 正規のPerformance IR

Instrument Performance Compiler の出力 schema をここで固定する。

## 63.1 共通のヘッダー

物理的、音楽的な演奏のイベントは、すべて次を使う。

```text
PerformanceEventHeader {
    event_id: EventId128

    start: MusicalTime
    duration: MusicalDuration

    voice_id: UInt32

    articulation: String?

    velocity: Velocity
    expression: Expression

    provenance: Provenance
}
```

規則:

```text
duration >= 0
voice_id:
    0-based logical voice identity within the owning Track

articulation:
    semantic articulation ID
    UTF-8 NFC
    standard or vendor:<reverse-dns-id>:<name>

velocity:
    0..1

expression:
    0..1
```

`articulation`はPluginに依存しない。実行時の変換で、対象のPluginの`ArticulationDescriptor.semantic_id`へ、次に数値の`articulation_id`へ対応させる。

## 63.2 音符ごとの曲線

音符ごとの連続する曲線には、プロジェクトのMusicalTimeではなく、音符に対する正規化した時間を使う。

```text
NoteCurve<T> {
    points: List<NoteCurvePoint<T>>
}

NoteCurvePoint<T> {
    at: Norm
    value: T

    interpolation:
        step
        linear
        ease_in
        ease_out
        ease_in_out
}
```

規則:

```text
points sorted by at
0 <= at <= 1
same-time duplicate:
    later authored point wins

at = 0:
    note start

at = 1:
    note end
```

曲線があるとき、空の`NoteCurve`は不正とする。

## 63.3 NotePerformance

```text
NotePerformance {
    header: PerformanceEventHeader

    pitch: Pitch

    pressure: Norm?
    timbre: Norm?
    pan: Pan?

    pitch_curve: NoteCurve<Semitone>?
}
```

`pitch_curve.value`は、`pitch`からの符号付きの半音のずれとする。

## 63.4 GuitarPerformance

```text
GuitarPerformance {
    header: PerformanceEventHeader

    pitch: Pitch

    string: UInt8
    fret: UInt16

    technique:
        normal
        hammer
        pull
        slide
        bend
        vibrato
        mute
        palm_mute
        harmonic
        dead_note

    bend_curve: NoteCurve<Semitone>?
}
```

制約:

```text
string >= 1
fret >= 0

technique = bend:
    bend_curve recommended

other technique:
    bend_curve may still express continuous pitch motion
```

弦の調弦と、フレットから音高への整合は、有効なGuitar Performance Compilerのモデルが担当する。書かれた明示の値が矛盾するときは、コンパイルエラーとする。

## 63.5 BassPerformance

```text
BassPerformance {
    header: PerformanceEventHeader

    pitch: Pitch

    string: UInt8
    fret: UInt16

    technique:
        finger
        pick
        slap
        pop
        mute
        harmonic
        slide

    pitch_curve: NoteCurve<Semitone>?
}
```

`string >= 1`.

## 63.6 BowedStringPerformance

```text
BowedStringPerformance {
    header: PerformanceEventHeader

    pitch: Pitch

    string: UInt8
    position: UInt8?
    finger: UInt8?

    bow_direction:
        up
        down
        none

    bow_pressure: Norm?
    bow_speed: Norm?
    vibrato: Norm?

    pitch_curve: NoteCurve<Semitone>?
}
```

`position` / `finger`は、楽器のモデルに固有の順序の値である。弓の向き`none`は、向きを明示していないことを意味する。

## 63.7 HarpPerformance

```text
HarpPedalStateV1 {
    pitch_class: PitchClass

    accidental:
        flat
        natural
        sharp
}

HarpPerformance {
    header: PerformanceEventHeader

    pitch: Pitch

    string_index: UInt16?

    pedals: List<HarpPedalStateV1>

    technique:
        normal
        harmonic
        pres_de_la_table
        etouffe
        gliss
}
```

`pedals`:

```text
sorted by pitch_class
no duplicate pitch_class
0..7 entries
```

コンサートペダルの完全な状態は、通常、次の項目を持つ。

```text
C D E F G A B
```

一部だけの一覧では、指定のないペダルが、楽器の現在のペダルの状態を引き継ぐ。

## 63.8 AccordionPerformance

```text
AccordionPerformance {
    header: PerformanceEventHeader

    pitch: Pitch

    manual:
        right
        left_bass
        left_chord

    bellows_direction:
        push
        pull
        unspecified

    bellows_pressure: Norm?
}
```

## 63.9 OrganPerformance

```text
OrganPerformance {
    header: PerformanceEventHeader

    pitch: Pitch

    manual: String
    stops: List<String>
}
```

`manual` / `stops`は、UTF-8 NFCの、意味による名前である。`stops`は書かれた順に並べ、完全に同じ名前の重複を含まない。

## 63.10 PedalSteelPerformance

```text
PedalSteelPerformance {
    header: PerformanceEventHeader

    pitch: Pitch

    string: UInt8
    fret: UInt16

    active_pedals: List<String>
    active_knee_levers: List<String>

    pitch_curve: NoteCurve<Semitone>?
}
```

ペダルとレバーの名前は、有効な楽器のモデルが定める、UTF-8 NFCの意味によるIDである。実際のコペダントは異なるため、ビットマスクの番号は意図的に使わない。

## 63.11 WindPerformance

```text
WindPerformance {
    header: PerformanceEventHeader

    pitch: Pitch

    breath: Norm?

    tonguing:
        none
        soft
        normal
        hard
        double
        triple

    growl: Norm?
    flutter: Norm?

    pitch_curve: NoteCurve<Semitone>?
}
```

## 63.12 PianoPerformance

```text
PianoPerformance {
    header: PerformanceEventHeader

    pitch: Pitch

    finger: UInt8?

    sustain: Norm?
    sostenuto: Norm?
    una_corda: Norm?

    half_pedal: Norm?
}
```

`finger`があるとき:

```text
1..5
```

ペダルの値は`0..1`とする。

## 63.13 VocalPerformance / 歌詞のIR

```text
VocalPhonemeV1 {
    phoneme: String

    start: Norm
    end: Norm
}

VocalLyricV1 {
    lyric_unit_id: EventId128

    surface: String
    reading: String
    language: String

    word_boundary_after: Bool

    phrase_start: Bool
    phrase_end: Bool

    melisma_index: UInt16
    melisma_count: UInt16
}

VocalPerformance {
    header: PerformanceEventHeader

    pitch: Pitch

    lyric: VocalLyricV1?

    phoneme_alphabet: String?
    phonemes: List<VocalPhonemeV1>

    pitch_curve: NoteCurve<Semitone>?

    breath: Norm?
    vibrato: Norm?
}
```

### 歌詞の識別

`lyric_unit_id`は、次から生成する。

```text
lyrics source span
target vocal voice identity
target section/range identity
normal lyric-unit ordinal
```

§19のEventIdの規則を使う。

1つのメリスマの音符は、すべて正確に同じ`lyric_unit_id`を共有する。

和音の元の歌詞の枠も、その元の和音から生成した同時の音すべてで、1つの`lyric_unit_id`を共有する。

### 歌詞の文字列

```text
surface:
    UTF-8 NFC display fragment
    may be empty only when reading is non-empty

reading:
    UTF-8 NFC pronunciation source
    must be non-empty

language:
    canonical BCP 47 tag or "und"
```

元の通常のトークンに、明示した読みがないとき:

```text
reading = surface
```

surfaceとreadingの両方が空の歌詞の単位は不正とする。

### 境界のフラグ

```text
word_boundary_after:
    `/` follows the unit

phrase_start:
    unit begins after a phrase boundary or selection start

phrase_end:
    `|` follows the unit or selection explicitly ends phrase
```

これらのフラグはメタデータであり、音符の長さや時刻を変えない。

### メリスマ

```text
melisma_count >= 1
0 <= melisma_index < melisma_count
```

メリスマでない単位:

```text
melisma_index = 0
melisma_count = 1
```

3音のメリスマ:

```text
0/3
1/3
2/3
```

歌詞の描画では、通常、`melisma_index=0`のイベントだけが表示のsurfaceを描くべきである。後の音符は、共有の`lyric_unit_id`を、続きの表示や強調に使う。

### 音素

音素の規則:

```text
phoneme:
    UTF-8 NFC
    non-empty

0 <= start <= end <= 1

sorted by:
    start
    end
    phoneme UTF-8 bytes

no overlap
```

`start/end`は、音符に対する正規化した時間とする。

空の音素の一覧:

```text
no explicit phoneme override
```

それだけではエラーとしない。

`phoneme_alphabet`:

```text
null:
    permitted only when phonemes empty

"ipa":
    canonical generic alphabet

vendor:<reverse-dns-id>:<alphabet>:
    target-specific alphabet
```

音素が空でなく、ソースが体系を指定していないとき:

```text
phoneme_alphabet = "ipa"
```

対象のVocal Performance CompilerまたはAdapterが、選んだ体系を受け付けるかを検査する。

### 低水準の音符の属性

ソース:

```text
lyric: "hello"
reading: "hello"
```

1音の`VocalLyricV1`を作る。

```text
melisma_index = 0
melisma_count = 1
```

単位のIDは、音符のソースの識別から決定的に導く。

複数の音符の歌では、旋律の編集から文字列を独立させるため、専用の`lyrics {}`による合わせ方(§39.8)を推奨する。

### リアルタイムの歌への変換

先のEventBusが次を選ぶとき:

```text
soraoto-vocal-v1
```

各`VocalPerformance`は、次へ変換する。

```text
note start:
    NOTE_ON

same sample, if lyric != null:
    VOCAL_LYRIC

phoneme start samples, for each explicit phoneme:
    VOCAL_PHONEME

note end:
    NOTE_OFF
```

`VOCAL_LYRIC`のフィールドは、`VocalLyricV1`から損失なく写す。`lyric_unit_id`は、§29.6の、Hostのセッションの衝突のない表によって、リアルタイムの`lyric_group_id`へ対応させる。

明示した各`VocalPhonemeV1`は、音符の`event_id`を使う、1つの`VOCAL_PHONEME`イベントになる。

`phonemes = []`なら、`VOCAL_PHONEME`イベントを生成しない。

`soraoto-vocal-v1`に対応しない対象には、明示したVocal External Adapterが必要である。読み、言語、単語、フレーズ、メリスマ、音素の時刻の意味を捨てる、暗黙の代替はない。

低水準の1音の歌詞の既定値:

```text
surface =
    source lyric
    or "" when only reading is present

reading =
    source reading
    or source lyric when reading absent

language =
    VocalPerformanceConfigV1.language

word_boundary_after = false
phrase_start = false
phrase_end = false

melisma_index = 0
melisma_count = 1
```

`lyric`と`reading`の両方がないとき:

```text
VocalPerformance.lyric = null
```

## 63.14 DrumPerformance

```text
DrumPerformance {
    header: PerformanceEventHeader

    voice: String

    pitch: Pitch?

    hit:
        normal
        accent
        ghost
        open
        closed
        choke

    hand:
        left
        right
        unspecified
}
```

`voice`は、§40.4の、意味によるドラムの音である。

`pitch`は任意とする。
- 意味によるドラムキットは、`voice`だけで解決してよい。
- 音高のある打楽器は、明示したPitchを設定してよい。

Drum DSLの`r`(ロール)と`f`(フラム)は、§40によって複数の`DrumPerformance`イベントへ展開する。実行時の別の打点の種類ではない。

## 63.15 ControlPerformance

```text
ControlPerformance {
    event_id: EventId128
    start: MusicalTime

    voice_id: UInt32?

    target: String
    value: Value

    provenance: Provenance
}
```

`ControlPerformance`は瞬間のイベントなので、長さ、ベロシティ、表情のヘッダーを持たない。

`voice_id = null`は、トラック全体の制御を意味する。数値のvoice_idは、声部に限る制御を意味する。

`target`は、PluginのパラメータIDではなく、意味による楽器と演奏の制御のパスである。

例:

```text
bow.position
organ.expression
vocal.formant
```

対象に固有のPerformance CompilerまたはAdapterが、値の型を検査する。

## 63.16 演奏のイベントの型の識別

`PerformanceEvent`は、record内の、タグのない共用体としては符号化しない。

Component、Clipboard、Projectの交換の境界を越えるときは、`TypedIRValueV1.type`を使う。

正規の型の名前:

```text
soraoto.performance.NotePerformance@1
soraoto.performance.GuitarPerformance@1
soraoto.performance.BassPerformance@1
soraoto.performance.BowedStringPerformance@1
soraoto.performance.HarpPerformance@1
soraoto.performance.AccordionPerformance@1
soraoto.performance.OrganPerformance@1
soraoto.performance.PedalSteelPerformance@1
soraoto.performance.WindPerformance@1
soraoto.performance.PianoPerformance@1
soraoto.performance.VocalPerformance@1
soraoto.performance.DrumPerformance@1
soraoto.performance.ControlPerformance@1
```

未知の`soraoto.performance.*`のmajorの版は、交換の検査のエラーとする。

## 63.17 出所

生成イベント/Performance IR は編集・Detach・再生成判定のため provenance を保持する。

```text
Provenance {
    sources: List<SourceSpanV1>
    generated_by: List<GenerationStepV1>
    detached: Bool
}

SourceSpanV1 {
    module_uri: String
    start_utf8_byte: UInt64
    end_utf8_byte: UInt64
}

GenerationStepV1 {
    kind:
        pattern
        macro
        component
        performance_compiler
        standard_lowering

    definition: String

    invocation_id:
        String | null
}
```

正規の順序:

```text
sources:
    sort by (
        module_uri UTF-8 byte lexicographic,
        start_utf8_byte,
        end_utf8_byte
    )
    exact duplicate removed

generated_by:
    outermost -> innermost generation step
```

検査:

```text
module_uri:
    §62.8.1 normalized module identity

start_utf8_byte <= end_utf8_byte

macro invocation_id:
    EventId128 hex display form (32 lowercase hex)

component invocation_id:
    §62.8.1 component invocation id (32 lowercase hex)

pattern/performance_compiler/standard_lowering:
    null permitted when no invocation identity exists
```

`detached=false`:

```text
dependency/provenance link is live
```

`detached=true`:

```text
event is an authored independent copy
automatic upstream regeneration must not overwrite it
```

切り離しの操作は`detached=true`を設定し、`sources/generated_by`を履歴の出所として保つ。

## 63.18 汎用の曲線のIR

```text
Curve<T> {
    points: List<CurvePoint<T>>
}

CurvePoint<T> {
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

制約:

```text
points sorted by `at`
duplicate `at` canonicalized with later authored point winning
empty Curve invalid where a value is required
```

領域が音符に対する相対である、音符ごとの曲線では、`at`を代わりに`Norm`で表し、それを含むschemaがその旨を明示する。

## 63.19 正規のEvent IR

`Notes = Stream<NoteEvent>`:

```text
NoteEvent {
    id: EventId128
    at: MusicalTime
    duration: MusicalDuration

    pitch: Pitch
    velocity: Velocity

    articulation: String?
    expression: Map<String, Value>

    provenance: Provenance
}
```

`NoteEvent.articulation`は、`PerformanceEventHeader.articulation`と同じ、意味によるIDの規則を使う。Pluginの数値のアーティキュレーションへの対応は、実行時の結び付けでだけ行う。

`Chords = Stream<ChordEvent>`:

```text
ChordEvent {
    id: EventId128
    at: MusicalTime
    duration: MusicalDuration

    chord: Chord

    provenance: Provenance
}
```

Chordのピッチクラスと、構造上の度数の意味は§13とする。

`ScaleEvent`:

```text
ScaleEvent {
    id: EventId128
    at: MusicalTime
    duration: MusicalDuration

    root: PitchClass
    pitch_class_mask: UInt16
    name: String?

    provenance: Provenance
}
```

`AutomationEvent<T>`:

```text
AutomationEvent<T> {
    id: EventId128
    at: MusicalTime
    value: T

    interpolation:
        step
        linear
        ease_in
        ease_out
        ease_in_out

    provenance: Provenance
}
```

`PitchClass`の正規の数値:

```text
C=0 C#=1 D=2 D#=3 E=4 F=5
F#=6 G=7 G#=8 A=9 A#=10 B=11
```

Enharmonic spellingは source AST/provenance に保持する。

---
