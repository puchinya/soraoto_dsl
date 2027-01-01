# WASM PluginのリアルタイムABI / wireのschema

**Soraoto DSL:** Draft v0.5  
**状態:** 規範  
**最上位:** `../soraotoDSL.md`

章番号は全仕様で共有し、`§N.M`参照はファイル境界を越えて有効。

---

# 29. リアルタイムABIのメモリ配置

すべての pointer は、その Plugin に渡した `env.memory`(§22.2.1)への **u32 byte offset**。

全 multi-byte scalar は WebAssembly little-endian。

Host は全 range を自分で確保し、§29.1 の alignment を満たす。

## 29.0 ABIの定数 / フラグのビット

### SoraotoAudioBusBufferV1.flags

ABI 1.0:

```text
0
```

全 bit reserved。Host / Plugin は 0 を書く。

### SoraotoRealtimeEventV1.flags

ABI 1.0:

```text
bit 0   LIVE_INPUT
bit 1   GENERATED
bits 2..15 reserved
```

### SoraotoProcessContextV1.valid_flags

```text
bit 0   CONTINUOUS_SAMPLE_VALID
bit 1   MUSICAL_POSITION_VALID
bit 2   BAR_POSITION_VALID
bit 3   TEMPO_VALID
bit 4   TIME_SIGNATURE_VALID
bit 5   CYCLE_VALID
bit 6   SYSTEM_TIME_VALID
bit 7   SMPTE_VALID
bit 8   CLOCK_VALID
bit 9   CHORD_VALID
bit 10  SCALE_VALID
bit 11  PRESENTATION_LATENCY_VALID
bit 12  CHANNEL_CONTEXT_VALID
bits 13..31 reserved
```

### SoraotoProcessContextV1.state_flags

```text
bit 0   PLAYING
bit 1   RECORDING
bit 2   LOOPING
bit 3   OFFLINE
bit 4   TRANSPORT_DISCONTINUITY
bit 5   AUTOMATION_READ
bit 6   AUTOMATION_WRITE
bit 7   PREFETCH
bits 8..63 reserved
```

### SoraotoAssetRequestV1.flags

```text
bit 0   PREFETCH
bit 1   HIGH_PRIORITY
bits 2..31 reserved
```

### SoraotoProcessBlockV1.flags

ABI 1.0:

```text
bit 0   END_OF_STREAM
bits 1..31 reserved
```

`END_OF_STREAM` は offline/source end を示し、Plugin は新規 input がないことを知る。

### SoraotoProcessBlockV1.process_status_flags

```text
bit 0   WANTS_SLEEP
bits 1..31 reserved
```

## 29.0.1 ポインタと個数の妥当性

`SoraotoProcessBlockV1` から到達する全 pointer/count pair に共通:

```text
count/size/capacity == 0:
    pointer may be 0 or valid aligned non-zero pointer
    receiver must not dereference

count/size/capacity > 0:
    pointer must be non-zero
    entire range must be inside current env.memory

range arithmetic:
    checked unsigned arithmetic
    wraparound is invalid
```

配列のバイト数:

```text
count * sizeof(element)
```

UInt32をあふれてはならず、範囲内になければならない。

Hostが渡す入力の範囲は、出力またはin-placeの音声と明記されていない限り、Pluginの意味からは読み取り専用とする。

Pluginは次へ書き込んではならない。

```text
input event array
input parameter array
ProcessContext
asset completion array
input blob
```

Hostは、`soraoto_plugin_process`の実行中に、ProcessBlockに関係するメモリを変更してはならない。

出力の配列とblobは、現在の処理の呼び出しの間だけ、Pluginが書き込める。

Hostが作った不正なポインタ、範囲、整列: HostのABI違反とする。Pluginの動作は定めない

Pluginが作った不正な出力の個数や範囲: Pluginの障害とする

## 29.1 SoraotoAudioBusBufferV1 — 32バイト

```text
offset size field

0      4   bus_id: u32
4      4   channel_count: u32
8      4   channels_ptr: u32
12     4   flags: u32
16     8   silence_mask: u64
24     8   reserved: u64
```

`channels_ptr` は:

```text
u32[channel_count]
```

各 pointer は `num_frames` 個の `f32` または `f64` planar sample buffer。

整列:

```text
channels_ptr table:
    4-byte aligned

each audio sample buffer:
    at least 16-byte aligned

struct arrays:
    at least 8-byte aligned
```

Host が提供する pointer がこの alignment を満たさない場合 Host ABI violation。

最大 `channel_count = 64`。

`silence_mask`のビットN:

```text
1 -> channel N は全 sample 0 と Host/Plugin が保証
0 -> silence guarantee なし
```

Plugin は output の `silence_mask` を process 後に更新する。

## 29.2 in-place処理

`supports_in_place == true` の場合、Host は同一 channel buffer pointer を input/output に使用できる。

Plugin は alias を正しく処理しなければならない。

false の場合 Host は distinct buffer を提供する。

## 29.3 SoraotoParameterPointV1 — 24バイト

```text
0    4   parameter_id: u32
4    4   sample_offset: u32
8    8   normalized_value: f64
16   8   gesture_id: u64
```

input は:

```text
(sample_offset, parameter_id)
```

の昇順。

同一 `(sample_offset, parameter_id)` は 1 個に coalesce し、最後の authored value を使用する。

## 29.4 パラメータの補間

`step`:

```text
sample_offset で即時切替
```

`linear`:

```text
隣接 parameter point 間を normalized domain で linear interpolation
```

block 開始時の初期値は前 block 最終値。

曲線 Automation は Host が sample grid 上で exact evaluation し、線形で表現できない区間は必要数の point へ lower する。

capacity を超える場合:

```text
Host は block を sub-block に分割する
```

point を捨ててはならない。

Plugin output `SoraotoParameterPointV1` は:

```text
read_only meter update
Plugin-originated writable parameter update
```

に使用する。

input automation point は:

```text
gesture_id = 0
```

Plugin が linked parameter edit を生成する場合:

```text
gesture_id != 0
```

同一 editing session に属する複数 parameter point は同じ `gesture_id` を使用する。

Host は output point を current parameter snapshot に反映する。
`PARAM_GESTURE_BEGIN/END` と同じ gesture_id に属する writable change だけを automation-recording edit session として扱う。

## 29.5 SoraotoModulationBufferV1 — 16バイト

```text
0   4   parameter_id: u32
4   4   values_ptr: u32
8   4   depth_norm: f32
12  4   reserved: u32
```

`values_ptr`:

```text
f32[num_frames]
```

各 sample:

```text
-1.0 .. +1.0
```

最終 normalized value:

```text
final =
    clamp(
        automated_base
        + modulation_sample * depth_norm,
        0,
        1
    )
```

