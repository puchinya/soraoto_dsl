# Pluginの設定 / プリセット / サービス

**Soraoto DSL:** Draft v0.5  
**状態:** 規範  
**最上位:** `../soraotoDSL.md`

章番号は全仕様で共有し、`§N.M`参照はファイル境界を越えて有効。

---

# 30. Pluginの設定 / プリセット / Program

## 30.1 DSLが持つPluginの設定

コンパイル済みのDSLの設定と、宣言による`.soraotopreset`のデータは、`PluginConfigurationV1`を使う。`Project`と`Resolved Project IR`はメモリ上に生成するもので、保存と読み込みの形式ではない。

```text
PluginConfigurationV1 {
    bypassed: Bool

    factory_preset_id: UInt32?
    active_unit_id: UInt32?
    program_selections: List<ProgramSelectionV1>
    controller_mappings: List<ControllerMappingDescriptor>

    parameter_values: List<ParameterSnapshotEntryV1>

    state: Map?
    files: Map<String, String>?
    slots: Map<String, Map<String, String>>?

    assets: List<AssetRef>
}

ProgramSelectionV1 {
    unit_id: UInt32
    program_list_id: UInt32
    program_id: UInt32
}
```

Hostは、これらのDSLのフィールドとPluginのdescriptorの既定値だけからPluginを設定する。選んだfactory presetのIDは設定の入力であり、Pluginが持つデータへは写さない。

`parameter_values`は、DSLに書かれた型付きのCBORの値の一覧で、安定したパラメータIDをキーとし、unitのパラメータでは`unit_id`も使う。動作中のPluginの状態の控えではない。ない値は、選んだfactory/programの設定、次にdescriptorの既定値から取る。パラメータを加えるときは、安定したIDの項目を末尾に加え、既存の版番号は変えない。

`state`は`song`のステート、`files`は曲のファイルの名前とSHA-256、`slots`は枠ごとの、使っているファイルの名前とSHA-256で、§70.5と§70.6が定める。実行時の音声のメモリは一時的なもので、保存しない。

## 30.4 PresetMetaV1

```text
PresetMetaV1 {
    name: String?

    category: String?
    tags: List<String>

    author: String?
    comment: String?

    instrument: String?
    style: String?
    character: String?

    preset_type:
        project
        default_preset
        normal_preset
        null

    source_file_name: String?
}
```

`source_file_name`は、移植可能な表示名と基本名の手掛かりだけである。Hostの手元のパスは取り込みのセッションのメタデータであり、Pluginの設定へ直列化しない。

文字列はすべてUTF-8 NFCとする。

`tags`:

```text
canonical sort by UTF-8 byte order
exact duplicates removed
```

VST3のプリセットのブリッジ:

```text
Name              -> name
PlugInCategory    -> category
MusicalInstrument -> instrument
MusicalStyle      -> style
MusicalCharacter  -> character
StateType         -> preset_type
FileName          -> source_file_name
```

Hostの手元の絶対ファイルパスは、Soraotoのプリセットの永続的な識別では**なく**、移植可能な`SoraotoPresetV1`へ書かない。ネイティブのプリセットのブリッジがそのようなパスを公開しても、Hostの手元の取り込みのメタデータにとどめる。

## 30.5 Pluginの設定の適用

Hostは、DSLの`PluginConfigurationV1`ごとに、次を適用する。

```text
1. instantiate the Plugin identified by the graph node
2. CONFIGURE with the current host audio/runtime requirements
3. LOAD_FACTORY_PRESET(factory_preset_id), when present
4. LOAD_PROGRAM for each declared unit/program selection, when present
5. SELECT_UNIT(active_unit_id), when present
6. apply each authored controller mapping using BEGIN_MIDI_LEARN, LEARN_CONTROLLER, and
   END_MIDI_LEARN, when present
7. SET_FILE for each file, then SET_STATE(song), when present (§70)
8. SET_PARAMETER_VALUES(parameter_values) from the compiled DSL
9. refresh descriptor, parameter, unit assignment, latency, and tail data as required
10. attach automation and modulation from the DSL
11. activate/start processing
```

省いた任意の選択には、Pluginのdescriptorが宣言した既定値を使う。DSLに明示したパラメータの値は、選んだpreset/programの後に適用する。再コンパイル後も残す利用者の編集は、DSLのソースのモデルを更新する。実行時だけの編集は、ソースを再びコンパイルすると捨てる。

## 30.6 DSLのコンパイルと実行環境の構築

```text
1. read the DSL source and its explicitly imported modules
2. compile a fresh Project and Resolved Project IR in memory
3. build ResolvedGraphV1 from that generated IR
4. validate each declared Plugin selection and parameter value against its descriptor
5. instantiate and configure Plugins using §30.5
6. attach automation/modulation and start processing
```

Projectの保存と読み込み、直列化したIRによる実行時の入力はない。オートメーションは、再生の間だけ、DSLに書かれたパラメータの値を上書きする。Hostによるソースの簡易保存は、DSLの文字列を残してよいが、導いたProject、IR、グラフ、Pluginの実行時のメモリは残さない。

## 30.7 利用者のプリセットの形式

拡張子:

```text
.soraotopreset
```

形式:

```text
Deterministic CBOR(SoraotoPresetV1)
```

```text
SoraotoPresetV1 {
    format: 1

    plugin_id: String
    plugin_version: SemVer

    meta: PresetMetaV1

    configuration: PluginConfigurationV1
}
```

プリセットの読み込みは、§30.5により`configuration`を適用する。`song`のステートとファイルのハッシュを含み、`user`のステートは含まない。

## 30.8 Factory preset

`factory_presets`:

```text
FactoryPresetDescriptor {
    id: UInt32
    meta: PresetMetaV1
}
```

読み込み:

```text
LOAD_FACTORY_PRESET
```

factory presetの読み込みは、動作中のPluginを設定する。Hostは、選んだプリセットのIDをプロジェクトのDSLの設定へ記録し、Pluginは2つ目の写しを保存しない。

## 30.9 Programの一覧

```text
ProgramInfoV1 {
    id: UInt32
    name: String

    category: String?
    instrument: String?
    style: String?
    character: String?

    tags: List<String>

    attributes: Map<String, String>
}

ProgramListDescriptor {
    id: UInt32
    unit_id: UInt32
    name: String

    mutable_program_names: Bool

    programs: List<ProgramInfoV1>
}
```

Programのメタデータの規則:

```text
ProgramInfoV1.id:
    unique within ProgramList

name/category/instrument/style/character:
    UTF-8 NFC

tags:
    canonical UTF-8 byte-order sort
    exact duplicates removed

attributes:
    arbitrary UTF-8 NFC key/value metadata
    keys unique
```

VSTのプリセットとprogramの、標準の属性のブリッジ:

```text
Instrument        -> instrument
MusicalStyle      -> style
MusicalCharacter  -> character
```

音源のプリセットは、音楽的な属性を次の欄に書いてよい。`factory_presets`と`program_lists`は、同じIDで対応する。

| 欄 | 内容 | 種類 |
|---|---|---|
| `instrument` | 楽器の系統。`Guitar`、`Bass`、`Keys`、`Mallet`、`Plucked`、`Strings`、`Wind`、`Brass`、`Vocal`、`Synth`、`Drums`など | 作者の推奨 |
| `style` | 合うジャンル | 作者の推奨 |
| `character` | 音色の特徴 | 作者の推奨 |
| `attributes["soraoto.roles"]` | 編曲での役割。主なものを先に書く | 作者の推奨 |
| `attributes["soraoto.plays"]` | `lines`(単音)、`chords`(和音)、`both` | 作者の推奨 |
| `attributes["soraoto.techniques"]` | 得意な奏法、弾き方 | 作者の推奨 |
| `attributes["soraoto.recommended_range"]` | らしく聞こえる音域。`E2-E6`の形で、`C4`を60とする | 作者の推奨 |
| `attributes["soraoto.playable_range"]` | 音の出る範囲。形は同じ | 事実 |
| `attributes["soraoto.polyphony"]` | 同時に鳴る音の数 | 事実 |

