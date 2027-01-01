# Pluginの専用GUIとステート

**Soraoto DSL:** Draft v0.5  
**状態:** 規範の草案  
**最上位:** `../soraotoDSL.md`

---

# 70. Pluginの専用GUIとステート

画面の書き方は§69が定める。この章は、Pluginが画面、保存する値、コマンド、独自の描画を提供する方法を定める。どれも任意で、使わないPluginには要らない。

型はDeterministic CBOR(§61)で符号化する。

## 70.1 同梱のアーカイブ

GUIファイルと資源を、`plugin.wasm`のcustom section `soraoto.archive`に入れる。sectionは最大1個で、内容はZIPとする。

```text
/ui/main.soraotoui     GUIファイル。あれば専用の画面を示す
/ui/...                GUIの画像
/resources/...         プラグインが読むファイル
/docs/guide.md         人とAI向けの使い方(§70.12)
/docs/licenses/...     ライセンスの全文(§24.3)
```

- パスの制約は§22.1のZIPと同じとする。圧縮は無圧縮とDeflateだけとする。
- 上限は、展開後の合計が64 MiB、ファイルが4,096個、圧縮前後の比率が1ファイルごとに200倍とする。超えたら読み込まない。
- `plugin://<plugin-id>/<path>`は、アーカイブの`/resources/<path>`へ解決する。`.soraotoplug`では、パッケージの`/resources/`も対象とする。両方に同じパスがあれば検査の誤りとする。
- GUIファイルは、`.soraotoplug`の中でも、このsectionだけに置く。
- アーカイブの有無はdescriptorの`archive`に書く。sectionの有無と違えば検査の誤りとする。
- Hostは、アーカイブを展開せずにPluginを一覧にできる。音を出すスレッドには渡さない。

アーカイブやGUIファイルに誤りがあるときは、汎用の画面と理由を示す。音は影響を受けない。ただし、descriptorが指すライセンスの全文がないときは、読み込まない(§24.3)。

## 70.2 descriptorのフィールド

`PluginDescriptorV1`(§24.3)に、次の任意のフィールドを加える。

```text
archive: Bool?
state_targets: List<"song" | "user">?
file_slots: List<FileSlotV1>?
commands: List<CommandV1>?
canvases: List<CanvasV1>?

FileSlotV1 {
    id: String              §69のIDの形
    name: String
    description: String?
    extensions: List<String>    "."を含まない小文字
    max_count: UInt32
    max_bytes: UInt64           1ファイルの上限
    required: Bool
    writable: Bool?             Pluginが自分で書き込める
    terms_url: String?          https
    downloads: List<DownloadV1>?    音源サーバー(§71.6)だけが使う
}

DownloadV1 {
    name: String                枠での名前
    title: String
    description: String?
    url: String                 https
    size: UInt64
    sha256: String              urlの内容
    entry: String?              tgzの中から取り出すパス。省くとurlの内容そのもの
    terms: List<{ title: String  file: String  url: String }>    fileはアーカイブの/docs/terms/の中の全文
    credits: List<String>
    unavailable: String?        このコンピューターで使えない理由
}

CommandV1 {
    id: String
    name: String
    parameters: List<{ name: String  type: CommandType }>
    result: CommandType
    timeout_ms: UInt32          1..600000
}

CommandType =
    "none" | "bool" | "int" | "float" | "string" | "bytes"
    | "files" | "choices" | "file"

CanvasV1 {
    id: String
    description: String
    parameters: List<UInt32>    変えてよいパラメータのID
    queues: List<UInt32>        受け取るData Exchangeの待ち行列
}
```

IDは種類ごとに一意とする。コマンドのIDに、§69.6と§69.9の動作の名前は使えない。

`choices`は`List<{ value: String  label: String  description: String? }>`、`files`は`List<{ name: String  size: UInt64  slot: String  uri: String }>`とする。`slot`は枠のIDである。`description`は、選ぶときに役立つ違い(声の推奨音域など)を、出典か測り方の分かる形で書く。分からなければ省く。`file`は戻り値だけに使い、`LIST_FILES`にあるファイルの名前を返す。§69.6の`save`は、このファイルを枠へ保存する。

## 70.3 GUI用の実体

コマンド、`canvas`、`user`のステートは、音を出す実体とは別に作る**GUI用の実体**が扱う。

`PluginConfigV1`(§28.3)に、次の必須のフィールドを加える。

