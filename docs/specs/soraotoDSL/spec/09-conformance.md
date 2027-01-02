# 適合 / 完全性

**Soraoto DSL:** Draft v0.5  
**状態:** 規範  
**最上位:** `../soraotoDSL.md`

章番号は全仕様で共有し、`§N.M`参照はファイル境界を越えて有効。

---

# 67. 適合 / 検査

仕様準拠を自己申告だけにしない。

## 67.1 コンパイラの適合の検査一式

必須 test categories:

```text
lexical
parser
name resolution
type checking
unit checking
bar duration, shortage and overflow
note units, octave carry and ties
sections, arrangement, transposition and lead-in
derived sections and copied parts
loop / bar / pickup / voice / free
chord resolution and following notes
macro deterministic ordering
macro random stability
event identity under edits
fragment typing, isolation and repetition
let functions, scope and cycles
drum lanes, fragments and replaced lanes
error containment within a bar, a setting or a block
automation curves and return to the track value
Lyrics exact/prefix alignment
Lyrics melisma/skip/word/phrase boundaries
Lyrics reading/language/phoneme lowering
component graph patch
graph validation
shared instrument routing, pedal union and same_key
groups, sends and ducking by a drum lane
audio clip mapping
audio only on tracks without a sound
linear tracks: positions over repeats, clips across section boundaries and after the end
audio clip mute and fades at cut ends
audio clip warp
audio takes and comp
performance IR lowering
VocalLyricV1 deterministic lyric_unit_id
MIDI Lyric meta-event export
```

形式文法(§62.7、§24.11.2)そのものと、仕様書の`soraoto`ブロックは、[`tools/soraoto-grammar/`](../../../../tools/soraoto-grammar/README.md)で検査する。どの文も、読み方は1通りでなければならない(MUST)。

Golden test は:

```text
source
expected AST digest
expected IR digest
expected diagnostics
```

を保持する。

### 67.1.1 合格する例

```soraoto
let step = { @8 c4 e g e c e g e | }
let twice($root) = { @8 $root:4 $root:4 | }
let soft($v) = clamp($v * 0.8, 0, 1)

macro Quieter($input: Notes) -> Notes {
  return $input |> map |$n, $i| { $n with { velocity: $soft($n.velocity) } }
}

track Lead { sound: SoraotoSynth.mono_lead  apply: Quieter() }
track Piano { sound: SoraotoSynth.concert_grand }

section Verse 4 {
  chords { C | F | G | C | }
  Lead { loop { $step } bar 4 { @8 c5:8 | } }
  Piano {
    voice Right { @1 chord | %*3 | }
    voice Left { @2 root2 fifth | %*3 | }
  }
}
section Chorus 2 {
  Lead { pickup { @8 g4 a b }  $twice(c5) | c5:4 | }
}
section LastChorus = Chorus { Lead { bar 2 { @8 e5:8 | } } }
arrangement { Verse Chorus*2 LastChorus(key: +2) }
```

標準Macro:

```soraoto
section Verse 4 {
  chords { C | F | G | C | }
  A { loop { @8 c4*8 | } } |> Humanize(timing: 1/128, velocity: 0.05, seed: 1) |> Quantize(grid: 1/16)
  B { loop { @8 c4*8 | } } |> Swing(amount: 0.6) |> Transpose(12st) |> Accent(every: 4)
  C1 = chords |> Arpeggio(rate: 1/8)
  D1 = chords |> BassLine()
  E1 = chords |> WalkingBass(octave: 2)
  F1 = chords |> ChordVoicing(range: c3..c5)
  G1 = chords |> ChordVoicing(style: open) |> Rhythm("a~a~a~a~")
  H1 = chords |> GuitarVoicing(style: open) |> GuitarStrum("D.DU.UD.")
}
```

### 67.1.2 文法の誤り

各行は、文法に合わない。