- 2つ以上あるときは、英語の短い語句をコンマで区切る。
- 事実の欄は、Pluginの動作と一致しなければならない(MUST)。確かめていない値は書かない。
- Hostは、欄がないか、形が正しくないとき、「不明」として扱う。ほかの欄や名前から推測して補ってはならない(MUST NOT)。

専用のフィールドで表せない、VSTの追加のProgramInfo/PresetAttributesのキーは、正確で安定したブリッジのキーを使って`attributes`へ保存する。ネイティブのプラグインとの往復で、Hostは未知のprogramの属性を捨ててはならない。

Programの読み込み:

```text
LOAD_PROGRAM
```

sample-accurate program change をサポートする Plugin は `PROGRAM_CHANGE` event を処理する。

有効なprogramとunitの選択、それらのパラメータの値は、`PluginConfigurationV1`で表す。ABI 1.0は、programやunitごとの不透明なデータを運ばない。

サポートしない Plugin は program selection parameter を `step` parameter として持ち、Host は block boundary で変更する。

## 30.10 音高の名前

Drum/sampler 用 pitch name は:

```text
GET_PITCH_NAME
```

で取得する。

要求:

```text
program_list_id
program_id
pitch_semitones_integer
```

応答:

```text
UTF-8 name
```

---

# 31. 遅延 / 余韻 / バイパス / リアルタイムの安全性 / 障害

## 31.1 遅延

```text
soraoto_plugin_latency_samples(inst: i32) -> i32
```

`>= 0`。

Host は Audio/Event graph 全経路で Plugin Delay Compensation を行う。

Sidechain path も compensation 対象。

Plugin が latency を変更:

```text
LATENCY_CHANGED
```

Host は safe point で再取得し、PDC graph を更新する。

## 31.2 余韻

```text
soraoto_plugin_tail_samples(inst: i32) -> i64
```

意味:

```text
0                    no tail
1..INT64_MAX         finite samples
-1                   infinite tail
```

変更:

```text
TAIL_CHANGED
```

Offline render は finite tail が終了するまで render を継続。

infinite tail は render target の明示 tail limit を使用する。

既定:

```text
10 seconds
```

project/render block で override 可能。

## 31.3 バイパス

Effect/Hybrid Plugin は `bypass: true` Parameter を最大1個公開できる。

公開する場合 Plugin-managed bypass:

```text
process call は継続
latency は維持
sample-accurate bypass change
artifact-free transition
```

公開しない場合 Host が StandardBypass wrapper を挿入する。

StandardBypass:

```text
dry signal
+ Plugin latency samples delay
+ 64-sample equal-power crossfade
```

Instrument/Generatorのバイパス:

```text
audio output = silence
events are consumed
```

EventEffectのバイパス:

```text
input events pass through unchanged
```

Analyzerのバイパス:

```text
audio/event through path は unchanged
analysis output のみ停止
```

## 31.4 無音 / 休止

Plugin output bus は `silence_mask` を正確に更新する。

Plugin が全 output silence かつ tail=0 の場合:

```text
process_status_flags.WANTS_SLEEP
```

を set できる。

Host は instance を suspend できる。

再開の条件:

```text
non-silent audio input
input event
parameter change
modulation input
transport discontinuity
explicit Host wake
```

## 31.5 リアルタイムで禁止する操作

`soraoto_plugin_process` および `start_processing` realtime path:

```text
blocking
filesystem/network
Host asset_* import
memory.grow
unbounded allocation
garbage collection that can pause
mutex waiting
thread creation
sleep
wall clock
Component execution
DSL parsing
dynamic module loading
```

Plugin は process に必要な領域を、すべて `soraoto_plugin_layout` で宣言する(§23.1.3)。

## 31.6 メモリの規則

`env.memory` は Host だけが管理する。Plugin は `memory.grow` を含んではならず、含む module は load error。
Plugin は `memory.size` を領域の確保や検出に使ってはならない。Host は Processing 中にも
他の node のために memory を伸ばすことがある。

## 31.7 AssetのURI

Plugin が `asset_open` へ渡せる URI:

```text
asset://<sha256>
plugin://<plugin-id>/<path>
```

任意 `file://` / absolute path / network URL は禁止。

Host は Project Asset Registry、その実体に渡した枠のファイル(§70.6)、Plugin package resource だけを解決する。

## 31.8 障害の状態

以下で instance は `Faulted`:

```text
Wasm trap
invalid ABI write/count
process returned fatal status
three consecutive process deadline violations
```

有限でない音声サンプル:

```text
NaN / +Inf / -Inf
```

は Host が output を使う前に `0.0` へ sanitize し、instance ごとに diagnostic を一度出す。

non-finite のみでは Faulted にしない。

## 31.9 障害時の代替

音声のeffect/hybrid:

```text
latency-compensated dry bypass
```

音源/生成器:

```text
silence
```

イベントのeffect:

```text
input event pass-through
```

解析器:

```text
through audio/event unchanged
analysis output dropped
```

Host は engine 全体を Plugin fault で停止しない。

## 31.10 復旧

Host は Faulted instance に対し:

```text
1. create fresh instance
2. CONFIGURE with current host audio/runtime requirements
3. replay preset/program/unit selections, files, the song state, and typed parameter values from the current compiled DSL
4. reconnect assets, routing, automation, and modulation
5. activate/start
6. atomically swap at a block boundary and destroy the old instance
```

元の実体からデータを写したり復元したりしない。有効なコンパイル済みのDSLの設定がなければ、復旧は失敗とし、障害時の代替を続ける。

を 1 回自動試行する。

再度失敗した場合は instance を Disabled にし fallback を維持する。

## 31.11 処理期限

Host は各 `soraoto_plugin_process` の execution deadline を audio graph scheduler deadline 内で監視する。

3 block 連続で deadline を超えた Plugin は Faulted。

単発 xrun は diagnostic と fallback block を発生させるが即 Disabled にはしない。

Conforming Host runtime は runaway Wasm を停止できる execution interruption mechanism を持つ。

停止の方法は定めない。Plugin に Audio Engine thread を無期限に占有させてはならない。

## 31.12 リアルタイムでないHostのサービス

### Hostへの問い合わせ

Plugin は:

```text
host_query(feature)
```

で Host capability を問い合わせる。

結果は `PluginConfigV1.host_capabilities` と一致必須。

### システムの時刻

```text
system_time_ns()
```

は ProcessContext `system_time_ns` と同一 monotonic clock domain。

### 進捗

長時間の:

```text
sample analysis
asset preprocessing
offline render preparation
```

では `progress_begin/update/end` を使用する。

Audio Thread から呼んではならない。

戻り値の約束:

```text
progress_begin:
    >0  progress handle
    <0  status code

progress_update:
    0   success
    <0  status code

progress_end:
    0   success
    <0  status code
```

`progress_update.normalized`:

```text
0.0 .. 1.0
```

Host が `progress` capability を持たない場合 Plugin はこれらを呼ばない。

### 変更の通知

HostRequest:

```text
RESCAN_DESCRIPTOR
UNIT_BUS_ASSIGNMENT_CHANGED
PARAMETER_MAPPING_CHANGED
NOTE_EXPRESSION_INFO_CHANGED
KEYSWITCH_INFO_CHANGED
CONTROLLER_MAPPING_CHANGED
PREFETCH_SUPPORT_CHANGED
PARAMETER_VALUES_CHANGED
PARAMETER_INFO_CHANGED
BUS_INFO_CHANGED
ROUTING_INFO_CHANGED
RELOAD_INSTANCE
```