```text
role: processor | editor
state_bytes: UInt32          渡すステートのCBORの大きさ
files: List<{ name: String  size: UInt64  slot: String? }>
spare_bytes: UInt32          追加で使える作業領域
```

- `processor`は音を出す実体、`editor`はGUI用の実体を表す。
- `soraoto_plugin_layout`は、これらを見て必要な領域を返す。`processor`の`spare_bytes`は0とする。
- `editor`は`Configured`までしか進めず、`activate`しない。音源サーバーの`editor`は、音源のプログラムが自分のウィンドウを開いている間だけ、この状態のまま音を作って届けてよい(§71.8)。
- `editor`は、音を出すスレッドではないスレッドと、専用のメモリ(§22.2.1の`isolated`)で動かす。
- `editor`に、通信、曲の本文、ほかのPluginに触れる手段はない。
- 呼び出しが`SORAOTO_E_OUT_OF_MEMORY`を返したら、Hostは`spare_bytes`を増やした実体を作り、ステート、ファイル、パラメータを移して1回だけやり直す。

`editor`は、パラメータの今の値を`SET_PARAMETER_VALUES`で受け取る。

応答しないか、trapしたときは、`editor`だけを止め、汎用の画面と理由を示す。音を出す実体は続ける。

| 呼び出し | 応答がないとみなす時間 |
|---|---|
| `RUN_COMMAND` | `timeout_ms` |
| ほかの制御 | 2秒 |

## 70.4 制御のopcode

§23.4の規約に従う。

| 番号 | opcode | 種類 | 要求 | 応答 |
|---|---|---|---|---|
| 36 | `GET_STATE` | 問い合わせ | `{ target }` | `{ state: Map }` |
| 37 | `SET_STATE` | 変更 | `{ target, state: Map }` | |
| 38 | `CHECK_STATE` | 問い合わせ | `{ target, state: Map }` | `{ problems: List<{ path: String  message: String }> }` |
| 39 | `LIST_FILES` | 問い合わせ | `null` | `{ files: List<{ name: String  size: UInt64  revision: UInt64  slot: String? }> }` |
| 40 | `GET_FILE` | 問い合わせ | `{ name, offset: UInt64, length: UInt32, slot: String? }` | `{ data: Bytes }` |
| 41 | `SET_FILE` | 変更 | `{ name, size: UInt64, uri: String, slot: String? }` | |
| 42 | `RUN_COMMAND` | 変更 | `{ id: String, arguments: List }` | |
| 43 | `UI_EVENTS` | 変更 | `{ events: List<UiEventV1> }` | |
| 44 | `GET_UI_OUTPUT` | 問い合わせ | `null` | `UiOutputV1` |

`target`は`"song"`か`"user"`とする。

呼び出せる状態は、`Configured`と、Processingでない`Active`とする。`CHECK_STATE`は`Initialized`でも呼べる。`RUN_COMMAND`、`UI_EVENTS`、`GET_UI_OUTPUT`と、`target: user`は`editor`だけが受け付け、`processor`は`SORAOTO_E_BAD_STATE`を返す。

宣言していない機能のopcodeは`SORAOTO_E_UNSUPPORTED`を返す。

## 70.5 ステート

パラメータで表せない保存値を、保存先で2つに分ける。値をどちらに入れるかはPluginが決める。

| `target` | 内容 | 保存先 | 渡す実体 |
|---|---|---|---|
| `song` | 音や曲の内容に関わる値 | 曲の`.soraoto` | `processor`と`editor` |
| `user` | 音に関わらない画面の値 | `<曲>.soraoto.user` | `editor`だけ |

- ステートは、文字列をキーとするCBORのmapとする。値は、整数、Float64、真偽、文字列、バイト列、null、配列、mapとする。tagは使えない。
- 上限は、CBORで1 MiB、入れ子が32段とする。超えるデータはファイル(§70.6)にする。
- 書き込めるパラメータの値を、`song`のステートに含めない。
- `SET_STATE`は対象の全体を置き換える。ないキーは既定値とする。
- `SET_STATE`は、すべて適用するか、何も変えないかのどちらかとする。もう一方の`target`を変えない。
- 知らないキーと型の誤りは`SORAOTO_E_INVALID_ARGUMENT`とする。Hostは`CHECK_STATE`で、キーの場所と理由を得る。
- 古い版のPluginが作ったステートを読むのは、Pluginの責任とする。
- `GET_STATE`は、`SET_STATE`した内容から変わっていなければ、同じ意味のステートを返す。

