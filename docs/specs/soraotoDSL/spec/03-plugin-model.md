# WASM Pluginのモデル / 制御

**Soraoto DSL:** Draft v0.5  
**状態:** 規範  
**最上位:** `../soraotoDSL.md`

章番号は全仕様で共有し、`§N.M`参照はファイル境界を越えて有効。

---

# 22. WASM Plugin

WASM Plugin は realtime/offline runtime extension の canonical model。

```text
import plugin SoraotoSynth from "./plugins/soraoto-synth.wasm"
import plugin SoraotoDelay from "./plugins/delay.wasm"
import plugin Singer from net.vendor.singer
```

対象:

```text
instrument
sampler
effect
generator
analyzer
event_effect
hybrid
```

専用の画面、ステート、コマンドは§70が定める。

永続的なPluginの設定は、曲のDSLに書く型付きのパラメータの値と、`song`のステート(§70.5)で表す。

## 22.1 Pluginのバイナリ / パッケージ

コードだけのPlugin:

```text
foo.wasm
```

資源を持つPlugin:

```text
Foo.soraotoplug
```

`.soraotoplug` は ZIP container。

必須 entry:

```text
/plugin.wasm
```

資源の最上位:

```text
/resources/
```

合成器(§31.16)の最上位:

```text
/renderer/
```

`/renderer/`があるときは、`/renderer/main.js`が必須である。descriptorの`renderer`(§24.3)と`/renderer/main.js`は、両方あるか、両方ないかのどちらかとする。片方だけのパッケージは検査の誤りとする。`/renderer/`は`.soraotoplug`だけが持てる。そのため、`renderer`を持つPluginを`.wasm`だけで配ることはできない。

パッケージの制約:

```text
UTF-8 path
forward slash separator
absolute path禁止
".." segment禁止
symlink禁止
encrypted ZIP禁止
duplicate normalized path禁止
```

`plugin://<plugin-id>/<path>` は:

```text
/resources/<path>
```

へ解決する。

`plugin.wasm`の中のアーカイブ(§70.1)も、同じURIで読む。

`asset://<sha256>` は package 外の Project Asset Registry と、枠のファイル(§70.6)。

Package digest は ZIP metadata に依存させない。

```text
entries =
    [
      ["/plugin.wasm", SHA256(uncompressed plugin.wasm)],
      ... all /resources files ...,
      ... all /renderer files ...
    ]

sort entries by UTF-8 path byte order

package_digest =
    SHA-256(
      "soraoto:plugin-package:v1"
      || Deterministic-CBOR(entries)
    )
```

directory entry 自体は digest 対象外。
ZIP timestamp/compression method/order は identity に影響しない。

### 複数のPluginの配布用bundle

VST3 Factory / Module Info 相当の **配布単位**は `.soraotobundle` とする。
Realtime instance ABI は変えず、各 Plugin は引き続き1 Core Wasm instanceである。

```text
Suite.soraotobundle
```

`.soraotobundle` は ZIP container。

必須:

```text
/bundle.cbor
/plugins/*.soraotoplug
```

`bundle.cbor`:

```text
PluginBundleV1 {
    format: 1

    id: String
    vendor: String
    vendor_url: String?
    vendor_email: String?

    name: String
    version: SemVer

    plugins: List<PluginBundleEntryV1>
}

PluginBundleEntryV1 {
    plugin_id: String
    name: String
    version: SemVer

    categories: List<String>
    kinds: List<PluginKind>

    max_instances: UInt32 | null
    distributable: Bool

    process_modes: List<PluginProcessMode>
    io_modes: List<PluginIOMode>

    compatible_plugin_ids: List<String>

    path: String
    sha256: String
}
```

制約:

```text
bundle id:
    same reverse-DNS grammar as Plugin id

path:
    normalized relative UTF-8 path
    must begin "plugins/"
    must end ".soraotoplug"
    no absolute path
    no "." / ".." segment
    unique

plugin_id:
    unique within bundle

categories:
    canonical UTF-8 byte-order sort
    exact duplicates removed

compatible_plugin_ids:
    same validation rules as PluginDescriptorV1
    must not contain plugin_id

process_modes / io_modes:
    non-empty and valid descriptor enum values

vendor_email:
    when present, UTF-8 text containing an RFC 5322 addr-spec or "mailto:" URI

sha256:
    64 lowercase hex
    SHA-256 of exact nested .soraotoplug file bytes
```

Host は entry metadata と nested `.soraotoplug` の `PluginDescriptorV1` を照合する。

必須一致:

```text
plugin_id             == descriptor.id
name                  == descriptor.name
version               == descriptor.version
categories            == descriptor.categories or []
kinds                 == descriptor.kinds
max_instances         == descriptor.max_instances
distributable         == descriptor.distributable
process_modes         == descriptor.process_modes
io_modes              == descriptor.io_modes
compatible_plugin_ids == descriptor.compatible_plugin_ids
```

不一致は bundle validation error。

発見用の項目を重複して持つため、Hostは、Pluginのコードを実体化せずに、`bundle.cbor`からクラス、機能、置き換えの関係を列挙できる。入れ子の`.soraotoplug`のdescriptorが正であり、使う前に照合する。

import:

```text
import plugin SoraotoSynth
from "./Suite.soraotobundle#net.vendor.soraoto-synth"
```

fragment は exact `plugin_id`。
fragment が無い bundle import は、plugins が exactly 1 entry の場合のみ許可。

bundleのdigest:

```text
manifest =
    Deterministic-CBOR(PluginBundleV1)

entries =
    sorted [
      [path, SHA-256(exact nested .soraotoplug bytes)]
    ]

bundle_digest =
    SHA-256(
      "soraoto:plugin-bundle:v1"
      || manifest
      || Deterministic-CBOR(entries)
    )
```

ZIP timestamp/compression/order は bundle identity に影響しない。

`.soraotobundle` は distribution/discovery convenienceであり、
Plugin間で自由に書き合う共有状態のABIを提供しない。memoryの扱いは §22.2.1。

## 22.2 実行時の構造

Soraoto Plugin ABI 1.0は、VSTのように処理部と編集用コントローラーの組を必須とせず、意図的に**論理的なPluginの実体を1つ**だけ使う。専用の画面を持つPluginでは、同じmoduleからGUI用の実体を別に作る(§70.3)。

```text
parameter metadata / formatting / programs / units / MIDI mapping
    -> Plugin control plane

realtime DSP / events
    -> process plane

large realtime -> non-realtime data
    -> Data Exchange

persistent control/DSP synchronization
    -> one Plugin state model
```

したがって、2つの実体は直接やり取りしない。音を出す実体からはData Exchange、GUI用の実体からはパラメータ、ステート、`message`(§70.8)を使い、すべてHostを通す。

```text
1 PluginNode
    =
1 instance block (all mutable state, allocated by the Host)
```

Plugin の可変状態はすべて、Host が確保する **instance block**(`inst`)に置く。
module 自身は可変状態を持たない。したがって、1つの module を複数の thread で実体化し、
任意の thread が任意の `inst` を処理できる。

同一 `inst` への concurrent call は行わない。
Graph scheduler は異なる `inst` を別 thread で並列処理できる。
同じ `inst` を処理する thread は call ごとに変わってよい。

### 22.2.1 メモリの方式

Host は `inst` ごとに memory mode を選ぶ。Plugin binary と ABI は両 mode で同一であり、
Plugin は mode を知る必要がない。

```text
shared:
    env.memory = Host engine memory
    audio / event / parameter ranges are passed by pointer without copying
    a stray write can damage the Host or other Plugins
    a trap stops the whole engine

isolated:
    env.memory = a separate memory of the same shared type
    env.__indirect_function_table = a separate table
    audio / event / parameter ranges are copied by the Host
    a stray write stays inside the separate memory
    a trap faults only that node
```

mode は Host の信頼判断であり、Project DSL からは指定できない。
両 mode の出力 PCM は bit-identical でなければならない。

## 22.3 WebAssemblyの範囲

WASM Plugin ABI 1.0 は **WebAssembly Core Module** を使用する。

必須:

```text
memory32
little-endian WebAssembly numeric representation
position-independent module with exactly one "dylink.0" custom section
one imported shared memory env.memory, declared maximum 65536 pages
```

禁止:

```text
WASI import
Component Model import/export
defined or exported memory
mutable static data
memory.grow
arbitrary host imports
memory64
GC references as ABI values
```

ABI 1.0のCore Wasmの範囲:

```text
base WebAssembly MVP numeric/control/memory instructions
+ sign-extension
+ multi-value
+ bulk-memory
+ simd128
+ threads (shared memory and atomics)
```

`required_wasm_features`の標準の値:

```text
simd128
shared-memory
bulk-memory
sign-extension
multi-value
```

`simd128` と `shared-memory` は必須であり、descriptor の `required_wasm_features` に必ず含める。
`relaxed-simd` は CPU により結果が変わるため禁止する。
`memory.atomic.wait32/64` は linker が生成する start function の中だけで許可する。

明示的に禁止:

```text
relaxed-simd
memory64
GC
exception-handling
tail-call
multiple-memories
reference-types exposed through ABI
WASI
```

Host が required feature を提供できない場合は load error。

未列挙 Core Wasm proposal feature を Plugin が使用した場合 ABI validation error。

## 22.4 ABIの版番号

必須のexport:

```text
soraoto_plugin_abi_version() -> i32
```

ビットの配置:

```text
bits 31..16 = major
bits 15..0  = minor
```

ABI 1.0:

```text
0x0001_0000
```

Host と Plugin の major は一致必須。

Plugin minor <= Host supported minor なら load 可能。

Core Wasmの関数のABIのスカラーの規約:

```text
pointer:
    i32 bit pattern interpreted as unsigned memory32 byte offset

size / len / capacity passed as i32:
    0 .. 2,147,483,647 only

status/result i32:
    signed two's-complement

i64 documented as unsigned:
    raw 64-bit bit pattern

i64 documented as signed:
    signed two's-complement
```

`ptr + len` は unsigned overflow を起こさず current `env.memory` size 以下でなければならない。

Realtime ABI の拡張規則は §59.2 に従う。

---

# 23. PluginモジュールのABI

## 23.1 モジュールのimport / export

### 23.1.1 モジュールの環境

```text
env.memory
    shared memory, declared maximum 65536 pages

env.__indirect_function_table
    funcref table

env.__memory_base    immutable i32
env.__table_base     immutable i32
env.__stack_pointer  mutable i32
```

Plugin は必要なものだけ import する。`env.memory` は必須。
`GOT.mem` / `GOT.func` を含む、上記以外の `env` import と dynamic-linking import は load error。

Host の義務:

```text
1. dylink.0 の mem_size / mem_align / table_size / table_align に従い、
   module の static data 領域と table 領域を確保する。needed libraries は空でなければならない。

2. static data 領域は、最初の instantiate の前に 0 で埋める。

3. 同じ memory に対する全 thread の instantiate で、同じ __memory_base と __table_base を渡す。
   static data に書かれる function pointer は table index であり、全 thread で一致しなければならない。

4. 最初の instantiate と、export されていれば __wasm_apply_data_relocs() を1回だけ実行し、
   完了してから他の thread の instantiate を始める。

5. __stack_pointer は thread ごとに別の stack を指す。16-byte aligned、1 stack 64 KiB 以上。
```

手順4の後、static data 領域は read-only である。Plugin は書き換えてはならない。
`dylink.0` の `mem_size` のうち初期化データを持たない部分は、linker の初期化 flag 4 bytes と
alignment padding だけを許可する(`.bss` の禁止)。

### 23.1.2 必須のexport

```text
soraoto_plugin_abi_version() -> i32

soraoto_plugin_layout(
    config_ptr: i32,
    config_len: i32,
    layout_ptr: i32
) -> i32

soraoto_plugin_create(
    inst: i32,
    config_ptr: i32,
    config_len: i32
) -> i32

soraoto_plugin_destroy(inst: i32)

soraoto_plugin_control(
    inst: i32,
    opcode: i32,
    request_ptr: i32,
    request_len: i32,
    response_ptr: i32,
    response_capacity: i32
) -> i32

soraoto_plugin_activate(inst: i32) -> i32
soraoto_plugin_deactivate(inst: i32)

soraoto_plugin_start_processing(inst: i32) -> i32
soraoto_plugin_stop_processing(inst: i32)

soraoto_plugin_process(
    inst: i32,
    process_block_ptr: i32
) -> i32

soraoto_plugin_reset(inst: i32)

soraoto_plugin_latency_samples(inst: i32) -> i32
soraoto_plugin_tail_samples(inst: i32) -> i64
```

