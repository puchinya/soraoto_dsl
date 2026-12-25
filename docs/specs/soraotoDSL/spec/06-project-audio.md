# プロジェクト / DAW / 音声 / 描画

**soraotoDSL:** Draft v0.5  
**状態:** 規範  
**最上位:** `../soraotoDSL.md`

章番号は全仕様で共有し、`§N.M`参照はファイル境界を越えて有効。

---

# 32. プロジェクト / 編曲

プロジェクトのソース:

```text
project {
    version: 1
    title: "My Song"

    allow_plugin_transport_control: false

    sample_rate: 48khz
    bit_depth: 24bit

    tempo: 124bpm
    meter: 4/4
    tuning: 440hz
}
```

プロジェクトの正規の設定:

```text
ProjectConfigV1 {
    version: UInt32 = 1
    title: String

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

`allow_plugin_transport_control=false` が default。
true の場合も Plugin transport request は project bounds / loop validity を満たす必要がある。

DSLのソースと、それが明示的にimportしたモジュールとassetが、Projectの正となる入力である。コンパイルすると、`ProjectConfigV1`、編曲のデータ、`Resolved Project IR`をメモリ上に作る。これらの値は一時的で、ソースから作り直す。Projectの保存、読み込み、復元の操作はなく、直列化したIRは実行環境を作る入力として使えない。ソースの読み込みとは、解析、コンパイル、assetの解決、新しい実行時のグラフの構築を意味する。診断用にIRを書き出すときは、使い捨ての確認用の出力とする。

## 32.1 時間軸の原点

編曲の正規の原点:

```text
1bar = MusicalTime 0/1
```

Pickup は負の `MusicalTime` を使用できる。

```text
pickup event:
    time < 0

normal bar 1:
    time = 0
```

Structure / bar numberingは常に bar 1 から開始し、pickup は bar index をずらさない。

## 32.2 構成

```text
structure {
    Intro    { bars: 8 }
    Verse.A  { bars: 16 }
    Chorus.A { bars: 16 }
    Verse.B  { bars: 16 }
    Chorus.B { bars: 16 }
    Outro    { bars: 8 }
}
```

各項目:

```text
StructureSectionV1 {
    name: String
    start_bar: UInt32
    bars: UInt32

    start: MusicalTime
    end: MusicalTime
}
```

規則:

```text
bars >= 1
start_bar is 1-based
section names are fully-qualified source names
duplicate section name -> compile error
sections do not overlap
declaration order = arrangement order
```

最初の区間:

```text
start_bar = 1
```

それに続く各区間:

```text
start_bar =
    previous.start_bar
    + previous.bars
```

`start/end` は Meter Map (§33.2) から解決する。

区間の参照:

```text
Verse.A
```

時間軸の位置を期待するとき:

```text
section start
```

区間の範囲:

```text
[section.start, section.end)
```

## 32.3 プロジェクトの終わり

`structure`があるとき:

```text
arrangement_end = final section end
```

arrangement_endより後に書かれた音符、クリップ、オートメーションは、コンパイルエラーとする。ただし、それを含む構文が、エフェクトや音声の余韻のために`allow_tail`を明示したときを除く。

`structure`がないとき:

```text
arrangement_end =
    maximum authored event/clip/automation endpoint
```

エフェクトの余韻は編曲の長さに含めず、描画の余韻の規則で扱う。

structureのない空のプロジェクトは、次とする。

```text
arrangement_end = 0
```

## 32.4 時間軸の位置の指定

位置を期待する文脈では、次を受け付ける。

```text
Nbar
Nbeat
Section.Name
```

意味:

```text
Nbar:
    N is integer >= 1
    start of the Nth meter bar

Nbeat:
    N >= 0
    N quarter-note beats from bar-1 origin

Section.Name:
    section start