`GET_STATE`が失敗したら、Hostは前に保存したステートを残し、理由を示す。

### 曲での書き方

`song`のステートは、Pluginの設定の中の`state`に書く。文法は§62.7の`record`とする。

```soraoto
import plugin Singer from "singer.wasm"
track Vocal {
  sound: Singer {
    voice { gain: -3db }
    state {
      lines: [{ phrase: 1  curve: [0.0, 0.2, 0.5] }]
      take: "take-1.bin"
    }
    files { "take-1.bin": "sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08" }
  }
}
```

| 書き方 | CBOR |
|---|---|
| `12` | 整数 |
| `12.0`、`1.5e-7` | Float64 |
| `"文字"`、`true`、`null` | 文字列、真偽、null |
| `bytes("...")` | バイト列。中はパディングのあるBase64 |
| `[ ]`、`{ }` | 配列、map |

- 小数点のある数だけをFloat64とする。Hostは、読み直して同じ値になる最も短い形で書く。
- IDの形でないキーは、文字列で書く。同じキーを2回書くと誤りとする。
- 往復で、値と型が変わってはならない。

## 70.6 ファイル

録音のような大きなデータは、ステートに入れず、ファイルとして分ける。ステートからは名前で指す。

- 名前は、`/`、`\`、制御文字を含まない1〜255バイトのUTF-8とし、`.`と`..`は使えない。
- `revision`は、内容を変えるたびに増える。Hostは、`revision`が変わったファイルだけを`GET_FILE`で少しずつ読む。
- `GET_FILE`の`length`は1 MiBまでとする。最後まで読むと短い`data`を返す。
- `SET_FILE`は、データではなく読む場所を渡す。`uri`は`asset://<sha256>`(§31.7)で、Pluginは必要な部分だけを`asset_read`で読む。
- 実体を作るとき、Hostはすべての`SET_FILE`を`SET_STATE`より先に呼ぶ。
- `SET_STATE`の後、ステートが使わないファイルをPluginは`LIST_FILES`に含めない。

保存の規則:

- Hostは、本体を内容のハッシュで区別して1つだけ保存する。曲の保存、複製、履歴、実体の作り直しで、本体をコピーしてはならない。
- 本体を書き終えてから、それを指す`.soraoto`を保存する。
- 曲のソースには、`files`に名前とSHA-256を書く。本体は、曲のファイルを外へ出すとき、`<曲>.soraoto.files/<名前>`に置く。
- 曲か履歴が指している本体を消してはならない。
- 本体がないかハッシュが違うときは、そのPluginの`song`のステート全体を適用せず、既定値で鳴らし、足りないファイルを示す。ソースは変えない。

複数の曲で使うファイルは、ファイルの枠(§70.2)に置き、曲のファイルにしない。

### 枠のファイル

枠のファイルは、Hostがプラグインごとのディレクトリに保存し、すべての曲で共有する。

- ディレクトリは、Pluginの入手元と`id`の組で区別する。入手元は、標準、インストール済み(§51.6)、URLのどれかとする。同じ`id`を名乗る入手元の違うPluginに、中身を見せない。
- Pluginは、自分のディレクトリのファイルだけを受け取る。ほかの場所を指定する方法はない。
- 追加するとき、Hostは、画面のどこから追加しても、枠の`extensions`、`max_count`、`max_bytes`を同じように検査する。
- 大きなファイルでも、全体をメモリに載せずに保存し、Pluginが`asset_read`で求めた部分だけを読む。

曲が使う枠のファイルは、Pluginが決める。Pluginは、コマンドの`files`の引数で候補を受け取り、選んだものの名前を`song`のステートに持ち、`LIST_FILES`で`slot`を付けて返す。Hostは、これを`GET_FILE`で読まずに、名前と保存済みのSHA-256を曲へ書く。

```soraoto
track Vocal {
  sound: Singer {
    state { voice: "a.bin" }
    slots { models { "a.bin": "sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08" } }
  }
}
```

- 枠のIDは、そのPluginが宣言したものとする。同じ枠や同じ名前を2回書くと誤りとする。
- 実体を作るとき、Hostは、曲のファイルと同じく`SET_FILE`で渡し、`slot`を付ける。`slot`のない`SET_FILE`は曲のファイルとする。
- Hostは内容をSHA-256で探す。枠の中で名前を変えたり、同じ名前で別の内容を追加したりしても、曲は書いてある内容で鳴る。
- その内容がないときは、`song`のステート全体を適用せず、既定値で鳴らし、Plugin、枠、ファイル名を示す。同じ名前で内容の違うファイルが枠にあれば、そのことも示す。別のファイルで代用しない。
- 曲を外へ出すとき、枠のファイルは含めない。