Plugin は memory を export しない。上記以外の export は Host が無視する。

### 23.1.3 実体の領域

`soraoto_plugin_layout` は、`PluginConfigV1`(§28.3)で動く instance に必要な領域を返す。

```text
SoraotoInstanceLayoutV1 — 8 bytes

0    4   size: u32     > 0
4    4   align: u32    power-of-two, 16 <= align <= 64
```

`soraoto_plugin_layout` は副作用を持たず、同じ config には同じ結果を返す。

`soraoto_plugin_create` の契約:

```text
Host:
    inst は layout の size / align を満たし、全 byte が 0 である
    create に渡す config は layout に渡したものと同一 bytes である
    destroy まで inst を移動、解放、変更しない

Plugin:
    instance の全可変状態を [inst, inst + size) に置く
    config bytes が後で必要なら inst へ写す
```

create に渡した config は、その instance の **容量** を決める。後の `CONFIGURE` が
より大きい領域を必要とする場合は `SORAOTO_E_INCOMPATIBLE_LAYOUT` を返し、状態を変えない。
Host は instance を作り直す。

memory allocator を ABI に置かない。Plugin は memory を確保も解放もせず、必要量を layout で宣言する。

### 23.1.4 書き込める範囲

各 call 中に Plugin が書いてよい範囲:

```text
[inst, inst + size)
その call に渡された output / response range
current thread の stack
```

---

## 23.2 許可されたHostのimport

Plugin が import できる namespace は:

```text
soraoto_host_v1
```

定義済み import:

```text
log(
    level: i32,
    utf8_ptr: i32,
    utf8_len: i32
)

asset_open(
    uri_ptr: i32,
    uri_len: i32
) -> i32

asset_size(
    handle: i32
) -> i64

asset_read(
    handle: i32,
    offset: i64,
    dst_ptr: i32,
    len: i32
) -> i32

asset_close(
    handle: i32
)

host_query(
    feature_ptr: i32,
    feature_len: i32
) -> i32

system_time_ns() -> i64

host_request(
    kind: i32,
    arg0: i64,
    arg1: i64,
    arg2: i64
) -> i32

progress_begin(
    kind: i32,
    title_ptr: i32,
    title_len: i32
) -> i64

progress_update(
    progress_id: i64,
    normalized: f64
) -> i32

progress_end(
    progress_id: i64,
    status: i32
) -> i32
```

`host_query`:

```text
1  supported
0  unsupported
<0 status code
```

`system_time_ns` は ProcessContext の `system_time_ns` と同一 monotonic clock domain の現在値を返す。
capability `system-time` が無い場合は `-1`。

`host_request` は §29.11 `SoraotoHostRequestV1.kind/arg0/arg1/arg2` と同じ numeric contract を non-realtime control plane から使用する。

```text
0:
    request accepted/queued

SORAOTO_E_UNSUPPORTED:
    Host/capability does not support that request

SORAOTO_E_BAD_STATE:
    request is not legal in the current Host/transport state

SORAOTO_E_INVALID_ARGUMENT:
    kind/arguments invalid
```

`host_request` は Host action を同期完了させるAPIではない。
特に transport / bus / reload request は safe point で処理できる。
Plugin は return `0` だけで requested state が即時成立したと仮定してはならず、次の ProcessContext / GET_ACTIVE_CONFIG / descriptor refresh を authoritative result とする。

Realtime `soraoto_plugin_process` から同じ要求を出す場合は `ProcessBlock.host_requests` を使い、`host_request` import を呼ばない。

これにより transport停止中など `process` callback が発生していない状態でも、`soraoto_plugin_control` 等の non-realtime call 内から Transport Control 相当要求を出せる。

Progress API は non-realtime の長時間処理専用。

```text
progress kind:
0 generic
1 loading
2 analysis
3 rendering
4 migration
```

Plugin は必要なものだけ import してよい。

上記以外の import が存在する module は load error。

Hostのimportの数値の意味:

```text
log level:
    0 trace
    1 debug
    2 info
    3 warning
    4 error

asset_open:
    >0 asset handle
    <0 status code

asset_size:
    >=0 byte size
    <0  status code

asset_read:
    >=0 bytes read
    <0  status code
```

`asset_read` は EOF で request length より短い値を返せる。

`asset_close(0)` は no-op。

これら import は次から呼び出せる。

```text
create
control
activate
deactivate
destroy
```

`host_request` の notification/transport要求もこの non-realtime call-state に限定する。
Host import callは現在のPlugin exportがreturnするまで実際のPlugin state-transition callbackをre-enterしてはならない。

次から呼び出してはならない。

```text
start_processing
process
stop_processing
```

## 23.3 状態コード

```text
 0  SORAOTO_OK

-1  SORAOTO_E_INVALID_ARGUMENT
-2  SORAOTO_E_BAD_STATE
-3  SORAOTO_E_UNSUPPORTED
-4  SORAOTO_E_BUFFER_TOO_SMALL
-5  SORAOTO_E_INCOMPATIBLE_LAYOUT
-6  SORAOTO_E_OUT_OF_MEMORY
-7  reserved
-8  SORAOTO_E_ASSET_UNAVAILABLE
-9  SORAOTO_E_INTERNAL
-10 SORAOTO_E_CANCELLED
```

Trap は status code ではなく Plugin fault。

## 23.4 制御のopcode

`soraoto_plugin_control` request/response payload は §61 の Deterministic CBOR wire schema に従う。

呼び出しの規約:

```text
request:
    every opcode carries exactly one CBOR item

schema request = null:
    request_len = 1
    request bytes = 0xf6 (CBOR null)

request_ptr:
    non-zero when request_len > 0

request/response memory ranges:
    in-bounds
    non-overlapping

mutation opcode:
    response_ptr = 0
    response_capacity = 0

query opcode size-query:
    response_ptr = 0
    response_capacity = 0

query opcode normal:
    response_ptr != 0
```

問い合わせの戻り値:

```text
r < 0:
    status error

r >= 0 and r <= response_capacity:
    exactly r response bytes written

r > response_capacity:
    no response bytes written
    r = required capacity
```

size-query は side-effect free で、required response size を返す。

CBOR response size が `2,147,483,647` bytes を超える query は `SORAOTO_E_OUT_OF_MEMORY`。

固定 opcode:

```text
1   GET_DESCRIPTOR
2   CONFIGURE
3   GET_ACTIVE_CONFIG
4   GET_PARAMETER_SNAPSHOT
5   GET_REMOTE_REPRESENTATIONS
6   GET_PHYSICAL_UI_MAPPINGS
7   GET_UNIT_BUS_ASSIGNMENTS
8   GET_ORCHESTRAL_ARTICULATIONS
9   SET_PARAMETER_VALUES

10  LOAD_FACTORY_PRESET
11  FORMAT_PARAMETER_VALUE
12  PARSE_PARAMETER_TEXT

20  GET_PROGRAM_INFO
21  LOAD_PROGRAM
22  GET_PITCH_NAME
23..26 reserved
27  SET_PROGRAM_NAME
28  GET_SELECTED_UNIT
29  SELECT_UNIT

30  BEGIN_MIDI_LEARN
31  LEARN_CONTROLLER
32  END_MIDI_LEARN
33  GET_CONTROLLER_MAPPINGS

34  FORMAT_NOTE_EXPRESSION_VALUE
35  PARSE_NOTE_EXPRESSION_TEXT

36  GET_STATE
37  SET_STATE
38  CHECK_STATE
39  LIST_FILES
40  GET_FILE
41  SET_FILE
42  RUN_COMMAND
43  UI_EVENTS
44  GET_UI_OUTPUT
```

36〜44の種類、要求、応答、呼び出せる状態は§70.4が定める。

問い合わせのopcode:

```text
GET_DESCRIPTOR
GET_ACTIVE_CONFIG
GET_PARAMETER_SNAPSHOT
GET_REMOTE_REPRESENTATIONS
GET_PHYSICAL_UI_MAPPINGS
GET_UNIT_BUS_ASSIGNMENTS
GET_ORCHESTRAL_ARTICULATIONS
FORMAT_PARAMETER_VALUE
PARSE_PARAMETER_TEXT
GET_PROGRAM_INFO
GET_PITCH_NAME
GET_SELECTED_UNIT
GET_CONTROLLER_MAPPINGS
FORMAT_NOTE_EXPRESSION_VALUE
PARSE_NOTE_EXPRESSION_TEXT
```

Query で `response_ptr = 0 && response_capacity = 0` の場合、副作用を起こさず必要 byte 数を正の戻り値で返す。
本呼び出しでは書き込んだ byte 数を返す。

変更のopcode:

```text
CONFIGURE
SET_PARAMETER_VALUES
LOAD_FACTORY_PRESET
LOAD_PROGRAM
SET_PROGRAM_NAME
SELECT_UNIT
BEGIN_MIDI_LEARN
LEARN_CONTROLLER
END_MIDI_LEARN
```

成功は `0`、失敗は負の status code。

### 制御のopcodeと呼び出せる状態の一覧

すべての呼び出しに、次が必要である。

```text
not Processing
```

ただし、より厳しい状態を挙げている場合はそれに従う。

```text
GET_DESCRIPTOR
GET_PARAMETER_SNAPSHOT
GET_REMOTE_REPRESENTATIONS
GET_PHYSICAL_UI_MAPPINGS
GET_ORCHESTRAL_ARTICULATIONS
FORMAT_PARAMETER_VALUE
PARSE_PARAMETER_TEXT
GET_PROGRAM_INFO
GET_PITCH_NAME
GET_SELECTED_UNIT
GET_CONTROLLER_MAPPINGS
FORMAT_NOTE_EXPRESSION_VALUE
PARSE_NOTE_EXPRESSION_TEXT:
    Initialized
    Configured
    Active

CONFIGURE:
    Initialized
    Configured

    Active only for the lightweight reconfiguration allowed by §28:
        same sample_rate
        same sample_format
        same max_frames
        same process_mode
        same active audio/event buses
        same data-exchange queues/capacities

        only automation_state and/or channel_context may differ

GET_ACTIVE_CONFIG
GET_UNIT_BUS_ASSIGNMENTS:
    Configured
    Active

SET_PARAMETER_VALUES
LOAD_FACTORY_PRESET
LOAD_PROGRAM
SET_PROGRAM_NAME
SELECT_UNIT
BEGIN_MIDI_LEARN
LEARN_CONTROLLER
END_MIDI_LEARN:
    Configured
    Active
```

別の状態でopcodeを呼ぶと、次を返す。

```text
SORAOTO_E_BAD_STATE
```

`Active`状態での変更のopcodeは、PluginがProcessingでないときだけ呼ばなければならない。変更によって、descriptor、配置、文脈の要件が変わったときは、Hostは、Processingを再開する前に、定められた更新と再設定の順序に従う。

### GET_DESCRIPTOR

要求 `null`、応答 `PluginDescriptorV1`。

### CONFIGURE

要求 `PluginConfigV1`、応答 `null`。

### GET_ACTIVE_CONFIG

要求 `null`、応答 `PluginConfigV1`。

### GET_PARAMETER_SNAPSHOT

要求 `null`。

応答:

```text
ParameterSnapshotV1 {
    values: List<ParameterSnapshotEntryV1>
}

ParameterSnapshotEntryV1 {
    parameter_id: UInt32
    unit_id: UInt32?

    value:
        {
            "kind": "numeric",
            "normalized": Float64
        }
      | {
            "kind": "string",
            "value": String
        }
}
```

書き込めるすべてのパラメータを、`(unit_id, parameter_id)`の組ごとにちょうど1回含める。Plugin全体のパラメータは`unit_id = null`とし、unitのパラメータはそのunit IDを含める。`read_only`のメーターのパラメータは除く。

### SET_PARAMETER_VALUES

静的な、制御によるパラメータの代入。

要求:

```text
ParameterValueUpdateV1 {
    values: List<ParameterSnapshotEntryV1>
}
```

規則:

```text
`(unit_id, parameter_id)` unique in request

read_only=true:
    cannot be set

numeric parameter:
    value.kind = "numeric"
    normalized finite 0..1

string parameter:
    value.kind = "string"

type mismatch:
    SORAOTO_E_INVALID_ARGUMENT
```

すべて成功するか、何も変えないかのどちらかとする。

```text
all entries valid
    -> apply all

any invalid
    -> apply none
```