同一 parameter への複数 modulation source は Host が加算し、1 buffer に合成してから渡す。

### 制御レートのモジュレーション

descriptor:

```text
{
    "kind": "control",
    "max_quantum_samples": UInt32
}
```

検査:

```text
max_quantum_samples >= 1
PluginConfig.control_quantum_samples >= 1
```

Host は:

```text
quantum =
    min(
        Plugin max_quantum_samples,
        PluginConfig.control_quantum_samples
    )
```

ごとに modulation を sample し、最終 normalized value を `SoraotoParameterPointV1` へ lower する。

### オーディオレートのモジュレーション

descriptor:

```text
{
    "kind": "audio"
}
```

Host は `SoraotoModulationBufferV1` を渡す。

`modulation.kind = "none"` への DSL modulation は compile error。

## 29.6 SoraotoRealtimeEventV1 — 64バイト

共通のヘッダー:

```text
0    2   kind: u16
2    2   flags: u16
4    4   size: u32 = 64
8    4   bus_id: u32
12   4   sample_offset: u32
16   8   event_id: u64
24  40   payload
```

イベントの`flags`:

```text
bit 0   LIVE
bits 1..15 reserved = 0
```

`LIVE`:

```text
Host input:
    event originates from live/user/device input rather than deterministic timeline playback

Plugin output:
    may be set only when the output event is causally derived from a live input event
    or from an explicitly live Plugin source

offline render:
    Host input LIVE = 0
```

Hostは、後段の意味で使える場所へ`LIVE`を渡し、保つ。このフラグは、サンプルの順序、音符の識別、liveでないProjectの再生の決定性を変えない。

`event_id` は realtime `note_id` として note life cycle 間で維持する。

識別の範囲:

```text
event_id uniqueness:
    one active EventBus stream

Host input:
    Host guarantees no duplicate active note id on the same bus

Plugin output:
    Plugin guarantees no duplicate active note id on the same output bus

cross-bus:
    same numeric event_id allowed
```

Host が output event を別 Plugin へ route する場合、`(source instance, source bus, event_id)` から destination bus-local `event_id` へ remap する。

標準の種類:

```text
1   NOTE_ON
2   NOTE_OFF
3   NOTE_EXPRESSION
4   CONTROLLER
5   PROGRAM_CHANGE
6   MIDI1
7   MIDI2_UMP
8   CUSTOM
9   PARAM_GESTURE_BEGIN
10  PARAM_GESTURE_END
11  NOTE_EXPRESSION_INT
12  NOTE_EXPRESSION_TEXT
13  CHORD
14  SCALE
15  SYSEX
16  DATA
17  VOCAL_LYRIC
18  VOCAL_PHONEME
```

### NOTE_ON / NOTE_OFFの内容

```text
24   8   pitch_semitones: f64
32   4   velocity: f32
36   4   unit_id: u32
40   2   channel: u16
42   2   reserved
44   4   articulation_id: u32
48   4   length_samples_hint: u32
52  12   reserved
```

音高の目盛り:

```text
C-1 = 0.0
C4  = 60.0
A4  = 69.0
```

fractional semitone を許可。

`channel = 0xffff` は channel-less native soraoto-note-v1。

NOTE/OFFの検査:

```text
pitch_semitones:
    finite Float64

velocity:
    finite Float32
    0..1

unit_id:
    existing Unit
    must equal:
        channel_unit_override[channel] when an explicit channel override exists
        otherwise EventBusDescriptor.unit_id

channel:
    explicit index < EventBusDescriptor.channel_count
    or 0xffff

articulation_id:
    0 or existing ArticulationDescriptor.id

length_samples_hint:
    NOTE_ON:
        0 = unknown / not supplied
        >0 = expected note duration from this NoteOn sample

    NOTE_OFF:
        must be 0
```

`length_samples_hint`は参考値だが、0でなければサンプル単位で正確である。NOTE_OFFは引き続き必要で、実際の音符の終わりはNOTE_OFFが決める。

実際のNOTE_OFFが参考値と異なるとき:

```text
Plugin must follow NOTE_OFF
Host/Plugin may use the hint only for planning/envelope/lookahead
```

`NOTE_ON`では:

```text
event_id != 0
no currently-active note with same event_id on this bus
```

`NOTE_OFF`では:

```text
event_id identifies an active note on this bus

pitch_semitones
unit_id
channel
articulation_id

must equal the corresponding NOTE_ON values

length_samples_hint:
    ignored for matching and must be 0 on NOTE_OFF
```

`NOTE_OFF.velocity`は離鍵のベロシティである。その音符への同じサンプルのNoteExpressionイベントは、§29.7により、NOTE_OFFの前に並べる。NOTE_OFFを処理した後、その音符のIDは直ちに無効になる。

### NOTE_EXPRESSIONの内容

```text
24   4   expression_id: u32
28   4   unit_id: u32
32   8   value: f64
40  24   reserved
```

### CONTROLLERの内容

```text
24   4   controller_id: u32
28   2   channel: u16
30   2   group: u16
32   8   value: f64
40  24   reserved
```

`soraoto-note-v1` では:

```text
controller_id:
    ControllerDescriptorV1.id

value:
    finite normalized 0..1

channel:
    0xffff = channel-less
    otherwise < active EventBusDescriptor.channel_count

group:
    0xffff = no group
    otherwise 0..15 for MIDI-group-addressed semantic mappings
```

`controller_id=0` / 未登録 ID は ABI error。

### PROGRAM_CHANGEの内容

```text
24   4   program_list_id: u32
28   4   program_id: u32
32   4   unit_id: u32
36  28   reserved
```

PROGRAM_CHANGEの検査:

```text
program_list_id/program_id:
    existing pair

unit_id:
    existing Unit
    ProgramListDescriptor.unit_id must equal unit_id
```

既定の、または上書きしたUnitが`unit_id`と合わないEventBusでProgram changeを受け取ったときは、黙って別の宛先へ回さず、不正なイベントとする。

### MIDI1の内容

```text
24   1   len: u8
25   3   data[3]
28  36   reserved
```

### MIDI2_UMPの内容

```text
24   1   word_count: u8
25   3   reserved
28  16   words[4]: u32
44  20   reserved
```

### CUSTOMの内容

```text
24   4   custom_type_id: u32
28   4   blob_offset: u32
32   4   blob_len: u32
36  28   reserved
```

`blob_offset` は `ProcessBlock.input_blob_ptr` / `output_blob_ptr` からの byte offset。

`CUSTOM.custom_type_id` は selected `custom:<reverse-dns-id>` dialect 内だけで意味を持つ Plugin-defined UInt32。
Host は値を解釈せず、同じ custom dialect の edge 上だけ opaque transport する。

### PARAM_GESTURE_BEGIN / PARAM_GESTURE_ENDの内容

