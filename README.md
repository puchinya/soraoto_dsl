# soraotoDSL

曲をテキストで書くための言語soraotoDSLと、それを鳴らす再生エンジン、音源、ブラウザ用プレーヤーのリポジトリ。

- **言語:** 音符、コード進行、曲の構成、ドラム、歌詞、ミックス、オートメーションを1つのソースに書く。
- **再生エンジン:** RustとWebAssemblyで作り、複数のスレッドで処理する。曲に書かれていない加工はしない。
- **音源とエフェクト:** 物理モデルのグランドピアノや弦、管、声などを持つSuperSynth、ドラムマシン、標準エフェクト9個。録音した音は使わず、すべて計算で作る。
- **Web Player:** ブラウザでの編集、再生、書き出し(WAV、Opus、MIDI)。鳴らしたまま編集できる。

```soraoto
title: "Hello"
tempo: 120
key: C.major

track Piano { sound: SuperSynth.concert_grand  gain: -3db }
track Bass { sound: SuperSynth.picked_bass }

section Verse 2 {
  chords { C | G | }
  Piano { @4 c4 e g e | [b3 d4 g]:4 | }
  Bass { loop { @8 root2:2 root fifth:2 root root:2 | } }
}
```

公開しているサンプル曲は[`web-player/public/songs/`](web-player/public/songs/)にある。

上は、仕様が定める新しい構文である。コンパイラとサンプル曲は前の構文のままで、新しい構文はまだ再生できない。

まだリリースしていない。言語、Plugin ABI、エンジンは変わることがある。音声クリップの再生など、対応していないものは[Web Playerの対応範囲](web-player/docs/specs/reference-player-profile.md)と[再生エンジン仕様](docs/specs/engine/playback-engine-spec.md#12-対応しないもの)に書いている。

## 動かす

[rustup](https://rustup.rs/)とNode.jsが必要である。固定した版のRustは、初回のビルドでrustupが導入する。

再生エンジンと音源をビルドする。

```bash
node engine/build.mjs
```

Web Playerを起動し、`http://localhost:5173/`を開く。

```bash
cd web-player && npm run dev
```

ほかのサーバーで配信するときは、[配布先の条件](web-player/README.md#配布先の条件)を満たす必要がある。

## 構成

```text
DSLのソース → コンパイラ → 再生エンジン(音源、エフェクト、ミックス) → 音 / WAV / Opus
                  └→ MIDI
```

| 場所 | 内容 |
|---|---|
| [`docs/`](docs/README.md) | 仕様と設計。入口は[文書の案内](docs/README.md) |
| [`engine/`](engine/README.md) | 再生エンジン、DSLコンパイラ、標準エフェクト、物理モデル |
| [`wasm/plugins/dsp/`](wasm/plugins/dsp/) | 同梱の音源(SuperSynth、ドラムマシン) |
| [`web-player/`](web-player/README.md) | ブラウザ用プレーヤーとサンプル曲 |
| [`tools/soraoto-abi/`](tools/soraoto-abi/README.md) | Plugin ABIの適合検査。ほかのリポジトリのPluginにも使える |
| [`tools/soraoto-grammar/`](tools/soraoto-grammar/README.md) | 言語の文法と例の検査、新しい構文に変換した曲 |
| [`examples/`](examples/) | DSLの例 |

## 文書

仕様には動作(WHAT)、設計には実現の方法(HOW)を書く。

| 知りたいこと | 文書 |
|---|---|
| 言語とPlugin ABI | [soraotoDSL仕様](docs/specs/soraotoDSL/README.md) |
| 再生エンジンの動作 | [再生エンジン仕様](docs/specs/engine/playback-engine-spec.md) |
| 音源とエフェクト | [プラグインの製品仕様](docs/specs/plugins/README.md) |
| 画面、操作、書き出し | [Web Playerの仕様](web-player/docs/specs/README.md) |
| 内部の設計 | [設計文書](docs/design/README.md)、[Web Playerの設計](web-player/docs/design/README.md) |

## 試験

再生エンジンの試験には、`wasmtime`を入れたPythonも必要である。準備は[`engine/README.md`](engine/README.md)に書いている。

```bash
node engine/test.mjs
```

Web Playerの試験は、エンジンをビルドしてから行う。

```bash
cd web-player && npm test
```

## 開発

変更はIssueごとに行い、Pull Requestで取り込む。作業の規則は[`AGENTS.md`](AGENTS.md)と[作業手順](docs/agent-workflow/README.md)にある。

## ライセンス

[MIT License](LICENSE)で公開する。

グランドピアノの調整には、Alexander HolmのSalamander Grand Piano V3([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/))を測った数値を使っている。録音そのものは含まない。詳しくは[SuperSynth製品仕様](docs/specs/plugins/dsp/super-synth/super-synth-spec.md#6-実際のピアノに合わせる要件)を参照。