許可する状態:

```text
Configured
Active but not Processing
```

成功した後、Hostは次を更新する。

```text
GET_DESCRIPTOR
GET_PARAMETER_SNAPSHOT
GET_UNIT_BUS_ASSIGNMENTS
soraoto_plugin_latency_samples
soraoto_plugin_tail_samples
```

descriptor、配置、文脈の要件が変わったときは、処理の前に、安全な時点で再設定する。

リアルタイムとオートメーションの数値の変更には、引き続き`SoraotoParameterPointV1`を使う。文字列のパラメータを、リアルタイムのParameterPointの列に入れることはない。

### GET_REMOTE_REPRESENTATIONS

応答 `List<RemoteRepresentationV1>`。

### GET_PHYSICAL_UI_MAPPINGS

応答 `List<PhysicalUIMapV1>`。

### GET_UNIT_BUS_ASSIGNMENTS

応答 `List<UnitBusAssignmentV1>`。

### GET_ORCHESTRAL_ARTICULATIONS

応答 `List<OrchestralArticulationProfileV1>`。

### LOAD_FACTORY_PRESET

要求:

```text
{
    "preset_id": UInt32
}
```

成功後 Host は:

```text
GET_DESCRIPTOR
GET_PARAMETER_SNAPSHOT
GET_UNIT_BUS_ASSIGNMENTS
soraoto_plugin_latency_samples
soraoto_plugin_tail_samples
```

を再取得する。

### FORMAT_PARAMETER_VALUE

要求:

```text
{
    "parameter_id": UInt32,
    "normalized_value": Float64
}
```

応答:

```text
{
    "text": String
}
```

### PARSE_PARAMETER_TEXT

要求:

```text
{
    "parameter_id": UInt32,
    "text": String
}
```

応答:

```text
{
    "normalized_value": Float64
}
```

### GET_PROGRAM_INFO

要求:

```text
{
    "program_list_id": UInt32,
    "program_id": UInt32
}
```

応答:

```text
ProgramInfoV1
```

### LOAD_PROGRAM

要求:

```text
{
    "program_list_id": UInt32,
    "program_id": UInt32
}
```

成功後 Host は factory preset と同じ再取得 sequence を実行する。

### GET_PITCH_NAME

要求:

```text
{
    "program_list_id": UInt32,
    "program_id": UInt32,
    "pitch": Int32
}
```

応答:

```text
{
    "name": String
}
```

制御のopcode 23..26は予約する。ABI 1.0に、programやunitごとの不透明なデータのサービスはない。programとunitの選択、パラメータの値は、`PluginConfigurationV1`の一部である。

### SET_PROGRAM_NAME

要求:

```text
{
    "program_list_id": UInt32,
    "program_id": UInt32,
    "name": String
}
```

`mutable_program_names=false` は `SORAOTO_E_UNSUPPORTED`。

成功後 `PROGRAM_LIST_CHANGED`。

### GET_SELECTED_UNIT

要求:

```text
null
```

応答:

```text
{
    "unit_id": UInt32
}
```

root のみを持つ Plugin は `unit_id=0`。

### SELECT_UNIT

要求:

```text
{
    "unit_id": UInt32
}
```

selected unit は Host generic UI / controller surface が対象とする論理 unit。
DSP routing / sound は selection 自体では変化してはならない。

成功後 `UNIT_SELECTION_CHANGED`。

### BEGIN_MIDI_LEARN

要求:

```text
{
    "parameter_id": UInt32,
    "event_bus_id": UInt32
}
```

### LEARN_CONTROLLER

request `ControllerLearnInputV1`。BEGIN_MIDI_LEARN の target parameter を使用する。

### END_MIDI_LEARN

要求 `null`。

### GET_CONTROLLER_MAPPINGS

要求 `null`、応答 `List<ControllerMappingDescriptor>`。

### FORMAT_NOTE_EXPRESSION_VALUE

要求:

```text
{
    "expression_id": UInt32,

    "value":
        {
            "kind": "numeric",
            "value": Float64
        }
      | {
            "kind": "integer",
            "value": Int64
        }
}
```

応答:

```text
{
    "text": String
}
```

`text` expression は `SORAOTO_E_UNSUPPORTED`。

### PARSE_NOTE_EXPRESSION_TEXT

要求:

```text
{
    "expression_id": UInt32,
    "text": String
}
```

応答:

```text
{
    "value":
        {
            "kind": "numeric",
            "value": Float64
        }
      | {
            "kind": "integer",
            "value": Int64
        }
}
```

numeric/integer expression の format/parse は §27.4.1 と同じ textual-idempotence rule に従う。

解析できない文字列:

```text
SORAOTO_E_INVALID_ARGUMENT
```
---

# 24. Plugin Descriptor / Manifest

## 24.1 静的なmanifest

Plugin binary は custom section:

```text
soraoto.plugin.v1
```

を **ちょうど1個**持つ。

内容:

```text
Deterministic CBOR(PluginDescriptorV1)
```

Host は instance 作成前に custom section を読み、validation する。

## 24.2 動的なdescriptor

runtime 中に descriptor が変わりうる場合、Plugin は `RESCAN_DESCRIPTOR` HostRequest を出す。

Host は安全点で Processing -> Active -> Configured へ戻し、`GET_DESCRIPTOR` を呼び、再 negotiation する。

Static custom section は initial descriptor。

`GET_DESCRIPTOR` は current descriptor。

## 24.3 PluginDescriptorV1

規範のフィールド:

```text
PluginDescriptorV1 {
    abi_major: 1
    abi_minor: 0

    id: String
    vendor: String
    name: String
    version: SemVer

    categories: List<String>?
    tags: List<String>?
    homepage: String?

    license: LicenseV1
    third_party: List<LicenseV1>

    kinds: List<PluginKind>

    max_instances: UInt32 | null

    compatible_plugin_ids: List<String>

    required_wasm_features: List<String>

    required_host_features: List<String>
    optional_host_features: List<String>

    process_context_requirements: List<ProcessContextRequirement>

    supports_f64: Bool
    supports_in_place: Bool
    deterministic_dsp: Bool

    distributable: Bool

    process_modes: List<PluginProcessMode>
    io_modes: List<PluginIOMode>

    units: List<UnitDescriptor>
    audio_buses: List<AudioBusDescriptor>
    event_buses: List<EventBusDescriptor>
    routing_hints: List<RoutingHintV1>
    parameters: List<ParameterDescriptor>
    controllers: List<ControllerDescriptorV1>

    note_expressions: List<NoteExpressionDescriptor>
    articulations: List<ArticulationDescriptor>
    key_switches: List<KeySwitchDescriptor>
    physical_ui_mappings: List<PhysicalUIMapV1>
    orchestral_articulations: List<OrchestralArticulationProfileV1>

    controller_mappings: List<ControllerMappingDescriptor>
    remote_representations: List<RemoteRepresentationV1>
    data_exchange_queues: List<DataExchangeQueueDescriptorV1>
    parameter_aliases: List<ParameterAliasDescriptor>

    factory_presets: List<FactoryPresetDescriptor>
    program_lists: List<ProgramListDescriptor>

    prefetch_support:
        never | supported | state_dependent

    prefetch_support_current: Bool?

    max_event_output_per_block: UInt32
    max_host_requests_per_block: UInt32
    max_asset_requests_per_block: UInt32
    max_data_exchange_packets_per_block: UInt32
}
```

### ライセンス

どのPluginも、自分のライセンスと、含んでいるほかの人のソフトウェアや素材のライセンスを持つ。Hostのエンジンに内蔵のエフェクトは、自分の`plugin.wasm`を持たないので、ここに書かず、Hostのライセンスに従う。

```text
LicenseV1 {
    name: String?          third_partyでは必須
    version: String?
    copyright: String?
    license: String        SPDXの式
    url: String?           https
    note: String?          変更の有無や、何に使ったか
    text: String?          全文。UTF-8で4,096バイトまで
    file: String?          全文のファイル。"docs/licenses/..."の形
}
```

- `license`はPlugin自身のもの、`third_party`は含んでいるものの一覧で、どちらも必須とする(MUST)。何も含まないときは空の一覧とする。
- `license`は、SPDXの識別子を`AND`、`OR`、`WITH`、括弧でつないだ式とする。SPDXにない条件は、`LicenseRef-`で始まる識別子で書く。
- 全文は、`text`と`file`のどちらか1つだけに書く(MUST)。長い文は`file`とし、同じ`plugin.wasm`のアーカイブ(§70.1)に置く。1ファイルは1 MiBまでのUTF-8とする。
- `.soraotoplug`の`/renderer/`と`/resources/`に含むものも、`plugin.wasm`のdescriptorに書く。
- Hostは、実体を作る前に、必須の項目、式の形、`file`がアーカイブにあることを調べ、誤りがあれば理由を示して読み込まない(MUST)。識別子がSPDXの一覧にあるかと、書いてあることが正しいかは調べない。
- Hostは、Pluginを動かさずに、ライセンスの名前と全文を利用者に見せる。どの文も、書式やHTMLとして扱わない(MUST NOT)。

専用の画面、ステート、ファイル、コマンドのフィールドは§70.2、説明のフィールドは§70.12、合成器のフィールド`renderer`は§31.16が加える。

Plugin `id` は reverse-DNS ASCII。

```text
plugin-id =
    label "." label { "." label }

label =
    [A-Za-z0-9]
    { [A-Za-z0-9_-] }
```

最低2 label。
長さは UTF-8 byte count で 3..255。

identity comparison は ASCII byte exact / case-sensitive。

例:

```text
net.daradara.soraotosynth
```

Pluginの識別は完全一致とし、グラフのノードと一緒に保存する。Pluginを置き換えるときは、DSLの識別を明示的に変える。`compatible_plugin_ids`は受け入れる元のIDを宣言し、`parameter_aliases`はオートメーションの参照を対応付けてよい。Hostは、置き換えたPluginに、現在の型付きのDSLの設定と`song`のステートを適用する。

## 24.4 Process Context Requirements

`ProcessContextRequirement` は CBOR text enum。

Plugin は activate 前に必要 context を `process_context_requirements` で宣言する。

標準の値:

```text
transport-state
system-time
continuous-samples
musical-position
bar-position
cycle
tempo
time-signature
chord
scale
frame-rate
samples-to-next-clock
presentation-latency
automation-state
channel-context
```

Host は `project-sample` と configured `sample-rate` を常に提供する。
それ以外は Plugin が要求したものだけを計算してよい。

unknown standard value は descriptor decode/configuration error。
Vendor requirement は `vendor:<reverse-dns-id>:<name>` 形式のみ許可。

requirements は `CONFIGURE -> deactivate` の間は不変。
プリセット、program、unitの選択を適用すると、要件が変わることがある。そのときは`RESCAN_DESCRIPTOR`を求め、現在のコンパイル済みのDSLの設定から再び設定する。

## 24.5 Pluginの処理モードの能力

`PluginProcessMode`は、CBORの文字列の列挙値とする。

```text
PluginProcessMode =
    realtime
  | offline
```

descriptorの規則:

```text
process_modes non-empty
unknown value -> descriptor validation error
```

意味:

```text
realtime:
    accepts live realtime/prefetch processing class

offline:
    accepts non-realtime/offline rendering or destructive processing
```

`prefetch`は、別の静的な能力ではない。`prefetch_support` / `prefetch_support_current`で制御する、リアルタイムの分類の中のスケジュールの違いである。

設定:

```text
PluginConfig.process_mode = realtime:
    descriptor.process_modes contains realtime

PluginConfig.process_mode = prefetch:
    descriptor.process_modes contains realtime
    and current prefetch support is true

PluginConfig.process_mode = offline:
    descriptor.process_modes contains offline
```

Pluginは次のどれかであってよい。

```text
[realtime]
    realtime-only

[offline]
    offline-only

[realtime, offline]
    both
```

Hostは、Processingに入って試すのではなく、有効にする前に、対応しないモードを拒否しなければならない。

これは、リアルタイム専用やオフライン専用などの、ネイティブのプラグインの宣言に相当する。特定のネイティブの分類の文字列には依存しない。

## 24.6 Pluginの入出力モード

`PluginIOMode`は、CBORの文字列の列挙値とする。

```text
PluginIOMode =
    simple
  | advanced
  | offline
```

意味:

```text
simple:
    intended for instrument-style 1 logical event-input -> 1 main audio-output use
    Host activates at most one main input EventBus and one main output AudioBus
    aux/sidechain buses remain inactive

advanced:
    arbitrary descriptor-declared multi-bus routing

offline:
    offline processing/editor-style use where realtime playback routing is not required
```