```text
24   8   gesture_id: u64
32   4   primary_parameter_id: u32
36  28   reserved
```

検査:

```text
gesture_id != 0

primary_parameter_id:
    existing writable ParameterDescriptor.id
    or 0 when the gesture intentionally has no single primary parameter
```

Host は同一 gesture_id の BEGIN〜END を1 linked editing sessionとして扱う。
複数 parameter の `SoraotoParameterPointV1.gesture_id` が同一であれば1 undo/automation edit unit。

グループでの編集の時刻:

```text
session timestamp =
    absolute project sample corresponding to PARAM_GESTURE_BEGIN.sample_offset

all writable parameter points with the same gesture_id:
    belong to that same edit/undo transaction
    even when they occur at later samples/blocks before END
```

これは、VSTの`startGroupEdit/finishGroupEdit`の時刻のまとめと同等の機能である。

入れ子:

```text
same gesture_id BEGIN while already active:
    invalid

END for inactive gesture_id:
    invalid

different gesture_id sessions:
    may overlap only when their parameter sets are disjoint
```

有効な2つの操作が、同じパラメータへ書こうとしたとき:

```text
Plugin output validation error
```

gesture_id がない output change は meter/state update であり automation recording edit ではない。

### NOTE_EXPRESSION_INTの内容

```text
24   4   expression_id: u32
28   4   unit_id: u32
32   8   value: i64
40  24   reserved
```

### NOTE_EXPRESSION_TEXTの内容

```text
24   4   expression_id: u32
28   4   unit_id: u32
32   4   blob_offset: u32
36   4   blob_len: u32
40  24   reserved
```

表情のイベントの検査:

```text
event_id:
    active note on same EventBus

expression_id:
    existing NoteExpressionDescriptor.id

unit_id:
    equals NoteExpressionDescriptor.unit_id

NOTE_EXPRESSION:
    descriptor.value.kind = numeric
    value finite
    descriptor.value.min <= value <= descriptor.value.max

NOTE_EXPRESSION_INT:
    descriptor.value.kind = integer
    descriptor.value.min <= value <= descriptor.value.max

NOTE_EXPRESSION_TEXT:
    descriptor.value.kind = text
    blob is valid UTF-8 NFC
```

次のとき:

```text
descriptor.value.flags.one_shot = true
```

表情のイベントは、その音符のNoteOnと同じサンプルの位置になければならない。同じ`(event_id, expression_id)`への後からの更新は不正とする。

`bipolar` / `absolute`は意味のメタデータだけで、バイナリの内容の配置を変えない。

`blob_len=0`の`NOTE_EXPRESSION_TEXT`は、値がないことではなく、空のUTF-8文字列を意味する。

標準の表情の制約:

```text
id 2 pressure:
    numeric range must include 0..1 semantics

id 3 timbre:
    numeric range must include 0..1 semantics

id 5 pan:
    bipolar=true

id 9 text:
    value.kind=text

id 10 phoneme:
    value.kind=text
```

標準のIDに矛盾する値の種類を割り当てたdescriptorを、Hostは拒否してよい。

### VOCAL_LYRICの内容

`VOCAL_LYRIC`は、次の方言を選んだときだけ有効である。

```text
soraoto-vocal-v1
```

対象は音符とする。

```text
24   8   lyric_group_id: u64
32   4   surface_blob_offset: u32
36   4   surface_blob_len: u32
40   4   reading_blob_offset: u32
44   4   reading_blob_len: u32
48   4   language_blob_offset: u32
52   4   language_blob_len: u32
56   2   melisma_index: u16
58   2   melisma_count: u16
60   4   lyric_flags: u32
```

`event_id`は、同じEventBusの有効な音符を示す。

`lyric_group_id`は、正規の`VocalLyricV1.lyric_unit_id`を、Hostのセッションの中で、衝突なく0以外の値へ対応させたものである。ハッシュを切り詰めるだけの方法は禁止する。

文字列のblobは、すべてUTF-8 NFCとする。

検査:

```text
reading non-empty
language = canonical BCP 47 tag or "und"
melisma_count >= 1
melisma_index < melisma_count
```

`lyric_flags`:

```text
bit 0   WORD_BOUNDARY_AFTER
bit 1   PHRASE_START
bit 2   PHRASE_END
bits 3..31 reserved = 0
```

このイベントは、関連するNOTE_ONと正確に同じサンプルに置く。

### VOCAL_PHONEMEの内容

`VOCAL_PHONEME`は`soraoto-vocal-v1`でだけ有効で、対象は音符とする。

```text
24   4   phoneme_blob_offset: u32
28   4   phoneme_blob_len: u32
32   4   alphabet_blob_offset: u32
36   4   alphabet_blob_len: u32
40   4   duration_samples_hint: u32
44   4   phoneme_index: u32
48   4   phoneme_count: u32
52  12   reserved
```

検査:

```text
event_id:
    active note on same EventBus

phoneme:
    UTF-8 NFC, non-empty

alphabet:
    "ipa" or vendor:<reverse-dns-id>:<alphabet>

phoneme_count >= 1
phoneme_index < phoneme_count
```

`sample_offset`は、音素の開始のサンプルである。

`duration_samples_hint`:

```text
0  = unknown/unavailable
>0 = expected phoneme duration from sample_offset
```

音符の長さが分かっている、§63.13の正規の音素では:

```text
start =
    note_start_sample
    + round_ties_even(note_duration_samples * phoneme.start)

end =
    note_start_sample
    + round_ties_even(note_duration_samples * phoneme.end)

duration_samples_hint =
    max(0, end - start)
```

複数の音素の境界が1つのサンプルへ丸められたときは、正規の音素の番号の順序を保つ。実際の音符の終わりは、引き続きNOTE_OFFが決める。

### CHORDの内容

```text
24   1   root_pitch_class: u8
25   1   bass_pitch_class: u8
26   2   pitch_class_mask: u16

28   4   chord_kind_id: u32

32   4   name_blob_offset: u32
36   4   name_blob_len: u32

40   4   detail_blob_offset: u32
44   4   detail_blob_len: u32

48  16   reserved
```

ABI 1.0:

```text
root_pitch_class:
    0..11

bass_pitch_class:
    0..11

pitch_class_mask:
    bits 0..11 = C..B
    bits 12..15 = 0
    root bit must be set

chord_kind_id:
    0
```

`name`:

```text
UTF-8 NFC display/source chord symbol
name_blob_len = 0 when unavailable
```

構造の詳細は、Deterministic CBORで表す。

```text
ChordRealtimeDetailV1 {
    format: UInt32 = 1
    tones: List<ChordToneV1>
}
```

`ChordToneV1`のschemaと正規の順序は§13が定める。

検査:

```text
detail_blob_len > 0:
    decoded tones derive exactly:
        root_pitch_class
        pitch_class_mask

detail_blob_len = 0:
    chord has pitch-set-only realtime semantics
    structural degree helpers are unavailable to receiver
```

Soraotoの正規の`ChordEvent`から変換したCHORDイベントでは、Hostは`ChordRealtimeDetailV1`を出さなければならない。根音とマスクしか知らないExternal Adapterは、`degree=null`の構成音を持つ詳細を出しても、詳細を省いてもよい。

`detail_blob_offset/detail_blob_len`と名前の位置は、ほかのイベントのblobの参照と同じ、入出力のblobの基準を使う。

### SCALEの内容

```text
24   1   root_pitch_class: u8
25   1   reserved0
26   2   pitch_class_mask: u16
28   4   scale_kind_id: u32
32   4   name_blob_offset: u32
36   4   name_blob_len: u32
40  24   reserved
```

ABI 1.0:

```text
root_pitch_class:
    0..11

pitch_class_mask:
    bits 0..11 = C..B
    bits 12..15 = 0
    root bit must be set

scale_kind_id:
    0
```

`root_pitch_class + pitch_class_mask` が canonical scale meaning。
name は UTF-8 NFC display metadata。
non-zero scale_kind_id は ABI 1.0 invalid/reserved。

### SYSEXの内容

```text
24   4   blob_offset: u32
28   4   blob_len: u32
32  32   reserved
```

任意長 MIDI 1 SysEx。

### DATAの内容

```text
24   4   data_type_id: u32
28   4   blob_offset: u32
32   4   blob_len: u32
36  28   reserved
```

HostとPluginが交渉した、独自のバイナリのイベント。

`data_type_id` も selected custom dialect 内の Plugin-defined UInt32。
`CUSTOM` は semantic event record、`DATA` は opaque binary recordとして使い分ける。

input blob offset は `input_blob_ptr` 基準。
output blob offset は `output_blob_ptr` 基準。

## 29.7 イベントの順序

Hostの入力イベントは、次で並べる。

```text
1. sample_offset
2. note-lifecycle dependency
3. canonical kind priority
4. source edge/source order
5. event_id
```

### 音符のライフサイクルの依存

同じ`(bus_id, event_id, sample_offset)`について:

```text
if note is inactive entering the sample and NOTE_ON exists:
    NOTE_ON
    -> VOCAL_LYRIC
    -> VOCAL_PHONEME
    -> NOTE_EXPRESSION / INT / TEXT
    -> NOTE_OFF if a zero-sample note termination is explicitly present

if note is active entering the sample:
    VOCAL_PHONEME
    -> NOTE_EXPRESSION / INT / TEXT
    -> NOTE_OFF
```

したがって:

```text
Note Expression at the same sample as NOTE_ON:
    after NOTE_ON

Note Expression at the same sample as NOTE_OFF:
    before NOTE_OFF
```

あるサンプルに入る時点で有効な音符のIDを、同じサンプルの別のNOTE_ONで使い回してはならない。新しい音符は、別の`event_id`を使わなければならない。

NOTE_OFFを処理した後:

```text
event_id becomes inactive immediately
```

同じサンプルの、そのIDの後のイベントは不正とする。

### 種類の正規の優先順位

上の音符のライフサイクルの依存で順序が決まらないイベントでは:

```text
PROGRAM_CHANGE
CHORD
SCALE
NOTE_OFF
NOTE_ON
VOCAL_LYRIC
VOCAL_PHONEME
NOTE_EXPRESSION / NOTE_EXPRESSION_INT / NOTE_EXPRESSION_TEXT
CONTROLLER
MIDI1 / MIDI2_UMP / SYSEX
DATA / CUSTOM
PARAM_GESTURE_BEGIN
PARAM_GESTURE_END
```

`PARAM_GESTURE_BEGIN/END`は、さらに、パラメータの点に対する§29.3/§29.6の操作の順序に従う。

`num_frames > 0`:

```text
0 <= sample_offset < num_frames
```

`num_frames == 0`:

```text
sample_offset = 0
```

Project IRの128ビットの`EventId`からリアルタイムの64ビットの`event_id`への変換は、Hostのセッションの中の表による対応とする。

単純なハッシュの切り詰めは禁止する。

Hostは、1つのEventBusで同時に有効な2つの音符に、同じ64ビットのIDを割り当ててはならない。

`event_id = 0`:

```text
non-note event:
    allowed = anonymous

NOTE_ON / NOTE_OFF /
VOCAL_LYRIC /
VOCAL_PHONEME /
NOTE_EXPRESSION /
NOTE_EXPRESSION_INT /
NOTE_EXPRESSION_TEXT:
    forbidden
```

## 29.8 SoraotoProcessContextV1 — 192バイト

```text
0     4   size: u32 = 192
4     4   valid_flags: u32
8     8   state_flags: u64

16    8   project_sample: i64
24    8   continuous_sample: i64

32    8   beat_position: f64
40    8   bar_start_beat: f64
48    8   tempo_bpm: f64

56    8   cycle_start_beat: f64
64    8   cycle_end_beat: f64

72    4   time_sig_num: u32
76    4   time_sig_den: u32

80    8   system_time_ns: i64

88    4   smpte_offset_subframes: i32
92    4   frame_rate_num: u32
96    4   frame_rate_den: u32
100   4   frame_rate_flags: u32

104   4   samples_to_next_clock: i32
108   4   input_presentation_latency_samples: u32
112   4   output_presentation_latency_samples: u32
116   4   transport_epoch: u32

120   1   chord_key_pitch_class: u8
121   1   chord_bass_pitch_class: u8
122   2   chord_interval_mask: u16

124   1   scale_root_pitch_class: u8
125   1   reserved0: u8
126   2   scale_pitch_class_mask: u16

128   8   channel_context_revision: u64
136  56   reserved
```

拍の単位:

```text
quarter note = 1.0
```

時間軸とサンプルの意味:

```text
project_sample:
    signed sample index corresponding to ProcessBlock sample_offset 0
    relative to project bar-1 origin
    may be negative during pickup
    always valid

continuous_sample:
    Host processing-clock sample index
    monotonic across project locate / loop wrap
    increments by num_frames after every successful non-zero process block
    zero-frame flush does not increment it

beat_position:
    project MusicalTime at sample_offset 0
    converted to Float64 quarter-note beats

bar_start_beat:
    MusicalTime of the active meter-bar start
    converted to Float64 quarter-note beats
```

`CONTINUOUS_SAMPLE_VALID=1` の場合、Host は上記 continuous counter semantics を満たす。
continuous counter は新しい Plugin instance の `init/configure` 前後で初期化できるが、active instance の transport locate ではresetしない。

`system_time_ns` は sample offset 0 に対応する Host monotonic clock timestamp。
`system_time_ns()` Host import と同一 clock domain。