```soraoto invalid
let riff { c4 | }
section { Lead { c4 | } }
section Verse 4 { Lead { loop c4 | } }
section Verse 4 { Lead { bar { c4 | } } }
section Verse 4 { Lead { pickup @8 c4 } }
section Verse 4 { Lead { voice { c4 | } } }
section Verse 4 { Lead { tab { @8 6f0 | } } }
section Verse 4 { Guitar { strum { d u } } }
arrangement { Verse*2.5 }
voicing C.barre = x35553
component Echo { }
macro M($n: Notes) -> Notes { $n }
macro M($n: Notes) -> Notes { return $n |> map |$x| $x }
pattern Beat() { c4 | }
enum Kit { studio pop }
struct Envelope { attack: Time }
type Level = Norm
```

interfaceのソースの文法の誤り:

```soraoto-interface invalid
plugin interface D { } track Lead { }
let x = 1 plugin interface D { }
macro M($n: Notes) -> Notes { return $n } plugin interface D { }
enum Kit { } plugin interface D { }
plugin interface D { parameter kit { id: 1 } }
```

### 67.1.3 意味の誤り

次は文法に合うが、コンパイルエラーとしなければならない(MUST)。1つの区間につき、誤りは1つである。

```soraoto
section Overflow 1 { Lead { @4 c4 d e f g | } }
section NoOctave 1 { Lead { @4 c d e f | } }
section NothingToTie 1 { Lead { @4 ~:2 c4:2 | } }
section NothingToRepeat 2 { Lead { % | c4:4 | } }
section TooLong 1 { Lead { c4:4 | c4:4 | } }
section BarOutside 2 { Lead { loop { c4:4 | } bar 3 { d4:4 | } } }
section BarLength 2 { Lead { loop { c4:4 | } bar 1..2 { d4:4 | } } }
section AfterLoop 2 { Lead { loop { c4:4 | } d4:4 | } }
section TwoPickups 1 { Lead { pickup { @8 c4 } pickup { @8 d4 } c4:4 | } }
section MixedVoices 1 { Lead { voice A { c4:4 | } e4:4 | } }
section NoChord 1 { Bass { root2:4 | } }
section UnknownName 1 { Lead { $nothing | } }
section UnknownPart 1 { Nobody { c4:4 | } }
section TieAcrossRest 1 { Lead { @4 c4:3 _ | ~:2 } }
section NoFamily 1 { Lead { @8 e4{ technique: hammer } _:7 | } }
section MissingArgument 1 { Lead { c4:4 | } |> Transpose() }
section WrongInput 1 { Lead { c4:4 | } |> BassLine() }
section Circle = Circle { }
arrangement { Verse Missing }
```

### 67.1.4 イベントのID

同じ曲に次の編集をしたとき、IDが変わるのは右の音符だけでなければならない(MUST)。IDが同じ音符は、`humanize`の揺らぎも同じになる。

| 編集 | IDが変わる音符 |
|---|---|
| コメント、空白、改行を変える | なし |
| 別の区間、別のパート、別の声部を変える | なし |
| 同じパートの別の小節の中を変える | なし |
| 小節の3番目の音の前に音を足す | その小節の、足した音より後 |
| 音の高さ、長さ、強さを変える | なし |
| パートの2小節目の前に小節を足す | そのパートの、足した小節より後 |
| ドラムの1つのレーンを変える | 変えたセルだけ |

### 67.1.5 実行の順番

```soraoto
key: C.major
track Lead { sound: SoraotoSynth.mono_lead  apply: Accent(every: 2, amount: 1.5) }
track Keys { sound: SoraotoSynth.ep_keys }
section A 1 {
  chords { C | }
  Lead { @4 !0.5 c4 d e f | } |> Transpose(12st)
  Keys = chords |> ChordVoicing(range: c4..b4, voices: 3)
}
arrangement { A A(key: +2) }
```