### Pluginによる書き込み

Pluginは、`writable: true`の枠へ、利用者の操作なしで自分でファイルを書き、消せる。変換したデータの使い回しや、すべての曲に共通の設定に使う。

- 書けるのは`editor`だけとし、`write_file`と`delete_file`の動作(§70.8)で行う。`processor`は書けない。
- `write_file`を受けたHostは、すぐに`slot`を付けた`GET_FILE`で内容を読み、保存する。Pluginは、次の`RUN_COMMAND`か`UI_EVENTS`まで、その内容を返せるようにする。
- 枠の検査は、利用者が追加するときと同じとする。Hostは、1つのPluginが`writable`の枠で使える合計にも上限を設ける。
- 同じ名前のファイルは置き換える。内容が同じなら何もしない。置き換える前の内容を曲が使っているときは、その本体を残す。
- 宣言していない枠と、`writable`でない枠への動作は、行わずに記録する。上限を超えたときと保存できないときは、書かずに理由を利用者に示す。
- `writable`の枠のファイルも、利用者は見て、追加し、消せる。消されても動くように作る。
- 書き込みは「元に戻す」の対象にしない。

Hostは、`editor`を作ったときと、`writable`の枠の中身がほかから変わったときに、`files`のイベント(§70.9)で一覧を渡す。Pluginは、共通の設定をここで読む。このイベントに対する動作は行わない。

## 70.7 適用と保存の流れ

§30.5の順序の中で、`LOAD_PROGRAM`と`SELECT_UNIT`の後、`SET_PARAMETER_VALUES`の前に、`SET_FILE`と`SET_STATE(song)`を行う。

Pluginは、操作やコマンドで値を変えたら、`state_changed`の動作(§70.8)で、変わった`target`を知らせる。Hostは、その`target`だけを読む。

`song`が変わったとき、Hostは次を行う。

```text
1. LIST_FILES。変わったファイルだけをGET_FILEで読み、保存する
2. GET_STATE(song)。DSLのソースへ書く。1回の「元に戻す」とする
3. 新しいprocessorを、音を出すスレッドの外で作る
4. ブロックの境で入れ替える
```

操作の途中(`begin_edit`と`end_edit`の間)では行わず、終わったときに1回だけ行う。

入れ替えでは、次を守る。

- 入れ替えた後の新しい入力は、新しい実体だけに渡す。
- 鳴っている音のイベントは、その音を始めた実体に渡す。
- 前の実体は、余韻(§31.2)が終わるまで無音の入力で動かし、出力を足す。余韻が10秒を超えるか無限のときは、10秒で消す。
- 遅延の補正は、新しい実体の値に合わせる。

`user`が変わったときは、`GET_STATE(user)`の内容を`.soraoto.user`へ書くだけとし、音を出す実体、曲のソース、履歴を変えない。

## 70.8 コマンドと出力

`RUN_COMMAND`の`arguments`は、宣言した型の順のCBORの値とする。`files`の引数は、`asset://`の`uri`を持つ一覧で渡す。

- 長いコマンドは`progress_begin`、`progress_update`、`progress_end`で進み具合を知らせる。
- 利用者が取り消すと、`progress_update`は`SORAOTO_E_CANCELLED`を返す。Pluginは、値を変えずに同じ状態コードを返す。
- 1つの`editor`では、1度に1つのコマンドだけを動かす。後のものは順に待つ。
- `options`のコマンドは、引数の値が変わったときだけ呼ぶ。

`RUN_COMMAND`と`UI_EVENTS`は、前の出力を捨てる。成功したら、Hostは`GET_UI_OUTPUT`を読む。

```text
UiOutputV1 {
    result: Any?                   RUN_COMMANDの戻り値
    actions: List<UiActionV1>
    drawings: List<CanvasDrawingV1>
    next_timer_ms: UInt32?
}
```

`UiActionV1`は`kind`を持つmapとする。