は §29.11 HostRequest safe-point rule に従って処理する。

`soraoto_plugin_control` query が必要な notification は:

```text
Processing -> Active
```

へ遷移してから再取得する。

layout / context requirements が変わる場合のみ追加で:

```text
Active -> Configured
CONFIGURE
Configured -> Active
```

cycleを行う。

metadata-only refresh は deactivate/configure を省略できるが、control query 自体に必要な stop/start は省略しない。

## 31.13 グラフの循環

Audio/Event graph は原則 DAG。

feedback edge は:

```text
explicit FeedbackDelay node
minimum delay >= 1 sample
```

を必須とする。

暗黙 zero-delay feedback cycle は compile error。

## 31.14 VST級の機能の対応範囲

Soraoto WASM Plugin ABI 1.0 の機能対応:

| ネイティブのプラグインの機能 | Soraoto ABI 1.0 |
|---|---|
| 音声の音源 / エフェクト / 生成器 | Pluginの種類 + 音声/イベントのbus |
| 複数の入出力 / 動的な入出力 | descriptor + 安全な時点の再走査 |
| 単純 / 高度 / オフラインの入出力モード | PluginDescriptor.io_modes + PluginConfig.io_mode |
| サイドチェーン / aux | AudioBusのrole |
| サラウンド / アンビソニックス | ChannelLayout |
| 制御電圧のbus | `sample_semantics: control_voltage` |
| f32 / f64の処理 | サンプルの形式の交渉 |
| リアルタイム専用 / オフライン専用の能力 | PluginDescriptor.process_modes |
| 可変のブロック長 / 0フレームの処理 | ProcessBlock |
| サンプル精度のオートメーション | ParameterPoint |
| バイパス | PluginのパラメータまたはStandardBypass |
| 無音のフラグ / 休止 | silence_mask + WANTS_SLEEP |
| ライブのイベントのフラグ / 音符の長さの参考値 | SoraotoRealtimeEventV1.flags.LIVE + NOTE_ON.length_samples_hint |
| 音符ごとの表情 / MPE級の意味 | NOTE_EXPRESSION + note_id |
| 音符ごとの表情のbipolar/one-shot/absoluteと関連するパラメータ | NoteExpressionFlagsV1 / associated_parameter_id |
| 音符ごとの表情の書式化/解析 | 制御のopcode 34/35 |
| キースイッチ / アーティキュレーション | ArticulationDescriptor / KeySwitchDescriptor |
| MIDI 1 / MIDI 2 | イベントの方言 + MIDI1 / MIDI2_UMP |
| MIDI CCの出力 | CONTROLLERの対応付け、または生のMIDI1の出力イベント |
| 汎用の意味によるコントローラーのイベント | ControllerDescriptorV1 + CONTROLLER |
| MIDIコントローラーの対応付け | ControllerMappingDescriptor |
| MIDI learn | 制御のopcode 30..33 |
| Unit / マルチティンバーの構造 | UnitDescriptor |
| Programの一覧 / 音高の名前 | ProgramList + GET_PITCH_NAME |
| Programとプリセットの分類の属性 | ProgramInfoV1 + PresetMetaV1 |
| Unitの選択 / 変更の通知 | GET/SELECT_UNIT + HostRequest |
| モジュールの情報 / 複数のプラグインの配布 | `.soraotobundle` + PluginBundleV1 |
| プラグインのクラスの実体数 | PluginDescriptor.max_instances + bundleの発見用のメタデータ |
| プリセット / 設定 | DSLの`PluginConfigurationV1` + `.soraotopreset` |
| プラグインの置き換えの対応 | compatible_plugin_ids + parameter_aliases |
| パラメータの文字列の解析/書式化 | 制御のopcode |
| パラメータの機能のメタデータ | `function` |
| パラメータの隠し/一覧/循環のフラグ | ParameterDescriptorのフラグ |
| パラメータIDの対応付け | ParameterAliasDescriptor |
| チャンネルの文脈 | PluginConfig.channel_context |
| オートメーションの状態 | 設定 + ProcessContextのビット |
| 先読みの処理 | `process_mode: prefetch` |
| Busを有効にする要求 | HostRequest 20/21 |
| 音声の提示の遅延 | 設定 + ProcessContext |
| プラグインの遅延 / 余韻 | 必須のexport + PDC |
| トランスポートの制御 | リアルタイムのHostRequest 10..14 + リアルタイムでない`host_request`のimport |
| 単調に進む現在のHostの時刻 | ProcessContext |
| 処理の文脈の要件 | PluginDescriptor.process_context_requirements |
| コード / 音階 / SMPTE / MIDIクロックの文脈 | SoraotoProcessContextV1 |
| リアルタイムでないシステム時刻の問い合わせ | Hostのimport system_time_ns |
| リアルタイムから非リアルタイムへのデータ交換 | DataExchangeQueue + ProcessBlockのパケット |
| 遠隔操作用のパラメータの表示 | RemoteRepresentationV1 |
| 音符ごとの表情の物理的なUIへの対応付け | PhysicalUIMapV1 |
| UnitとBusの割り当ての変更 | UnitBusAssignmentV1 + HostRequest |
| Hostの機能の問い合わせ | host_query + host_capabilities |
| Hostのアプリケーションの識別 | PluginConfig.host_info / HostInfoV1 |
| オーケストラの奏法のプロファイル | OrchestralArticulationProfileV1 |
| 音符ごとの表情の文字列/整数 | NOTE_EXPRESSION_TEXT / INT |
| 任意のMIDI1 SysEx | SYSEXイベント |
| コード / 音階のイベント | CHORD / SCALEイベント |
| プリセットのメタ情報 | PresetMetaV1 |
| 処理部からHostへの解析/データ | 出力イベント / blob / 読み取り専用のパラメータ |
| 連動するパラメータの編集 | 双方向の操作のイベント + gesture_id |
| Hostから始まるパラメータの編集のまとまり | 入力の操作のイベント + ParameterPointのgesture_id |
| 進捗の報告 | Hostのimport progress_begin/update/end |
| 音楽のクリップボードの交換 | SoraotoClipboardV1 + VST-XMLのブリッジ |
| パラメータ/bus/経路の再起動の通知 | HostRequest 30..34 + descriptorの更新 |
| オフラインの処理 | `process_mode: offline` |
| 遠隔/分散できる処理の宣言 | PluginDescriptor.distributable |
| 障害の分離 | Wasmのサンドボックス + 代替/復旧 |

専用の画面は§70が定める。

Host は descriptor から generic parameter/preset/program UI を構築できる。

## 31.15 VST 3.8.1との同等性の範囲

目標とする対象:

```text
VST 3.8.1
published 2026-08-11
```

Soraoto Plugin ABI 1.0は、**プラグインの動作と専用の画面の、機能としての同等性**を目標とする。バイナリ、COM/インターフェース、パッケージの配置、ソースのAPIについて、VST3との互換性は**主張しない**。

### 構造の対応

```text
VST IComponent / IAudioProcessor
    ->
Soraoto Plugin process plane + lifecycle exports

VST IEditController
    ->
Soraoto Plugin control plane + editor instance (§70.3)

VST processor/controller state synchronization
    ->
GET_STATE / SET_STATE (§70.5)

VST IConnectionPoint / IMessage
    ->
commands, Data Exchange, and message actions through the Host (§70.8)

small processor -> host/controller values
    ->
output parameter changes / output events

VST beginEdit/performEdit/endEdit
    ->
PARAM_GESTURE_BEGIN / SoraotoParameterPointV1.gesture_id / PARAM_GESTURE_END

VST startGroupEdit/finishGroupEdit
    ->
one shared non-zero gesture_id across multiple writable parameters
    within one BEGIN..END editing session

large realtime -> non-realtime processor data
    ->
Data Exchange

VST IComponentHandler / restartComponent
    ->
SoraotoHostRequestV1 + non-RT host_request()

VST IHostApplication / IPlugInterfaceSupport
    ->
HostInfoV1 + host_query()

VST Module Factory / moduleinfo.json
    ->
.soraotoplug descriptor + .soraotobundle / PluginBundleV1

VST IPluginCompatibility / module compatibility list
    ->
compatible_plugin_ids

VST Units / Program Lists / ProgramListData
    ->
UnitDescriptor / ProgramListDescriptor

VST ParameterInfo / parameter function names
    ->
ParameterDescriptor + function

VST ProcessData / ProcessContext
    ->
SoraotoProcessBlockV1 / SoraotoProcessContextV1
```