| 対象 | 期待する結果 |
|---|---|
| 1回目のLead | C5、D5、E5、F5。強さは0.75、0.5、0.75、0.5 |
| 2回目のLead | D5、E5、F#5、G5。強さは同じ |
| 2回目のKeys | 移調したDのコードから作り直し、全部の音がC4からB4に入る |

同じ曲で、音源の指定だけを`SoraotoSynth`のどのプリセットに替えても、奏法の系統、`same_key`、書けるペダルは変わらない。

### 67.1.6 誤りの閉じ込め

```text
section Verse 3 { Lead { @4 c4 d e f | c4 d e f g | g4 f e d | } }
```

| 項目 | 期待する結果 |
|---|---|
| 診断 | 2小節目の5つ目の音に、小節の超過のエラーが1つ |
| 1小節目と3小節目 | 書いたとおり |
| 編集中の再生 | 2小節目は休符。3小節目の位置は変わらない |
| 書き出し | 拒否する |

### 67.1.7 リズム

```soraoto
track Lead { sound: SoraotoSynth.ep_keys }
macro Roots($input: Chords, $rhythm: String) -> Notes {
  return $input |> ahead |> hits($rhythm, letters: "ab") |> map |$h| {
    let c = $h.items[0]
    return note(above(root($c), if $h.letter == "a" { c4 } else { c5 }), $h.time, $h.duration, if $h.accent { 1.0 } else { 0.5 }, $c)
  }
}
```

次の区間を続けて書き、`arrangement { A B(key: +2) }`で演奏する。`B`は`section B 1 { chords { D | } }`とする。Leadの音は、拍の位置、長さ、高さで示す。特に書かないものは4/4拍子である。

| `A`のコード | `Roots`に渡す型 | `A`のLeadの音 |
|---|---|---|
| `C` | `a~b.a~~.` | 0から1拍のC4、1から0.5拍のC5、2から1.5拍のC4 |
| `C:1 F:3` | `>a~~~~~~~` | 0から1拍のC4(強さ1)、1から3拍のF4(強さ0.5) |
| `C:2 G:2` | `a~~^b~~~~` | 0から1.5拍のC4、1.5から2.5拍のG5 |
| `C` | `a~~~~~.>^a` | 0から3拍のC4、3.5から0.5拍のE4(強さ1) |
| `C:2 N.C.:2` | `a~~~a~a~` | 0から2拍のC4 |
| `C`(3/4拍子) | `a~b~b~` | 0から1拍のC4、1から1拍のC5、2から1拍のC5 |

4行目の最後の音は、移調した`B`の先頭のコードEである。`A`だけを演奏すると、次のコードがないので、この音はC4になる。

4/4拍子で、次の型はコンパイルエラーとする: 空、`a~a`、`a~x~~~~~`、`a~~~~~>.a`、`>>a~~~~~~~`、`^^a~~~~~~~`、`a~~~~~~~>`。

### 67.1.8 コードから作る標準Macro

4/4拍子で、次のコードに標準Macroを掛ける。

| コード | Macro | 期待する結果 |
|---|---|---|
| `Cmaj7` | `ChordVoicing()` | B3、C4、E4、G4 |
| `Cmaj7` | `ChordVoicing(style: drop2)` | B3、E4、G4、C5 |
| `Cmaj7` | `ChordVoicing(style: drop3)` | G3、E4、B4、C5 |
| `C9` | `ChordVoicing()` | C、D、E、A#の4音。5度のGは省く |
| `C9` | `ChordVoicing(tones: rootless)` | D、E、G、A#の4音 |
| `C/E` | `ChordVoicing(voices: 3, bass: 2)` | E2、C4、E4、G4 |
| `C \| G` | `ChordVoicing(range: c4..d4)` | 鳴る。警告が1つ |
| `C`、`G`、`Am`、`F`、`Bm` | `GuitarVoicing()` | 6弦から`x32010`、`320003`、`x02210`、`133211`、`x24432` |
| `G/B`、`D/F#` | `GuitarVoicing()` | `x20003`、`200232` |
| `Am/G` | `GuitarVoicing(style: compact)` | `3322xx` |
| `C:2 G:2` | `GuitarVoicing() \|> GuitarStrum()` | 0、1、1.5、2.5、3拍でストローク。2拍からはGの形 |
| `C`(3/4拍子) | `GuitarVoicing() \|> GuitarStrum()` | 0、1、1.5、2.5拍でストローク |
| `C7` | `Arpeggio(rate: 1/4, order: "1425")` | C4、A#4、E4、C5 |
| `Csus4` | `BassLine("1357", cell: 1/4)` | C2、F2、G2、C3 |

