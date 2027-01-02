# 語の索引

Soraoto DSLで使う記号と言葉の一覧です。意味と、詳しいページを探せます。

## 記号 {#signs}

| 記号 | 意味 | ページ |
|---|---|---|
| `|` | 小節の終わり | [ノート](lang-notes.md#bars) |
| `|>` | 左の演奏を、右のMacroに渡す | [macroの定義](lang-macro.md#places) |
| `|$n|` | ブロックが受け取る値の名前 | [Streamの演算](lang-streams.md) |
| `||`、`&&`、`!` | または、かつ、ではない | [式と演算子](lang-expressions.md) |
| `!mf`、`!0.8` | ベロシティ | [ノート](lang-notes.md#strength) |
| `@8` | 長さの単位 | [ノート](lang-notes.md#unit) |
| `:2` | 長さ、割合 | [ノート](lang-notes.md#duration) |
| `_` | 休み。歌詞では延ばす。`match`では「その他」 | [ノート](lang-notes.md#rest)、[歌詞](lang-lyrics.md#signs) |
| `~` | 延ばす。値の動きでは、前の値のまま | [ノート](lang-notes.md#rest) |
| `%` | 直前の小節と同じ。式では割り算の余り。数の後では百分率 | [ノート](lang-notes.md#bars) |
| `*4` | 回数。式では掛け算 | [ノート](lang-notes.md#times) |
| `>`、`'` | アクセント、スタッカート | [ノート](lang-notes.md#marks) |
| `#`、`b` | 半音上、半音下 | [ノート](lang-notes.md#pitch) |
| `[ ]` | 和音。値では並び | [ノート](lang-notes.md#stack)、[型と単位](lang-types.md#literals) |
| `( … | )*4` | 小節のくり返し | [ノート](lang-notes.md#bars) |
| `$名前` | `let`、引数 | [名前の範囲](lang-names.md#dollar) |
| `->` | 値の動き。Macroでは結果の型 | [オートメーション](lang-automation.md#curves) |
| `=>` | `match`の分かれ道 | [式と演算子](lang-expressions.md) |
| `..` | 範囲 | [型と単位](lang-types.md#literals) |
| `.` | 項目。ドラムでは休み。歌詞では歌詞なし | [ドラム](lang-drums.md#cells)、[歌詞](lang-lyrics.md#signs) |
| `x`、`X`、`g`、`o`、`c`、`r`、`f` | ドラムのマス | [ドラム](lang-drums.md#cells) |
| `//`、`/* */` | コメント | [記号、空白、名前](lang-lexical.md#comments) |

## 曲の部品と予約語 {#words}

| 言葉 | 意味 | ページ |
|---|---|---|
| `apply` | トラックの全部の演奏に掛けるMacro | [macroの定義](lang-macro.md#places) |
| `arrangement` | 演奏する順番 | [アレンジ](lang-arrangement.md) |
| `artist` | アーティスト | [曲の設定](lang-song.md) |
| `audio` | オーディオファイルを鳴らす | [オーディオクリップ](lang-audio.md) |
| `bar` | 決めた小節を置き換える | [パートの構成](lang-parts.md#bar) |
| `bit_depth` | 値の細かさ | [曲の設定](lang-song.md) |
| `bus` | 送った音を受けるチャンネル | [トラックとチャンネル](lang-channels.md) |
| `chord` | コードの全部の音 | [コード進行](lang-chords.md#tones) |
| `chords` | コード進行 | [コード進行](lang-chords.md) |
| `comment` | コメント | [曲の設定](lang-song.md) |
| `component` | 予約だけ。まだ使えない | |
| `composer` | 作曲者 | [曲の設定](lang-song.md) |
| `copyright` | 著作権の表示 | [曲の設定](lang-song.md) |
| `curve` | 値の動きの断片 | [ノートの項目](lang-attributes.md#curve) |
| `drums` | ドラムの断片 | [letと断片](lang-let.md#kinds) |
| `duck` | ほかの音に合わせて下げる | [センドとダッキング](lang-routing.md#duck) |
| `dynamics` | ノートのベロシティの動き | [オートメーション](lang-automation.md#dynamics) |
| `effects` | エフェクトの並び | [音源とエフェクトの指定](lang-devices.md#effects) |
| `else`、`if` | 条件で分ける | [式と演算子](lang-expressions.md) |
| `export` | MIDIの書き出し。`export midi` | [書き出しの設定](lang-output.md#midi) |
| `free` | 拍に合わない音 | [パートの構成](lang-parts.md#free) |
| `from`、`import`、`plugin` | ほかのファイルの読み込み | [ほかのファイルを読み込む](lang-import.md) |
| `genre` | ジャンル | [曲の設定](lang-song.md) |
| `group` | トラックをまとめる | [トラックとチャンネル](lang-channels.md) |
| `humanize` | トラックの揺らぎ | [トラックとチャンネル](lang-channels.md#humanize) |
| `instrument` | 分け合う音源 | [トラックとチャンネル](lang-channels.md#shared) |
| `key` | キー。アレンジではトランスポーズ | [曲の設定](lang-song.md#keys)、[アレンジ](lang-arrangement.md) |
| `let` | 名前を付ける | [letと断片](lang-let.md) |
| `loop` | 終わりまでくり返す | [パートの構成](lang-parts.md#loop) |
| `lyrics` | 歌詞 | [歌詞](lang-lyrics.md) |
| `macro` | 演奏を変える処理 | [macroの定義](lang-macro.md) |
| `master` | 曲全体のチャンネル | [トラックとチャンネル](lang-channels.md) |
| `match` | 値で分ける | [式と演算子](lang-expressions.md) |
| `meter` | 拍子 | [曲の設定](lang-song.md)、[セクション](lang-section.md#time) |
| `modulate` | LFOやエンベロープで動かす | [モジュレーション](lang-modulation.md) |
| `notes` | ノートの断片 | [letと断片](lang-let.md#kinds) |
| `outputs` | 音源の出力の行き先を分ける | [センドとダッキング](lang-routing.md#outputs) |
| `pickup` | セクションの直前に鳴らす | [パートの構成](lang-parts.md#pickup) |
| `render` | オーディオの書き出し | [書き出しの設定](lang-output.md#render) |
| `return` | Macroの結果 | [macroの定義](lang-macro.md) |
| `sample_rate` | 音声の細かさ | [曲の設定](lang-song.md) |
| `section` | セクション | [セクション](lang-section.md) |
| `send` | バスへ送る | [センドとダッキング](lang-routing.md#send) |
| `strum`、`tab` | 予約だけ。まだ使えない | |
| `takes` | 録ったテイクから選んで鳴らす | [オーディオクリップ](lang-audio.md#takes) |
| `tempo` | テンポ | [曲の設定](lang-song.md)、[セクション](lang-section.md#time) |
| `title` | 曲名 | [曲の設定](lang-song.md) |
| `track` | トラック | [トラックとチャンネル](lang-channels.md) |
| `tuning` | A4のピッチ。ギターなどでは弦のピッチ | [曲の設定](lang-song.md)、[楽器ごとの奏法](lang-performance.md#guitar) |
| `voice` | 声部 | [パートの構成](lang-parts.md#voice) |
| `voicing` | `chord`の並べ方。`close`、`open` | [コード進行](lang-chords.md#voicing) |
| `with` | ノートの項目を変える | [式と演算子](lang-expressions.md#with) |

## 設定と項目 {#settings}

| 言葉 | 意味 | ページ |
|---|---|---|
| `sound`、`performance`、`same_key` | 音源、楽器の種類、同じ鍵の扱い | [トラックとチャンネル](lang-channels.md#items) |
| `gain`、`mute`、`pan`、`balance`、`width` | ボリューム、ミュート、パンとステレオ幅 | [トラックとチャンネル](lang-channels.md#items) |
| `pre` | 音量を変える前の音を送る | [センドとダッキング](lang-routing.md#send) |
| `attack`、`release` | ダッキングの速さ | [センドとダッキング](lang-routing.md#duck) |
| `lfo`、`rate`、`phase`、`seed` | 揺らし方 | [モジュレーション](lang-modulation.md#lfo) |
| `envelope`、`attack`、`decay`、`sustain`、`release`、`trigger` | ノートに合わせた動き方 | [モジュレーション](lang-modulation.md#envelope) |
| `multi`、`single` | エンベロープを始めるノート | [モジュレーション](lang-modulation.md#envelope) |
| `sine`、`triangle`、`saw`、`square`、`sample_hold` | 波の形 | [モジュレーション](lang-modulation.md#shapes) |
| `linear`、`ease_in`、`ease_out`、`ease_in_out`、`step` | カーブ | [オートメーション](lang-automation.md#easing) |
| `timing`、`velocity` | 揺らぎの幅 | [トラックとチャンネル](lang-channels.md#humanize) |
| `gate`、`articulation`、`grace`、`pitch_curve`、`expression`、`pressure`、`timbre` | ノートの項目 | [ノートの項目](lang-attributes.md#common) |
| `staccato`、`legato`、`tenuto`、`accent` | 奏法の名前 | [ノートの項目](lang-attributes.md#common) |
| `root`、`third`、`fifth`、`seventh`、`ninth`、`bass` | コードに合わせる音 | [コード進行](lang-chords.md#tones) |
| `language`、`alignment`、`phoneme_alphabet` | 歌詞の項目 | [歌詞](lang-lyrics.md#settings) |
| `source_start`、`source_end`、`length`、`reverse`、`mute`、`fade_in`、`fade_out`、`repeat`、`crossfade`、`duration`、`curve`、`source_tempo`、`stretch`、`transpose`、`formant` | オーディオクリップの項目 | [オーディオクリップ](lang-audio.md#settings) |
| `take`、`comp` | テイクと、鳴らすテイクの並び | [オーディオクリップ](lang-audio.md#takes) |
| `format`、`normalize`、`dither`、`tail_limit`、`tracks`、`tap`、`dither_seed`、`deterministic_dsp` | オーディオの書き出しの項目 | [書き出しの設定](lang-output.md#render) |
| `ppq`、`mpe` | MIDIの書き出しの項目 | [書き出しの設定](lang-output.md#midi) |
| `state`、`files`、`slots` | プラグインの状態 | [ほかのファイルを読み込む](lang-import.md#state) |

## 楽器の種類と項目 {#families}

| 種類 | 項目 |
|---|---|
| [ペダル](lang-performance.md#pedals) | `sustain`、`sostenuto`、`una_corda`、`half_pedal` |
| [`guitar`](lang-performance.md#guitar) | `tuning`、`frets`、`string`、`fret`、`technique`、`bend_curve` |
| [`bass`](lang-performance.md#bass) | `tuning`、`frets`、`default_technique`、`string`、`fret`、`technique` |
| [`bowed_string`](lang-performance.md#bowed) | `tuning`、`max_position`、`string`、`position`、`finger`、`bow_direction`、`bow_pressure`、`bow_speed`、`vibrato` |
| [`wind`](lang-performance.md#wind) | `breath`、`growl`、`flutter`、`tonguing` |
| [`piano`](lang-performance.md#piano) | `finger`とペダル |
| [`vocal`](lang-performance.md#vocal) | `language`、`phoneme_alphabet`、`phoneme_generation`、`lyric`、`reading`、`phoneme_offsets`、`breath`、`vibrato` |
| [`organ`](lang-performance.md#organ) | `manual`、`stops`、`expression`、`stop` |
| [`accordion`](lang-performance.md#accordion) | `manual`、`bellows_direction`、`bellows_pressure` |
| [`harp`](lang-performance.md#harp) | `range`、`string_index`、`technique`、`pedal.C`、`pedal.D`、`pedal.E`、`pedal.F`、`pedal.G`、`pedal.A`、`pedal.B` |
| [`pedal_steel`](lang-performance.md#pedal-steel) | `tuning`、`pedals`、`knee_levers`、`string`、`fret`、`active_pedals`、`active_knee_levers`、`pedal`、`knee` |
| [`note`](lang-performance.md#rules) | なし |

## 関数、演算、Macro、型 {#callable}

| 種類 | 名前 |
|---|---|
| [組み込みの関数](lang-functions.md) | `step`、`linear`、`ease_in`、`ease_out`、`ease_in_out`、`root`、`bass`、`third`、`fifth`、`seventh`、`ninth`、`abs`、`min`、`max`、`clamp`、`lerp`、`float`、`int`、`rand`、`rand_range`、`rand_bool`、`tone`、`degree`、`close`、`open`、`tones`、`pitch_class`、`near`、`above`、`below`、`stack`、`steps`、`fingerings`、`fingering`、`note` |
| [Streamの演算](lang-streams.md) | `map`、`filter`、`flat_map`、`enumerate`、`take`、`drop`、`merge`、`shift`、`window`、`group_by_time`、`fold`、`scan`、`sort_within_time`、`count`、`sum`、`rotate`、`sort`、`unique`、`min_by`、`ahead`、`hits` |
| [標準のMacro](standard-macros.md) | `Humanize`、`Quantize`、`Swing`、`Transpose`、`Accent`、`Arpeggio`、`BassLine`、`WalkingBass`、`ChordVoicing`、`Rhythm`、`GuitarVoicing`、`GuitarStrum` |
| [型](lang-types.md) | `UInt8`、`UInt16`、`UInt32`、`UInt64`、`Int8`、`Int16`、`Int32`、`Int`、`Int64`、`Norm`、`Velocity`、`Expression`、`Pan`、`Balance`、`Width`、`Float`、`Db`、`Hz`、`Time`、`Bpm`、`Semitone`、`Interval`、`Cent`、`BitDepth`、`BeatDuration`、`MusicalTime`、`MusicalDuration`、`Duration`、`Beat`、`Bool`、`String`、`Pitch`、`PitchClass`、`Chord`、`Notes`、`Performance`、`Chords`、`Stream`、`Range`、`List` |
| [スケール](lang-song.md#keys) | `major`、`minor`、`natural_minor`、`harmonic_minor`、`melodic_minor`、`dorian`、`phrygian`、`lydian`、`mixolydian`、`locrian`、`major_pentatonic`、`minor_pentatonic`、`chromatic` |
| [単位](lang-types.md#units) | `db`、`hz`、`khz`、`s`、`ms`、`st`、`cent`、`bpm`、`bit`、`beat`、`bar` |

パラメータの名前は、[音源](soraotosynth-controls.md)と[エフェクト](eq.md)のそれぞれのページにあります。打楽器の名前は、[ドラムの書き方](dsl-drums.md#lanes)にあります。