### 部品が1つであることの違い

VST3は、音声の処理部と編集用コントローラーを分けてよく、処理部に`kDistributable`を付けられる。Soraotoは、制御と処理の面を分けた、1つの論理的なPluginの実体を使う。

したがって、VSTの次の構造上の仕組みがないことは、**機能の不足ではない**。

```text
processor/controller class-id lookup
processor/controller private connection object
```

外から観察できる同等の動作は、次で表す。

```text
one Plugin identity
one declarative DSL configuration model
song state and user state
typed parameters
control requests
HostRequest
Data Exchange
distributable declaration
```

### 専用の画面の対応

| VST 3 | Soraoto |
|---|---|
| 独自の画面、埋め込み | 宣言言語(§69)と`canvas`(§70.9) |
| 大きさの変更、表示の倍率 | `size`(§69.3)、`resize`(§70.9) |
| 右クリックのメニュー | Hostの標準のメニュー、`menu`(§69.5)、`show_menu`(§70.8) |
| つまみの操作の方法 | `knob_mode`(§70.9) |
| 画面の見本 | `/resources/snapshot.png`(§70.10) |
| 位置からのパラメータの検索 | `CanvasRegionV1.parameter_id`(§70.9) |
| 画面を開く要求 | `OPEN_EDITOR`(§70.10) |
| ヘルプ、製品情報 | `link`(§69.5)、descriptorの`homepage`(§70.10) |
| 画面側のタイマー | `next_timer_ms`(§70.8) |
| 画面側のステート | `target: user`(§70.5) |

OSのウィンドウとGPUの直接の利用、3D、シェーダーは対象外とする。

### プラットフォームと入れ物で除くもの

次は、Soraoto Pluginの意味のABIではなく、Hostとプラットフォームの統合である。

```text
native VST3 binary loading
VST3 OS installation/search paths
native code signing/notarization
iOS Inter-App Audio application embedding
```

これらは、External Plugin AdapterやHostの裏側で実装してよく、SoraotoのProject IRを変えない。

### 同等性の閉包の規則

宣言した対象VST3 3.8.1について:

```text
externally observable plug-in behavior
    must map to:
        a Soraoto ABI feature
        a standard processor/Host service
        or an explicit External Plugin Adapter boundary
```

今後の確認で、VST3 3.8.1の機能がどの分類にも当てはまらないと分かったら、それは実装の選択ではなく、**Soraoto DSLの仕様の不具合**である。

将来のVSTの版が、ABI 1.0を暗黙に拡張することはない。仕様の更新と、適合の一覧の改訂が必要である。

---

## 31.16 合成器(先に音を作るPlugin)

歌声の合成のように、処理期限の中では作れない音は、**合成器**が先に作る。合成器は、パッケージ(§22.1)の`/renderer/`にあるJavaScriptのモジュールで、Hostが専用のWorkerで動かす。音のthreadでは動かない。できた音は、Hostがエンジンのメモリへ置き、`rendered`の入力bus(§25.1)から`plugin.wasm`へ渡す。その後のエフェクトとミキサーは、ほかのPluginと変わらない。`SoraotoProcessBlockV1`に新しいフィールドはない。

### descriptor

`PluginDescriptorV1`に、次の任意のフィールドを加える。

```text
renderer: RendererDescriptorV1?

RendererDescriptorV1 {
    bus_id: UInt32              mainの音を受け取る、roleがrenderedの入力bus
    outputs: List<{ bus_id, rendered_id: UInt32 }>?   auxの出力(§25.1)と、その音を受け取るrenderedの入力bus。auxの出力をすべて1回ずつ書く
    parameters: List<UInt32>    合成器が使うパラメータのid。Stringは不可
    control_hz: UInt32          パラメータの値を渡す細かさ。1..1000
    timeout_ms: UInt32          進み具合の知らせがないまま待つ上限。1..600000
    timeline: (none | tempo | position)?    要求に入れる、曲のテンポと位置。省くとnone。下の「テンポと位置」
    repeatable: Bool?           falseなら、同じ要求の音が毎回同じとはかぎらない。省くとtrue
    phonemes: Bool?             trueなら、音素のずれを使い、音素の位置を返す。省くとfalse
}
```

### モジュール

`/renderer/main.js`は、`import`を持たない1つのESモジュールで、合成器を作る関数を`default`でexportする。

```text
export default async function create(host) {
    return { async render(request, { signal, progress }) { ... return { audio, lead, phonemes, outputs } } }
}

host.read(path)          -> Promise<Uint8Array>   /renderer/と/resources/のファイル。pathは"renderer/voice.json"の形
host.file(slot, name)    -> Promise<Blob>         曲が使う、枠(§70.6)のファイル
signal                   -> AbortSignal           結果が要らなくなったことの知らせ
progress(share)                                   0..1の進み具合。timeout_msを数え直す
audio                    -> List<Float32Array>    1つか2つのチャンネル。長さは同じ
lead                     -> UInt32                フレーズの始まりより前に鳴るサンプル数
phonemes                 -> List                  音素の位置。renderer.phonemesがtrueのときだけ
outputs                  -> List<{ bus_id, audio }>?   要求のoutputsにある出力の音。下の「複数の出力」
```

- `render`は、1度に1つだけ呼ぶ。
- 外部と通信してはならない(MUST NOT)。
- 同じ要求には、同じ音を返さなければならない(MUST)。乱数の種は、要求の内容から決める。`repeatable: false`を書けるのは、音源サーバー(§71)の音源だけとする。Hostは、できた音を使い回す。
- 音のサンプルレートは`request.sample_rate`とする。音源サーバーは作ったままの形で送り、Hostが変換した後の音をこの規則で見る(§71.5)。`lead`は10秒まで、音の長さは`lead + request.length`に30秒を足した長さまでとし、すべて有限の値とする。違反は、そのフレーズの失敗とする。
- エンジンのメモリ、ほかのPlugin、曲の本文は渡さない。

### 要求

```text
request {
    sample_rate: Float64
    length: UInt32                       最後の音符の終わりまで
    notes: List<{
        start, end: UInt32
        pitch: Float64                   MIDIの音高。小数は半音より細かい高さ
        velocity: Float64                0..1
        lyric: {
            surface, reading, language: String
            index, count: UInt32         メリスマの中の位置と数
            word_after, phrase_start, phrase_end: Bool
        }?
        phonemes: List<{ index: UInt32, offset: Int32 }>   音素のずれ。下の「音素の位置」
        curves: List<{ expression: UInt32, points: List<[at, value]> }>   §29.6の表情の番号
    }>
    parameters: List<{ id: UInt32, control_hz: UInt32, values: List<Float64> }>
    state: 曲に残すステート(§70.5)を読んだ値 | null
    outputs: List<UInt32>                曲が行き先を書いたauxの出力のbus_id。小さい順
    timeline: {
        tempo: { control_hz: UInt32, values: List<Float64> }     4分音符のBPM
        meters: List<{ at, numerator, denominator: UInt32 }>     拍子。先頭のatは0
        position: { beat, bar_beat: Float64 } | null
    } | null
}
```