## 67.2 Component ABIの適合

Hostの試験:

```text
WIT world exact match
WASI import absent
WASI-0.2 Component Model feature baseline
Deterministic CBOR rejection cases
GraphPatch transaction rollback
nested component cycle detection
cache determinism
```

Componentの試験:

```text
same input -> byte-identical deterministic GraphPatch CBOR
unknown optional field handling
error code behavior
```

## 67.3 Pluginのバイナリの検査器

load 前に:

```text
Core Wasm valid
memory32
position-independent: dylink.0 exactly once, no needed libraries
env.memory imported as shared memory with declared maximum 65536 pages
no defined or exported memory
no memory.grow, no relaxed-simd, no atomic wait outside the start function
no .bss beyond the linker initialization flag
simd128 instructions present; simd128 and shared-memory declared
no WASI
allowed imports only
required exports exact signature
soraoto.plugin.v1 exactly once
descriptor valid
soraoto.interface count <= 1
if soraoto.interface is present:
    valid UTF-8 and normalized source form
    restricted declarative grammar only
    parameter IDs and paths unique
    defaults/ranges/type rules valid
    no audio-rate modulation on discrete parameter types
    overlapping fields semantically equivalent to soraoto.plugin.v1
ID uniqueness
parameter scale/flags valid
NoteExpression descriptor/flags valid
RemoteRepresentation page/cell/layer references valid
ProgramList/ProgramInfo metadata valid
bundle discovery metadata matches nested Plugin descriptor
bus layout valid
required Host capabilities satisfiable
```

## 67.4 リアルタイムABIの検査器

必須:

```text
all struct pointer ranges in-bounds
alignment
count <= capacity
sample_offset range
Event.size >= known minimum
blob range in-bounds
output NaN/Inf sanitization
static data unchanged after relocation
no write outside inst, output ranges and stack
no forbidden Host import from realtime calls
```

## 67.4.1 制御の試験

固定の制御opcodeには、すべて、次が必要である。

```text
valid-state success case
invalid-state SORAOTO_E_BAD_STATE case
size-query case for query opcode
buffer-too-small case
malformed CBOR case
unknown-field forward-compatibility case where applicable
```

機能ごとの必須の項目:

```text
GET/SET parameter snapshot/value
program rename/unit selection
MIDI learn 1/2 mappings
parameter text format/parse
NoteExpression format/parse
factory preset/program load refresh sequence
```

検査器は、opcodeの一覧をABI 1.0の登録簿(§23.4)から導き、試験データのない固定のopcodeがあれば不合格とする。

## 67.5 ライフサイクルの試験

```text
layout/create/configure/activate/start/process/stop/deactivate/destroy
layout is deterministic and side-effect free
CONFIGURE beyond created capacity returns SORAOTO_E_INCOMPATIBLE_LAYOUT
two interleaved instances equal the same instances processed alone
shared and isolated memory modes produce identical PCM
zero-frame process
variable frames
reset
ABI 1.0 required exports omit plugin state snapshot/load
PluginDescriptorV1 omits StateDescriptor
preset load
program load
DSL PluginConfigurationV1 round-trip of preset/program/unit/controller-mapping/parameter values
program-list membership/count change
static/string SET_PARAMETER_VALUES
descriptor rescan
dynamic bus assignment
HostRequest safe-point stop/query/restart
latency/tail change
fault recovery
fresh Project/IR/graph construction from the same DSL produces equivalent initial Plugin config
runtime-only preset/parameter edits disappear after unchanged-source recompilation
source-authored preset/parameter edits are present after recompilation
RELOAD_INSTANCE replays current compiled DSL configuration and copies no old runtime state
all eight first-party descriptors omit state metadata and modules omit state snapshot/load exports
Project fields remain compilable and Resolved Project IR is regenerated on each compile
Host source convenience storage contains DSL text only
no Project save/load path or authoritative serialized-IR runtime input exists
SoraotoSynth fresh-instance physical profile is deterministic for the same DSL and preset catalog
```