規則:

```text
io_modes non-empty
unknown value -> descriptor validation error

simple allowed only when Plugin kinds include instrument, sampler, or generator

offline mode does not replace PluginConfig.process_mode=offline;
it declares that the Plugin supports an offline-oriented I/O topology/profile
```

`PluginConfigV1.io_mode`は、`PluginDescriptorV1.io_modes`に含まれる値でなければならない。

`distributable=true`は、HostがABIの時刻、状態、assetの約束をすべて守るなら、処理の実体を別のプロセスや別の機械で動かしてよいとPluginが宣言することを意味する。

```text
distributable=false:
    Host must keep processing in its local process; any thread of that process may process it (§22.2)
```

このフラグは、Pluginのコードにネットワークやファイルシステムへのアクセスを与えず、サンドボックスの権限も変えない。

## 24.7 Pluginの種類

`PluginKind` は CBOR text enum。

```text
instrument
sampler
effect
generator
analyzer
event_effect
hybrid
```

複数 kind を指定可能。
空 list は descriptor validation error。
unknown kind は同 ABI major では load error。

`max_instances`は、モジュールとクラスの実体数の、必須のメタデータである。

```text
null:
    unlimited by Plugin contract

1..0xffff_fffe:
    maximum simultaneously live instances of this Plugin id
    in one Host process

0 or 0xffff_ffff:
    invalid
```

Hostは、`soraoto_plugin_create`の前に、この上限を守らなければならない。失敗した実体やFaultedの実体も、破棄するまで数に含める。これは発見時のメタデータで、実体化の前に静的なmanifestから得られる。

Plugin metadata はさらに:

```text
categories: List<String>
tags: List<String>
homepage: String?
```

を持てる。

これらは discovery 用で DSP semantics には影響しない。

## 24.8 Unitの階層

```text
UnitDescriptor {
    id: UInt32
    parent_id: UInt32?
    name: String

    program_list_id: UInt32?
}
```

最上位のunit:

```text
id = 0
parent_id = null
```

Unitの木の制約:

```text
exactly one root unit
parent_id must exist
cycle prohibited
program_list_id, if present, must reference an existing ProgramListDescriptor
ProgramListDescriptor.unit_id must point back to the same Unit
```

Parameter / EventBus / ProgramList は unit に所属できる。

## 24.9 安定した数値のID

以下は Plugin version 間で意味を変えず安定させる。

```text
Parameter id
AudioBus/EventBus id
Unit id
ProgramList id
Program id
FactoryPreset id
Controller id
NoteExpression id
Articulation id
DataExchangeQueue id
```

一度公開した ID を別用途へ再利用してはならない。

IDの範囲:

```text
Parameter:
    1 .. 0xffff_fffe
    Plugin-global unique

AudioBus / EventBus:
    1 .. 0xffff_fffe
    one shared Plugin-global bus namespace

Unit:
    0 .. 0xffff_fffe
    Plugin-global unique
    0 = root

ProgramList:
    1 .. 0xffff_fffe
    Plugin-global unique

Program:
    1 .. 0xffff_fffe
    unique within its ProgramList
    identity is (program_list_id, program_id)

FactoryPreset:
    1 .. 0xffff_fffe
    Plugin-global unique

Controller:
    1 .. 0xffff_fffe
    Plugin-global unique

Articulation:
    0 .. 0xffff_fffe
    Plugin-global unique
    0 = no explicit articulation

NoteExpression:
    standard 1..10
    custom >= 0x0001_0000
    Plugin-global unique

DataExchangeQueue:
    1 .. 0xffff_fffe
    Plugin-global unique
```

`0xffff_ffff`は、UInt32のIDのどの名前空間でも、無効な予約値とする。

相互参照の検査:

```text
all unit_id fields reference an existing Unit
all parameter_id fields reference an existing Parameter
all event_bus_id/audio bus ids reference an existing bus of the required media type
all program_list_id/program_id pairs exist
all articulation_id fields are 0 or reference an existing Articulation
all expression_id fields reference an existing NoteExpression
all queue_id fields reference an existing DataExchangeQueue
```

AudioBus ID と EventBus ID は shared bus namespace なので、media typeが異なっても同じnumeric IDを再利用してはならない。

## 24.10 descriptorの変更と再走査の約束

動作中のPluginの実体は、descriptorに関するHostRequestを出してよいが、descriptorの識別を自由に変えられるわけではない。

実体が終わるまで変えられないもの:

```text
abi_major / abi_minor
id / vendor / version
kinds
max_instances
distributable
io_modes
compatible_plugin_ids
required_wasm_features

Unit ids and parent tree
Parameter ids / paths / types / unit_id
Parameter normalized-domain meaning
ProgramList ids and Unit association
Audio/Event bus ids
Controller ids/paths
```

動作中の実体で、既存のIDのパラメータの意味の範囲や目盛りを変えることは、既存のオートメーションや設定の意味が変わるため禁止する。そのような変更が必要な新しい版のPluginは、新しいパラメータのIDとパスを割り当てなければならない。`ParameterAliasDescriptor`は、決定的な対応が存在するときだけ使う。

対応する通知とともに、動的に変えられるもの:

```text
current parameter values
    PARAMETER_VALUES_CHANGED

parameter display metadata:
    name, enum labels, display_precision, function
    PARAMETER_INFO_CHANGED

routing_hints
    ROUTING_INFO_CHANGED

bus names / supported layouts / count / role metadata
    BUS_INFO_CHANGED or RESCAN_DESCRIPTOR
    safe-point graph renegotiation required when topology changes

controller mappings
    CONTROLLER_MAPPING_CHANGED

parameter aliases/remap metadata
    PARAMETER_MAPPING_CHANGED

note-expression / physical UI metadata
    NOTE_EXPRESSION_INFO_CHANGED

key-switch / articulation metadata
    KEYSWITCH_INFO_CHANGED

program names/attributes/content
    PROGRAM_LIST_CHANGED

unit selection
    UNIT_SELECTION_CHANGED

prefetch_support_current
    PREFETCH_SUPPORT_CHANGED

latency / tail
    LATENCY_CHANGED / TAIL_CHANGED
```

`process_context_requirements`は、Processingでない間だけ変えてよい。次の処理の呼び出しの前に、descriptorの再走査と再設定が必要である。

初期化に成功した後で、`required_host_features`を厳しくしてはならない。新しい機能が必要になったPluginは`RELOAD_INSTANCE`を求めなければならず、置き換えの実体は、交渉の段階で問題なく失敗してよい。

factory presetの一覧は、表示用のメタデータを動的に加えてよい。ただし、1つの版のPluginの中で、factory presetのIDを別のプリセットに使い回してはならない。

---

## 24.11 Pluginのインターフェースのソース (`soraoto.interface`)

WASM Pluginは、次の名前のcustom sectionを最大1つ含んでよい(MAY)。

```text
soraoto.interface
```

その内容は、正規化したUTF-8のSoraoto DSLのPlugin Interface Sourceである。記述と確認のためのメタデータであり、リアルタイムの音声スレッドから読んではならない(MUST NOT)。

必須のcustom section `soraoto.plugin.v1`が、引き続き実行時の発見用のdescriptorであり、Deterministic-CBOR(`PluginDescriptorV1`)を含む。`soraoto.interface`は、Plugin ABIのmajor/minorの交渉を変えず、`soraoto.plugin.v1`の代わりにもならない。

両方のsectionがあるとき、適合するビルドや検査のツールは、インターフェースのソースをコンパイルし、重なるすべての`PluginDescriptorV1`のフィールドの意味が同じことを確かめなければならない(MUST)。不一致は、Pluginの検査のエラーとする。検査の後、実行時のHostは`soraoto.interface`を無視してよい(MAY)。

記述の正規の流れ:

```text
interface.soraoto
    -> interface parser/type checker
    -> PluginDescriptorV1
    -> soraoto.plugin.v1
    -> embed normalized interface source as soraoto.interface
```

### 24.11.1 ソースの正規化

埋め込む前に、次を行う。

```text
UTF-8
no BOM
Unicode NFC
LF line endings
final LF required
```

custom sectionの内容は、正規化したバイト列そのものとし、終端のNULを付けない。

### 24.11.2 制限したインターフェースの言語

インターフェースのソースは宣言だけとし、Projectや時間軸を実行する構文を含んではならない(MUST NOT)。

許可する宣言:

```text
plugin interface
enum
struct
type alias
resource type
parameter
audio bus
event bus
factory preset metadata
unit/program metadata
```

禁止する構文:

```text
曲の設定(title、tempo、meter、key)
track、group、bus、master、instrument
section、arrangement
let
macro
import、render、export
Componentの呼び出し
filesystem/network I/O
runtime evaluation
random
```

適合する構文解析器は、実行できる構文を黙って無視せず、拒否する。

`enum`、`struct`、`type`の宣言は、このソースにだけ書ける。曲では、宣言された値の名前だけを書く(例: `sound: SoraotoDrums { kit: edm }`)。

形式文法は次とする。記法と終端は§62.7と同じである。

```ebnf interface
file = { enum | struct | alias } plugin ;
enum = "enum" NAME "{" WORD { WORD } "}" ;
struct = "struct" NAME "{" { WORD ":" type } "}" ;
alias = "type" NAME "=" type ;
type = NAME [ "<" type ">" ] [ "?" ] ;
plugin = "plugin" "interface" NAME "{" { member } "}" ;
member = field | "audio" "{" { bus } "}" | "events" "{" { bus } "}"
    | "parameter" WORD { FIELD } ":" type "{" { field } "}"
    | ( "unit" | "program" | "preset" ) WORD "{" { field } "}" ;
bus = ( "input" | "output" ) WORD ":" ( NAME | STRING ) [ "{" { field } "}" ] ;
field = WORD ":" constant ;
constant = scalar [ ".." scalar ] | "[" [ constant { "," constant } ] "]" ;
scalar = SIGNED | STRING | WORD ;
```

```soraoto-interface
enum Kit { studio pop rock edm lofi }
struct Envelope { attack: Time  release: Time? }
type Level = Norm

plugin interface Drums {
  id: "net.example.drums"
  kind: instrument
  events { input notes: "soraoto-note-v1" }
  audio { output main: AudioStereo }
  parameter kit: Kit { id: 1  default: studio }
  parameter voice.gain: Db { id: 2  default: 0db  range: -24db..+12db }
}
```

型の識別は`<plugin id>::<型の名前>`とし、`Hashable`(§19.6)の`fully-qualified-type-name`に使う。

### 24.11.3 Pluginのインターフェースの宣言

正規の形:

```soraoto-interface
plugin interface Name {
    abi: "1.0"
    id: "reverse.dns.plugin-id"
    name: "Display Name"
    version: "1.2.3"
    kind: instrument

    audio {
        output main: AudioStereo
    }

    events {
        input notes: "soraoto-note-v1"
    }

    parameter cutoff: Hz {
        id: 10
        default: 2.5khz
        range: 20hz..20khz
        scale: logarithmic
        automation: sample_accurate
        modulation: audio
        smoothing: 3ms
    }
}
```

この宣言は、コンパイル時のメタデータだけを表す。

### 24.11.4 パラメータの宣言

```text
parameter <semantic-path>: <Type> {
    id: UInt32
    default: <typed value>
    range: <typed min>..<typed max>?
    scale: linear | logarithmic
    automation: none | sample_accurate
    modulation: none | control | audio
    smoothing: Time?
    read_only: Bool?
    hidden: Bool?
    function: String?
}
```

規則:

- `semantic-path`は、安定した`ParameterDescriptor.path`に対応する。
- `id`は、Pluginの中だけのABIの検索のキーであり、永続的なProjectの識別ではない。
- `default`と`range`には、通常のSoraoto DSLの型と単位の検査を使う。
- `automation: sample_accurate`は、サンプルの位置での`SoraotoParameterPointV1`の変化を許す。
- `modulation: audio`はオートメーションとは独立で、オーディオレートのモジュレーションを許す。
- `smoothing`は、Plugin側で段差の雑音を防ぐ任意のメタデータであり、明示したサンプル精度の点を上書きしてはならない(MUST NOT)。
- Int/Bool/Enumのパラメータは、オーディオレートのモジュレーションを宣言してはならない(MUST NOT)。
- インターフェースの`automation`は、`ParameterDescriptor.automation`へ変換する。
- インターフェースの`modulation`は、`ParameterDescriptor.modulation`へ変換する。

