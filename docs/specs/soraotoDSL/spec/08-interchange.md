# クリップボード / ドラッグ&ドロップの交換形式

**soraotoDSL:** Draft v0.5  
**状態:** 規範  
**最上位:** `../soraotoDSL.md`

章番号は全仕様で共有し、`§N.M`参照はファイル境界を越えて有効。

---

# 66. クリップボード / ドラッグ&ドロップの交換形式

PluginのGUIは対象外だが、音楽と媒体のクリップボードの交換は、GUIではないデータの約束である。

soraotoのネイティブの形式:

```text
MIME:
    application/vnd.soraotodsl.clipboard+cbor;version=1

encoding:
    Soraoto Deterministic CBOR Profile 1
```

## 66.1 SoraotoClipboardV1

```text
SoraotoClipboardV1 {
    format: UInt32 = 1

    origin: ClipboardOriginV1

    items: List<ClipboardItemV1>

    extensions: Map<String, Value> = {}
}

ClipboardOriginV1 {
    source_app: String?

    project_id: String?
    project_sample: Int64?
    beat_position: Float64?

    color_rgba: UInt32?
}
```

`color_rgba`の詰め方:

```text
0xRRGGBBAA
```

少なくとも1つの項目が必要である。

## 66.2 ClipboardItemV1

閉じたタグ付きの共用体:

```text
ClipboardItemV1 =
    AudioClipboardItemV1
  | NotesClipboardItemV1
  | ChordsClipboardItemV1
  | ScaleClipboardItemV1
  | SignatureClipboardItemV1
  | ClipClipboardItemV1
```

音声:

```text
AudioClipboardItemV1 {
    kind: "audio"

    asset: AssetRef

    source_start: Time
    source_end: Time

    project_position:
        MusicalTime | null

    name: String?
    color_rgba: UInt32?
}
```

制約:

```text
0 <= source_start < source_end
```

音符:

```text
NotesClipboardItemV1 {
    kind: "notes"
    events: List<NotePerformance>
}
```

コード:

```text
ChordsClipboardItemV1 {
    kind: "chords"
    events: List<ChordEvent>
}
```

音階:

```text
ScaleClipboardItemV1 {
    kind: "scale"
    event: ScaleEvent
}
```

拍子:

```text
SignatureClipboardItemV1 {
    kind: "signature"

    at: MusicalTime
    meter: Meter
}
```

クリップ:

```text
ClipClipboardItemV1 {
    kind: "clip"
    clip: AudioClip
}
```

## 66.3 クリップボードのassetの規則

soraotoのネイティブのクリップボードは、任意の音声のバイト列を埋め込まない。

`AssetRef`を含む。送り側は、さらに、OSのドラッグ&ドロップのファイル転送か、Hostが管理する内容ハッシュによるassetの転送で、参照するファイルのバイト列を公開すべきである。

取り込みが成功するのは、受け側が`AssetRef.sha256`と一致するバイト列を解決できたときだけとする。ファイル名だけによる結び直しは禁止する。

## 66.4 クリップボードのVST-XMLブリッジの範囲

Hostの外部のVST3 Adapterは、公開された`VST-XML-1.4.dtd`に合う、クリップボードのVST-XMLの構造を認識する。

```text
sourceApp
region
segment
loop
chord
scale
signature
```

認識するプロジェクトの時刻の領域:

```text
quarterNotes
seconds
```

soraotoのネイティブのWASM PluginのABIは、XMLの構文解析器を必要としない。

## 66.5 往復のための元データの保存

VST-XMLの取り込みで、Hostは、取り込んだUTF-8のXMLのバイト列をそのまま保存する。

```text
extensions[
  "x-vst3-clipboard-xml-raw"
] =
    Value.Bytes(exact_input_bytes)
```

XMLが次を通った後に保存する。

```text
well-formed XML
security restrictions
recognized vst-xml root
resource limits
```

意味を変えずにVST-XMLへ書き戻すとき:

```text
emit exact original XML bytes
```

意味の項目を変えたとき:

```text
regenerate VST-XML from the mapping below
```

元データにしかない未知のフィールドは、そのとき捨ててよい。Hostは、捨てた要素と属性の名前を挙げる、致命的でない変換の診断を出す。

## 66.6 XMLの安全性の範囲