## 67.6 音声とイベントの試験

```text
mono/stereo/surround/ambisonic
f32/f64
sidechain
CV bus
sample-accurate parameter
linked edit gesture
control modulation
audio modulation
note on/off
LIVE event flag
NoteOn length hint
numeric/int/text note expression
soraoto-vocal-v1 dialect negotiation
VOCAL_LYRIC payload/string/melisma validation
VOCAL_PHONEME timing/alphabet validation
same-sample NOTE_ON -> VOCAL_LYRIC -> VOCAL_PHONEME ordering
note-expression bipolar/one-shot/absolute behavior
note-expression associated parameter
note-expression format/parse round-trip
physical UI mapping
MIDI1
SysEx
MIDI2 UMP
chord
scale
program
ProgramInfo attributes
RemoteRepresentation multi-layer cells/page links
Data Exchange
```

## 67.7 リアルタイムの安全性の試験

validator Host は debug mode で:

```text
stray write in isolated mode
forbidden import trap
deadline exhaustion
oversized output
invalid pointer
invalid count
```

を injection し fault fallback を確認する。

## 67.8 Clipboard / VST-XMLの試験

必須:

```text
SoraotoClipboardV1 deterministic CBOR
asset hash resolution
VST-XML-1.4 known element mapping
quarterNotes/seconds projectTime
joined segments
normal/release loops
chords/scales/signatures
raw byte-identical unmodified round-trip
modified semantic regeneration
XML entity/network rejection
```

## 67.9 相互運用の規則

2つの独立 Host implementation と2つの独立 Plugin implementation の cross matrix:

```text
Host A x Plugin A
Host A x Plugin B
Host B x Plugin A
Host B x Plugin B
```

で同じ normative test corpus を通過した時、ABI interoperable とみなす。

## 67.10 仕様の閉包の規則

仕様本文で以下の語を normative requirement の代わりに使用してはならない。

```text
TBD
未確定
後で決める
implementation-defined
host-defined
```

ただし以下は許可:

```text
implementation-dependent quality within explicit tolerance
optional capability with explicit negotiation
resource limit with explicit minimum/maximum
vendor extension with namespace rule
```

これらは仕様穴ではなく規定された variation point。

---

# 68. 規範の完全性の一覧

この章は、**Draft v0.5の閉包を示す唯一の規範の一覧**である。各項目が示すのは対象に含むことだけで、§60.0の担当の節が定める意味を再定義しない。

Draft v0.5の規範の閉包に含むもの:

