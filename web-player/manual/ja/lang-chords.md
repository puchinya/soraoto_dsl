# コード進行

`chords`は、セクションのコード進行です。鳴らずに、`root`や`chord`、Macroが使う和音を決めます。

```syntax
chords { コード コード:拍 | コード | … }
```

## 例 {#example}

```soraoto example=lang-chords
title: "コード進行"
tempo: 90
key: Eb.major

let turn = chords { ii7 V7 | Imaj7 | }

track Bass { sound: SoraotoSynth.upright_bass }
track Keys { sound: SoraotoSynth.ep_keys  gain: -6db }

section A 6 {
  chords { Ebmaj7:3 Ebmaj7/D | Cm9 | $turn | N.C. | Eb6/9 | }
  Bass { @4 root2 _ fifth2 bass2 | root2 _ fifth2 _ | loop { root2:2 fifth2:2 | }  bar 5 { _ | } }
  Keys { voicing: open(g3)  @2 _ chord | % | % | % | _ | chord:2 | }
}
```

聞こえ方: ゆったりしたコードの流れです。5小節目は、コードも音もない休みになり、最後の小節で戻ります。

## 進行 {#progression}

| 書き方 | 意味 |
|---|---|
| `C G |` | 小節を等しく分ける |
| `C:3 G |` | 長さを拍の数で決める。1つでも`:`を付けた小節では、付けないコードは1拍 |
| `~` | 前のコードを延ばす |
| `N.C.` | コードなし |
| `%`、`( … | )*2`、`loop { … }` | ノートと同じ、くり返し |
| `$turn` | コードの断片 |

`:`で決めた拍の合計が、小節より短いと警告、長いとエラーになります。

## コードの記号 {#symbols}

次の順番で、続けて書きます。ルートのほかは省けます。

| 部分 | 書けるもの |
|---|---|
| ルート | `A`〜`G`。`#`か`b`を1つ付けられる |
| 種類 | `m`(`min`)、`maj`、`dim`、`aug` |
| 重ねる音 | `6`、`6/9`、`7`、`9`、`11`、`13`、`maj7`(`M7`)、`maj9`、`maj11`、`maj13` |
| 置き換える音 | `sus2`、`sus4` |
| 足す音、変える音 | `add2`、`add4`、`add6`、`add9`、`add11`、`add13`。`b`か`#`と、`5`、`9`、`11`、`13` |
| 一番低い音 | `/`と音の名前。`C/E` |

例: `Cm7b5`、`C7sus4`、`F#m7`、`C7#9`、`CmM7`、`Bbmaj7/D`

## 度数で書く {#degrees}

曲に`key`があると、キーからの度数でも書けます。後ろに付ける記号は、上の表と同じです。

| 書き方 | 意味 |
|---|---|
| `I` `ii` `V7` | ローマ数字。小文字は短三和音 |
| `bVII` | 半音下げた7度。`#`で半音上げる |
| `V/vi` | 6度のコードから見た5度のコード |
| `1` `6m` `57` | 数字。最初の1文字が度数で、`57`は5度のセブンス |

## コードに合わせる音 {#tones}

ノートのピッチの所に書くと、鳴り始めるときのコードから、ピッチが決まります。

| 言葉 | 音 |
|---|---|
| `root` | ルート |
| `third`、`fifth`、`seventh`、`ninth` | 3度、5度、7度、9度。ルートより上に置く |
| `bass` | `G/B`の`B`のような、一番低い音。ルートか、その下に置く |
| `chord` | コードの全部の音 |

- `root2`の数字は、ルートのオクターブです。`fifth2`も、2のオクターブのルートから数えた5度です。ノートと同じように、2つ目からは省けます。`chord`には付けません。
- コードにその音がないときや、`b9`と`#9`のように2つあるときは、エラーになります。
- コードのない所では使えません。
- 鳴っている途中でコードが変わっても、ピッチは変わりません。

## chordの並べ方 {#voicing}

`voicing`を、パートの中に書きます。

| 書き方 | 並べ方 |
|---|---|
| `voicing: close(c4)` | C4から上の、一番近い所に、全部の音を並べる。書かないとこれ |
| `voicing: open(c4)` | `close`の下から2番目の音を、1オクターブ上げる。3音より少ないと`close`と同じ |

どちらも、`C/E`の`E`のような一番低い音は足しません。前の和音との動きを小さくするには、Macroの[`PianoVoicing`](standard-macros.md#piano-voicing)を使います。

## 関連するページ {#related}

- [コードの書き方](dsl-chords.md): 初めて書くとき
- [コードから作るMacro](standard-macros.md#from-chords): `chords |>`に続けるもの
- [組み込みの関数](lang-functions.md#chords): Macroの中でコードの音を求める