時刻はすべて、フレーズの始まりから数えたサンプルとする。`timeline`が`position`の合成器への要求を除き、要求は曲の中での位置を含まない。そのため、フレーズを動かしても、要求は変わらない。

### 複数の出力

- 合成器は、要求の`outputs`にある出力の音だけを、答えの`outputs`に分けて返す。ほかの出力の音は`audio`に混ぜる(MUST)。
- どの出力の音も、`lead`は`audio`と同じとし、長さと値の条件も同じとする。長さは`audio`と違ってよい。
- 無音の出力は、答えから省いてよい。
- 要求にない出力と、同じ出力の2回目は、そのフレーズの失敗とする。

### テンポと位置

合成器は、テンポに同期する効果に要るものだけを、descriptorの`timeline`で求める。省略は`none`とし、ほかの値はdescriptorの誤りとする。

| `timeline` | 要求の`timeline` | 音を使い回せる範囲 |
|---|---|---|
| `none` | `null` | テンポと位置によらない |
| `tempo` | `position`が`null` | テンポと拍子が同じところ |
| `position` | すべて | 位置も同じところ。繰り返した区間は、1回ずつ作る |

- `tempo`の`control_hz`、値の数、時刻は、`parameters`と同じとする。最後の値より後では、最後の値が続くものとする。
- `meters`には、フレーズの始まりの拍子と、`length`より前で拍子が変わるところを入れる。どの項目も、`at`から新しい小節が始まる。
- `position`の`beat`はフレーズの始まり、`bar_beat`はその小節の先頭の位置とする。どちらも、1小節目の先頭からの4分音符の数で表し、`pickup`では負とする。`pickup`は1つの短い小節として扱い、`meters`には、同じ拍子でも1小節目の先頭を入れる。

### 音素の位置

音素の分け方、名前、既定の位置は、合成器が決める。曲は、既定からのずれ(§39.7の`phoneme_offsets`)だけを持つ。そのため、Hostは、音素の記号にも合成器の種類にも依存しない。

要求の`phonemes`は、`index`番目(0から)の音素の始まりを、既定から`offset`サンプルずらすことを表す。負の値は早く、正の値は遅くする。

- Hostは、0のずれを送らない。`renderer.phonemes`が`true`でない合成器には、いつも空の一覧を送る。
- `index`が音符の音素の数と等しい値は、最後の音素の終わりを動かす。既定の終わりのすぐ後ろに、次の音素が続くときは使わない。
- 音素の数より大きい`index`は使わない。エラーにもしない。
- 合成器は、音素の順序を保ち、どの音素も長さを持つように、位置を収めなければならない(MUST)。
- 隣り合う2つの音素の間の境界は、後ろの音素の始まりで動かす。前の音素の終わりも一緒に動く。

`renderer.phonemes`が`true`の合成器は、音と一緒に、すべての音素の位置を返さなければならない(MUST)。

```text
phonemes: List<{
    note: UInt32                 要求のnotesの番号
    index: UInt32                その音符の中の番号。0から順に並べる
    phoneme: String              表示する名前。空にしない
    start, end: Int32            音に使った位置
    base_start, base_end: Int32  ずれがないときの位置
    unread: Bool?                trueなら、歌詞を読めなかった音符。省くとfalse
}>
```

位置は、フレーズの始まりから数えた、要求の`sample_rate`のサンプルとする。音符の始まりより前の子音では、負になりうる。`start <= end`とし、同じ音符の音素は重ならない。Hostは、`-lead`より前の`start`と、返せる音の長さより後ろの位置を拒む。違反したとき、または一覧がないときは、そのフレーズの失敗とする。

歌詞を読めない音符があっても、合成器はフレーズを失敗にしてはならない(MUST NOT)。その音符と、その歌詞を延ばす音符だけを無音にし、ほかの音符は歌う。どの歌詞を読めるかは、合成器が決める。

- 読めなかった音符には、`index`が0で`unread`が`true`の項目を1つだけ返す(MUST)。`phoneme`は読めなかった読みそのものとし、`?`などの印を付けない。位置は音符の範囲とし、終わりは次の音素の始まりまでにしてもよい。その音符のずれは使わない。
- 読めなかった歌詞を延ばす音符(`lyric.index`が1以上)には、項目を返さない。
- Hostは、`unread`が真偽値でない項目と、`unread`が`true`の音符の2つ目の項目を拒む。違反は、そのフレーズの失敗とする。
- Hostは、読めなかった歌詞があることを利用者に示す(SHOULD)。

音素の名前の体系は決めない。Hostは、名前から音素の種類を判断しない。

Hostは、返された位置を表示に使い、ずれを直す画面を出してよい。音素の数より多いずれがあるときは、使われていないことを示す(SHOULD)。

### フレーズ

Hostは、trackの音符を時刻の順に見て、次の所で切る。

```text
歌詞のフレーズの終わり(PHRASE_END)を持つ単位の、最後の音符の後
前の音がすべて終わってから、次の音符までが0.2秒以上あるところ
```

同時に始まる音符の間では切らない。

### 使い回しと編集

音の鍵は、要求の内容、合成器のファイル、曲が使う枠のファイルから作るハッシュとする。Hostは、鍵が同じ音を作り直してはならない(MUST NOT)。音源サーバーから不可逆で届く音(§71.5)では、その形式とビットレートも鍵に入れる。必要な音質より高い音がすでにあれば、それを使う。

編集したときは、鍵が変わったフレーズだけを作り直す。新しい音ができるまでは、その場所で前の音を鳴らし続け、できたら約10ミリ秒で滑らかに入れ替える。前の音がないところと、合成に失敗したフレーズは無音とする。ほかのフレーズと、ほかのtrackの音は変わらない。

消したフレーズの音はすぐに外し、要らなくなった要求は取り消す。取り消した後に届いた音は、曲に入れない。

### 再生と書き出し

- 再生と移動は、始める位置から**ためる長さ**の間に鳴るフレーズができるまで待つ。Hostは、待っていることと進み具合を示す。停止で待ちは終わる。
- ためる長さは1秒以上とし、利用者が決めるか、Hostが自動で決める。自動では、頼んだフレーズの長さと、できて届くまでの時間から決める。音のできる速さが再生より遅いときは、曲の終わりまで途切れない見込みの長さとする。長さは、鳴る音を変えない。
- 自動の見込みは、合成器ごとに最近の記録から求める。記録がない間は、多めに見込む。起動した合成器の最初のフレーズは、準備の時間を含みうるため、ほかの記録があれば見込みに使わない。待っている間は、始められるまでの見込みの時間も示す(SHOULD)。
- 再生していない間も、曲を開いたときと編集が落ち着いたときに、フレーズを先に作っておく(SHOULD)。合成器の準備(モデルの読み込みなど)もここで済む。この間の失敗は、再生するまで示さなくてよい。
- 再生中は、これから鳴る位置に近いフレーズから作る。間に合わないフレーズは無音とし、Hostはそれを示す。
- 書き出しは、すべてのフレーズを待つ。1つでも失敗すれば、Pluginの名前と理由を示して誤りとする。

### 失敗

| 起きたこと | Hostがすること |
|---|---|
| `render`が失敗した、または誤った音を返した | そのフレーズを無音とし、理由を示す |
| 異常終了した、`timeout_ms`の間に応答がない、または始められない | Workerを止め、1度だけ作り直す |
| 作り直した後に、また起きた | 合成器を止め、残りのフレーズを無音とする。利用者が求めれば、もう一度試す |

どの場合も、エンジンとほかのtrackは鳴り続ける。

### 信頼