```text
Language / composition:
    lexical grammar
    scope / name resolution
    source/ref identity
    type conversion / unit algebra
    sections / arrangement / derived sections
    notes / bars / units / parts
    Chord structural semantics / following notes
    let: fragments, values and functions
    error containment
    Macro stream syntax / semantics
    Standard Macro Library
    Note / Drum / instrument-performance source semantics
    Drum lanes
    Lyrics / alignment / melisma / reading / language
    Tempo / Meter / Key maps
    Track / Group / Bus / Master
    Shared instrument
    Send / Duck
    Automation / Modulation
    Rendering / MIDI export
    MIDI lyric metadata export

Compile-time extension:
    JS Component deterministic profile
    Component package digest
    Component source API
    Component WIT ABI
    Component Model baseline
    Component resource limits
    GraphPatch operations
    nested Component exports/binding
    dependency/cache identity

Canonical IR:
    stable ObjectRef identity
    Provenance
    Note / Chord / Scale Event IR
    VocalLyricV1 / vocal lyric assignment
    instrument Performance IR
    ResolvedGraphV1
    Audio Clip semantics
    Asset registry
    Clipboard / VST-XML interchange

Standard audio processing:
    Gain / Pan / Balance / Width
    ChannelMixer
    EQ
    Compressor
    Limiter
    Delay / StereoDelay
    FeedbackDelay
    SampleFormatConverter
    InterleaveConverter
    StandardBypass
    deterministic processor contracts

WASM Plugin distribution/discovery:
    .wasm / .soraotoplug
    .soraotobundle
    PluginBundleV1
    multiple Plugin classes per bundle
    class cardinality
    compatible Plugin replacement IDs
    distributable declaration

WASM Plugin control/process contract:
    ABI versioning
    Host imports
    required exports
    lifecycle / call-state matrix
    non-reentrant serialization
    control opcode request/response
    static/string parameter write
    descriptor wire semantics
    PluginConfig wire semantics
    realtime/offline process-mode capability
    simple/advanced/offline I/O mode
    Host capability negotiation
    HostInfo
    process-context requirements

Audio/Event/control:
    multiple audio/event buses
    dynamic I/O
    sidechain / aux
    Unit/Bus assignment
    channel layouts / surround / ambisonics
    CV bus semantics
    sample format negotiation
    silence flags / sleep
    in-place processing

Parameters:
    typed parameters
    normalized conversion
    list/wrap/hidden/read-only/bypass/program flags
    sample-accurate automation
    control/audio-rate modulation
    text parse/format
    function-name metadata
    stable path identity
    parameter remap
    linked/group editing
    host-origin editing gesture
    remote parameter presentation

Musical/runtime events:
    Note On/Off
    numeric/int/text Note Expression
    physical UI mapping
    articulation / key switches
    Orchestral Articulation Profile
    semantic Controller events
    MIDI1 / SysEx / MIDI2 UMP
    Program Change
    Chord / Scale
    custom/data event
    soraoto-vocal-v1 lyric/phoneme realtime events

Host integration:
    MIDI mapping / MIDI learn 1/2
    Transport Control
    non-realtime host_request
    current system time
    Audio Presentation Latency
    Channel Context
    Automation State
    Prefetch
    Unit/Bus change
    bus activation request
    restart/rescan notifications
    source-authored Plugin configuration application
    Progress
    Data Exchange

DSL configuration / preset / program:
    DSL PluginConfigurationV1 parse/compile
    PresetMetaV1
    .soraotopreset
    factory presets
    Program Lists
    ProgramInfo metadata/attributes
    Pitch Names
    Unit selection
    explicit parameter values after preset/program selection
    song state and files (§70)

Realtime robustness:
    asset streaming
    latency / tail / PDC
    bypass
    deadline/fault isolation
    realtime-safe memory/locking rules
    deterministic EventId/random algorithms
    deterministic offline mode

Interoperability:
    Soraoto Deterministic CBOR Profile 1
    fixed struct layouts
    pointer/range/alignment rules
    forward compatibility
    VST 3.8.1 functional parity boundary
    conformance corpus/tests
```

上の規範の項目に、Draft v0.5で意図的に先送りしたものはない。

次は予約だけとし、曲に書くとコンパイルエラーとする。

```text
tab
strum
voicing C.barre = ...(コードの押さえ方の登録)
component
```

専用の画面とステートの検査では、次を確かめる。

```text
§69.2の文法と、§69.10の検査
アーカイブの上限、危険なパス、壊れたZIPの拒否
ステートのCBORとテキストの往復
片方のtargetのSET_STATEが、もう片方を変えない
.soraoto.userの有無と内容で、出力PCMが変わらない
SET_FILEを先に呼び、実体の作り直しで本体をコピーしない
editorの無限ループとtrapで、音が途切れない
canvasの命令の上限と、誤った命令の拒否
```

