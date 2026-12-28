# SuperSynthのモデルごとのパラメータ

ウェーブテーブルと、弦、管、声の7つのモデルのパラメータです。ほかのモデルを選んでいる間は効きません。

## ウェーブテーブル(wavetable) {#wavetable}

2つのオシレータ、サブ、ノイズを混ぜて作ります。波形は、値を動かすと次の形へなめらかに変わります。

::parameters SuperSynth osc_* sub_* noise_* pulse_width phase_random timbre_to_position

### 金属的な音、鋭い音 {#fm}

::parameters SuperSynth fm_* ring_mix hard_sync sync_ratio phase_distortion

## 弦をはじく(pluck) {#pluck}

::parameters SuperSynth pluck_*

## 金属をたたく(tine) {#tine}

::parameters SuperSynth tine_*

## 弓で弾く(bowed) {#bowed}

`unison_voices`が奏者の数になります。1で独奏、5〜8で合奏です。

::parameters SuperSynth bow_*

## 笛(flute) {#flute}

::parameters SuperSynth flute_*

## リード(reed) {#reed}

::parameters SuperSynth reed_*

## 金管(brass) {#brass}

::parameters SuperSynth brass_*

## 声(vocal) {#vocal}

母音だけを歌います。歌詞を発音させるには、[音源サーバー](sound-server.md)の歌声を使います。

::parameters SuperSynth vocal_*