### 24.11.5 インターフェースの型

制限した言語は、Soraoto DSLのスカラーと単位の型を使い、資源のハンドルを公開してよい。

```text
Int Float Bool String Norm
Hz Db Time Bpm Semitone Cent Pan Width
Enum<T>
WavetableRef SampleRef MultisampleRef ImpulseResponseRef BlobRef
```

資源の値は、リアルタイム処理の前に解決する。リアルタイムの経路が運ぶのは、数値のID、数値、解決済みのハンドルだけで、リアルタイムでのパスや文字列の検索は禁止する。

### 24.11.6 コンパイラでの結び付け

コンパイラは、診断、補完、文書化のために`soraoto.interface`を調べてよい(MAY)。ただし、実行時の最終的な適合は、`soraoto.plugin.v1`に対して確かめなければならない(MUST)。

Resolved Project IRとリアルタイムの結び付けの前に、意味によるパラメータのパスを、数値の`parameter_id`の値へ解決する。リアルタイム処理で文字列を検索してはならない(MUST NOT)。

### 24.11.7 検査

`soraoto.interface`があれば、Pluginのバイナリの検査器は次を確かめる。

```text
section count <= 1
valid UTF-8
normalized source form
restricted grammar only
unique parameter IDs
unique parameter paths
typed defaults/ranges
valid Enum defaults
no audio-rate modulation on discrete parameter types
semantic equivalence with overlapping soraoto.plugin.v1 fields
```

同等の`soraoto.plugin.v1`の実行時のメタデータが残るときだけ、製品用にこのsectionを取り除いてよい(MAY)。ソースを調べるツールは、これを保つべきである(SHOULD)。

### 24.11.8 リアルタイムABIとの境界

この節は、リアルタイムの構造体、export、import、イベントの種類、バイナリのパラメータの表現を加えない。Plugin ABIは1.0のままとする。

# 25. 音声bus / チャンネル配置

## 25.1 AudioBusDescriptor

```text
AudioBusDescriptor {
    id: UInt32
    name: String
    unit_id: UInt32

    direction:
        input | output

    role:
        main | aux | sidechain | analysis | control | custom | rendered

    sample_semantics:
        audio | control_voltage

    default_active: Bool
    required: Bool

    supported_layouts: List<ChannelLayout>

    path: String?
}
```

`rendered`は、合成器が先に作った音(§31.16)を受け取る入力である。曲からは接続できない。`renderer`を持つdescriptorは、mainの出力の分と、`role: aux`の出力ごとに1つの`rendered`のbusを持ち、持たないdescriptorは`rendered`のbusを持たない。Hostは、使う出力の`rendered`のbusだけを有効にし、音がないところは無音にする。

`role: aux`の出力は、曲が別のチャンネルへ送れる、音源の一部の音である(§46.2)。

- `path`を必須とする。曲で使う名前で、`[a-z][a-z0-9_]*`の形とし、Pluginの中で重ならず、`main`でないものとする。ほかのbusには書かない。
- 1つのPluginに32個までとする。
- `default_active`と`required`は`false`とする。
- Hostは、曲が行き先を書いた出力だけを有効にする。Pluginは、有効な出力の音をその出力だけへ書き、有効でない出力の音をmainへ混ぜる(MUST)。どの音も、ちょうど1つの出力に入る。
- 有効な`aux`の出力があるとき、Hostは`io_mode`を`advanced`とする。`aux`の出力を持つPluginは、`io_modes`に`advanced`を含める。

## 25.2 ChannelLayout

`ChannelLayout` は `"kind"` で判別する closed tagged union。

```text
ChannelLayout =
    {
        "kind": "speakers",
        "channels": List<ChannelTag>
    }

  | {
        "kind": "ambisonic",
        "order": UInt8,
        "ordering": "acn",
        "normalization": "sn3d" | "n3d"
    }

  | {
        "kind": "custom",
        "channels": List<{
            "id": String,
            "name": String
        }>
    }
```

unknown `kind` は descriptor/configuration error。

1 bus 最大 channel 数:

```text
64
```

0 channel layout は禁止。

検査:

```text
1 <= channel_count <= 64
duplicate ChannelTag in one `speakers` layout prohibited
duplicate custom channel id prohibited
duplicate identical supported_layouts entry prohibited
ambisonic order <= 7
```

`ChannelTag` は CBOR text enum。

標準の登録簿:

```text
M
L
R
C
LFE
LFE2

Lc
Rc
Lw
Rw
Cs

Ls
Rs
Sl
Sr
Lss
Rss
Lrs
Rrs

Tc
Tfc
Trc
Tfl
Tfr
Tsl
Tsr
Trl
Trr

Bfc
Bfl
Bfr
Brl
Brr
```

意味:

```text
M      mono
L/R    front left/right
C      center
LFE    low-frequency effects channel 1
LFE2   low-frequency effects channel 2

Lc/Rc  left/right center
Lw/Rw  left/right wide
Cs     center surround

Ls/Rs   surround left/right
Sl/Sr     side left/right
Lss/Rss   secondary side surround left/right
Lrs/Rrs rear surround left/right

Tc      top center
Tfc     top front center
Trc     top rear center
Tfl/Tfr top front left/right
Tsl/Tsr top side left/right
Trl/Trr top rear left/right

Bfc     bottom front center
Bfl/Bfr bottom front left/right
Brl/Brr bottom rear left/right
```

standard `speakers` layout では上記 tag のみ使用できる。
それ以外は `custom` layout を使用する。

標準の別名:

```text
mono     = speakers [M]
stereo   = speakers [L, R]
lcr      = speakers [L, R, C]
quad     = speakers [L, R, Ls, Rs]
5.0      = speakers [L, R, C, Ls, Rs]
5.1      = speakers [L, R, C, LFE, Ls, Rs]
7.1      = speakers [L, R, C, LFE, Ls, Rs, Lrs, Rrs]
7.1.4    = speakers [L, R, C, LFE, Ls, Rs, Lrs, Rrs, Tfl, Tfr, Trl, Trr]
```

Standard alias 以外も `speakers` / `custom` で完全に表現できる。

## 25.3 配置の交渉

Host は各 required bus について descriptor の `supported_layouts` から exact layout を選ぶ。

Project graph が直接一致しない場合の順序:

```text
1. exact layout
2. standard ChannelMixer node で変換可能なら mixer を挿入
3. 不可能なら compile/load error
```

Plugin 自身が暗黙 downmix/upmix をしてはならない。

Concrete active layout は `PluginConfigV1` に固定される。

## 25.4 動的な入出力

Plugin が bus 数・layout 候補を変更する場合:

```text
Plugin process
    -> RESCAN_DESCRIPTOR request
Host
    -> stop_processing
    -> deactivate
    -> GET_DESCRIPTOR
    -> graph revalidation
    -> CONFIGURE
    -> activate
    -> start_processing
```

Audio Thread 上で bus table を直接変更してはならない。

## 25.5 制御電圧の音声bus

`sample_semantics: control_voltage` は audio-rate scalar/control signal。

規則:

```text
planar f32/f64 buffer
通常 -1..+1 を推奨
NaN/Inf禁止
speaker layout ではなく custom channel layout を使用
```

Audio signal と CV signal の接続は明示的 converter がない限り compile error。

Plugin は HostRequest:

```text
REQUEST_BUS_ACTIVATE
REQUEST_BUS_DEACTIVATE
```

で bus activation change を要求できる。

Host は graph validity を確認し、要求を受理できる場合のみ safe-point reconfiguration sequence を実行する。

拒否時は active configuration を変更しない。
Plugin は次回 `GET_ACTIVE_CONFIG` / process input を authoritative state とし、request送信だけで activation 成功を仮定してはならない。

## 25.6 UnitとBusの割り当て

```text
UnitBusAssignmentV1 {
    bus_id: UInt32
    channel: UInt16?
    unit_id: UInt32
}
```

`channel = null` は bus 全体。

event bus の channel override が存在する場合、exact channel assignment が bus-level `unit_id` より優先する。

Audio bus は ABI 1.0 では bus-level assignment のみ。

割り当ての変更:

```text
UNIT_BUS_ASSIGNMENT_CHANGED
```

HostRequest を発行し、Host は §29.11 HostRequest safe-point rule に従って Processing を停止してから `GET_UNIT_BUS_ASSIGNMENTS` を再取得する。

存在しない Unit / Bus ID、同じ `(bus_id, channel)` の重複 assignment は descriptor validation error。

## 25.7 イベントから音声への経路の手掛かり

multi-output instrument の semantic routing:

```text
RoutingHintV1 {
    event_bus_id: UInt32
    event_channel: UInt16

    audio_bus_id: UInt32
}
```

`event_channel`:

```text
0..15 exact channel
0xffff any channel
```

exact channel が wildcard より優先。

複数 audio bus へ同じ event channel を route する場合は複数 entry を持てる。

これは Host routing / track labeling の hint であり、Plugin DSP内部 routing を強制しない。

routing relation が変化した場合:

```text
ROUTING_INFO_CHANGED
```

を要求し Host は `routing_hints` を再取得する。

---

# 26. イベントbus / 音符ごとの表情

## 26.1 EventBusDescriptor

```text
EventBusDescriptor {
    id: UInt32
    name: String
    direction: input | output
    unit_id: UInt32

    channel_count: UInt16

    channel_unit_overrides: List<{
        channel: UInt16
        unit_id: UInt32
    }>

    dialects: List<EventDialect>
}
```

EventBusの検査:

```text
1 <= channel_count <= 65534

dialects:
    non-empty
    exact duplicate prohibited

channel_unit_overrides:
    channel < channel_count
    duplicate channel prohibited
    unit_id exists
```

リアルタイムのネイティブのイベントの`channel`フィールド:

```text
0 .. channel_count-1:
    explicit logical channel

0xffff:
    channel-less / not applicable

0xfffe and values >= channel_count:
    invalid unless they are below channel_count
```

チャンネルを持たないイベントも、`channel_count >= 1`のbusを通してよい。`0xffff`は、イベントが1つの論理チャンネルではなく、busまたはunitを宛先とすることを表す。

`EventDialect` は CBOR text。

標準の値:

```text
soraoto-note-v1
soraoto-vocal-v1
midi1
midi2-ump
custom:<reverse-dns-id>
```

`custom:` prefix 以外の unknown dialect は descriptor validation error。

Soraoto DSLの正規のネイティブのイベントの方言:

```text
soraoto-note-v1:
    generic musical note/expression/controller/harmony events

soraoto-vocal-v1:
    strict superset of soraoto-note-v1
    adds lossless VocalLyricV1 / VocalPhoneme realtime delivery
```

Active EventBus は CONFIGURE 時に exactly one dialect を選択する。

イベントの種類の妥当性:

```text
soraoto-note-v1:
    NOTE_ON
    NOTE_OFF
    NOTE_EXPRESSION
    NOTE_EXPRESSION_INT
    NOTE_EXPRESSION_TEXT
    CONTROLLER
    PROGRAM_CHANGE
    CHORD
    SCALE

soraoto-vocal-v1:
    all soraoto-note-v1 event kinds
    VOCAL_LYRIC
    VOCAL_PHONEME

midi1:
    MIDI1
    SYSEX

midi2-ump:
    MIDI2_UMP

custom:<reverse-dns-id>:
    CUSTOM
    DATA
```

`PARAM_GESTURE_BEGIN/END` は EventBus event ではなく Plugin/Host parameter edit control event。
この2種だけ:

```text
bus_id = 0
```

それ以外の event は active EventBus の non-zero bus ID が必須。

イベントの方言の交渉:

```text
explicit raw MIDI source:
    request matching midi1 / midi2-ump dialect

canonical ordinary Soraoto event source:
    preference:
        1. soraoto-note-v1
        2. midi2-ump through MIDI Adapter
        3. midi1 through MIDI Adapter

canonical VocalPerformance source carrying lyric/phoneme semantics:
    preference:
        1. soraoto-vocal-v1
        2. explicit Vocal External Adapter
        3. compile/binding error

    soraoto-note-v1 is not an implicit lossy fallback

custom source:
    exact custom:<reverse-dns-id> match required
```

同順位候補が複数ある場合 descriptor `dialects` の最初を選ぶ。
Plugin は `CONFIGURE` response success 後、選択 dialect の event kind だけを受理/生成する。

MIDI は Adapter boundary。

## 26.2 ControllerDescriptorV1