ライセンス(§24.3)の検査では、次を確かめる。

```text
ライセンスがないPluginと、SPDXの式の形でないものの拒否
descriptorが指す全文がアーカイブにないPluginの拒否
Pluginを動かさず、通信もせずに、名前と全文を文字のまま示すこと
```

合成器(§31.16)の検査では、次を確かめる。

```text
descriptorのrendererと/renderer/main.jsの片方だけのパッケージの拒否
信頼していない合成器を、追加のときも読み込みのときも動かさない
timelineがpositionの合成器への要求だけが、曲の中での位置を含む
timelineのないdescriptorをnoneとして扱うことと、決めていない値の拒否
テンポか拍子が途中で変わるフレーズと、pickupから始まるフレーズで、要求のテンポ、拍子、位置が曲と一致する
テンポを変えると、timelineがnoneでない合成器のフレーズだけを要求し直す
1つの音符の編集で、そのフレーズだけを要求し直す
phoneme_offsetsの値、範囲、数の検査と、ずれのない要求が空のphonemesを持つこと
phoneme_offsetsの編集で、そのフレーズだけを要求し直す
renderer.phonemesがtrueでない合成器に、ずれを送らない
要求のoutputsにない出力、同じ出力の2回目、長さや値の誤った出力の拒否
mainとauxの出力の音が、同じleadで揃うこと
auxの出力の一部だけを有効にしたとき、すべての出力の和が変わらないこと
返された音素の位置のうち、ない音符、抜けた番号、重なり、範囲の外を拒むこと
歌詞を読めない音符だけが無音になり、unreadの項目が届いて、フレーズが失敗にならないこと
unreadの誤った値と、unreadの音符の2つ目の項目を拒むこと
threadの数とメモリの方式で、出力PCMが変わらない
失敗、異常終了、無応答、無限ループ、有限でないサンプルのとき、そのフレーズだけが無音になり、ほかのtrackのPCMが変わらない
再生は始まりのフレーズを待ち、停止で待ちが終わる
書き出しは全フレーズを待ち、1つでも失敗すれば誤りになる
```

音源サーバー(§71)の検査では、次を確かめる。

```text
鍵のないサイトと、取り消したサイトを断る。HTTPで送った許可は効かない
オフにした回線では接続できず、WebRTCがオフの間、仲介サーバーにつながない
16 KiBを超える内容が、並べて送っても元のとおりに届く
圧縮した内容が元のとおりに戻り、小さくならない内容は圧縮されない
圧縮の壊れた内容と、大きさを偽った内容で、その呼び出しだけが失敗する
16ビット、24ビット、f32の音が、並べ替えの有無によらず同じサンプルに戻る
サンプルレートの変換と音量の適用が、§71.5の式と一致する
不可逆の音の長さと位置が元の音とそろい、lead、gain、サンプルレートの変換が正しく働く
決めていないビットレートと、壊れた不可逆の音で、その呼び出しだけが失敗する
不可逆で鳴らした後、可逆の音を選んだ書き出しが、可逆だけで作った書き出しと一致する
codecsにopusのないサーバーでは、可逆の音で鳴る
WebSocketでは、内容を圧縮せず、不可逆の音を頼まない
1つの実体の大きな内容と長い処理が、ほかの実体を待たせない
音源のプログラムが異常終了しても、サーバーとほかの音源が動き続ける
規約への同意のないダウンロードと、SHA-256の違うファイルを断る
サーバーがないとき、曲を編集でき、そのtrackだけが無音になり、戻ると鳴る
threadの数と共有メモリの有無で、同じ音を受け取ったときの出力PCMが変わらない
ためる長さで、鳴る音のPCMが変わらない
決めた長さの分がそろってから再生が始まる。自動では、再生より遅い合成器でも、始まった後に途切れない
回線の計測で送り受けする量が2,000,000バイトを超えず、示した量と一致し、途中でやめられる
process_modesにrealtimeのある音源だけで、音の確認にprocessが呼ばれる
音の確認で、押している間は鳴り続け、離すと減衰し、余韻の後にprocessの呼び出しが止まる
音の確認の音が、同じ音符、ステート、パラメータのrenderの音と、同じ音色で鳴り、トラックのエフェクトと音量が効く
流れる不可逆の音が、区画のつなぎ目で途切れず、遅れが2.5 msを超えて増えない
曲の大きな音を受け取っている間も、processの答えが先に届く
音源のウィンドウで鳴った音だけがWebSocketの回線に届き、無音の間とウィンドウを閉じた後は何も届かない
音源のウィンドウの音に、トラックのエフェクトと音量が効き、音の確認の音と同時に鳴る
曲の再生中に届いたウィンドウの音が、再生中にも、止めた後にも鳴らない
形の違うSOUNDを捨て、回線とほかの呼び出しが続く
WebRTCの回線では、音源のウィンドウを開けず、SOUNDが届かず、届いても鳴らない
できた音と音の確認の音が、ディスクに書かれない
できた音の量が上限を超えず、長く使っていない音から消え、持っている音からは音源を呼ばずに返る
```