`/renderer/`のコードは、Hostのアプリと同じ権限で動く。そのため、Hostは、自分が配るPluginまたはHostが示す追加プラグインの一覧(§51.6)にあり、内容のハッシュが一覧のSHA-256と一致するものの合成器だけを動かす(MUST)。一覧にないPlugin（利用者が加えたPluginやURLで読むPlugin）が合成器を持つときは、加えるときと読み込むときの両方で、理由を示して拒否する。音源サーバーの音源は、Hostの外の別のプログラムで動くため、この制限を受けない。

# 49. MIDI / MPE / 汎用のイベント

Soraoto DSL内部のcanonical modelはMIDIではない。

```text
NoteEvent / PerformanceEvent
    ↓
Runtime binding
    ↓
SoraotoRealtimeEventV1
```

MIDI 1 / MIDI 2 / MPEはExternal Adapter boundaryでのみ使用する。

## 49.1 正規の音符の値

```text
Pitch:
    Float64 semitone position
    C-1 = 0

Velocity / Expression:
    0..1

note identity:
    EventId128 in Project/Performance IR
    bus-local UInt64 event_id in Plugin realtime ABI
```

MIDIへlowerするときだけ整数note/channel/controller表現へ変換する。

## 49.2 MIDI 1のチャンネルメッセージの符号化

7ビットのスカラー:

```text
u7(x: Norm) =
    clamp(
        round_ties_even(x * 127),
        0,
        127
    )
```

14ビットのスカラー:

```text
u14(x: Norm) =
    clamp(
        round_ties_even(x * 16383),
        0,
        16383
    )
```

音符のベロシティ:

```text
velocity > 0:
    NoteOn velocity = max(1, u7(velocity))

velocity == 0:
    NoteOn velocity = 1
```

ベロシティ0の音符も、意味の上では音符のイベントであり、MIDIのNoteOffへ書き換えない。

離鍵のベロシティ:

```text
u7(release_velocity)
```

元の意味が値を持つときに使う。なければ:

```text
64
```

ちょうど整数のPitchのMIDIノート番号:

```text
round(Pitch)
```

次の範囲になければならない。

```text
0..127
```

そうでなければ、MPE/MIDI2か、明示のAdapterが必要である。

## 49.3 生のMIDI 1イベント

`SoraotoRealtimeEventV1.MIDI1`は、SysEx以外の、完全な1〜3バイトのMIDI 1メッセージをちょうど1つ扱う。

許可するステータス:

```text
0x80..0xEF   channel voice
0xF1         MTC quarter frame
0xF2         song position
0xF3         song select
0xF6         tune request
0xF8         timing clock
0xFA         start
0xFB         continue
0xFC         stop
0xFE         active sensing
0xFF         system reset
```

`MIDI1`イベントでは、ランニングステータスを使わない。各イベントが、自身のステータスのバイトを持つ。

SysEx:

```text
0xF0 ... 0xF7
```

イベントの種類`SYSEX`を使い、先頭の`F0`と末尾の`F7`を含む完全なバイト列を保存する。

不正なMIDIメッセージは、Adapterまたは書き出しのエラーとする。

## 49.4 MIDI 2.0 UMP

`MIDI2_UMP`は、ちょうど1つのUMPメッセージに属する、完全な32ビットのUMPの語を1〜4個含む。

規則:

```text
word_count must match UMP message type
words stored in host-independent numeric UInt32 form
unused words = 0
```

対応付けがあれば、Soraotoの正規の意味のイベントから、MIDI 2.0のNote On/Off、Per-Note Controller、Registered/Assignable Controller、Orchestral Articulationの属性へ変換してよい。

MIDI2のバイト列の直列化は、WASM PluginのABIに含まれない。

## 49.5 MPEへの変換

MPEは、音符ごとの表情が必要なMIDI 1の対象にだけ使う。

既定のゾーン:

```text
master channel:
    1

member channels:
    2..16
```

同じMIDIの宛先がGeneral MIDIのドラムを運ぶとき:

```text
channel 10 excluded from member channels
```

上のチャンネル番号は、人が使う1から始まる表記である。

有効な1つの音符は、NoteOnからNoteOffまで、1つのメンバーチャンネルを占有する。

割り当て:

```text
lowest available member channel
```

離したチャンネルは、そのNoteOffと、同じサンプルの表情のメッセージをすべて出した後に、再び使える。

使えるチャンネルがないとき:

```text
Adapter error
```

音符を黙って奪うことはない。

## 49.6 MPEのピッチベンド

既定のピッチベンドの範囲:

```text
±48 semitones
```

Adapterの初期化で、メンバーチャンネルごとに、RPNのピッチベンドの感度を出す。

意味による音高について:

```text
base_note =
    clamp(round_ties_even(pitch), 0, 127)

delta =
    pitch - base_note
```

次のとき:

```text
abs(delta) > configured_bend_range
```

Adapterは、`abs(delta)`が最小になる別の整数の`base_note`を試す。

それでも範囲外のとき:

```text
Adapter error
```

14ビットのベンド:

```text
normalized =
    clamp(
        delta / bend_range,
        -1,
        1
    )

bend14 =
    clamp(
        round_ties_even(
            8192 + normalized * 8191
        ),
        0,
        16383
    )
```

中央:

```text
8192
```

音符ごとの音高の曲線は、正規の曲線の評価の後で値が変わる、Projectの音声サンプルごとに読む。MIDI Adapterがまとめてよいのは、同じ14ビットの値へ量子化される、連続したベンドの値だけである。

## 49.7 MPEの表情の対応付け

標準:

```text
pressure:
    Channel Pressure

timbre:
    CC74

pitch:
    Pitch Bend
```

値には§49.2の量子化を使う。

未知または独自の、音符ごとの表情:

```text
explicit External Adapter mapping required
```

なければ、Adapterのエラーとする。

## 49.8 MIDI 2への意味による変換

宛先がMIDI 2.0に対応するとき:

```text
NoteOn / NoteOff:
    MIDI 2 Channel Voice

pitch expression:
    Per-Note Pitch Bend / defined MIDI2 Per-Note Controller mapping

pressure/timbre/custom:
    NoteExpressionDescriptor / ControllerMappingDescriptor mapping

orchestral articulation:
    OrchestralArticulationProfileV1 mapping
```

次のとき、MPEよりMIDI 2への変換を優先する。

```text
destination declares midi2-ump support
```

ただし、AdapterのプロファイルがMIDI1/MPEを明示的に強制するときを除く。

## 49.9 Programとコントローラーの変換

正規のProgramChange:

```text
ProgramListDescriptor / program_id
```

MIDI 1への変換には、Adapterの対応付けが必要である。

```text
bank_msb
bank_lsb
program 0..127
```

正規の意味によるコントローラー:

```text
ControllerDescriptorV1.path
```

次を通して対応付ける。

```text
ControllerMappingDescriptor
```

または、Adapterのプロファイルの規則を使う。

関係のないPluginの間で、数値のコントローラーのIDが移植可能だと仮定しない。

## 49.10 時刻

宛先のAPIがサンプルの時刻に対応する限り、すべてのMIDIイベントは元のサンプルの位置を保つ。

サンプルの位置でスケジュールできない宛先:

```text
Host queues event for the nearest device scheduling quantum
```

量子化の規則:

```text
nearest quantum
ties -> earlier quantum
```

Hostは、グラフとPDCの時刻が正しくなるよう、出力のスケジュールで生じる遅延を、External Adapterのノードの遅延として公開しなければならない。

---

# 50. 実行時のPluginの結び付け / 外部のPlugin Adapter

## 50.1 WASM Pluginの結び付け

WASM Pluginは、Soraoto DSLのネイティブの実行時の拡張である。

```text
Performance/Event IR
    ↓
semantic binding
    ↓
SoraotoRealtimeEventV1
    ↓
WASM Plugin Host
```

結び付けには、Pluginのdescriptorのメタデータを使う。