```

長さとしての`bar`と、位置としての`Nbar`は、期待する型で区別する。期待する位置または長さの型がなく、曖昧な使い方は、コンパイルエラーとする。

---

# 33. テンポ / 拍子 / 調のMap

プロジェクトのスカラーの既定値:

```text
tempo: 124bpm
meter: 4/4
key: C.major
```

3つとも、時間軸のMapにできる。

## 33.1 Tempo Map

点の形:

```text
tempo {
    1bar: 120bpm
    33bar: 124bpm
}
```

ランプ:

```text
tempo {
    33bar -> 41bar {
        120bpm -> 128bpm
        curve: ease_in
    }
}
```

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

点`P: Xbpm`は、Pで始まり、次のテンポの点またはランプまで続く段階的な変化を意味する。最初の明示したテンポの項目より前の値は、プロジェクトのスカラーの`tempo`とする。

ランプの区間は半開とする。

```text
[start, end)
```

別の明示した項目がそこで始まらない限り、ランプの終わりの値は、`end`での段階の値になる。

重なるランプと、ランプの内部に置いた点は、コンパイルエラーとする。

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

構文:

```text
meter {
    1bar: 4/4
    33bar: 3/4
    41bar: 4/4
}
```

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

プロジェクトのスカラーの`meter`は、1小節目から最初の明示した変化まで適用する。

四分音符の拍で表した小節の長さ:

```text
bar_beats =
    numerator * 4 / denominator