`soraoto-note-v1` の `CONTROLLER` event は Plugin descriptor の controller registry を参照する。

```text
ControllerDescriptorV1 {
    id: UInt32
    path: String
    name: String
    unit_id: UInt32

    default: Float64
}
```

規則:

```text
id:
    1..0xffff_fffe
    Plugin内 unique

path:
    Plugin内 unique
    stable across compatible Plugin versions

value:
    realtime event は normalized Float64 0..1

default:
    0..1
```

Host が異なる Plugin 間で semantic controller を route する場合、numeric ID ではなく `path` を照合し destination ID へ remap する。

一致 path が無ければ explicit Adapter が必要。

## 26.3 NoteExpressionDescriptor

```text
NoteExpressionFlagsV1 {
    bipolar: Bool
    one_shot: Bool
    absolute: Bool
}

NoteExpressionNumericValueV1 {
    kind: "numeric"

    unit: String?

    default: Float64
    min: Float64
    max: Float64

    step_count: UInt32
    display_precision: UInt8?

    flags: NoteExpressionFlagsV1
}

NoteExpressionIntegerValueV1 {
    kind: "integer"

    unit: String?

    default: Int64
    min: Int64
    max: Int64

    display_precision: UInt8?

    flags: NoteExpressionFlagsV1
}

NoteExpressionTextValueV1 {
    kind: "text"

    default: String

    flags: NoteExpressionFlagsV1
}

NoteExpressionDescriptor {
    id: UInt32

    name: String
    short_name: String?

    unit_id: UInt32

    value:
        NoteExpressionNumericValueV1
      | NoteExpressionIntegerValueV1
      | NoteExpressionTextValueV1

    associated_parameter_id: UInt32?
}
```

検査:

```text
id:
    stable Plugin-global NoteExpression ID

unit_id:
    existing Unit

numeric:
    default/min/max finite
    min < max
    min <= default <= max

    step_count = 0:
        continuous

    step_count > 0:
        exactly step_count + 1 discrete values
        evenly spaced in [min,max]

integer:
    min <= default <= max

text:
    default UTF-8 NFC
    flags.bipolar = false

display_precision:
    null or 0..12

flags.bipolar=true:
    numeric/integer only
    min < 0
    max > 0

associated_parameter_id:
    if present, existing ParameterDescriptor.id
```

フラグの意味:

```text
bipolar:
    Host should present the value around a semantic center/zero

one_shot:
    expression may occur only at the associated NoteOn sample

absolute:
    true  -> absolute semantic setting
    false -> relative/change expression
```

`absolute` は wire arithmetic を自動変更しない。
Host/editor/Adapter が表現・合成方法を判断する semantic metadata。

関連するパラメータ:

```text
numeric/integer expression:
    may reference a global Parameter with equivalent semantic meaning

text expression:
    associated_parameter_id = null
```

音符ごとの表情は音符だけに効き、関連する全体のパラメータを黙って上書きしてはならない。

標準の表情のID:

```text
1   pitch
2   pressure
3   timbre
4   volume
5   pan
6   brightness
7   vibrato
8   expression
9   text
10  phoneme
```

標準の値の系統:

```text
1 pitch:
    numeric
    bipolar = true
    absolute = false
    recommended unit = "semitone"

2 pressure:
    numeric 0..1

3 timbre:
    numeric 0..1

4 volume:
    numeric

5 pan:
    numeric
    bipolar = true

6 brightness:
    numeric 0..1

7 vibrato:
    numeric 0..1

8 expression:
    numeric 0..1

9 text:
    text

10 phoneme:
    text
```

音楽的に意味があれば、Pluginはより狭い範囲を選んでよい。ただし、標準の意味の向きを逆にしてはならない。

Pluginの独自の表情:

```text
>= 0x0001_0000
```

MIDI 2.0のPer-Note Controller / Attributeに、当てはまる標準の表情のIDがないときは、独自の表情のIDを使う。

音符ごとの表情は、リアルタイムの音符の`event_id`に結び付ける。

書式:

```text
numeric/integer:
    FORMAT_NOTE_EXPRESSION_VALUE
    PARSE_NOTE_EXPRESSION_TEXT

text:
    payload itself is display text
```

Pluginが独自の変換を提供しないとき、Hostの既定の書式は`unit`と`display_precision`を使ってよい。

## 26.4 ArticulationDescriptor

```text
ArticulationDescriptor {
    id: UInt32

    semantic_id: String?

    name: String
    short_name: String?
    unit_id: UInt32
    category: String?
}
```

`NOTE_ON.articulation_id` はこの numeric `id` を使用する。

`0`:

```text
no explicit articulation
```

Plugin custom articulation ID は `>= 1`。

`semantic_id` は Project/Performance IR の semantic articulation と対応する stable UTF-8 NFC key。

標準の例:

```text
normal
staccato
legato
tenuto
accent
marcato
pizzicato
tremolo
harmonic
mute
hammer
pull
slide
gliss
bend
vibrato
palm_mute
dead_note
brush
let_ring
```

独自の意味のキー:

```text
vendor:<reverse-dns-id>:<name>
```

WASM Pluginへの結び付け:

```text
Performance/Event IR articulation semantic_id
    -> matching ArticulationDescriptor.semantic_id
    -> numeric ArticulationDescriptor.id
```

1つの音の番号は、次の順に`semantic_id`と完全一致で探し、最初に見つかったものとする。

1. 音の`technique`(`normal`を除く)
2. 音の`articulation`

どちらも無いときは`0`とし、音は普通に鳴る。Pluginの知らない`technique`が書かれているときは、トラックと名前の組ごとに1回警告する。次のものは警告しない。

- `articulation`。強さと長さには、番号が無くても反映される([`01-language.md`](01-language.md))
- `technique: bend`。音高は`bend_curve`が動かす
- トラックの`default_technique`
display `name` を identity として使用してはならない。

## 26.5 KeySwitchDescriptor

```text
KeySwitchDescriptor {
    articulation_id: UInt32

    event_bus_id: UInt32
    channel: UInt16

    mode:
        before_note
        while_note
        on_release
        key_range

    key_min: UInt8
    key_max: UInt8
    remapped_key: Int16
}
```

`remapped_key = -1` は remap なし。

Host は native articulation event を理解しない external/MIDI path へ lower する場合、この metadata から key switch note event を生成できる。

WASM Plugin 自身は native `articulation_id` を直接受け取るため、内部で key switch へ変換する必要はない。

## 26.6 ControllerMappingDescriptor

MIDIコントローラーから、公開したパラメータへの対応付け。

```text
ControllerMappingDescriptor {
    event_bus_id: UInt32

    protocol:
        midi1 | midi2

    group: UInt16
    channel: UInt16

    controller: ControllerSpec
    parameter_id: UInt32
}
```

`ControllerSpec` は `"kind"` で判別する closed tagged union。

```text
ControllerSpec =
    Midi1CcController
  | Midi1PitchBendController
  | Midi1ChannelPressureController
  | Midi1PolyPressureController
  | Midi2RegisteredController
  | Midi2AssignableController
  | Midi2RelativeRegisteredController
  | Midi2RelativeAssignableController
  | Midi2PerNoteRegisteredController
  | Midi2PerNoteAssignableController
```

MIDI 1:

```text
Midi1CcController = {
    "kind": "cc",
    "number": UInt8
}

Midi1PitchBendController = {
    "kind": "pitch_bend"
}

Midi1ChannelPressureController = {
    "kind": "channel_pressure"
}

Midi1PolyPressureController = {
    "kind": "poly_pressure",
    "key": UInt8
}
```

検査:

```text
cc.number: 0..127
poly_pressure.key: 0..127
```

MIDI 2:

```text
Midi2RegisteredController = {
    "kind": "registered_controller",
    "bank": UInt8,
    "index": UInt8
}

Midi2AssignableController = {
    "kind": "assignable_controller",
    "bank": UInt8,
    "index": UInt8
}

Midi2RelativeRegisteredController = {
    "kind": "relative_registered_controller",
    "bank": UInt8,
    "index": UInt8
}

Midi2RelativeAssignableController = {
    "kind": "relative_assignable_controller",
    "bank": UInt8,
    "index": UInt8
}

Midi2PerNoteRegisteredController = {
    "kind": "per_note_registered_controller",
    "index": UInt8
}

Midi2PerNoteAssignableController = {
    "kind": "per_note_assignable_controller",
    "index": UInt8
}
```

unknown `kind` は descriptor/control validation error。

CBORのwire:

```text
cc(n):
    {"kind":"cc","number":UInt8}

pitch_bend:
    {"kind":"pitch_bend"}

channel_pressure:
    {"kind":"channel_pressure"}

poly_pressure(key):
    {"kind":"poly_pressure","key":UInt8}

MIDI2 controller:
    {
      "kind": <exact name above>,
      "bank": UInt8?,
      "index": UInt8
    }
```

範囲:

```text
group/channel:
    0..15
0xffff:
    wildcard only where descriptor explicitly permits wildcard

MIDI1 CC:
    0..127
key:
    0..127
```

Host は mapping された MIDI controller を raw event として Plugin へ渡さず、`SoraotoParameterPointV1` に変換する。

同時に raw MIDI input を必要とする Plugin は別 event bus/dialect を宣言する。

## 26.7 MIDI Learn

generic Host UI から Plugin mapping を学習できる。

制御のopcode:

```text
30  BEGIN_MIDI_LEARN
31  LEARN_CONTROLLER
32  END_MIDI_LEARN
33  GET_CONTROLLER_MAPPINGS
```

`BEGIN_MIDI_LEARN`の要求:

```text
{
    parameter_id
    event_bus_id
}
```

`LEARN_CONTROLLER`の要求:

```text
ControllerLearnInputV1 {
    protocol: midi1 | midi2
    group: UInt16
    channel: UInt16
    controller: ControllerSpec
}
```

target parameter は直前の BEGIN_MIDI_LEARN で固定する。

Plugin が受理した場合 current runtime mapping を更新する。再コンパイル後も維持する
mapping は `PluginConfigurationV1.controller_mappings` を編集し、DSLから再生成する。

`END_MIDI_LEARN` は request `null`。

`GET_CONTROLLER_MAPPINGS` は `List<ControllerMappingDescriptor>` を返す。

再コンパイル後も残す対応付けの変更は、`PluginConfigurationV1.controller_mappings`に書く。Hostは、`BEGIN_MIDI_LEARN`、`LEARN_CONTROLLER`、`END_MIDI_LEARN`の制御の操作で、その対応付けを適用する。PluginもHostも、別のProjectやPluginの状態の写しを保存しない。書かれていない、実行時だけの対応付けの変更は、再コンパイルで捨てる。

## 26.8 物理的なUIへの対応付け

```text
PhysicalUIMapV1 {
    event_bus_id: UInt32

    channel: UInt16

    // 0..15 exact channel
    // 0xffff any channel

    physical_ui:
        x
        y
        pressure

    expression_id: UInt32
}
```

範囲:

```text
x / y / pressure = 0..1
```

同一 `(event_bus_id, channel, physical_ui)` に複数 mapping は禁止。
`channel = 0xffff` より exact 0..15 channel mapping が優先。

Host は MPE / MIDI 2.0 / controller input を native Note Expression へ変換する際に preferred mapping として使用する。

## 26.9 オーケストラの奏法のプロファイル

```text
OrchestralArticulationProfileV1 {
    event_bus_id: UInt32

    channel: UInt16

    // 0..15 exact channel
    // 0xffff any channel

    entries: List<{
        classification_id: UInt16
        subclass_id: UInt16
        variation_id: UInt16

        articulation_id: UInt32
        name: String
    }>
}
```

`classification_id/subclass_id/variation_id` は MIDI-CI Note On Selection of Orchestral Articulation Profile と bridge 可能な numeric identity。

Soraoto 内の canonical identity は `articulation_id`。

Host が MIDI 2.0 Orchestral Articulation Attribute を受信した場合、この table で `articulation_id` へ変換する。
未知 classification は raw `MIDI2_UMP` event として渡せる。

---

# 27. パラメータのモデル

## 27.1 ParameterDescriptor

