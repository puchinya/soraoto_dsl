# SoraotoSynthのギターとベースの仲間のパラメータ

弦を1本ずつ計算する8つの楽器のパラメータです。ほかのモデルを選んでいる間は効きません。

- 1つのトラックが1本の楽器になります。使う弦とフレットは、音源が自動で決めます。
- ベース以外は、3つ以上の音が同時に始まるとストロークになります。速さや届く弦の数は、アコースティックギターと同じ[ストロークのパラメータ](soraotosynth-piano-guitar.md#guitar-strum)で決めます。
- ノートごとに奏法を選ぶには、**トラックの設定**の**楽器の種類**を「ギター」に、ベースでは「ベース」にします。ウクレレ、マンドリン、バンジョーでは「ギター」にし、[ソースに調弦を書きます](lang-performance.md#guitar)。

## エレキギター(electric_guitar) {#electric-guitar}

プリセットは`clean_guitar`、`driven_guitar`、`jazz_guitar`です。アンプは含みません。本物のアンプの音にするには、後に[AmpSimulator](amp-simulator.md)をつなぎます。

::parameters SoraotoSynth electric_guitar_*

## エレキベース(electric_bass) {#electric-bass}

プリセットは`finger_bass`、`picked_bass`、`slap_bass`、`fretless_bass`です。スラップは、`electric_bass_slap`でトラック全体に、奏法の`slap`と`pop`で1音ごとに使えます。

::parameters SoraotoSynth electric_bass_*

## アコースティックベース(acoustic_bass) {#acoustic-bass}

プリセットは`acoustic_bass`です。

::parameters SoraotoSynth acoustic_bass_*

## ウッドベース(upright_bass) {#upright-bass}

プリセットは`upright_bass`です。指で弾く音です。弓で弾く音には、プリセットの`contrabass`を使います。

::parameters SoraotoSynth upright_bass_*

## ウクレレ(ukulele) {#ukulele}

プリセットは`ukulele`です。

::parameters SoraotoSynth ukulele_*

## マンドリン(mandolin) {#mandolin}

プリセットは`mandolin`です。音を伸ばしてトレモロにするには、`mandolin_tremolo_rate`を12くらいにします。

::parameters SoraotoSynth mandolin_*

## 12弦ギター(twelve_string) {#twelve-string}

プリセットは`twelve_string_guitar`です。

::parameters SoraotoSynth twelve_string_*

## バンジョー(banjo) {#banjo}

プリセットは`banjo`、`open_back_banjo`、`tenor_banjo`です。

::parameters SoraotoSynth banjo_*