SMPTE:

```text
smpte_offset_subframes:
    1 frame = 80 subframes

frame_rate_flags bit0:
    drop_frame
```

MIDI clock:

```text
samples_to_next_clock
    24 clocks / quarter note
    negative value allowed when nearest clock is behind block start
```

Chord:

```text
chord_key_pitch_class:
    harmonic root/key note, C=0..B=11

chord_bass_pitch_class:
    lowest chord pitch class

chord_interval_mask:
    bit0  = minor 2nd above root
    bit1  = major 2nd
    ...
    bit10 = major 7th
    bit11 = reserved, must be 0
```

root 自身は mask に含めない。

Scaleのマスク:

```text
bit0..11 = C..B
```

valid_flags:

```text
bit 0   CONTINUOUS_SAMPLE_VALID
bit 1   MUSICAL_POSITION_VALID
bit 2   BAR_POSITION_VALID
bit 3   TEMPO_VALID
bit 4   TIME_SIGNATURE_VALID
bit 5   CYCLE_VALID
bit 6   SYSTEM_TIME_VALID
bit 7   SMPTE_VALID
bit 8   CLOCK_VALID
bit 9   CHORD_VALID
bit 10  SCALE_VALID
bit 11  PRESENTATION_LATENCY_VALID
bit 12  CHANNEL_CONTEXT_VALID
```

state_flags:

```text
bit 0   PLAYING
bit 1   RECORDING
bit 2   LOOPING
bit 3   OFFLINE
bit 4   TRANSPORT_DISCONTINUITY
bit 5   AUTOMATION_READ
bit 6   AUTOMATION_WRITE
bit 7   PREFETCH
```

Host は Plugin `process_context_requirements` に含まれない optional field の valid bit を 0 にしてよい。

`transport_epoch`:

```text
initial value = 0

increment modulo 2^32 on:
    explicit project locate
    loop wrap
    transport discontinuity that changes project timeline continuity
```

時間軸の不連続を伴わないトランスポートの開始と停止では、増やさない。

`channel_context_revision`:

```text
initial value = 0

increment modulo 2^64 whenever any field of:
    PluginConfigV1.channel_context

changes semantically
```

`CHANNEL_CONTEXT_VALID=0`のとき:

```text
channel_context_revision = 0
```

Plugin は full channel context を `PluginConfigV1.channel_context` から取得し、
ProcessContext では revision だけを比較する。
revisionの一周は有効である。revisionの変化は、キャッシュを無効にする手掛かりであり、全体で一意の識別ではない。

厳密に決定的なオフライン描画:

```text
SYSTEM_TIME_VALID = 0
```

## 29.9 SoraotoAssetRequestV1 — 32バイト

```text
0    8   request_id: u64
8    4   asset_handle: u32
12   4   destination_ptr: u32
16   8   file_offset: u64
24   4   length: u32
28   4   flags: u32
```

## 29.10 SoraotoAssetCompletionV1 — 16バイト

```text
0   8   request_id: u64
8   4   bytes_written: u32
12  4   status: i32
```

非同期のassetの流れ:

```text
process N:
    Plugin emits AssetRequest

after process N:
    Host queues background I/O

between later process calls:
    completed bytes are copied into destination_ptr

next suitable process:
    Host supplies AssetCompletion
```

Host は `soraoto_plugin_process` 実行中に、その call に渡した range と `inst` を書き換えない。

Plugin は completion を受けるまで destination range を読まない。

さらに pending request 中:

```text
Plugin:
    destination range へ書き込まない
    asset handle を close しない

Host:
    soraoto_plugin_process 実行中は destination range へ書き込まない
    process call 間だけ copy
```

`asset_handle` は `asset_open` が返した live handle でなければならない。
`file_offset + length` が asset size を超える場合 Host は available bytes だけ copy し、completion `bytes_written < length` とする。
完全にEOF以降なら `bytes_written=0, status=SORAOTO_OK`。

## 29.11 SoraotoHostRequestV1 — 32バイト

```text
0    4   kind: u32
4    4   flags: u32
8    8   arg0: i64
16   8   arg1: i64
24   8   arg2: i64
```

種類:

```text
1   RESCAN_DESCRIPTOR
2   LATENCY_CHANGED
3   TAIL_CHANGED
4   reserved

10  TRANSPORT_START
11  TRANSPORT_STOP
12  TRANSPORT_LOCATE_SAMPLE
13  TRANSPORT_LOCATE_BEAT
14  TRANSPORT_SET_LOOP

20  REQUEST_BUS_ACTIVATE
21  REQUEST_BUS_DEACTIVATE
22  PREFETCH_SUPPORT_CHANGED
23  CONTROLLER_MAPPING_CHANGED
24  UNIT_BUS_ASSIGNMENT_CHANGED
25  PARAMETER_MAPPING_CHANGED
26  NOTE_EXPRESSION_INFO_CHANGED
27  KEYSWITCH_INFO_CHANGED
28  PROGRAM_LIST_CHANGED
29  UNIT_SELECTION_CHANGED

30  PARAMETER_VALUES_CHANGED
31  PARAMETER_INFO_CHANGED
32  BUS_INFO_CHANGED
33  ROUTING_INFO_CHANGED
34  RELOAD_INSTANCE
35  OPEN_EDITOR
```

引数の意味:

```text
RESCAN_DESCRIPTOR:
LATENCY_CHANGED:
TAIL_CHANGED:
PREFETCH_SUPPORT_CHANGED:
CONTROLLER_MAPPING_CHANGED:
UNIT_BUS_ASSIGNMENT_CHANGED:
PARAMETER_MAPPING_CHANGED:
NOTE_EXPRESSION_INFO_CHANGED:
KEYSWITCH_INFO_CHANGED:
PARAMETER_VALUES_CHANGED:
PARAMETER_INFO_CHANGED:
BUS_INFO_CHANGED:
ROUTING_INFO_CHANGED:
RELOAD_INSTANCE:
OPEN_EDITOR:
    arg0..2 = 0

TRANSPORT_START:
    arg0..2 = 0

TRANSPORT_STOP:
    arg0..2 = 0

TRANSPORT_LOCATE_SAMPLE:
    arg0 = target sample position

TRANSPORT_LOCATE_BEAT:
    arg0 = IEEE-754 f64 beat bits reinterpreted as i64

TRANSPORT_SET_LOOP:
    arg0 = f64 loop-start beat bits
    arg1 = f64 loop-end beat bits
    arg2 = 1 enable / 0 disable

REQUEST_BUS_ACTIVATE:
    arg0 = shared bus-id namespace id
    arg1..2 = 0

REQUEST_BUS_DEACTIVATE:
    arg0 = shared bus-id namespace id
    arg1..2 = 0

PROGRAM_LIST_CHANGED:
    arg0 = program_list_id
    arg1 = program_id, or -1 for all programs
    arg2 = 0

UNIT_SELECTION_CHANGED:
    arg0 = unit_id
    arg1..2 = 0
```