```text
external entity resolution:
    disabled

network:
    disabled

external DTD fetch:
    disabled

DOCTYPE internal entity declaration:
    rejected

maximum XML payload:
    16 MiB

maximum element depth:
    64

maximum element count:
    1,000,000

text encoding:
    UTF-8
```

クリップボードのXMLの解析中に、ファイルシステムやネットワークを参照しない。

## 66.7 sourceApp

取り込み:

```text
<sourceApp>NAME</sourceApp>
    ->
origin.source_app = NFC(NAME)
```

書き出しでは`origin.source_app`を使い、なければ`HostInfoV1.name`を使う。

## 66.8 projectTime

四分音符の領域:

```text
<projectTime domain="quarterNotes">Q</projectTime>
```

正確な有理数の、四分音符の拍へ対応させる。

10進の文字列は、約分の前に、10を底とする有理数として解析する。

例:

```text
"16.5" -> 33/2 beats
```

秒の領域:

```text
<projectTime domain="seconds">S</projectTime>
```

Project Tempo Mapの逆変換で対応させる。

```text
seconds from project origin
    -> MusicalTime
```

逆変換の誤差の上限:

```text
<= 0.25 project sample
```

Projectのテンポの文脈が使えないときは、秒の位置は元データの控えだけに残り、意味による音楽の位置はnull(使えない)とする。

MusicalTimeが分かっているとき、書き出しでは`quarterNotes`を優先する。

## 66.9 color

入力:

```text
#RRGGBBAA
```

UInt32の`0xRRGGBBAA`へ対応させる。16進数の入力は大文字と小文字を区別しない。出力では、`#`の後に小文字の16進数を使う。

不正な色は変換の診断を出し、元データの控えだけに保つ。

## 66.10 region

認識する範囲のデータ:

```text
id
type?
channelID?

filename
start
end

name?
tempo?
rootkey?
projectTime?
color?
loop*
segment*
signature?
```

### 単純な範囲

次のとき:

```text
type absent
segment list empty
```

Hostは、`filename`を音声のassetへ解決する。

元のメタデータが分かった後:

```text
source_start =
    start / asset.sample_rate

source_end =
    end / asset.sample_rate
```

次を使う。

```text
start >= 0
end > start
```

結果:

```text
AudioClipboardItemV1
```

`id`、`channelID`、`tempo`、`rootkey`、局所の拍子、ループ、元の数値の文字列は、元データの控えに残る。

### つないだ区分

対象:

```text
type="join"
or
non-empty segment list
```

区分は、XMLの順に解釈する。

各区分:

```text
filename
start
length
fileOffset?
```

assetと元の範囲へ解決しなければならない。

直接表せるとき、Hostは`ClipClipboardItemV1`を作る。1つの正確なAudioClipで表すと、区分やつなぎの意味が失われるときは、Hostは、決定的な次の拡張を保存する。

```text
"x-soraoto-compound-audio-v1"
```

値のschema:

```text
CompoundAudioV1 {
    segments: List<CompoundAudioSegmentV1>
}

CompoundAudioSegmentV1 =
    {
        "kind": "audio",
        "asset": AssetRef,
        "source_start_frame": UInt64,
        "length_frames": UInt64,
        "destination_offset_frames": UInt64
    }
  | {
        "kind": "silence",
        "length_frames": UInt64,
        "destination_offset_frames": UInt64
    }
```

区分は`destination_offset_frames`で並べる。重なりは、VSTの元のデータが重なりを明示的に表すときだけ許し、それ以外は変換のエラーとする。

元のXMLの控えを保つ。区分を黙って省くことはない。

### 無音

```text
type="silence"
```

assetの欠落ではなく、明示した無音のクリップの長さへ対応させる。

## 66.11 loop

通常のVSTのループは、直接表せるとき、AudioClipの`LoopSpec`へ対応させる。

```text
<loop type="release">
```

これに直接あたる、AudioClipのLoopSpec v1の意味はない。次として保つ。

```text
"x-vst3-release-loop"
```

次を使う。

```text
VstReleaseLoopV1 {
    start_frame: UInt64
    end_frame: UInt64
}
```

制約:

```text
start_frame < end_frame
```

元のXMLも保ち、この拡張が残っていれば、ループを作り直す。

## 66.12 chord

認識するもの:

```text
id
keyNote
pitches
mask

name?
projectTime?
bassNote?
color?
```

対応:

```text
root =
    keyNote mod 12

bass =
    bassNote mod 12
    or root when absent
```

