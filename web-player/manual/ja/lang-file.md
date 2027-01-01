# リファレンスの読み方

Soraoto DSLの曲に書けるものの全体と、このリファレンスでの書き方の示し方です。初めて書くときは、[入門](dsl-song.md)から読んでください。

## 曲に書けるもの {#top}

曲は、次のものを並べた1つの文書です。`section`が1つ以上要ります。ほかは省けます。

| 書くもの | 内容 | 数 |
|---|---|---|
| `title`、`artist`、`composer`、`genre`、`copyright`、`comment`、`tempo`、`meter`、`key`、`tuning`、`sample_rate`、`bit_depth` | [曲の設定](lang-song.md) | それぞれ1つ |
| `track`、`group`、`bus`、`instrument` | [チャンネル](lang-channels.md) | いくつでも |
| `master` | [曲全体のチャンネル](lang-channels.md) | 1つ |
| `section` | [セクション](lang-section.md) | 1つ以上 |
| `arrangement` | [演奏する順番](lang-arrangement.md) | 1つ |
| `let` | [値や断片の名前](lang-let.md) | いくつでも |
| `macro` | [演奏を変える処理](lang-macro.md) | いくつでも |
| `import` | [ほかのファイルの読み込み](lang-import.md) | いくつでも |
| `render`、`export midi` | [書き出しの設定](lang-output.md) | `render`はいくつでも、`export midi`は1つ |

書く順番は自由です。使う所より後ろで決めても構いません。

## 書き方の示し方 {#forms}

左に線のある枠は、書き方の形です。そのままでは曲になりません。

```syntax
section 名前 小節数 { … }
```

- `section`や`{ }`は、そのまま書きます。
- `名前`や`小節数`は、自分の名前や値に置き換えます。
- `…`は、中身を略しています。

線のない枠は、そのまま動く曲か、その一部です。例の近くのボタンで曲として開き、鳴らして試せます。

## 値と型 {#values}

どの項目にも、入れられる値の種類が決まっています。種類の名前と範囲は、[型と単位](lang-types.md)にあります。

## エラーと警告 {#problems}

書き方の間違いは「エラー」か「警告」として、場所と一緒に出ます。エラーがある間は、書き出せません。警告だけなら、鳴らすことも書き出すこともできます。種類の一覧は、[エラーの一覧](lang-errors.md)にあります。

## 言葉から探す {#find}

知りたい言葉や記号が決まっているときは、[語の索引](lang-index.md)から探せます。