Host は process return 後に request を処理する。

### HostRequestの安全な時点の規則

`SoraotoHostRequestV1`は`soraoto_plugin_process`から出すが、その対応の多くには`soraoto_plugin_control`の問い合わせが必要である。

ライフサイクルの状態が`Processing`の間は`soraoto_plugin_control`が禁止されるため、Hostは要求を分類する。

```text
host-only:
    UNIT_SELECTION_CHANGED
    OPEN_EDITOR
    TRANSPORT_START
    TRANSPORT_STOP
    TRANSPORT_LOCATE_SAMPLE
    TRANSPORT_LOCATE_BEAT
    TRANSPORT_SET_LOOP

realtime-safe-query:
    LATENCY_CHANGED
    TAIL_CHANGED

control-refresh:
    RESCAN_DESCRIPTOR
    PREFETCH_SUPPORT_CHANGED
    CONTROLLER_MAPPING_CHANGED
    UNIT_BUS_ASSIGNMENT_CHANGED
    PARAMETER_MAPPING_CHANGED
    NOTE_EXPRESSION_INFO_CHANGED
    KEYSWITCH_INFO_CHANGED
    PROGRAM_LIST_CHANGED
    PARAMETER_VALUES_CHANGED
    PARAMETER_INFO_CHANGED
    BUS_INFO_CHANGED
    ROUTING_INFO_CHANGED
    RELOAD_INSTANCE

graph-reconfiguration:
    REQUEST_BUS_ACTIVATE
    REQUEST_BUS_DEACTIVATE
```

Processing中に`control-refresh`を受け取ったとき:

```text
1. finish current process call
2. reach Host graph safe point
3. soraoto_plugin_stop_processing
       Processing -> Active
4. perform required soraoto_plugin_control queries/mutations
5. if configuration/layout must change:
       deactivate -> CONFIGURE -> activate
6. soraoto_plugin_start_processing
       Active -> Processing
7. resume graph
```

安全な時点のサンプルで待っている入力イベントやパラメータを、捨ててはならない。Hostは、サンプルの範囲の間でライフサイクルの遷移が起こるよう、グラフの処理ブロックを分けてよい。

`realtime-safe-query`では、停止せずに、処理の呼び出しの間に遅延と余韻のexportを問い合わせてよい。ただし、その結果によるグラフやPDCの変更は、Hostの安全な時点で確定する。

`host-only`では、Pluginの制御の呼び出しは必要ない。

通知への対応:

```text
RESCAN_DESCRIPTOR:
    GET_DESCRIPTOR
    compare descriptor with active config
    perform only the required cache refresh / safe-point reconfiguration

LATENCY_CHANGED:
    query soraoto_plugin_latency_samples(inst)
    rebuild Plugin Delay Compensation at safe point

TAIL_CHANGED:
    query soraoto_plugin_tail_samples(inst)

PREFETCH_SUPPORT_CHANGED:
    GET_DESCRIPTOR
    update prefetch capability
    reconfigure process_mode only if current mode is no longer valid

CONTROLLER_MAPPING_CHANGED:
    GET_CONTROLLER_MAPPINGS
    GET_DESCRIPTOR
    refresh controller mappings and program-selector Unit/step metadata

UNIT_BUS_ASSIGNMENT_CHANGED:
    GET_UNIT_BUS_ASSIGNMENTS

PARAMETER_MAPPING_CHANGED:
    GET_DESCRIPTOR
    refresh parameter_aliases / remap automation references

NOTE_EXPRESSION_INFO_CHANGED:
    GET_DESCRIPTOR
    GET_PHYSICAL_UI_MAPPINGS
    refresh note-expression caches

KEYSWITCH_INFO_CHANGED:
    GET_DESCRIPTOR
    refresh key-switch/articulation caches

PROGRAM_LIST_CHANGED:
    GET_DESCRIPTOR
    refresh ProgramListDescriptor / ProgramInfoV1

    if arg1 == -1:
        treat list membership/count/order as potentially changed

    if arg1 >= 0:
        at minimum refresh that ProgramInfoV1
        descriptor may still return unchanged list shape

    refresh associated program_selector ParameterDescriptor
    validate selected program index/value

UNIT_SELECTION_CHANGED:
    update selected generic-host unit to arg0
    no Plugin control query required unless Host UI needs freshly rescanned Unit metadata

PARAMETER_VALUES_CHANGED:
    GET_PARAMETER_SNAPSHOT

PARAMETER_INFO_CHANGED:
    GET_DESCRIPTOR
    invalidate parameter / remote representation caches

BUS_INFO_CHANGED:
    GET_DESCRIPTOR

    if bus count/layout/default-active/required-state changed:
        deactivate -> graph renegotiation -> CONFIGURE -> activate
        (stop/start already handled by HostRequest safe-point rule)

    name/metadata-only change:
        cache refresh only

ROUTING_INFO_CHANGED:
    GET_DESCRIPTOR
    refresh routing_hints

RELOAD_INSTANCE:
    current instance is first brought to Active by the HostRequest safe-point rule

    1. create fresh module instance
    2. init/configure
    3. apply the current DSL PluginConfigurationV1
    4. refresh descriptor/parameters/unit assignments/latency/tail
    5. atomically swap at graph safe point
    6. destroy old instance after swap
```

`RELOAD_INSTANCE`に失敗したとき、元の実体がまだ有効なら、そのまま動作を続ける。
old instance が既に Faulted の場合は§31 fault fallbackを維持する。

transport request は Project/Host の `allow_plugin_transport_control` が false の場合拒否。
true の場合も project bounds / loop validity を満たす必要がある。

Plugin にとって次 block の ProcessContext が authoritative transport state。

## 29.12 SoraotoProcessBlockV1 — 176バイト

```text
0    4   size: u32 = 176
4    4   abi_version: u32

8    4   num_frames: u32
12   4   flags: u32

16   4   audio_inputs_ptr: u32
20   4   audio_inputs_count: u32

24   4   audio_outputs_ptr: u32
28   4   audio_outputs_count: u32

32   4   input_events_ptr: u32
36   4   input_events_count: u32

40   4   output_events_ptr: u32
44   4   output_events_capacity: u32
48   4   output_events_count: u32
52   4   reserved0

56   4   input_params_ptr: u32
60   4   input_params_count: u32

64   4   output_params_ptr: u32
68   4   output_params_capacity: u32
72   4   output_params_count: u32
76   4   reserved1

80   4   modulations_ptr: u32
84   4   modulations_count: u32

88   4   context_ptr: u32
92   4   reserved2

96   4   input_blob_ptr: u32
100  4   input_blob_size: u32

104  4   output_blob_ptr: u32
108  4   output_blob_capacity: u32
112  4   output_blob_size: u32
116  4   reserved3

120  4   asset_requests_ptr: u32
124  4   asset_requests_capacity: u32
128  4   asset_requests_count: u32

132  4   asset_completions_ptr: u32
136  4   asset_completions_count: u32

140  4   host_requests_ptr: u32
144  4   host_requests_capacity: u32
148  4   host_requests_count: u32

152  4   process_status_flags: u32
156  4   reserved4

160  4   data_exchange_packets_ptr: u32
164  4   data_exchange_packets_capacity: u32
168  4   data_exchange_packets_count: u32
172  4   reserved5
```