| `kind` | フィールド | 内容 |
|---|---|---|
| `begin_edit`、`end_edit` | | 1回の「元に戻す」にまとめる範囲 |
| `set_parameters` | `values: List<ParameterSnapshotEntryV1>` | パラメータを変える |
| `state_changed` | `target` | ステートが変わった |
| `note_on` | `id: UInt32` `pitch: Float64` `velocity: Float64` | 試し弾き |
| `note_off` | `id: UInt32` | |
| `write_file` | `slot: String` `name: String` `size: UInt64` | 枠へファイルを書く(§70.6) |
| `delete_file` | `slot: String` `name: String` | 枠のファイルを消す(§70.6) |
| `message` | `data_type_id: UInt32` `data: Bytes` | 音を出す実体へ、`DATA`イベント(§29.6)で届ける。保存しない |
| `show_menu` | `items: List<{ id: UInt32  label: String  checked: Bool?  enabled: Bool? }>` | メニューを開く。選択は`menu`のイベントで返る |
| `show_view` | `state: String` `value: String` | §69の画面の状態を変える |

- `canvas`のイベントから変えられるパラメータは、そのCanvasV1の`parameters`だけとする。
- `message`は、`custom`のイベントbusがあるときだけ使える。待ち行列があふれたら捨てる。
- 画面を閉じるか`editor`が止まったら、Hostは鳴らしている試し弾きの音を止め、開いた編集を閉じる。

## 70.9 独自の描画

`canvas`の座標は、左上を原点とする点とする。

```text
UiEventV1 {
    canvas: String?
    kind: String
    time_ms: Float64
    ...kindごとのフィールド
}
```

| `kind` | フィールド |
|---|---|
| `open`、`resize` | `width` `height` `scale` `language: String` `theme: Map<String, UInt32>` `knob_mode: "circular"、"relative"、"linear"` |
| `close`、`focus`、`blur`、`timer` | |
| `pointer_down`、`pointer_move`、`pointer_up`、`pointer_cancel` | `id: UInt32` `x` `y` `button: UInt32` `modifiers: UInt32` `clicks: UInt32` `pressure` |
| `wheel` | `x` `y` `dx` `dy` `modifiers` |
| `key_down`、`key_up` | `key: String` `modifiers` `region: String?` |
| `region_set` | `region: String` `value: Float64` |
| `parameters` | `values: List<ParameterSnapshotEntryV1>` |
| `data` | `queue_id: UInt32` `dropped: UInt64` `data: Bytes` |
| `menu` | `id: UInt32?` |
| `files` | `files`。`writable`の枠のファイルの一覧(§70.2の`files`の型)。`canvas`はnull。`canvas`を持たないPluginにも送る |

型を書いていない数値はFloat64とする。`modifiers`は、Shiftが1、Ctrlが2、Altが4、Metaが8の和とする。`key`はW3C UI Eventsの`key`の値とする。

`open`、`resize`、`parameters`、`data`は、最新のものだけにまとめてよい。押す、離す、キーの操作は捨ててはならない。

```text
CanvasDrawingV1 {
    canvas: String
    commands: List<List>
    regions: List<CanvasRegionV1>
    cursor: "default" | "pointer" | "text" | "move" | "resize_x" | "resize_y" | "crosshair" | "none"
}
```

1つの`CanvasDrawingV1`は、その`canvas`の絵の全体とする。返さなければ前の絵を残す。

| 命令 | 引数 |
|---|---|
| `"save"`、`"restore"` | |
| `"transform"` | `a b c d e f` |
| `"clip"` | `x y width height` |
| `"fill"` | `色` |
| `"stroke"` | `色 太さ` |
| `"gradient"` | `x0 y0 x1 y1 [[位置, 色], ...]`。次からの塗りに使う |
| `"rect"` | `x y width height 角の丸み 描き方` |
| `"ellipse"` | `x y 横の半径 縦の半径 描き方` |
| `"arc"` | `x y 半径 始めの角 終わりの角` |
| `"line"` | `点 閉じるか 描き方` |
| `"text"` | `文字列 x y 大きさ 太さ 横揃え` |
| `"image"` | `画像 x y width height` |

- 色は`0xRRGGBBAA`のUInt32とする。描き方は`"fill"`、`"stroke"`、`"both"`とする。
- 点は、リトルエンディアンのFloat32の組`x y`を並べたバイト列とする。
- 横揃えは`"left"`、`"center"`、`"right"`とし、`y`は文字の基線とする。
- 画像は、アーカイブの`/ui/`からの相対パスとする。
- 上限は、1つの絵で命令が20,000個、点が200,000個、`save`の入れ子が32段とする。
- 知らない命令や引数の誤りがあれば、その絵全体を描かず、前の絵を残して記録に残す。

