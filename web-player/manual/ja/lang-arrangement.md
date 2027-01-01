# アレンジ

`arrangement`は、セクションを演奏する順番を決めます。曲に1つだけ書けます。

```syntax
arrangement { 名前 名前*回数 名前(key: 半音の数, lyrics: 番号) }
```

## 例 {#example}

```soraoto example=lang-arrangement
title: "アレンジ"
tempo: 120
key: C.major

track Lead { sound: SoraotoSynth.pulse_lead  gain: -8db }
track Drums { sound: SoraotoDrums.pop }

section Verse 1 {
  Lead { @4 c4 e g e | }
  Drums { Kick: x.......x....... | }
}
section Chorus 1 {
  Lead { @8 c5 g4 e5 c5 g5 e5 c5 g4 | }
  Drums { Kick: x...x...x...x... |  Snare: ....X.......X... | }
}
arrangement { Verse*2 Chorus Verse Chorus(key: +2)*2 }
```

聞こえ方: 静かなVerseが2回、にぎやかなChorusが1回、Verseが1回続きます。最後のChorusは、全音(半音2つ)高く2回鳴ります。

## 書き方 {#forms}

| 書き方 | 意味 |
|---|---|
| `Verse` | 1回演奏する |
| `Verse*2` | 続けて2回演奏する。1以上の整数 |
| `Chorus(key: +2)` | 半音2つ高くする。−24〜24の整数 |
| `Verse(lyrics: 2)` | [2番の歌詞](lang-lyrics.md#verses)を使う |
| `Chorus(key: +2, lyrics: 2)*2` | 組み合わせる。回数は最後に書く |

回数は、名前か`)`のすぐ後に、空白を入れずに書きます。`( )`に書けるのは、`key`と`lyrics`だけです。

## トランスポーズで変わるもの {#key}

| 変わるもの | 変わらないもの |
|---|---|
| ノートのピッチ、コード進行、キー | ドラム |
| ギターとベースのフレットの番号 | 音源とエフェクトの設定 |

フレットの番号が、楽器で弾ける範囲を越えると、エラーになります。

## 書かないとき {#omitted}

`arrangement`を省くと、セクションを、書いた順に1回ずつ演奏します。`arrangement`を書いたとき、入っていないセクションは鳴らず、警告が出ます。

演奏するセクションは、合わせて10,000個までです。

## 関連するページ {#related}

- [セクション](lang-section.md): 並べるもの
- [曲を並べる](sections.md#order): 画面での並べ方
