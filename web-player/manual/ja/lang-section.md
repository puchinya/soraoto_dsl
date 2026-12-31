# セクション

`section`は、Aメロやサビのようなまとまりごとに、パート、コード、歌詞、値の動きを書く所です。

```syntax
section 名前 小節数 { … }
section 名前 = 元のセクション { … }
```

## 例 {#example}

```soraoto example=lang-section
title: "セクション"
tempo: 116
key: G.major

track Lead { sound: SoraotoSynth.soft_lead }
track Keys { sound: SoraotoSynth.ep_keys  gain: -6db }

section Verse 2 {
  chords { G | D | }
  Lead { @4 b4 d5 g4 b4 | a4:2 f#4:2 | }
  Keys { @2 loop { chord chord | } }
}
section Chorus = Verse {
  Lead { bar 2 { @4 a4 d5 f#5 a5 | } }
  Keys = Verse.Keys |> Transpose(12st)
}
section Ending 2 {
  tempo { 116 -> 70 | % | }
  chords = Verse.chords
  Keys { @1 loop { chord | } }
}
```

聞こえ方: Chorusでは、2小節目の旋律と、伴奏のピッチが変わります。Endingでは、和音を伸ばしながら遅くなります。

## 中に書けるもの {#items}

| 書き方 | 内容 |
|---|---|
| `Lead { … }` | [パート](lang-parts.md)。トラックの演奏 |
| `Keys = Verse.Keys` | ほかの演奏を[写す](lang-section.md#copy) |
| `chords { … }` | [コード進行](lang-chords.md) |
| `Vocal.lyrics { … }` | [歌詞](lang-lyrics.md) |
| `Lead.gain: -2db`、`Lead.gain { … }` | [オートメーション](lang-automation.md) |
| `tempo: 90`、`tempo { … }`、`meter: 3/4` | [テンポと拍子](lang-section.md#time) |
| `let 名前 = 値` | このセクションだけの[名前](lang-let.md) |

同じトラックのパート、同じ項目の値の動きは、1つずつです。どのトラックも、書かなければ鳴りません。

## 小節数 {#bars}

`section Verse 8 { }`のように書きます。省くと、パート、コード進行、値の動きのうち、一番長いものに合わせます。`loop`は長さが決まらないので、数えません。

- パートが小節数より短いと、残りは鳴らず、警告が出ます。
- 小節数より長いと、エラーになります。

## テンポと拍子 {#time}

```soraoto
tempo { 116 -> 70 | % | }
```

- `tempo: 90`は、セクションの間、そのテンポにします。
- `tempo { 116 -> 70 | … | }`は、だんだん変えます。書き方は[値の動き](lang-automation.md#curves)と同じです。
- `meter: 3/4`は、セクションの拍子を変えます。途中では変えられません。
- セクションが終わると、曲の設定に戻ります。

## 似たセクションを作る {#variant}

`section Chorus = Verse { }`は、Verseの中身を全部写し、書いたものだけを置き換えます。

| 書いたもの | 結果 |
|---|---|
| `Lead { … }` | Leadのパート全体を置き換える |
| `Lead { bar 2 { … } }` | 2小節目だけを置き換える。元のパートに掛けたMacroは、そのまま掛かる |
| `Keys { }` | Keysを鳴らさない |
| `chords { … }` | コード進行を置き換える。`root`や`chord`で書いた演奏は、新しいコードに合わせて変わる |
| `Lead.gain: 0db`、`tempo: 90`、`let x = …` | 同じ項目だけを置き換える |
| 書かない | 元のまま |

小節数は元と同じで、書けません。写したセクションを、さらに元にすることもできます。

## 演奏を写す {#copy}

| 書き方 | 写すもの |
|---|---|
| `Lead = Verse.Lead` | 別のセクションの演奏 |
| `Double = Lead` | 同じセクションの、別のトラックの演奏 |
| `chords = Verse.chords` | 別のセクションのコード進行 |
| `Keys = chords |> PianoVoicing(range: c3..c5)` | コード進行。ノートを作る[Macro](standard-macros.md#from-chords)が要る |

- 元のパートに`|>`で掛けたMacroも、一緒に写します。
- 元のトラックの`apply:`と`humanize`は写しません。写した先のトラックのものが掛かります。
- `root`や`chord`は、写した先のコードでピッチが決まります。
- 後ろに`|>`を続けて、変えることができます。

## 関連するページ {#related}

- [アレンジ](lang-arrangement.md): セクションを並べる
- [パートの構成](lang-parts.md): `{ }`の中の書き方