ほかの端末からの接続(§71.9、§71.10)の検査では、次を確かめる。

```text
QRのURLを開いただけでは、どこにもつながらない
§71.9の鍵と暗号の例が、Hostとサーバーの両方で同じ値になる
握手の内容の書き換え、使い回し、順番の入れ替え、抜けで、握手が終わる
SDPのfingerprintと違う証明書の相手とつながらない
CONFIRMの前に切れた端末は登録されず、期限の中なら同じQRで登録できる
使用済みと期限切れのQRを断る
端末を取り消すと、その回線が切れ、前の登録用の鍵で登録できない
暗号化されていないrefuseで、保存した鍵が消えない
部屋の秘密を持たない相手が、部屋の主になれず、認証情報を受け取れない
登録コードのない部屋に、TURNの認証情報が渡らない
登録コードがないとき、中継を止められたとき、上限に達したときも、直接の接続ができる
登録コードを別の音源サーバーで使うと、前の音源サーバーが切断され、中継を使えなくなる
音源サーバーとHostの両方に、今月の使用量と上限が、仲介サーバーと同じ値で出る
中継の使用量を、部屋の主がいなくても仲介サーバーから受け取れ、認証情報は発行されない
許可の一覧、保存場所、中継の使用量を音源サーバーとの回線で得られず、許可を回線で取り消せない
認証情報の期限の前に取り直すと、期限の後も回線が続く
WebSocketとWebRTCで、可逆のとき、同じ要求から同じ音ができる
違うネットワークのIPv6のアドレスどうしの接続が、lanにならない
LANとインターネットで、それぞれの設定の圧縮が使われる
選んだ数の端末だけが同時につながり、同じPCの回線は数えられない
切れて10分以内につなぎ直した端末に、持っている音が返る。許可を取り消した端末の音は、すぐに消える
```

プラットフォーム固有の入れ物の仕組みも、Soraoto Plugin ABIではない。

```text
native VST3 binary loading
VST3 installation/search paths
native signing/notarization
iOS Inter-App Audio application embedding
```

それらは、HostかExternal Plugin Adapterの担当である。

汎用のHostの画面は、次から作れる。

```text
ParameterDescriptor
UnitDescriptor
ProgramListDescriptor
PresetMetaV1
RemoteRepresentationV1
PhysicalUIMapV1
```

音声、イベント、オートメーション、コントローラーの機能に、専用の画面は必要ない。

完全性の規則:

```text
if a normative cross-reference, schema type, ABI field,
state transition, wire representation, or VST3 3.8.1
functional target cannot be implemented without choosing
an unspecified semantic,
the specification is incomplete and must be revised.
```