```text
event buses
controllers
note expressions
articulations
units
parameters
```

Pluginが`soraoto-note-v1`を直接受け取るとき、MIDIへの変換は起こらない。

## 50.2 外部のAdapterの目的

第三者のネイティブのPlugin、ハードウェアのMIDI機器、音源ライブラリ、特定のプロトコルの楽器には、External Plugin Adapterを使う。

```text
Performance IR
    ↓
ExternalPluginAdapterV1
    ↓
MIDI1 / MPE / MIDI2 / native-plugin parameter+event API
```

利用者がAdapterのプロファイルを明示的に書かない限り、DSL / Performance IRは、ベンダー固有のキースイッチのノート番号やCC番号を直接保存しない。

## 50.3 Adapterのschema

```text
ExternalPluginAdapterV1 {
    id: String
    version: SemVer

    accepts: List<String>

    target: ExternalTargetV1

    articulation_mappings: List<ArticulationMappingV1>
    controller_mappings: List<ExternalControllerMappingV1>
    program_mappings: List<ExternalProgramMappingV1>
    parameter_mappings: List<ExternalParameterMappingV1>

    note_mode:
        direct
        midi1
        mpe
        midi2
}
```

`accepts`は、次のような正規の型の識別を含む。

```text
soraoto.performance.GuitarPerformance@1
soraoto.performance.BowedStringPerformance@1
soraoto.performance.NotePerformance@1
```

AdapterのIDには、逆引きDNS形式の安定した識別を使う。

## 50.4 対象

`ExternalTargetV1`は、`"kind"`による閉じたタグ付きの共用体とする。

```text
ExternalTargetV1 =
    MidiDeviceTargetV1
  | NativePluginTargetV1

MidiDeviceTargetV1 {
    kind: "midi_device"
    endpoint_id: String

    protocol:
        midi1
        midi2

    latency_samples: UInt32
}

NativePluginTargetV1 {
    kind: "native_plugin"

    format:
        vst3
        au
        aax
        clap

    plugin_id: String

    event_protocol:
        midi1
        midi2
        native

    latency_source:
        {
            "kind": "plugin"
        }
      | {
            "kind": "fixed",
            "samples": UInt32
        }
}
```

挙げたネイティブの形式は、裏側の対象の識別であり、Soraoto DSLが定めるバイナリのABIではない。

Hostは、ネイティブの形式の一部だけに対応してよい。使えない形式を必要とするProjectは、読み込みまたはコンパイルを明示的に失敗させる。

## 50.5 アーティキュレーションの対応付け

```text
ArticulationMappingV1 {
    semantic_id: String

    actions: List<AdapterActionV1>
}
```

`AdapterActionV1`は、`"kind"`による閉じたタグ付きの共用体とする。

```text
AdapterActionV1 =
    {
        "kind": "keyswitch",
        "note": UInt8,
        "velocity": Norm,
        "timing":
            "before_note"
            | "same_sample"
            | "release"
    }
  | {
        "kind": "cc",
        "cc": UInt8,
        "value": Norm
    }
  | {
        "kind": "midi2_controller",
        "controller": ControllerSpec,
        "value": Norm
    }
  | {
        "kind": "program",
        "program_mapping_id": String
    }
  | {
        "kind": "parameter",
        "parameter_mapping_id": String,
        "value": Value
    }
```

検査:

```text
keyswitch note 0..127
cc 0..127
semantic_id unique within Adapter
referenced mapping ids exist
```

## 50.6 キースイッチの時刻

`before_note`:

```text
default lead =
    min(10ms, one process block)
```

Hostは、その先行時間だけNoteOnより前に、キースイッチをスケジュールする。

NoteOnが、プロジェクトまたは弱起の開始に近すぎるとき:

```text
keyswitch clamped to earliest available sample
```

対象により大きい先行時間が必要なら、Adapterは次を宣言できる。

```text
keyswitch_lead: Time
```

これは対象に固有の拡張データに置き、Adapterの遅延とPDCに加える。

`same_sample`:

```text
keyswitch event ordered before target NoteOn
```

`release`:

```text
keyswitch emitted at source NoteOff
```

## 50.7 コントローラーの対応付け

```text
ExternalControllerMappingV1 {
    semantic_path: String

    target:
        {
            "kind": "cc",
            "cc": UInt8
        }
      | {
            "kind": "midi2",
            "controller": ControllerSpec
        }
      | {
            "kind": "native_parameter",
            "parameter_id": String
        }

    scale:
        linear
        inverted
}
```

正規化した値:

```text
linear:
    y = x

inverted:
    y = 1-x
```

型付きのPluginのパラメータの対応付けには、代わりに§50.9を使う。

## 50.8 Programの対応付け

```text
ExternalProgramMappingV1 {
    id: String

    bank_msb: UInt8?
    bank_lsb: UInt8?
    program: UInt8

    native_program_id: String?
}
```

MIDIの対象:

```text
program required 0..127
bank values optional 0..127
```

ネイティブの対象では、代わりに`native_program_id`を使ってよい。

## 50.9 パラメータの対応付け

```text
ExternalParameterMappingV1 {
    id: String

    semantic_path: String
    native_parameter_id: String

    source_min: Float64
    source_max: Float64

    target_min: Float64
    target_max: Float64

    curve:
        linear
        log
}
```

linear:

```text
u =
    (source - source_min)
    / (source_max - source_min)

target =
    lerp(target_min, target_max, clamp(u,0,1))
```

logには次が必要である。

```text
source_min > 0
source_max > 0
target_min > 0
target_max > 0
```

自然対数の領域で補間する。

## 50.10 音符の対応付け

`note_mode`:

```text
direct:
    target native API can consume canonical Pitch/NoteExpression semantics

midi1:
    §49 MIDI1 rules
    fractional/per-note expression unsupported unless explicit mappings remove the need

mpe:
    §49 MPE rules

midi2:
    §49 MIDI2 rules
```

Adapterは、`midi1`モードで、半端な音高を黙って丸めてはならない。次のどちらかを行わなければならない。

```text
map via explicit pitch mechanism
or
fail
```

## 50.11 演奏に固有の対応付け

ギターの例:

```text
GuitarPerformance.technique
    -> articulation semantic_id
    -> Adapter actions
```

弦とフレットのメタデータは、次へ対応付けてよい。

```text
vendor keyswitch
vendor CC
native event attribute
```

ただし、明示したAdapterの規則を通すときに限る。

擦弦楽器の例:

```text
bow_pressure
bow_speed
vibrato
```

次のような、意味によるコントローラーのパスへ対応付けてよい。

```text
strings.bow_pressure
strings.bow_speed
strings.vibrato
```

その後、§50.7/§50.9の対応付けを通す。

## 50.12 Adapterの決定性

Adapterの実行は純粋とする。

入力:

```text
Adapter profile
Performance/Event IR
Project timing/context
```

出力:

```text
deterministic event/parameter stream
```

禁止:

```text
wall clock
unseeded random
network
mutable external state during compile
```

Adapterが人間らしい揺らぎを必要とするなら、§19.6と同じ、キー付きの決定的な乱数のモデルと、明示したシードを使わなければならない。

## 50.13 Adapterの失敗

次のとき、コンパイルまたは結び付けのエラーとする。

```text
unsupported Performance type
missing articulation mapping
missing required controller mapping
fractional pitch cannot be represented
polyphonic expression cannot be represented
MPE channel capacity exceeded
native Plugin unavailable
required target parameter/program missing
```

意味の情報を黙って捨ててはならない。例外は、Adapterのフィールドが次を明示的に宣言したときだけである。

```text
loss_policy:
    drop
```

対象は、宣言したその任意の意味の経路だけとする。

既定:

```text
loss_policy = error
```

## 50.14 ネイティブのVST3の境界