```text
ParameterDescriptor {
    id: UInt32
    path: String
    name: String
    unit_id: UInt32

    type:
        bool
        int
        enum
        float
        string

    unit:
        none
        norm
        db
        hz
        seconds
        milliseconds
        bpm
        semitone
        cent
        pan
        ratio
        percent

    default:
        Bool | Int64 | Float64 | String

    min: Int64 | Float64 | null
    max: Int64 | Float64 | null

    enum_values: List<String> | null

    scale:
        {
            "kind": "linear"
        }
      | {
            "kind": "log"
        }
      | {
            "kind": "power",
            "exponent": Float64
        }
      | {
            "kind": "piecewise",
            "points": List<ScalePointV1>
        }

    interpolation:
        step
        linear

    automation:
        none
        sample_accurate

    modulation:
        {
            "kind": "none"
        }
      | {
            "kind": "control",
            "max_quantum_samples": UInt32
        }
      | {
            "kind": "audio"
        }

    read_only: Bool
    hidden: Bool
    meter: Bool
    bypass: Bool
    program_selector: Bool
    wrap_around: Bool
    list: Bool

    function: String?
    display_precision: UInt8?

    description: String?              §70.12
    enum_descriptions: List<String>?  §70.12
}

ScalePointV1 {
    normalized: Float64
    value: Float64
}
```

descriptorの検査:

```text
type=bool:
    default Bool
    min/max/enum_values = null
    scale.kind = linear
    interpolation = step
    modulation.kind = none

type=int:
    default Int64
    min/max Int64 required
    min <= default <= max
    enum_values = null
    scale.kind = linear
    interpolation = step
    modulation.kind = none

type=enum:
    default Int64 index
    min = 0
    max = len(enum_values)-1
    enum_values non-empty
    scale.kind = linear
    interpolation = step
    modulation.kind = none

type=float:
    default Float64 finite
    min/max Float64 finite required
    min < max
    min <= default <= max

type=string:
    default String
    min/max/enum_values = null
    scale.kind = linear
    automation = none
    modulation.kind = none
    interpolation = step

scale.kind=log:
    type=float
    min > 0
    max > 0

scale.kind=power:
    type=float
    exponent finite > 0

scale.kind=piecewise:
    type=float

bypass=true:
    type=bool
    read_only=false
    program_selector=false

program_selector=true:
    type=int or enum
    read_only=false
    automation=none
    modulation.kind=none

    UnitDescriptor(parameter.unit_id).program_list_id must exist

    if type=int:
        min = 0
        max = programs_count - 1
        default is a valid program-list index

    if type=enum:
        len(enum_values) = programs_count
        enum index = program-list index
        default is a valid program-list index

read_only=true:
    automation=none
    modulation.kind=none
    bypass=false
    program_selector=false

meter=true:
    read_only=true

hidden=true:
    read_only=true
    automation=none
    modulation.kind=none

wrap_around=true:
    type=int or enum or float
    read_only=false
    hidden=false

list=true:
    type=bool or int or enum

display_precision:
    null or 0..12
    applies only to default Host text formatting

descriptor-wide:
    at most one bypass=true parameter
```

`path` は Plugin 内で unique。

例:

```text
filter.cutoff
osc1.detune
master.gain
```

## 27.2 型の制限

```text
bool / int / enum
    interpolation = step

string
    automation = none
    modulation = none

read_only
    Host -> Plugin parameter input 禁止
    SET_PARAMETER_VALUES 禁止
    input SoraotoParameterPointV1 禁止

hidden
    generic Host UI のparameter listには表示しない
    outside Pluginから変更不可
    read_only=true
    automation=none
    modulation.kind=none
    RemoteRepresentation cellからも操作対象にしてはならない

wrap_around
    generic Host control that moves beyond one endpoint wraps to the opposite endpoint
    wire/control ABI values themselves remain normalized/clamped to 0..1

list
    generic Host UI should present the discrete parameter as a named/list choice

meter
    Plugin -> Host output parameter only
```

`program_selector=true`のパラメータ:

```text
unit =
    ParameterDescriptor.unit_id

program_list =
    UnitDescriptor(unit).program_list_id

discrete selector index =
    ProgramListDescriptor.programs list index
```

Hostが`SET_PARAMETER_VALUES`で書き込むことは、その番号のprogramに対する`LOAD_PROGRAM`と意味が同じである。Pluginは、2つの経路で音や状態の意味を変えてはならない。

リアルタイムのイベント`PROGRAM_CHANGE`は、サンプル精度の、演奏時の仕組みであり、リアルタイムでないprogramの選択のパラメータとは別である。

## 27.3 正規化したリアルタイムの値域

Realtime ABI は numeric parameter を `Float64 0..1` normalized domain で運ぶ。

Typed DSL value は Host が descriptor に従い変換する。

### linear

符号化:

```text
n = (v - min) / (max - min)
```

復号:

```text
v = min + n * (max - min)
```

### log

`min > 0 && max > 0` 必須。

符号化:

```text
n = ln(v / min) / ln(max / min)
```

復号:

```text
v = min * (max / min) ^ n
```

### power

```text
scale.kind = "power"
scale.exponent > 0
```

復号:

```text
v = min + (max - min) * n ^ exponent
```

符号化:

```text
n = ((v - min) / (max - min)) ^ (1 / exponent)
```

### piecewise

```text
scale.kind = "piecewise"
points = [(n0, v0), ...]
```

条件:

```text
first.normalized = 0
last.normalized  = 1

normalized strictly increasing

first.value = min
last.value  = max

value strictly increasing
all values finite
```

各区間は、`(normalized,value)`の空間で線形補間する。符号化では、`value`を含むただ1つの区間で、逆の線形補間を行う。

### int

```text
N =
    max - min + 1

index =
    min(
        floor(n * N),
        N - 1
    )

value =
    min + index
```

整数の`value`の符号化:

```text
index =
    value - min

n =
    N == 1
    ? 0
    : index / (N - 1)
```

### enum

```text
N =
    len(enum_values)

index =
    min(
        floor(n * N),
        N - 1
    )
```

列挙値の番号の符号化:

```text
n =
    N == 1
    ? 0
    : index / (N - 1)
```

`n=1.0`は、常に最後の離散値に対応する。

### bool

```text
n < 0.5  -> false
n >= 0.5 -> true
```

## 27.4 既定の文字列の書式

Plugin custom formatterを使用しない場合:

```text
bool       true / false
int        decimal
enum       enum label
float      fixed decimal using display_precision/default precision + unit
db         "-6.00 dB"
hz         "440.0 Hz" / "2.40 kHz"
seconds    "1.250 s"
milliseconds "12.0 ms"
percent    "50.0 %"
pan        "-1.00..1.00"
```

`display_precision = null`のときの既定の桁数:

```text
db            2
hz            1 below 1000 Hz, 2 when displayed as kHz
seconds       3
milliseconds  1
bpm           2
semitone      2
cent          1
pan           2
ratio         3
percent       1
norm/none     3
```

既定の書式は、末尾の0を残す。

Plugin は `FORMAT_PARAMETER_VALUE` / `PARSE_PARAMETER_TEXT` で override できる。

override が失敗した場合 Host default を使う。

### 27.4.1 文字列変換の往復

Hostの文字列変換を受け付けるすべてのパラメータについて:

```text
text =
    FORMAT_PARAMETER_VALUE(parameter_id, n)

n2 =
    PARSE_PARAMETER_TEXT(parameter_id, text)
```

次を満たさなければならない。

```text
0 <= n2 <= 1
finite
```

文字列としての冪等性:

```text
FORMAT_PARAMETER_VALUE(parameter_id, n2)
    ==
text
```

Unicode NFCで正規化した後で比べる。

離散のパラメータ:

```text
bool / int / enum / list
```

さらに、`n`と`n2`を**同じ離散の意味の値**へ復号しなければならない。

連続のパラメータの書式は、表示の桁数へ意図的に丸めてよい。したがって、`n2 == n`のビット単位の一致は求めない。ただし、解析と書式化によって、別の表示の値へ飛んではならない。

解析できない入力の文字列:

```text
PARSE_PARAMETER_TEXT
    -> SORAOTO_E_INVALID_ARGUMENT
```

NaN/Infの文字列は常に不正とする。

この仕様が定めるHostの既定の書式化と解析も、同じ冪等性の規則を満たさなければならない。

## 27.5 標準のパラメータの機能名

`ParameterDescriptor.function`は、意味を表す機能の識別子である。Hostは、数値のIDやパスではなく、目的からパラメータを見つけるために使う。

soraoto/VST級の標準の機能の識別子:

```text
comp_gain_reduction
comp_gain_reduction_max
comp_gain_reduction_peak_hold
comp_reset_gain_reduction_max

randomize
randomize_around_current

pan_pos_center_x
pan_pos_center_y
pan_pos_center_z

low_latency_mode
dry_wet_mix

bypass
program
gain
pan
balance
width
mute
tune
tempo
```

VST3ブリッジの対応:

```text
kCompGainReduction          -> comp_gain_reduction
kCompGainReductionMax       -> comp_gain_reduction_max
kCompGainReductionPeakHold  -> comp_gain_reduction_peak_hold
kCompResetGainReductionMax  -> comp_reset_gain_reduction_max
kRandomize                  -> randomize
kRandomizeAroundCurrent     -> randomize_around_current
kPanPosCenterX              -> pan_pos_center_x
kPanPosCenterY              -> pan_pos_center_y
kPanPosCenterZ              -> pan_pos_center_z
kLowLatencyMode             -> low_latency_mode
kDryWetMix                  -> dry_wet_mix
```

機能の識別子は、1つの`unit_id`の中で一意とする。

```text
(unit_id, function) -> at most one parameter
```

ゲインリダクションのメーターなど、読み取り専用の機能のパラメータでは、Hostは対応を監視だけに使い、パラメータへ書き込んではならない。

ベンダー独自の機能:

```text
vendor:<reverse-dns-id>:<name>
```

Hostは、機能の識別子を、汎用のコントローラー、アクセシビリティ、遠隔操作の対応付けに使ってよい。

## 27.6 ParameterAliasDescriptor

Plugin replacement / version migration 用。

```text
ParameterAliasDescriptor {
    source_plugin_id: String
    source_plugin_version: String?
    source_parameter_id: UInt32
    target_parameter_id: UInt32
}
```

Host が旧 Plugin の automation/state parameter reference を新 Plugin へ remap する際に使用する。

同一 `(source_plugin_id, source_plugin_version, source_parameter_id)` に複数 target を定義してはならない。

`source_plugin_version = null` は全version fallback。
exact version mapping が fallback より優先する。

## 27.7 遠隔操作用のパラメータの表示

Pluginは、専用の画面の有無にかかわらず、ハードウェアのコントローラーや汎用のHostの遠隔操作用の配置を公開してよい。

`RemoteRepresentationV1`は、VSTのRemote Parameter Presentationと意味が同等だが、VST Remote XMLではなくDeterministic CBORを使う。

```text
RemoteRepresentationV1 {
    id: String

    name: String
    vendor_target: String?
    version: String?

    originator: String?
    comment: String?

    pages: List<RemotePageV1>
}

RemotePageV1 {
    id: String
    name: String

    cells: List<RemoteCellV1>
}

RemoteCellV1 {
    layers: List<RemoteLayerV1>
}
```

1つのcellは、複数のlayerを含んでよい。これにより、次のような組み合わせができる。

```text
knob + value display + title
switch + LED
parameter display + page link
```

### RemoteLayerV1

閉じたタグ付きの共用体:

```text
RemoteLayerV1 =
    RemoteParameterControlLayerV1
  | RemoteParameterDisplayLayerV1
  | RemotePageLinkLayerV1
  | RemoteStaticTextLayerV1
```

パラメータの操作:

```text
RemoteParameterControlLayerV1 {
    kind: "parameter_control"

    parameter_id: UInt32

    control:
        knob
        fader
        switch
        button
        toggle
        menu
        x
        y

    style: String?

    titles: RemoteTitlesV1?
}
```

パラメータの表示:

```text
RemoteParameterDisplayLayerV1 {
    kind: "parameter_display"

    parameter_id: UInt32

    display:
        value
        title
        value_and_title
        meter
        led

    style: String?

    titles: RemoteTitlesV1?
}
```

ページへのリンク:

```text
RemotePageLinkLayerV1 {
    kind: "page_link"

    target_page_id: String
    title: String?
}
```

固定の文字列:

```text
RemoteStaticTextLayerV1 {
    kind: "static_text"

    text: String
}
```

題名:

```text
RemoteTitlesV1 {
    short: String?
    medium: String?
    long: String?
}
```

文字列はすべてUTF-8 NFCとする。

### 識別 / 順序

1つの表現の中では:

```text
representation id:
    Plugin-global unique

page id:
    unique within representation

page order:
    authored descriptor order

cell order:
    authored descriptor order

layer order:
    bottom -> top presentation order
```

