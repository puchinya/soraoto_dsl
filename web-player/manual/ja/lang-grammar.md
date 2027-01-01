# 文法の一覧

Soraoto DSLのすべての書き方を、1つの決まった形で示します。普段は、それぞれのページの説明で足ります。正確な形を確かめるときや、Soraoto DSLを扱うツールを作るときに使います。

## 読み方 {#signs}

`名前 = 形 ;`が、1つの規則です。

| 記号 | 意味 |
|---|---|
| `"section"` | そのまま書く文字 |
| 小文字の名前 | ほかの規則 |
| 大文字の名前 | [語の形](lang-grammar.md#tokens) |
| `A | B` | AかBのどちらか |
| `[ A ]` | あっても、なくてもよい |
| `{ A }` | 0回以上のくり返し |
| `( A )` | まとまり |
| `~` | 次の語の前に、空白を入れられない |

文法に合っていても、知らない名前や、範囲の外の値などは、エラーになります。

## 曲 {#file}

::grammar file

## 設定と値 {#settings}

::grammar settings

## ミックス {#mix}

::grammar mix

## letと型 {#reuse}

::grammar reuse

## セクションとアレンジ {#sections}

::grammar sections

## ノートとドラム {#notes}

::grammar notes

## コード、値の動き、歌詞 {#chords}

::grammar chords

## Macroと式 {#expressions}

::grammar expressions

## 語の形 {#tokens}

大文字の名前の形を、正規表現(JavaScriptの`u`の形式)で示します。`{NAME}`は、ほかの行の形をその場所に入れます。`~=`の語は、前の語との間に空白を入れられません。読む場所で、一番長く合うものを1つの語とします。

::grammar tokens

## 関連するページ {#related}

- [リファレンスの読み方](lang-file.md)
- [記号、空白、名前](lang-lexical.md)
