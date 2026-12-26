# アコースティックギター仕様

- 対象: SuperSynthの音源モデル9`acoustic_guitar`
- 位置づけ: [`super-synth-spec.md`](super-synth-spec.md)に付随する規範
- 設計: [アコースティックギターの設計](../../../../design/plugins/dsp/super-synth/acoustic-guitar-design.md)

## 1. 楽器の形

SuperSynth 1つが、弦6本、胴、マイク2本、小さな部屋を持つ1本のギターになる。弦は駒を通して共鳴し合う。弦は音ではなく楽器に属するので、同時に鳴る音は6つまでとする。

どの弦のどのフレットで鳴らすかは音源が決め、曲の弦とフレットの指定は受け取らない。7つ目の音は、`guitar_string_mode`に従って弦を1本取り替える。最も低い弦より低い音は、その弦の最も低い音で鳴る。

`capo`と`tuning_preset`は、曲の音程を変えない。弦の割り当てと音色が変わる。

## 2. パラメータ

`guitar_`で始まる37個を持つ。範囲、既定値、説明は[`descriptor.json`](../../../../../wasm/plugins/dsp/super-synth/descriptor.json)が定める。

ほかに`chorus_*`、`saturation`、`output_width`、`master_gain`が効く。フィルター、エンベロープ、LFO、変調の経路、`oversample`、発音方式、ペダル、音符ごとのパンは効かない。弦を響かせたままにするには、奏法の`let_ring`を使う。

音符の表情は、音程、音量、圧力、音色(弾く位置)が効く。

## 3. ストローク

- 同じ時刻に始まる3つ以上の音を、1回のストロークとする。1つか2つの音は同時に弾く。
- 最初に書かれた音が最後の音より高ければアップ、それ以外はダウンとする。
- 最初の弦は書かれた時刻に鳴り、後の弦が遅れる。
- アップは、高い側の`guitar_strum_up_strings`本だけを鳴らす。
- 速さは、`guitar_strum_tempo_sync`の割合だけ曲のテンポに合わせる。
- `guitar_chord_change_gap`は、書かれた長さの終わりより前に左手を離す間を決める。長さの分からない音と`let_ring`の音では、早く離さない。
- ばらつき(`guitar_strum_humanize`、`guitar_tuning_drift`)は、同じ曲を繰り返すと同じになる。

## 4. 奏法

descriptorの`articulations`にある名前を受け取る: `normal` `hammer` `pull` `slide` `gliss` `bend` `vibrato` `mute` `palm_mute` `harmonic` `dead_note` `brush` `let_ring` `staccato` `accent`。名前から番号への対応は[Pluginのモデル](../../../soraotoDSL/spec/03-plugin-model.md)が定める。

`hammer`と`pull`は、直前の音の弦でつなげるときに、弾き直さずに音程だけを変える。

## 5. 適合

- 44.1、48、96 kHzで、標準の調弦の音域の音程が合い、出力が有限で、通常の強さで音割れしない。
- 離鍵の後に消えて休止し、残り続ける音がない。
- 37個のパラメータと各奏法が、それぞれ音を変える。
- 48 kHzで6音を鳴らしたときの負荷が、同じ方法で測った`concert_grand`を超えない。
- 実在の楽器の正確な再現は約束しない。
