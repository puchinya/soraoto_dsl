# Web Playerの対応範囲

## 版の軸

対象は次のとおり。

- 言語: Soraoto DSL Draft v0.5
- Plugin ABI: `1.0`

2つは独立しており、1つを変えても、ほかが自動的に変わることはない。

## 対応範囲

| 対象 | Web Playerの約束 |
|---|---|
| 音符、ドラム、断片、`let`、区間と演奏順 | 対応 |
| コード、コードへの追従、標準Macro、曲に書いたMacro | 対応 |
| 奏法の系統と属性 | 仕様の検査をすべて行う。音に効くのは、長さ、強さ、音高の曲線、`pressure`、`timbre`、`expression`、`pan`、ペダルである。奏法の名前(`technique`など)で音色を変える同梱の音源はない |
| 歌詞の割り当て | 対応。音素への変換はしない。`phoneme_offsets`は、`renderer.phonemes`が`true`の音源で使う |
| 共有音源、`group`、`bus`、センド、`outputs`、`duck` | 対応 |
| 区間の曲線と、LFOとエンベロープによる`modulate`(音源とエフェクトのパラメータ) | 対応 |
| `import`(ほかのファイル) | [共有モジュール](player-behavior.md#共有モジュール)を、名前で読み込める。URLやフォルダーのファイルは読み込まない |
| `import plugin` | [`plugin-host-profile.md`](plugin-host-profile.md)の範囲で対応 |
| Component、ほかの元のモジュレーション(§48.4)、ボリュームやパンのモジュレーション、独自の奏法の系統 | 非対応。エラーにする |
| 音声クリップ | WAV、FLAC、WavPackを[素材](storage-sync-behavior.md#曲の素材)から読む。チャンネルは1か2、サンプルレートは8〜192 kHzとする。MP3、AAC、Opusなどは、読める形式を示してエラーにする。`stretch`、`source_tempo`、`transpose`、`formant`(仕様§64)で変えた音は、再生と書き出しの前に、ファイルとは別の音として作る。変えた音も合計に数え、同じファイルで設定も同じなら1回だけ数える。曲やGoogle Driveには保存しない。再生中に設定を変えたときは、新しい音ができるまで前の音を鳴らす。長さが0.75〜1.5倍の外になるときは、画面で音が荒れやすいことを知らせる。音は、描画のサンプルレートの32-bit floatにして、再生の前にすべてメモリーに置く。1曲で使える合計は384 MiB(48 kHzのステレオで約17分)で、超えたら合計と上限を示してエラーにする。同じ内容は1回だけ数え、クリップで使っていない素材は数えない。1ファイルの上限は[素材](storage-sync-behavior.md#曲の素材)のとおりとする |
| 一般のWASM Component Model、ネイティブ/VSTプラグイン | 非対応 |
| MIDI、GarageBand、WAV、Opusの書き出し | [`export-behavior.md`](export-behavior.md)と、下のずれの範囲で対応 |

非対応のものは、曲の中の位置と一緒にエラーとして示す。ほかの部分のコンパイルは続ける。

## 既知の適合の不足

実装のずれを記録する。移植可能な仕様を再定義するものではない。

### ドラムの音

同梱の音源`SoraotoDrums`の鍵がある名前だけを鳴らせる。仕様の§40.7の表と、`OpenHat`(46)、`PedalHat`(44)、`FloorTom`(43)、`Splash`(55)、`China`(52)、`RideBell`(53)、`HighBongo`(60)、`LowBongo`(61)、`MuteConga`(62)、`HighConga`(63)、`LowConga`(64)、`HighTimbale`(65)、`LowTimbale`(66)、`HighAgogo`(67)、`LowAgogo`(68)、`Cabasa`(69)、`Maracas`(70)、`Guiro`(74)、`Claves`(75)、`HighBlock`(76)、`LowBlock`(77)、`MuteTriangle`(80)、`Triangle`(81)である。ほかの名前はエラーにする。

### ペダル

`sustain`などは、オンとオフの切り替えとして扱い、0.5以上を踏んだ状態とする。踏んだまま残ったペダルは、曲の終わりで離す。その拍で終わる音が先に止まるよう、ペダルは、書かれた時刻より最大50 ms遅れて楽器に届く。ペダルを持たない音源では、`sustain`は音符を延ばし、ほかのペダルは警告して無視する。

### WAV

ステレオのWAV(RIFF)、FLAC、WavPackを、曲全体かトラックごとに書き出す。RF64/WAVE_FORMAT_EXTENSIBLE、任意のチャンネル配置など、§52のWAVの約束のすべては実装していない。

これらの不足には実装の作業が必要である。文書の変更によって、今のブラウザの動作を移植可能な規範へ変えてはならない。