```

小節の位置は順に解決し、Meter Mapだけに依存する。Tempo Mapには依存しない。

## 33.3 Key / Scale Map

標準のソース:

```text
key: C.major
```

Map:

```text
key {
    1bar: C.major
    17bar: A.minor
    33bar: D.dorian
}
```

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

Keyの点は段階的な変化である。有効な時間軸の位置ならどこに置いてもよく、小節の境界に限らない。

ローマ数字とナッシュビルの和声の解決では、各コードの開始で有効なKeyContextV1を使う。

Core Note DSLの相対半音の構文`+N/-N`は、Keyの影響を受けない。

---

# 34. Track / 音楽のクリップ

Track:

```text
track Lead {
    gain: -8db
    pan: 0.0

    instrument {
        SuperSynth {
            cutoff: 2khz
        }
    }

    Chorus.A {
        notes {
            @8:
            c5 . +2 +2 -3 .,
        }
    }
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

規則:

```text
track id unique
at most one primary instrument Plugin
instrument and shared_instrument are mutually exclusive
audio-only track may have no instrument
instrument Plugin must expose compatible event input + audio output
```

Trackのgain/panは、オートメーションできる、Hostの標準のパラメータとする。

## 34.1 区間に限った内容

トラックの中の区間のブロック:

```text
Chorus.A {
    ...
}
```

これは、範囲のある音楽のクリップと同じである。

```text
at:
    section.start

length:
    section.end - section.start

overflow:
    clip
```

含まれるイベントの時刻は、区間の開始からの相対とする。

内容が短いとき、区間の残りは無音とする。区間の終わりを越えるイベントは、イベントとクリップの方針に従って切る。

同じ区間を対象とする複数のブロックは、ソースの順に重ねる。

## 34.2 明示した音楽のクリップ

```text
clip Solo {
    at: 65bar
    length: 8bar

    notes {
        @16:
        c5 . -2 +4,
    }
}
```

正規の形:

```text
MusicalClipV1 {
    id: String
    at: MusicalTime

    length: MusicalDuration?

    overflow:
        clip
        allow_tail
        error

    events: List<TypedIRValueV1>
}
```

既定値:

```text
overflow = clip
```

`length`を省いたとき:

```text
length =
    max event end
```

長さを明示しない空のクリップは、コンパイルエラーとする。

イベントの相対位置:

```text
absolute_time =
    clip.at + event.relative_time
```

はみ出し:

```text
clip:
    truncate note/performance/automation events at clip end

allow_tail:
    event onset must be before clip end
    release/effect/audio tail may extend beyond clip end

error:
    any event endpoint > clip end -> compile error
```

## 34.3 トラックの重ね順

1つのトラックの中で重なるイベントの元は、Streamの正規の順序(§19.4)でまとめる。

同じ音声トラックの音声クリップは加算する。ただし、comping(§64.11)が1つのtakeだけを選ぶときを除く。

単音にするための暗黙の競合の解決は行わない。単音の動作は、受け取るInstrument PluginまたはPerformance Compilerが担当する。

## 34.4 共有音源

複数のTrackから1つの音源へ入力するには、`project`に名前付きの音源を宣言し、Trackから`instrument -> 名前`で指す。

```text
instrument Grand {
    SuperSynth { preset: concert_grand }
    gain: -6db
    effects { ... }
}

track RightHand {
    instrument -> Grand
    Verse { notes { @4: c5 e5 g5 e5, } }
}

track LeftHand {
    instrument -> Grand
    control piano.sustain: 1.0
    Verse { notes { @1: [c3 +7], } }
}

routing { Grand -> PianoBus }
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
        independent
}
```

`instrument: piano`とTrackの中の`instrument { ... }`は、そのTrack専用の実体を作る。同じ音源を書いても、自動的に共有することはない。

### 音の経路

共有音源は、Trackと同じ信号の流れ(§46.1)で、エフェクト、gain、pan/balance/width、send、main outputを持つ。`routing`、オートメーション、モジュレーション、サイドチェーンの元には、音源の名前を書く。

共有音源を指すTrackはイベントだけを出し、音声の出力を持たない。次はコンパイルエラーとする。

```text
in the track:
    gain / pan / stereo / effects / clip
    another instrument

elsewhere, naming the track:
    audio route or send, as source or target
    sidechain source
    automation or modulation other than the pedals
    stem render
```

Trackごとの音量の差は、ベロシティと強弱記号で表す。

共有音源をmain outputの経路やsendの先にすることは、コンパイルエラーとする。

### Trackごとに効くもの

| 項目 | 規則 |
|---|---|
| ミュートとソロ | そのTrackの音符だけを止める。ペダルは止めない |
| ピッチベンドと音符ごとの表情 | そのTrackの音符だけに効く |
| ペダル(`sustain`、`sostenuto`、`una_corda`、`half_pedal`) | 指している全Trackの値の最大を音源へ送る |
| その他の、音源全体に効くCC | コンパイルエラー。音源のオートメーションで書く |

ペダルとして扱うCCは64、66、67とする。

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

`merge`は、1つのTrackの中の音にも適用する。ミュート中のTrackの音は数えない。

省略したときは、音源が使うpreset(なければPlugin)の楽器の分類がピアノかエレクトリックピアノなら`merge`、それ以外は`independent`とする。

### グラフへの変換

共有音源は、音声のチャンネルを表す`TrackNodeV1`と、`role = instrument`の`PluginNodeV1`になる。指しているTrackは`output_layout = null`の`TrackNodeV1`になり、それぞれの`event_out`から、音源のイベント入力busへ`EventEdgeV1`でつなぐ。イベントは§42.14の順序で統合する。

---

# 41. 音声トラック / クリップ

```text
track VocalAudio {
    clip Verse {
        asset: asset("audio/verse.wav")
        at: Verse.A
    }
}
```

以下の全機能の normative semantics は §64。

```text
trim
clip gain
fade
loop
reverse
transpose
formant
warp
time stretch
slice
takes
comping
```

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

グラフのノードの安定した`id`が、Pluginの実体を識別する。Hostは`configuration`だけから実体を設定する。Pluginが持つ状態のキーや、不透明な状態のデータはない。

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

モノラルのTrack:

```text
pan: -0.2
```

ステレオ:

```text
stereo {
    balance: 0.0
    width: 0.9
}
```

Surround pan / ambisonic spatial operation は channel layout aware processor として表現する。

---

# 44. 標準のSidechain Component

```text
Sidechain {
    source: AudioSourceRef

    amount: Db
    threshold: Db = -24db

    attack: Time = 5ms
    release: Time = 120ms

    detector:
        peak | rms = rms
}
```

制約:

```text
amount <= 0db
```

Component は次を生成する。

```text
target
  -> Compressor.main

source
  -> Compressor.sidechain

Compressor:
    threshold = Sidechain.threshold
    ratio = 20
    knee = 6db
    attack/release = Sidechain values
    detector = Sidechain.detector
    max_reduction = abs(amount)
    mix = 1

Compressor
  -> target.output
```

`amount` は最大 ducking attenuation。

`source` bus は Compressor の `role: sidechain` input に接続する。

Sidechain route は PDC 対象。

---

# 45. 標準のStereoDelay Component

```text
import component StereoDelay from "std:components/stereo-delay"
```

props:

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

Component は standard Delay / EQ primitivesまたは同等contractの WASM Plugin nodeで graph を構築する。

---

# 46. 経路 / Send

主な経路:

```text
routing {
    Guitar -> GuitarBus
    Drums -> DrumBus

    GuitarBus -> Master
    DrumBus -> Master
}
```

Send:

```text
routing {
    Vocal -> VocalDelay {
        gain: -14db
        mode: post_fader
    }
}
```

## 46.1 信号の正規の流れ

Trackの音声の経路:

```text
source clips / instrument output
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

単純な形:

```text
A -> B
```

意味:

```text
A.main_audio_output
    -> B.main_audio_input
```

これは、Aのmain outputの経路を定める。

各Track/共有音源/Busのmain outputの経路は、最大1つとする。並列の経路にはsendを使う。

既定の経路:

```text
Track with no explicit main route:
    -> Master

Shared instrument with no explicit main route:
    -> Master

Track that points to a shared instrument:
    no audio route

Bus with no explicit main route:
    -> Master

Master:
    no default route
```

主な経路を明示すると、その元の既定の経路は使わない。

## 46.3 Send

sendのブロックを持つ経路:

```text
A -> B {
    gain: -12db
    mode: pre_fader
}
```

これはsendであり、Aの主な経路を**置き換えない**。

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
pre_fader:
    after source inserts
    before source gain/pan

post_fader:
    after source gain/pan
```

sendのgainは、取り出した後、先のbusで加算する前に適用する。

1つの元から複数のsendを許す。`(source,target,mode)`が完全に同じときは、別々のsend IDが必要である。なければ、重複した宣言としてコンパイルエラーとする。

## 46.4 明示したイベントの経路

プロジェクトの水準のイベントの経路には、次を使う。

```text
Source.events -> Target.events
```

これは、各ノードの主なEventBusを選ぶ。

Pluginが複数のイベントbusを公開するとき、高水準のDSLは、安定したbus IDを解決するComponentかAdapterを使わなければならない。変更できるbusの表示名を、プロジェクトの識別に使わない。

音声の端点とイベントの端点を直接つなぐことは、明示の変換ノードがない限り、向きを問わずコンパイルエラーとする。

## 46.5 サイドチェーン

サイドチェーンは、独立したエッジの種類とする。

高水準の正規の書き方:

```text
Sidechain {
    source: Kick
    target: Bass
}
```

次へ変換する。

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

オートメーションは、書かれた、パラメータの絶対値の曲線である。

点の形:

```text
automation Lead.gain {
    1bar: -12db
    8bar: -6db
}
```

区間のランプ:

```text
automation Lead.instrument.cutoff {
    Chorus.A {
        800hz -> 4khz
        curve: ease_in
    }
}
```

## 47.1 対象

オートメーションの対象は、ちょうど1つの型付きのパラメータへ解決する。

対応するもの:

```text
Host Track/Bus standard parameter
WASM Plugin ParameterDescriptor
External Plugin Adapter parameter
```

Pluginのパラメータには、次が必要である。

```text
automation = sample_accurate
```

`automation = none`ならコンパイルエラーとする。

Track/Busの標準のパラメータ:

```text
gain
pan
balance
width
mute
```

これらは、サンプル精度の、Hostのパラメータとする。共有音源(§34.4)も同じパラメータを持つ。

## 47.2 書かれた曲線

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

曲線を明示しない点の構文では、次を使う。

```text
numeric parameter:
    linear

bool / enum / int-discrete:
    step
```

最初の点より前:

```text
static/current parameter value
```

最後の点より後:

```text
last automation value
```

同じ時刻に書かれた点:

```text
later source declaration wins
```

独立に書かれたランプの区間が、同じ対象で重なることは、コンパイルエラーとする。

## 47.3 区間のランプの省略形

```text
Section.Name {
    A -> B
    curve: C
}
```

正確に次を意味する。

```text
point at Section.start:
    value A

point approaching Section.end:
    value B

curve C over [start,end)
```

`Section.end`で、Bが保持する値になる。

離散のパラメータでは、AとBの値が異なるランプの省略形を使えない。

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

例:

```text
modulation Lead.instrument.cutoff {
    source: lfo {
        shape: sine
        rate: 1/8
        phase: 0.0
    }

    amount: 500hz
}
```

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

ソース:

```text
lfo {
    shape: sine
    rate: 1/8
    phase: 0
}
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
envelope {
    attack: 10ms
    decay: 100ms
    sustain: 0.7
    release: 200ms
}
```

Schema:

```text
EnvelopeSourceV1 {
    attack: Time
    decay: Time
    sustain: Norm
    release: Time
}
```

これは、持ち主のトラックの音符のStreamで駆動する、全体で1つのADSRである。

```text
first active NoteOn:
    start/retrigger attack from current envelope value

additional NoteOn while notes active:
    retrigger attack from current value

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

時間はすべて0以上とする。音符やイベントのStreamを持たないトラックは、このエンベロープを使えない。

## 48.4 参照による元

```text
ref {
    source: SomeControlNode
    output: "mod"
}
```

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

# 51. Asset / 束縛 / 利用者の型

## 51.1 Assetの宣言

```text
assets {
    Vocal = "audio/vocal.wav"
    Kick = "samples/kick.wav"
}
```

ソースのパスは、宣言したモジュールのフォルダからの相対で解決する。プロジェクトが外部のassetの最上位を明示的に許可しない限り、プロジェクトの最上位の中にとどまらなければならない。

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
    source binding name when one exists
```

PluginのURIの正規の形:

```text
asset://<64-lowercase-hex-sha256>
```

バイト列が変わらなければ、Projectを移動してもassetの識別は変わらない。

## 51.2 コンパイル時の関数`asset()`

```text
asset(path: String) -> AssetRef
```

`path`の解決には、`assets {}`の宣言と同じ規則を使う。

```text
relative to declaring module
normalized inside project root
external root only when explicitly granted
```

コンパイラ:

```text
1. resolves file
2. reads exact bytes
3. computes SHA-256
4. registers/deduplicates AssetEntryV1 by content hash
5. returns AssetRef
```

異なるソースのパスから参照しても、内容が同じなら、`sha256`による識別は同じである。

`asset()`は次のとおりとする。

```text
compile-time only
pure with respect to the declared project filesystem snapshot
```

プロジェクトのコンパイル入力のdigestには、解決したすべてのassetの内容のハッシュを含める。そのため、キャッシュの有効性は、時計やファイルの時刻に依存しない。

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

適合するsoraotoDSLの実装は、すべて次に対応する。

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

資源を持つPlugin:

```text
import plugin SuperSynth
from "./plugins/SuperSynth.soraotoplug"
```

単独のバイナリ:

```text
import plugin TinySynth
from "./plugins/tiny-synth.wasm"
```

Bundle:

```text
import plugin SuperSynth
from "./Suite.soraotobundle#net.vendor.super-synth"
```

パッケージの形式とdigestは§22.1とする。

## 51.7 変更できない束縛

```text
let ROOT = c4
let BPM = 124bpm
```

`let`の初期値は、コンパイル時に純粋で、評価できなければならない。束縛は変更できず、推論した型は束縛のscopeの間固定する。

## 51.8 利用者の型

```text
struct ChordSpec {
    root: Pitch
    intervals: List<Interval>
}
```

```text
enum Articulation {
    Normal
    Staccato
    Legato
}
```

利用者の型の識別:

```text
<normalized-module-uri>::<type-name>
```

Structのフィールドの順序は、ソースを調べるときは宣言の順とする。CBORのrecordの並びは、§61のmapのキーの順序に従う。

`Hashable`が使う、Enumのwireの識別:

```text
type:
    fully-qualified type identity

case:
    source case name
```

---

# 52. 描画 / 書き出し

## 52.1 WAVの描画

```text
render Main {
    format: wav
    sample_rate: 48khz
    bit_depth: 24bit
    normalize: false
}
```

Schema:

```text
RenderWavV1 {
    name: String

    sample_rate: Hz
    bit_depth: BitDepth

    normalize: Bool = false
    dither_seed: UInt64 = 0

    tail_limit: Time = 10s
}
```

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

## 52.2 WAVのサンプルの形式

```text
16bit:
    signed little-endian PCM

24bit:
    signed little-endian PCM

32bit:
    IEEE-754 little-endian float
```

入れ物:

```text
RIFF/WAVE when file fits RIFF 32-bit chunk limits
RF64 automatically when it does not
```

3チャンネル以上の標準のスピーカー配置では、WAVE_FORMAT_EXTENSIBLEと、`ChannelLayout`のチャンネル順を使う。

アンビソニックスと独自の配置では、チャンネル順をProject IRの順のままとし、`soraoto`のメタデータのchunkに、Deterministic CBORのChannelLayoutを保存する。

## 52.3 正規化

```text
normalize: false
    no gain normalization

normalize: true
    sample-peak normalize so max absolute sample = -1.0 dBFS
```

無音は無音のままとし、gainを掛けない。

正規化のgainは、Masterの処理の後、整数のディザーと量子化の前に適用する。

## 52.4 整数の量子化 / ディザー

16/24ビットの出力では、決定的なTPDFディザーを使う。

`(channel, sample_index)`ごとに次とする。

```text
u1 = rand(dither_seed, ("wav-dither", channel, sample_index, 0))
u2 = rand(dither_seed, ("wav-dither", channel, sample_index, 1))

tpdf = u1 - u2
```

1 LSBのピークツーピークの大きさ:

```text
quantized_input =
    sample + tpdf * one_lsb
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

```text
render Stems {
    tracks: [Drums, Bass, Lead, Vocal]
    format: wav
}
```

ステムを取り出す既定の位置:

```text
post_fader
pre_main-routing
```

したがって、各Trackのステムは次を含む。

```text
source/instrument
track inserts
track gain/pan
```

次は含まない。

```text
shared downstream Bus effects
Master effects
other Track signals
```

共有音源(§34.4)のステムは、音源の名前で指定する。共有音源を指すTrackは音声を持たないため、ステムに指定するとコンパイルエラーとする。

処理後のBusのステムを描画するには、そのBusを明示的に挙げる。

各ステムのファイルは同じ開始と終了のサンプルの範囲を使い、サンプル単位で揃う。

## 52.6 MIDIの書き出し

```text
export midi {
    tracks: [Piano, Bass, Drums]

    ppq: 960
    mpe: auto
}
```

ABIに依存しない書き出しの形式:

```text
Standard MIDI File Type 1
MIDI 1.0 channel voice messages
```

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
    Set Tempo meta events
    Time Signature meta events
    Key Signature meta events when representable
```

テンポのランプは、拍から時刻へ復元した位置の誤差が次になるよう、テンポのメタイベントへ標本化する。

```text
<= 0.5 ms
```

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

それらのフィールドは、soraotoのネイティブのProject/Performance IRか、明示した拡張のMIDI/DAW Adapterの形式だけで使える。

利用者がそのようなAdapterや書き出しの方針を明示的に選ばない限り、MIDIの書き出しで、表示用の`surface`を`reading`に置き換えてはならない。

## 52.9 決定的なオフライン描画

次のとき:

```text
render {
    deterministic_dsp: true
}
```

Hostは、§60.3の決定的なDSPの条件を適用する。

時刻を含む出力のメタデータは、省くか、プロジェクトの明示したメタデータから固定しなければならない。現在の時計の時刻が、音声のバイト列や、決定的な描画のdigestに影響してはならない。

---

# 53. GUI / AIによる編集

```text
GUI / AI
   ↓
AST edit
   ↓
Dependency invalidation
   ↓
Incremental compile
   ↓
Performance IR / Timeline / Graph IR
```

生成イベントは provenance を保持。

直接編集:

```text
Detach
Expand
```

Detach 後は元 Harmony / Pattern / Component への自動追従を停止する。

WASM Plugin の GUI editor はこの仕様外だが、Host は descriptor / parameter metadata から generic parameter UI を構築できる。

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

random 系は seed 必須。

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

§41 の Audio Clip 概念を具体化する。

## 64.1 クリップのschema

```text
AudioClip {
    asset: AssetRef

    at: MusicalTime
    length: MusicalDuration?

    source_start: Time = 0s
    source_end: Time?

    gain: Db = 0db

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
            "kind": "warp"
        }

    warp_markers: List<WarpMarker> = []

    loop: LoopSpec?

    fade_in: FadeSpec?
    fade_out: FadeSpec?

    slices: List<SliceMarker> = []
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

warp marker の source coordinate は reverse 後の source coordinate へ変換してから適用。

## 64.5 タイムストレッチ

比率:

```text
output_duration =
    source_duration * ratio
```

`ratio > 0`。

pitch を維持する。

`transpose` は stretch 後に別処理。

## 64.6 ワープ

```text
WarpMarker {
    source: Time
    target: MusicalDuration
}
```

最低2 marker。

厳密な条件:

```text
source strictly increasing
target strictly increasing
first marker:
    source = source region start
    target = 0 beats

last marker:
    source = source region end
    target = desired stretched clip duration
```

marker 間は source-time -> target-time の piecewise linear map。

音声 algorithm は transient preserving stretch を使用してよいが mapping error は:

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

transpose だけ指定した場合 formant保持が default。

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

クロスフェード:

```text
0 <= crossfade <= loop_length / 2
```

等パワーのクロスフェードとする。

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

フェードアウトでは`u = remaining / duration`を使い、gainを1から0へ動かす。

フェードインとフェードアウトの重なり:

```text
both gains multiply
```

## 64.10 スライス

```text
SliceMarker {
    id: String
    source: Time
}
```

厳密な昇順とする。

スライスの再生:

```text
slice("verse", index: 3)
```

は `[marker3, marker4)`。
last slice は source_end まで。

## 64.11 テイク / Comping

```text
TakeLane {
    id: String
    clips: List<AudioClip>
}

CompRegion {
    at: MusicalTime
    length: MusicalDuration
    take: String
    take_offset: Time
    crossfade: Time
}
```

CompRegion は destination timeline 上で overlap 不可。

隣接 region の take が異なる場合:

```text
crossfade default = 5ms
```

等パワーとする。

Comping 後の結果は通常の AudioClip stream として downstream graph に入る。

## 64.12 描画の品質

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