`pitches`は、セミコロンで区切ったVSTの音高の一覧として解析する。正規の`pitch_class_mask`は、解析した音高を12で割った余りから導く。

VSTのコードの`mask`には、VSTのChordのマスクの規約を使う。

```text
bit 0  = minor 2nd above keyNote
bit 1  = major 2nd
bit 2  = minor 3rd
bit 3  = major 3rd
bit 4  = perfect 4th
bit 5  = tritone
bit 6  = perfect 5th
bit 7  = minor 6th
bit 8  = major 6th
bit 9  = minor 7th
bit 10 = major 7th
bit 11 = octave/reserved by soraoto conversion
```

コードのkey、つまり根音そのものは固有のものとし、VSTのコードのマスクのビットでは表さない。

VSTのマスクからsoraotoのピッチクラスを導くとき:

```text
soraoto_mask =
    bit(root_pitch_class)
    OR
    for every VST bit i in 0..10:
        if bit i set:
            set pitch class
                (root_pitch_class + i + 1) mod 12
```

`0x0fff`の外のVSTのビットは拒否する。

`pitches`と`mask`の両方があるとき、導いたピッチクラスの集合は一致しなければならない。不一致は変換のエラーとし、診断と書き戻しのために元のXMLを保つ。

構造を持つ`Chord`の組み立て:

```text
1. derive root, bass and absolute pitch-class set
2. if `name` parses as an absolute §62.18 chord symbol
   AND parsed root/bass/pitch-class mask agree with imported data:
       use the parsed structural Chord.tones
3. otherwise:
       root tone:
           degree=1, alteration=0, semitones=0

       every other imported pitch class pc:
           degree=null
           alteration=null
           semitones=(pc-root) mod 12
4. canonicalize tones by §13
5. set Chord.symbol = name when present
```

ピッチクラスの音程だけから、構造上の度数を推測しない。

`projectTime` -> `ChordEvent.at`。

取り込んだコードの長さ:

```text
until next imported chord onset
```

最後のコード:

```text
duration = 0
```

ただし、先の選択範囲または範囲の終わりが、明示した終わりを与えるときを除く。

元の`id/mask/color/pitches`は、元データの控えに残る。

## 66.13 scale

認識するもの:

```text
id
mask
keyNote

name?
displayName?
projectTime?
color?
```

対応:

```text
ScaleEvent.root =
    keyNote mod 12
```

VSTの音階の`mask`は、`keyNote`からのピッチクラスの差の、12ビットのマスクである。

```text
bit 0  = unison/root
bit 1  = minor 2nd
bit 2  = major 2nd
...
bit 11 = major 7th
```

変換:

```text
for every set bit i in 0..11:
    set soraoto pitch class
        (root_pitch_class + i) mod 12
```

マスクは、次を満たさなければならない。

```text
0 <= mask <= 0x0fff
bit 0 set
```

満たさなければ変換のエラーとする。

人への表示には`displayName`を優先する。元のフィールドは、元データの控えに残る。

## 66.14 signature

```text
numerator
denominator
projectTime?
```

§66.2の`SignatureClipboardItemV1`へ対応させる。

```text
kind  = "signature"

at =
    converted projectTime
    or clipboard selection origin

meter =
    numerator / denominator
```

拍子の検査は§4 / §33に従う。

## 66.15 作り直すVST-XML

意味のデータが変わったとき、書き出し処理は、クリップボードのVST-XMLの版`1.4`を書く。

並び:

```text
sourceApp first

then semantic items by:
    project position
    item-kind priority
    stable item/Event ID
```

種類の優先順位:

```text
signature
scale
chord
audio/clip
```

各要素の中の子の順序は、VST-XML-1.4の構造に従う。

XML 1.0のエスケープを使う。外部やネットワークへの参照は出力しない。

## 66.16 ブリッジの適合の試験データ

必須の試験データ:

```text
plain audio region
two channelID regions
joined segments
normal loop
release loop
four chords
two scales
signature
quarterNotes projectTime
seconds projectTime
RGBA color
unknown extra metadata
malformed XML
entity-expansion attack
```

既知の意味のフィールドは、次を通して残らなければならない。

```text
VST-XML
 -> SoraotoClipboardV1
 -> regenerated VST-XML
 -> semantic comparison
```

変更していない内容の往復は、元データの保存によって、バイト単位で一致する。

---
