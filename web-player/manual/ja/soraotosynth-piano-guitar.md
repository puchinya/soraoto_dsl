# SoraotoSynthのピアノとギターのパラメータ

グランドピアノとアコースティックギターだけで使うパラメータです。どちらも、専用の仕組みで弦と胴の響きを計算します。

## グランドピアノ(concert_grand) {#piano}

プリセットは`concert_grand`です。1台のピアノを右手と左手の2つのトラックで弾くときは、[音源を共有](tracks.md#share)します。

::parameters SoraotoSynth piano_*

## アコースティックギター(acoustic_guitar) {#guitar}

プリセットは`acoustic_guitar`、`acoustic_guitar_fingerstyle`、`acoustic_guitar_bright`、`nylon_guitar`です。1つのトラックが、6本の弦を持つ1本のギターになります。

- 使う弦とフレットは、音源が自動で決めます。
- 3つ以上の音が同時に始まると、ストロークになります。低い音から書くとダウン、高い音から書くとアップです。
- **トラックの設定**の**楽器の種類**を「ギター」にすると、ノートごとに奏法を選べます。

### 楽器と弦 {#guitar-body}

::parameters SoraotoSynth guitar_model guitar_body_* guitar_string_* guitar_inharmonicity guitar_sympathetic_level guitar_polarization_coupling

### 弾き方 {#guitar-playing}

::parameters SoraotoSynth guitar_pick_* guitar_finger_mix guitar_palm_mute_depth guitar_fret_buzz guitar_squeak_level guitar_pitch_glide guitar_vibrato_*

### 調弦 {#guitar-tuning}

::parameters SoraotoSynth guitar_tuning_* guitar_capo

### ストローク {#guitar-strum}

::parameters SoraotoSynth guitar_strum_* guitar_chord_change_gap

### マイクと部屋 {#guitar-room}

::parameters SoraotoSynth guitar_mic_blend guitar_stereo_width guitar_room_* guitar_gain