`abi_version`:

```text
0x0001_0000
```

Host は process 前に:

```text
output_events_count
output_params_count
output_blob_size
asset_requests_count
host_requests_count
data_exchange_packets_count
process_status_flags
```

を 0 にする。

Plugin は capacity を超えて書いてはならない。

Conforming Host は configure 時に descriptor の:

```text
max_event_output_per_block
max_host_requests_per_block
max_asset_requests_per_block
max_data_exchange_packets_per_block
```

以上の output capacity を確保する。

input capacity を超える authored data は Host が事前に block を sub-block 化する。

capacity 超過がなお必要な場合 `SORAOTO_E_BUFFER_TOO_SMALL`。

Host は block を小さくして再実行する。

Plugin は error を返す process call の:

```text
output buffers
output events/params
DSP internal time/voice/envelope state
asset request state
```

を commit/advance してはならない。

`SORAOTO_E_BUFFER_TOO_SMALL` 後の同一 input/sub-block retry は、失敗 call が存在しなかった場合と同じ結果を返す。

## 29.13 リアルタイムのData Exchange

Pluginのdescriptor:

```text
DataExchangeQueueDescriptorV1 {
    id: UInt32
    name: String

    block_size_max: UInt32
    block_count_min: UInt32
    block_count_preferred: UInt32

    delivery:
        background
        main

    presentation_sync:
        none
        output

    overflow:
        drop_newest
        drop_oldest
        lossless_offline
}
```

`id` は Plugin 内で unique、range `1..0xffff_fffe`。

`main` は Host の serialized non-realtime control thread を意味し、GUI thread を要求しない。

`SoraotoDataExchangePacketV1.flags` は ABI 1.0 では `0`。非0は reserved。

### 29.13.1 SoraotoDataExchangePacketV1 — 32バイト

```text
0    4   queue_id: u32
4    4   flags: u32
8    4   sample_offset: u32
12   4   blob_offset: u32
16   4   blob_len: u32
20   4   reserved: u32
24   8   sequence: u64
```

payload は `output_blob_ptr` に置く。

パケットの規則:

```text
blob_offset + blob_len <= ProcessBlock.output_blob_size

sequence:
    starts at 0 for each queue activation
    increments by exactly 1 per emitted packet
    wraps modulo UInt64 only after 2^64 packets
```

Host は sequence gap から overflow/drop を検知できる。

有効期間:

```text
Plugin:
    current soraoto_plugin_process call only

Host:
    process return直後に Host-owned queue blockへcopy

non-realtime consumer:
    Host-owned copyを受信
```

ProcessBlock 由来の pointer を process return 後に保持してはならない。

提示する時刻:

```text
project_sample
+ sample_offset
+ output_presentation_latency_samples
```

`presentation_sync: output` では Host がこの timestamp に合わせて delivery/display を遅延できる。

あふれたとき:

```text
drop_newest
    新packetを破棄

drop_oldest
    最古queued packetを破棄して新packetを保持

lossless_offline
    realtimeではdrop_newest
    offlineではHostがqueue drain/sub-block化してlosslessを保証
```

Audio Thread は queue の空きを待たない。

Host queue overflow は Host が queue ごとの:

```text
dropped_packets: UInt64
```

counter に記録し、non-realtime diagnostics から取得可能にする。

Plugin は Host queue overflow を Audio Thread 内で待機・再送しない。

`block_count_min` を Host が確保できない場合 CONFIGURE は `SORAOTO_E_UNSUPPORTED`。

`block_count_preferred` は:

```text
block_count_preferred >= block_count_min >= 1
```

`block_size_max >= 1`。

Data Exchange は FFT / waveform / analyzer metadata / large processor telemetry 用。
小さい scalar は output parameter を使用する。

---

# 61. Deterministic CBORのwireのschema

Componentの内容、Pluginの制御の内容、宣言による`.soraotopreset`の設定には、ここで定めるCBORの符号化を使う。

## 61.1 符号化の範囲

RFC 8949 の CBOR data model / major type encoding を使用し、
Soraoto DSL はその上に **Soraoto Deterministic CBOR Profile 1** を定義する。

RFC 8949 の generic deterministic profile をそのまま参照するのではなく、
以下を唯一の canonical byte encoding とする。

```text
map key:
    UTF-8 text only
    Unicode NFC
    sort by normalized UTF-8 key bytes in unsigned lexicographic order
    shorter prefix sorts before its longer continuation

text:
    valid UTF-8
    Unicode NFC
    definite length
    shortest legal byte-length argument encoding

bytes:
    definite length
    shortest legal byte-length argument encoding

integer:
    RFC 8949 major type 0/1
    shortest legal argument-width encoding

float:
    always CBOR major type 7, additional-info 27
    exactly IEEE-754 binary64 big-endian payload
    Float16 / Float32 encoding prohibited
    -0.0 canonicalized to +0.0
    NaN / +Infinity / -Infinity prohibited

array:
    definite length
    shortest legal length encoding

map:
    definite length
    shortest legal length encoding
    duplicate key prohibited
    keys ordered by the UTF-8 rule above

simple:
    false / true / null only where schema allows

indefinite-length:
    prohibited

tag:
    prohibited unless this specification explicitly allocates it
```

したがって、同一 semantic value は exactly one byte representation を持つ。

`Bool`, `Null`, `Bytes`, `String`, `List<T>`, `Map<String,T>` は CBOR primitive に直接対応する。

省ける、またはnullにできるフィールド:

```text
T?
```

これは次を意味する。

```text
field absent
OR
field present with value T
OR
field present with CBOR null
```

定義する節に別の定めがあれば、それに従う。

`absent` と explicit `null` は wire上は別物だが、`T?` では既定で同じ semantic `None` として扱う。

absent と null を区別する必要がある field は:

```text
T | null
```

を **required field** として宣言し、section が両者の意味を定義する。

Enum は **本仕様に記載した exact lowercase snake_case text string** で encoding する。

例:

```text
PluginKind.effect
    -> "effect"

ProcessMode.offline
    -> "offline"
```

SemVer:

```text
String
```

Semantic Versioning 2.0.0 の canonical text。
例:

```text
"1.2.3"
"2.0.0-beta.1"
```

## 61.2 数値の別名

```text
UInt8   = CBOR unsigned 0..255
UInt16  = CBOR unsigned 0..65535
UInt32  = CBOR unsigned 0..4294967295
UInt64  = CBOR unsigned 0..18446744073709551615

Int16   = CBOR integer -32768..32767
Int32   = CBOR integer -2147483648..2147483647
Int64   = CBOR integer signed 64-bit domain

Float64 = finite IEEE-754 binary64
```

range 外は decode error。

## 61.2.1 SemVer

`SemVer` は UTF-8 text stringで、Semantic Versioning 2.0.0 の canonical subset。

文法:

```text
MAJOR.MINOR.PATCH[-PRERELEASE][+BUILD]
```

制約:

```text
MAJOR / MINOR / PATCH:
    decimal UInt32
    no leading zero unless exactly "0"

PRERELEASE:
    dot-separated ASCII identifiers
    [0-9A-Za-z-]+
    numeric identifier has no leading zero unless "0"

BUILD:
    dot-separated ASCII identifiers
    [0-9A-Za-z-]+
```

適合を調べるときの比較:

```text
major/minor/patch numeric
then prerelease according to SemVer 2.0.0 precedence
build metadata ignored for precedence
```

descriptorの等しさは、構文解析器が正規の構文を確かめた後の、文字列の完全一致で判定する。

## 61.2.2 スカラーと単位の、wireの正規の別名

Project IR、Clipboard、Descriptorのschemaでは、次のwireの別名を使う。

```text
Int        = Int64
Float      = Float64

Norm       = Float64, 0..1
Velocity   = Norm
Expression = Norm

Pan        = Float64, -1..1
Balance    = Float64, -1..1
Width      = Float64, 0..2

Db         = Float64 in decibels
Hz         = Float64 in hertz
Bpm        = Float64 > 0
Semitone   = Float64
Cent       = Float64

Time       = Float64 seconds
Pitch      = Float64 semitones with C-1 = 0
PitchClass = UInt8 0..11
BitDepth   = UInt16, one of 16 | 24 | 32
```

wireへ符号化する前の、正規の単位への変換:

```text
khz  -> Hz * 1000
ms   -> seconds / 1000
st   -> Semitone
percent -> ratio / 100 where target type is Norm/ratio
```

`MusicalTime`, `MusicalDuration`, `Meter`, `Chord`, `AssetRef` はそれぞれの normative record schema を Deterministic CBOR record rules (§61.4) で encodeする。

単位を持つIRのフィールドは、wireに単位の文字列の接尾辞を**付けない**。単位はschemaの型で決まる。

## 61.3 `Value`のwireのschema

```text
Value =
    null
  | bool
  | int
  | float
  | string
  | bytes
  | list
  | record
  | unit_value
  | pitch
  | ref
```

wire:

```text
null:
    {"t":"null"}

bool:
    {"t":"bool","v":Bool}

int:
    {"t":"int","v":Int64}

float:
    {"t":"float","v":Float64}

string:
    {"t":"string","v":String}

bytes:
    {"t":"bytes","v":Bytes}

list:
    {"t":"list","v":List<Value>}

record:
    {"t":"record","v":Map<String,Value>}

unit_value:
    {
      "t":"unit",
      "unit":String,
      "v":Float64
    }

pitch:
    {
      "t":"pitch",
      "semitone":Float64
    }

ref:
    {
      "t":"ref",
      "kind":String,
      "id":String
    }
```

単位の文字列の登録簿:

```text
norm
db
hz
khz
ms
s
bpm
semitone
cent
beat
bar
ratio
percent
```

unknown unit は:

```text
vendor:<reverse-dns-id>:<name>
```

形式のみ許可。

## 61.4 recordの符号化

この仕様中:

```text
Foo {
    a: UInt32
    b: String?
}
```

は wire 上、以下3形を許可する。

```text
{"a": UInt32}

{"a": UInt32, "b": String}

{"a": UInt32, "b": null}
```

field order は semantic ではないが Soraoto Deterministic CBOR Profile 1 の map-key ordering に従う。

schemaの表記:

```text
field: T
    required; null prohibited unless T includes Null

field: T?
    optional/nullable; absent, T, or null allowed
    absent/null are semantically equivalent unless section explicitly distinguishes them

field: T | null
    required; null is an explicit value

field: List<T>
    required array; empty allowed unless section states otherwise
```

required field の欠落は decode error。

未知のフィールド:

```text
same ABI major:
    ignore for semantic processing
    preservation during opaque read-modify-write is optional
    preservation must not alter defined semantic behavior
```

必須のフィールドの未知の列挙値:

```text
decode/configuration error
```

vendor semantic extension field は `x-<reverse-dns-id>-<name>` を使用する。

標準 schema の field 名を vendor extension が上書きしてはならない。

## 61.5 `PluginDescriptorV1`の必須のフィールド

以下は required:

```text
abi_major
abi_minor
id
vendor
name
version
kinds
max_instances
compatible_plugin_ids
required_wasm_features
required_host_features
optional_host_features
process_context_requirements
supports_f64
supports_in_place
deterministic_dsp
distributable
process_modes
io_modes
units
audio_buses
event_buses
routing_hints
parameters
controllers
note_expressions
articulations
key_switches
physical_ui_mappings
orchestral_articulations
controller_mappings
remote_representations
data_exchange_queues
parameter_aliases
factory_presets
program_lists
prefetch_support
max_event_output_per_block
max_host_requests_per_block
max_asset_requests_per_block
max_data_exchange_packets_per_block
```

任意:

```text
categories
tags
homepage
prefetch_support_current
archive
state_targets
file_slots
commands
canvases
description
state_schema
renderer
```

missing required field は load error。

## 61.6 `PluginConfigV1`の必須のフィールド

```text
abi
sample_rate
sample_format
max_frames
process_mode
io_mode
automation_state
host_info
host_capabilities
control_quantum_samples
active_audio_buses
active_event_buses
data_exchange_queues
capacities
role
state_bytes
files
spare_bytes
```

任意:

```text
channel_context
```

## 61.7 EventId128 / 安定したバイナリの識別

CBORの符号化:

```text
EventId128 = Bytes length exactly 16
```

16進数の表示形:

```text
32 lowercase hexadecimal characters
```

binary comparison は unsigned lexicographic byte order。

## 61.8 制御の要求の検査

Control opcode ごとに §23.4 の request schema 以外を受理してはならない。

要求の未知のフィールド:

```text
"x-*" vendor extension:
    ignore if unsupported

other:
    SORAOTO_E_INVALID_ARGUMENT
```

Response は schema-required field をすべて含む。

---