`id`とページのIDは、意味を表す安定した識別子であり、地域化した表示名から導いてはならない。

### パラメータの検査

どの`parameter_id`も、存在するParameterDescriptorを参照しなければならない。

隠しパラメータ:

```text
hidden=true:
    cannot appear in any RemoteLayer
```

読み取り専用のパラメータ:

```text
read_only=true:
    allowed only in RemoteParameterDisplayLayerV1
```

書き込めるパラメータ:

```text
RemoteParameterControlLayerV1 permitted
RemoteParameterDisplayLayerV1 permitted
```

`meter=true`は、通常、次のように公開する。

```text
display = meter | led | value
```

書き込める操作のlayerが、読み取り専用やメーターのパラメータを対象にするのは、descriptorの検査のエラーとする。

### ページへのリンク

次のものは、すべて:

```text
target_page_id
```

**同じ**RemoteRepresentationV1の中のページへ解決しなければならない。

物理的な遠隔操作器はページの間を行き来するため、ページのリンクの循環を許す。

### 見た目

`style`は意味の手掛かりであり、必須の動作ではない。

標準の見た目の文字列:

```text
single_dot
spread
boost_cut
wrap
momentary
latching
increment
decrement
```

ベンダー独自の見た目:

```text
vendor:<reverse-dns-id>:<name>
```

未知の見た目:

```text
Host may ignore while preserving control/display semantics
```

### Hostの動作

Hostは、次によって表現を選んでよい。

```text
vendor_target exact match
representation id
user preference
```

合う表現がないとき:

```text
Host may synthesize a generic parameter layout
```

遠隔操作用の表現が、DSPの意味やパラメータの識別を変えることはない。

外部のVST3ブリッジは、VST Remote XMLのpage/cell/layerの構造をこのモデルへ変換してよい。未知のXML固有の装飾はAdapterのメタデータとして保ってよいが、パラメータ、ページ、操作、リンクの意味を黙って捨ててはならない。

---

# 28. Pluginのライフサイクル / 設定

## 28.1 状態機械

```text
Loaded
  ↓ instantiate on each thread, relocate once
Ready
  ↓ soraoto_plugin_create
Initialized
  ↓ CONFIGURE
Configured
  ↓ activate
Active
  ↓ start_processing
Processing
```

逆向きの遷移:

```text
Processing -> Active
Active -> Configured
Configured -> Initialized
Initialized -> Ready
Ready -> unloaded
```

`Loaded` と `Ready` は module の状態、`Initialized` 以降は `inst` ごとの状態である。
`soraoto_plugin_destroy` は `Configured` からも呼べ、`Initialized` を経たものとして扱う。

## 28.2 起動の正確な順序

```text
1. read + validate soraoto.plugin.v1
2. validate imports/exports/Wasm features
3. instantiate module and relocate (§23.1.1)
4. soraoto_plugin_abi_version
5. choose bus layouts / sample format / capacities from soraoto.plugin.v1
6. soraoto_plugin_layout(config), allocate zeroed inst and process arena
7. soraoto_plugin_create(inst, config)
8. GET_DESCRIPTOR, compare with soraoto.plugin.v1
9. CONFIGURE
10. soraoto_plugin_activate
11. query latency / tail
12. soraoto_plugin_start_processing
13. zero-frame parameter flush
14. repeated soraoto_plugin_process
```

終了:

```text
1. soraoto_plugin_stop_processing
2. soraoto_plugin_deactivate
3. soraoto_plugin_destroy
4. free inst and process arena
```

## 28.2.1 呼び出せる状態の一覧

```text
soraoto_plugin_abi_version
soraoto_plugin_layout
    Ready or later
    non-mutating
    layout is non-realtime

soraoto_plugin_create
    Ready, zeroed inst only
    non-realtime

soraoto_plugin_control
    Initialized / Configured / Active
    Processingでは不可
    non-realtime

soraoto_plugin_activate
    Configured only
    non-realtime

soraoto_plugin_deactivate
    Active only
    non-realtime

soraoto_plugin_start_processing
    Active only
    realtime-safe

soraoto_plugin_process
    Processing only
    realtime-safe

soraoto_plugin_latency_samples
soraoto_plugin_tail_samples
    Configured / Active / Processing-between-calls
    realtime-safe

soraoto_plugin_stop_processing
    Processing only
    realtime-safe

soraoto_plugin_reset
    Active only, not Processing
    realtime-safe

soraoto_plugin_destroy
    Initialized / Configured
    non-realtime
```

Host は同一 `inst` の export を同時に2 thread から呼ばない。
thread を移すとき、Host は前の call の書き込みが次の call から見えるよう同期する。

許可されない状態での call は、status を返す export では `SORAOTO_E_BAD_STATE`、
返さない export では何もしない。

## 28.3 PluginConfigV1

`CONFIGURE`の要求:

```text
PluginConfigV1 {
    abi: 1

    sample_rate: Float64

    sample_format:
        f32 | f64

    max_frames: UInt32

    process_mode:
        realtime | prefetch | offline

    io_mode:
        simple | advanced | offline

    automation_state:
        none | read | write | read_write

    host_info: HostInfoV1
    host_capabilities: List<String>

    channel_context: ChannelContextV1?

    control_quantum_samples: UInt32

    active_audio_buses: List<ActiveAudioBusV1>
    active_event_buses: List<ActiveEventBusV1>
    data_exchange_queues: List<ActiveDataExchangeQueueV1>

    capacities: ProcessCapacitiesV1

    role, state_bytes, files, spare_bytes: §70.3
}

HostInfoV1 {
    id: String
    name: String
    vendor: String
    version: SemVer
}

HostInfoV1 rules:

```text
id: Hostの製品の、逆引きDNS形式の安定した識別子

name: 人が読む製品名

vendor: 人が読むベンダー名

version: Hostのアプリケーションの版
```

Plugin may use HostInfo only for compatibility workarounds。
It must not assume an unknown Host is unsupported unless a required capability is actually absent。

ChannelContextV1 {
    uid: String
    name: String
    index: Int32
    color_rgba: UInt32

    location:
        pre_fader | post_fader | panner | unknown
}

ActiveAudioBusV1 {
    bus_id: UInt32
    layout: ChannelLayout
    presentation_latency_samples: UInt32
}

ActiveEventBusV1 {
    bus_id: UInt32
    dialect: String
}

ActiveDataExchangeQueueV1 {
    queue_id: UInt32
    block_size: UInt32
    block_count: UInt32

    delivery:
        background | main

    presentation_sync:
        none | output
}

ProcessCapacitiesV1 {
    input_events: UInt32
    output_events: UInt32
    input_parameter_points: UInt32
    output_parameter_points: UInt32
    modulation_buffers: UInt32
    host_requests: UInt32
    asset_requests: UInt32
    asset_completions: UInt32
    data_exchange_packets: UInt32
    input_blob_bytes: UInt32
    output_blob_bytes: UInt32
}
```

`sample_rate > 0`。

`color_rgba`の詰め方:

```text
bits 31..24 = R
bits 23..16 = G
bits 15..8  = B
bits 7..0   = A
```

各チャンネルは`0..255`とする。

`max_frames >= 1`。

処理モードの検査:

```text
process_mode=realtime:
    PluginDescriptor.process_modes contains realtime

process_mode=prefetch:
    PluginDescriptor.process_modes contains realtime
    prefetch_support_current == true

process_mode=offline:
    PluginDescriptor.process_modes contains offline
```

```text
PluginConfig.io_mode must be listed in PluginDescriptor.io_modes
```

`io_mode=simple`の検査:

```text
active main EventBus input count <= 1
active main AudioBus output count <= 1
active aux/sidechain AudioBus count = 0
```

`io_mode=offline`には、次が必要である。

```text
process_mode = offline
```

Data Exchangeの待ち行列:

```text
1 <= block_size <= descriptor.block_size_max
block_count >= descriptor.block_count_min

delivery:
    descriptor が要求する delivery と一致

presentation_sync:
    descriptor が要求する mode と一致
```

Host は `block_count_preferred` を満たすことを推奨する。
満たせない場合でも `block_count_min` 以上なら conforming。

Host は Plugin が受け入れられない config を送って `SORAOTO_E_INCOMPATIBLE_LAYOUT` / `SORAOTO_E_UNSUPPORTED` を受けた場合、descriptor にある別候補へ deterministic order で再 negotiation する。

`channel_context` または `automation_state` だけが変更された場合、Host は次の safe point で:

```text
stop_processing
CONFIGURE with same audio/event layout
start_processing
zero-frame parameter flush
```

を行う。

`deactivate` は不要。

Plugin はこの lightweight reconfigure で live DSP continuity/history を失ってはならない。
これはメモリ上の処理の連続性であり、保存するProjectやPluginの状態ではない。

## 28.4 Hostの機能の登録簿

Hostの識別(`HostInfoV1`)は常に提供し、機能の交渉の対象としない。

標準の任意の機能の文字列:

```text
transport-control
system-time
progress
data-exchange
remote-parameter-presentation
physical-ui-mapping
orchestral-articulation
midi1
midi2-ump
midi-learn1
midi-learn2
midi-mapping1
midi-mapping2
unit-bus-assignment
parameter-remap
channel-context
automation-state
prefetch
offline-processing
audio-presentation-latency
cv-bus
f64
```

Host は `PluginConfigV1.host_capabilities` と `host_query()` で同じ集合を返す。

`required_host_features` が1つでも不足すれば configure error。

`optional_host_features` は graceful degradation 用。

ベンダー独自の拡張:

```text
vendor:<reverse-dns-id>:<name>
```

## 28.5 処理モード

```text
realtime
prefetch
offline
```

`realtime`:

```text
live playback / recording
requires descriptor process_modes contains realtime
```

`prefetch`:

```text
Host が後続 block を先行計算できる playback mode
```

`offline`:

```text
render/export/DOP
requires descriptor process_modes contains offline
```

`prefetch_support`:

```text
never
    Plugin は prefetch config を拒否

supported
    prefetch を常に受理

state_dependent
    current GET_DESCRIPTOR の prefetch_support_current を参照
```

`state_dependent` descriptor は:

```text
prefetch_support_current: Bool
```

を必須で持つ。

state により変化した場合 Plugin は `PREFETCH_SUPPORT_CHANGED` HostRequest を出し、Host は GET_DESCRIPTOR で再取得する。

Plugin は offline で algorithm quality を上げてよいが、parameter/event/state semantics を変えてはならない。

`prefetch` output は同一 timeline/input に対し realtime と同じ musical result を返さなければならない。

リアルタイムと先読みの、ブロックごとの切り替え:

```text
Configured process_mode = realtime or prefetch:
    ProcessContext.state_flags.PREFETCH is authoritative for each process call

PREFETCH=0:
    realtime scheduling semantics

PREFETCH=1:
    prefetch scheduling semantics
```

次のとき、Hostは、CONFIGUREなしで、処理の呼び出しの間に`PREFETCH`の状態フラグを切り替えてよい。

```text
prefetch_support_current == true
```

したがって、Pluginは、リアルタイムか先読みかを、`PluginConfig.process_mode`だけから判断して保存してはならない。`PluginConfig.process_mode`は、最初の既定のスケジュールのモードを定め、Pluginがその分類の処理を受け入れるかを確かめるものである。

`offline`への、または`offline`からの切り替えには、stop/deactivate/再CONFIGURE/activate/startが必要である。オフラインでは、異なるアルゴリズムや資源の使い方を選ぶことがあるためである。

## 28.6 サンプルの形式

全 conforming Plugin:

```text
f32 planar
```

を必須サポート。

`supports_f64 == true` の Plugin は:

```text
f64 planar
```

も受け入れる。

Host が f64 graph に f32-only Plugin を挿入する場合、Plugin boundary で explicit `SampleFormatConverter` を挿入する。

## 28.7 可変のブロック

実 process frame count:

```text
0 <= num_frames <= max_frames
```

`0` は parameter/event flush。

Plugin は固定 block size を仮定してはならない。

## 28.8 Reset

`soraoto_plugin_reset(inst)` は:

```text
Active state
not Processing
```

で呼ぶ。

reset する:

```text
delay/reverb transient buffers
voice runtime state
envelopes/LFO phase where restart semantics require
pending generated events
```

保持する:

```text
current compiled DSL parameter values
current compiled DSL preset/program selection
asset handles that remain valid
```

`start_processing()` は reset と同等以上の transient initialization を行う。

---