```text
CanvasRegionV1 {
    id: String
    role: "slider" | "button" | "checkbox" | "option" | "image"
    label: String
    x, y, width, height: Float64
    value: Float64?                0..1
    value_text: String?
    parameter_id: UInt32?
    unit_id: UInt32?
}
```

操作できる場所は、必ず`regions`に書く。Hostはこれを使って、読み上げ、キーボードでの移動、位置からのパラメータの検索、パラメータの標準のメニューを提供する。読み上げの機能が値を変えると、`region_set`が届く。

## 70.10 Hostの画面

Hostは次を提供する。

- 専用の画面と汎用の画面の切り替え
- 画面を別の窓で開く操作と、表示の倍率
- 値の部品と`parameter_id`のある領域の、標準のメニュー(既定値に戻す、値を入力する、オートメーションを書く)
- descriptorの`homepage`、`vendor`、`version`による製品情報
- `/resources/snapshot.png`があれば、Pluginの一覧での画面の見本

`HOST_REQUEST`(§29.11)の`OPEN_EDITOR`で、Pluginは画面を開くよう頼める。Hostは断ってよい。

専用の画面は、曲のコンパイルと再生に必要であってはならない。画面を持たないHostは、`archive`のGUIと`editor`を使わなくてよいが、`song`のステートとファイルは適用しなければならない(MUST)。

## 70.11 `.soraoto.user`

曲と同じ名前に`.user`を付けたファイルに、音に関わらない値を保存する。

```ebnf user
file = { entry } ;
entry = PLACE ":" PATH "{" [ "view" record ] [ "state" record ] "}" ;
```

```soraoto-user
Vocal.sound: Singer {
  view { page: "detail" }
  state { zoom: 1.5 }
}
Vocal.effects.Delay: Delay { view { page: "basic" } }
```

終端と`record`は§62.7と同じとし、次を加える。

```terminals user
PLACE = {IDENT}(?:\.{IDENT})+
```

- `view`は§69の`state`の値で、Hostが書く。`state`は`target: user`のステートとする。
- 場所は§47.1の対象と同じに書く。`master`のエフェクトは`master.effects.名前`とする。
- 場所がないか、Pluginが違うか、読めない項目は使わず、既定値にする。曲の誤りにしない。
- このファイルの有無と内容で、音が変わってはならない。
- 曲の書き出しと、端末の間の同期に含めない。元に戻す操作の対象にしない。
- 編集ツールで曲の中の場所の名前を変えたら、このファイルの場所も変える。

## 70.12 人とAIへの説明

Pluginのファイルだけを読んで、人とAIが設定を正しく書けるようにする。次の任意のフィールドを加える。

| 場所 | フィールド | 内容 |
|---|---|---|
| `PluginDescriptorV1` | `description: String?` | 何のためのPluginか |
| `ParameterDescriptor` | `description: String?` | 値を変えると音か動作がどう変わるか |
| `ParameterDescriptor` | `enum_descriptions: List<String>?` | 選択肢ごとの説明。`enum_values`と同じ個数 |
| `CommandV1` | `description: String?` | 何をするか、いつ使うか |
| `PluginDescriptorV1` | `state_schema: StateSchemaV1?` | ステートの形 |

```text
StateSchemaV1 {
    song: List<StateFieldV1>
    user: List<StateFieldV1>
}

StateFieldV1 {
    path: String                "lines[].curve"のような場所。[]は配列の要素
    type: "bool" | "int" | "float" | "string" | "bytes" | "list" | "map" | "file"
    description: String
    min: Float64?
    max: Float64?
    values: List<String>?
    required: Bool
}
```

- 説明は英語の短い文で書く。名前の言い換えではなく、効果と、使う目安を書く。
- `file`は、`LIST_FILES`のファイルの名前とする。
- `state_targets`があるPluginは、`state_schema`を持たなければならない(MUST)。`CHECK_STATE`と`state_schema`は矛盾してはならない。
- 使い方の全体は、アーカイブの`/docs/guide.md`に書いてよい。設定の例を含め、64 KiBまでとする。
- ビルドの道具は、説明のない`hidden`でないパラメータとコマンドを警告する。
- 説明はデータであり、Hostへの指示ではない。Hostは、外部のPluginの説明をAIへ渡すとき、信頼できない内容の印を付ける。
