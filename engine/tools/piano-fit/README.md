# piano-fit

コンサートグランドの物理データ`grand-piano.json`を、Salamander Grand Piano V3の録音(Alexander Holm、CC BY 3.0)に合わせる道具。
製品には含めない。

近似したモデルは使わない。製品のピアノ(`soraoto-grand-piano`)に試す値を渡して1音ずつ鳴らし、録音と同じ方法で測って比べる。

## 準備

- `flac`コマンド
- 録音を展開したフォルダ。入手元と確認方法は[`salamander/provenance`](../../crates/soraoto-grand-piano/salamander/provenance)にある。録音はリポジトリに入れない

以下は`engine/`で実行する。

```bash
export SALAMANDER_SAMPLES=<展開先>/samples
```

## 使い方

今の差を調べる(約20秒)。

```bash
cargo run --release -p piano-fit -- compare --release
```

ハンマーを合わせる。結果は`build/piano-fit/grand-piano.json`に書き、改善するたびに更新する。

```bash
cargo run --release -p piano-fit -- fit --fields hammer --windows 1
```

録音とピアノを交互に並べたWAVを作る。

```bash
cargo run --release -p piano-fit -- listen --data ../build/piano-fit/grand-piano.json --keys 36,60,84 --velocities 77
```

オプションと合わせられる項目の一覧は、引数なしで実行すると表示する。

結果を採用するには、`build/piano-fit/grand-piano.json`を`crates/soraoto-grand-piano/grand-piano.json`へ写し、`node build.mjs`、
`node crates/soraoto-grand-piano/recordings/recordings.test.mjs`の順に実行する。聴いて確かめてから、`node host/sounds.test.mjs --update`で音の記録を更新する。

## 項目の選び方

- 一度に合わせる項目は少なくする。`string.damper…`には`--release`が必要。
- 録音が直接示すのは3半音ごとの30鍵だけである。`partial`と`side`は鍵ごとの値なので、録音に最も近づくが、録音の雑音にも合いやすい。
- `--hold-out`を付けると、3鍵に1つを合わせる対象から外し、その鍵の誤差を別に示す。鍵の間を補間する項目(`hammer`、`board`など)で、合わせすぎを見つけられる。
- `--hold`を大きくすると、今の値から離れにくくなる。
- 時間は、最初に表示する「ピアノの版の数」と「1版にかかる秒数」の積で見積もる。`board`は168版、`partial.port_db`は42版。`--windows 1`、`--velocities 77`、`--keys`で短くなる。

合わせられないのは、弦の寸法と張力、打音の周波数と減衰(`case`の`output`以外)、鍵の底当たり(`bed`)、縦振動の周波数である。

## 測るもの

| 量 | 内容 |
|---|---|
| level、bands | 0〜0.5、0.5〜1.5、2〜3.5秒の全体の音量と、部分音の番号で分けた6帯域 |
| partials | 部分音48までの、左右の強さと後半の強さ |
| pitch | 部分音16までの高さ |
| knock | 基音より下の音。打音を表す |
| balance | 左右の音量差 |
| release | 離鍵後1.6秒までの音量。`recordings/release.json`と比べる |

録音の雑音に埋もれる値は使わない。録音は全体に大きいので、その差の平均を除いて比べる。MIDI 30と48の録音は異常なので、隣の録音の高さを変えて使う
([グランドピアノ設計](../../../docs/design/plugins/dsp/super-synth/grand-piano-design.md)の§6)。

計算は、減衰付きの最小二乗法による。値を1つずつ動かした音から傾きを求め、影響する鍵が重ならない値は同時に動かす。