VST3の裏側は、`ExternalTargetV1(kind=native_plugin, format=vst3)`を、導入済みのネイティブのVST3 Pluginへ結び付けてよい。

Soraoto DSLは、VST3のバイナリのABIを宣言し直さない。裏側は、次を変換する責任を持つ。

```text
Soraoto Audio/Event graph
Plugin state
Parameter automation
Units / Program Lists
MIDI / Note Expression
Latency / Tail
Sidechain / Bus negotiation
```

変換先は、ネイティブのVST3 APIとする。

ベンダー固有のデータを次に閉じ込めるため、SoraotoのProjectは移植可能なままである。

```text
ExternalPluginAdapterV1
native Plugin state blob
target Plugin identity
```

ネイティブのプラグインの画面の埋め込みは、アダプターの担当とする。

---

# 59. ABI / 言語の適合

Draft v0.5 は第三者互換実装に必要な normative wire/semantic contract を固定する。

版の軸:

```text
Soraoto DSL Language:
    Draft v0.5

Component ABI:
    soraoto:component@1.0.0

WASM Plugin ABI:
    1.0
```

## 59.1 機能の交渉 / 変えてよい点

次は **仕様済み capability negotiation** であり、実装間の合法なvariation pointである。

```text
f64 support
simd128 requirement
supported channel layouts
active buses
event dialects
audio-rate modulation support
factory presets/program lists
custom note expressions
```

Plugin descriptor が capability を明示し、Host は利用可否を deterministic に決定する。

## 59.2 前方互換

Component:

```text
same Component ABI major required
unknown CBOR fields ignored
required unknown operation -> error
```

Plugin:

```text
same ABI major required
Plugin minor <= Host minor
unknown optional CBOR descriptor fields ignored
unknown required capability -> load error
```

リアルタイムの拡張できる構造体:

```text
SoraotoProcessBlockV1
SoraotoProcessContextV1
SoraotoRealtimeEventV1
```

は `size` を持ち、receiver は自身が知る prefix だけを読む。

ABI 1.0の固定長の構造体:

```text
SoraotoAudioBusBufferV1
SoraotoParameterPointV1
SoraotoModulationBufferV1
SoraotoAssetRequestV1
SoraotoAssetCompletionV1
SoraotoHostRequestV1
SoraotoDataExchangePacketV1
```

は ABI major 内で byte size を変更しない。

reserved field の新規意味は ABI minor capability negotiation 後のみ使用可能。

追加データが必要な場合は ProcessBlock の tail に新 pointer/count field を追加する。

未知のリアルタイムのイベントの`kind`:

```text
Host/Plugin は `size` bytes skip
```

ただし required event dialect で unknown mandatory event を受け取った場合は configuration error。

## 59.3 ソースの構文

リアルタイムの拡張を取り込む構文は、`import plugin X from "..."`だけとする。別名は受け付けない。

---

## 59.4 ABIを暗黙に作らない

ABI 1.0 の具体 interface / memory layout / encoding は本仕様を唯一の source of truth とする。

実装は独自の:

```text
extra exported symbol requirement
private parameter binary layout
private event layout
private Component WIT world
```

を project portability の必須条件にしてはならない。

Vendor extension は:

```text
custom descriptor field
custom event dialect
custom event kind >= vendor range
```

として namespace 化し、標準 capability がない Host でも Plugin 自体を安全に reject / degrade できるようにする。

---

# 60. 整合の規則

この節は、**横断的な整合の規則**を定める。機能ごとの章が担当する詳しい意味を重複して書かない。

## 60.0 意味の担当の登録簿

意味についての疑問では、次の章が唯一の規範の担当である。

| 概念 | 意味の唯一の担当 |
|---|---|
| 音符と小節の列 | §5–12 |
| `let`、断片、繰り返し、計算 | §16–18、§62.11.1 |
| MacroのStreamの意味 | §19 |
| Componentのソース/API/モデル | §20 |
| Componentの実行のABI | §21 |
| WASM Pluginのパッケージ/実行時のモデル | §22–31 |
| 区間、演奏順、track、オートメーション | §32–34、§46–48 |
| 楽器の演奏のソースからの変換 | §35–40 |
| MIDI/MPE/外部のネイティブへの変換 | §49–50 |
| Projectと描画の決定性 | §60.3 |
| ソースの形式文法/型の仕組み | §62 |
| 正規のPerformance/Event IR | §63 |
| 音声クリップ | §64 |
| 標準の処理器 | §65 |
| 交換形式 | §66 |
| 適合の要件 | §67 |
| 完全性の一覧 | §68 |

規則:

```text
1. A normative semantic/schema definition must have one owning section.

2. Other normative sections:
       reference the owner
       may add only genuinely cross-cutting constraints
       must not restate the owner's signature/schema as a second definition.

3. Non-normative examples/quick references:
       may summarize
       never override the owner.

4. If two normative sections disagree:
       this is specification defect / semantic drift
       not implementation freedom.

5. Renaming/changing an owned semantic:
       update the owner first
       then update references/examples
       validator must reject known stale aliases/signatures.
```

正規の用語:

```text
WASM Plugin:
    runtime extension defined by §22–31

Component:
    compile-time extension defined by §20–21

External Plugin Adapter:
    external/vendor/protocol bridge defined by §49–50

Instrument Performance:
    canonical instrument intent model defined by §35–40 / §63
```

リアルタイムの拡張の名前は`WASM Plugin`だけとする。

`Plugin Adapter`を、WASM PluginのHostの意味で使ってはならない。`Adapter`は、外部、ベンダー、プロトコルへの変換だけを意味する。

## 60.1 コンパイル時と実行時の境界

```text
Source / let / macro / Component
    Audio Thread 禁止

Resolved Project IR
    runtime boundary

WASM Plugin
    Audio Thread 許可
```

## 60.2 型の境界

```text
DSL / Project IR:
    typed values

Component ABI:
    tagged typed CBOR Value

Plugin control plane:
    Deterministic CBOR

Plugin realtime plane:
    fixed binary structs
    normalized numeric parameters
    planar audio buffers
```

## 60.3 決定性の境界

```text
Language / Macro / Component:
    deterministic required

Realtime DSP:
    same input/state/context で reproducible を要求
    floating-point bit-identical result は異なる CPU/runtime 間では要求しない
```

Offline render で strict reproducibility が必要な曲は、次を指定できる。

```soraoto
render Main { deterministic_dsp: true }
```

この場合 Host は:

```text
fixed block partition
fixed sample format
fixed Plugin scheduling order
no host monotonic time
fixed random seed
```

を使用する。

Plugin が `deterministic_dsp` capability を満たさない場合と、合成器(§31.16)が`repeatable: false`の場合は、render start 前に error。

`deterministic_dsp: true` の意味:

同一:

```text
Plugin binary
state
input audio/events
parameter/modulation streams
sample format
block partition
ProcessContext
Host ABI major/minor
Wasm runtime numeric semantics
```

に対し同一 output bit pattern を返す。

異なる CPU architecture / Wasm runtime backend 間の bit identity は要求しない。

## 60.4 規範の完全性

規範の完全性の一覧は**§68**だけとする。

この節では、意図的に一覧を繰り返さない。Draft v0.5の閉包に機能を加えたり除いたりするときは、§68だけを更新する。

能力、資源、Hostの配備の制限は、定義済みの約束の中での有効な実装の選択を表す。それだけで、意味が未定義だということにはならない。

## 60.5 ずれを防ぐ要件

仕様の検査器は、少なくとも次を確かめなければならない。

```text
deprecated semantic aliases/signatures do not reappear

numbered cross-references resolve

named wire schemas are not multiply defined

fixed ABI structs preserve declared sizes

formal EBNF nonterminals are closed
```

早見表や例の食い違いは、文書の不具合とする。規範の重複の食い違いは、仕様の不具合とする。

---
