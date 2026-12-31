# ノートの項目

ノート、和音、`chord`の後ろに`{ }`を付けて、1つの音の鳴り方を変えます。

```syntax
c4:2{ 項目: 値  項目: 値 }
```

## 例 {#example}

```soraoto example=lang-attributes
title: "ノートの項目"
tempo: 84
key: E.minor

let sway = curve { 0st -> 0.4st:2 0.4st -> -0.4st:2 -0.4st -> 0st }

track Lead { sound: SoraotoSynth.violin }

section A 3 {
  Lead {
    @4 e4{ gate: 0.4 } g4{ gate: 0.4 } b4:2{ pitch_curve: $sway } |
    a4{ grace: [f#4, g4] } g4{ articulation: legato } f#4:2{ pitch_curve: curve { -2st -> 0st 0st:3 } } |
    e4:4{ expression: 0.5 } |
  }
}
```

聞こえ方: 短く切った2つの音の後に、揺れる長い音が続きます。2小節目は、短い飾りの音で始まり、最後の音は下からすくい上げます。

## どの楽器でも使える項目 {#common}

| 項目 | 値 | 意味 |
|---|---|---|
| `gate` | 0より大きく2まで | ゲート。書いた長さのうち、鳴らす割合。書かないと1 |
| `articulation` | `staccato`、`legato`、`tenuto`、`accent`、または文字列 | 奏法の名前。音源が対応していれば、音色が変わる |
| `grace` | `d4`か`[c4, d4]` | 直前に入れる短い音 |
| `pitch_curve` | `curve { … }`か、その断片 | 鳴っている間のピッチの動き。ギターの系統では`bend_curve`を使う |
| `pan` | −1〜1 | パン |
| `expression` | 0〜1 | エクスプレッション。大きさを変える |
| `pressure` | 0〜1 | プレッシャー |
| `timbre` | 0〜1 | ティンバー。音色 |

- `gate`を変えても、次の音の場所は変わりません。1より大きくすると、次の音に重なります。
- `articulation: staccato`は、名前を付けるだけです。長さも半分にするには、記号の`'`を使います。
- `expression`、`pressure`、`timbre`は、音源が対応しているときだけ、音が変わります。

## 短い飾りの音 {#grace}

`grace`の音は、本体の直前に鳴ります。本体の場所と長さは変わりません。1つの長さは、32分音符か、本体の長さの4分の1の、短い方です。ベロシティは、本体の0.8倍です。

## ピッチの動き {#curve}

```soraoto
let sway = curve { 0st -> 0.4st:2 0.4st -> -0.4st:2 -0.4st -> 0st }
```

- 値は、書いたピッチからの差で、`2st`のように半音の数で書きます。
- 音の長さ全体を使います。`:2`のような数で、部分ごとの長さの割合を決めます。
- `|`と`@`は使えません。
- カーブの`ease_in`なども付けられます。書き方は[値の動き](lang-automation.md#curves)と同じです。

## 楽器ごとの項目 {#families}

`string`、`technique`、`breath`のような項目は、トラックに[`performance`](lang-performance.md)を書くと使えます。

## 関連するページ {#related}

- [ノート](lang-notes.md): `{ }`の前までの書き方
- [ノートとコードの項目](lang-events.md): Macroの中で値を読み、変える
