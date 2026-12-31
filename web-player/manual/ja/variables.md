# 変数でフレーズを使い回す

フレーズや設定に名前を付けておくと、何か所でも使え、1か所直すだけで全部が変わります。

## 小節を変数にする {#make}

1. ピアノロールかドラムの表で、小節の目盛りを左右に運び、小節を選びます。
2. :icon-definitions: **変数**を押し、「小節を変数にする」を選びます。
3. 名前を入れ、**変数にする**を押します。

選んだ小節の下に、変数の名前の帯が出ます。

## 変数を入れる {#put}

1. 入れたいクリップを開き、入れる小節で右クリックします。
2. 「変数を入れる」を選びます。
3. 使う変数と**最初の小節**を選び、**入れる**を押します。

## 中身を直す {#edit}

![変数とMacroの画面。左に名前、右に中身と使っている所](../figures/ja/definitions.webp)

1. 中央の画面で :icon-definitions: **変数とMacro**を開きます。
2. 左から変数を選びます。右に、中身と使っている所が出ます。
3. 中身を書き換え、**反映**を押します。

変数を使っているすべての所に効きます。1か所だけ変えるには、その小節のノートを右クリックして「○小節目だけを直す」を選びます。

## 変数にできるもの {#kinds}

**変数とMacro**の**作る**から選びます。ノート、ドラム、コード、歌詞のほか、音源の設定、エフェクトの並び、`-6db`のような値も変数にできます。

ソースでは、`let`で名前を付け、`$`を付けて使います。

```soraoto example=riff-variable
title: "変数のリフ"
tempo: 116
key: E.minor

let riff = { @8 e2 e2 g2 e2 a2 g2 e2 d2 | }

track Bass { sound: SoraotoSynth.picked_bass  gain: -6db }
track Lead { sound: SoraotoSynth.pulse_lead  gain: -14db }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Bass { $riff*4 | }
  Lead { @2 e4 g4 | a4 b4 | e4 g4 | b4 d5 | }
}
```

`$riff*4`は、「riff」を4回くり返します。`riff`の音を1つ変えると、4小節とも変わります。

いくつもの曲で使うには、[共有モジュール](modules.md)に移します。
