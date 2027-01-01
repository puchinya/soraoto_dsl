<div align="center">

<img src="site/public/icon.svg" alt="" width="96" height="96">

# Soraoto

**画面でも文字でも作れる、ブラウザで動く音楽制作アプリ**

[![check](https://github.com/puchinya/soraoto_dsl/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/puchinya/soraoto_dsl/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[開発版を試す](https://dev.soraoto.app) · [マニュアル](web-player/manual/ja/can-do.md) · [言語仕様](docs/specs/soraotoDSL/README.md) · [Issue](https://github.com/puchinya/soraoto_dsl/issues)

<img src="site/public/images/app.webp" alt="Web Playerの画面。左にソース、右にセクションとピアノロールが並ぶ" width="800">

</div>

Soraotoは、曲をテキストで書くための言語**Soraoto DSL**と、それを編集、再生するブラウザ用のDAW**Web Player**です。再生エンジンと音源も、このリポジトリで開発しています。

> [!NOTE]
> 開発中で、まだリリースしていません。言語、Plugin ABI、エンジンは変わることがあります。

## 特徴

- **画面とソースの両方で編集:** ピアノロールやミキサーでの変更も、ソースでの変更も、もう一方にすぐ反映されます。再生したまま編集できます。
- **1つのソースに曲のすべて:** ノート、コード進行、曲の構成、ドラム、歌詞、ミックス、オートメーションをテキストで書けます。
- **計算で作る音源:** グランドピアノ、ギター、ベース、弦、管、声などの物理モデルを持つSoraotoSynthと、ドラム音源SoraotoDrumsを同梱しています。録音した音は使いません。
- **標準エフェクト:** EQ、コンプレッサー、リバーブ、ディレイなど、20種類以上を内蔵しています。
- **書き出し:** WAV、FLAC、WavPack、Opus、MIDIに対応しています。
- **高速な再生エンジン:** RustとWebAssemblyで作り、複数のスレッドで処理します。

## 曲の例

```soraoto
title: "Hello"
tempo: 120
key: C.major

track Piano { sound: SoraotoSynth.concert_grand  gain: -3db }
track Bass { sound: SoraotoSynth.picked_bass }

section Verse 2 {
  chords { C | G | }
  Piano { @4 c4 e g e | [b3 d4 g]:4 | }
  Bass { loop { @8 root2:2 root fifth:2 root root:2 | } }
}
```

ほかの例は、[サンプル曲](web-player/public/songs/)と[`examples/`](examples/)にあります。

## はじめかた

### 必要なもの

- [Node.js](https://nodejs.org/) 24
- [rustup](https://rustup.rs/)(固定した版のRustは、初回のビルドで自動的に導入されます)

### インストールと起動

```bash
git clone https://github.com/puchinya/soraoto_dsl.git
cd soraoto_dsl

# 再生エンジンと音源をビルドする
node engine/build.ts

# Web Playerを起動する
cd web-player
npm ci
npm run dev
```

ブラウザで`http://localhost:5173/`を開きます。

自分のサーバーで配信するときは、[配布先の条件](web-player/README.md#配布先の条件)を確認してください。

## ドキュメント

| 知りたいこと | 文書 |
|---|---|
| アプリの使い方 | [マニュアル](web-player/manual/ja/can-do.md) |
| 言語とPlugin ABI | [Soraoto DSL仕様](docs/specs/soraotoDSL/README.md) |
| 再生エンジンの動作 | [再生エンジン仕様](docs/specs/engine/playback-engine-spec.md) |
| 音源とエフェクト | [プラグインの製品仕様](docs/specs/plugins/README.md) |
| 画面、操作、書き出し | [Web Playerの仕様](web-player/docs/specs/README.md) |
| 内部の設計 | [設計文書](docs/design/README.md)、[Web Playerの設計](web-player/docs/design/README.md) |
| 対応していないもの | [Web Playerの対応範囲](web-player/docs/specs/reference-player-profile.md)、[再生エンジン仕様](docs/specs/engine/playback-engine-spec.md#12-対応しないもの) |

すべての文書の入口は[`docs/README.md`](docs/README.md)です。

## リポジトリの構成

| 場所 | 内容 |
|---|---|
| [`engine/`](engine/README.md) | 再生エンジン、DSLコンパイラ、標準エフェクト |
| [`web-player/`](web-player/README.md) | Web Player、サンプル曲、マニュアル |
| [`docs/`](docs/README.md) | 仕様と設計 |
| [`tools/soraoto-abi/`](tools/soraoto-abi/README.md) | Plugin ABIの適合検査。ほかのリポジトリのPluginにも使えます |
| [`tools/soraoto-grammar/`](tools/soraoto-grammar/README.md) | 言語の文法と例の検査 |
| [`site/`](site/README.md) | 紹介ページと公開の設定 |
| [`link/`](link/README.md) | 他のデバイスと音源サーバーの接続を仲介するサーバー |
| [`examples/`](examples/) | DSLの例 |

## 関連リポジトリ

| リポジトリ | 内容 |
|---|---|
| [soraoto_sound_server](https://github.com/puchinya/soraoto_sound_server) | コンピューターの音源(VOICEVOX、VST3、Audio Unit)をWeb Playerから使うための音源サーバー |
| [soraoto_dsp_diff_singer](https://github.com/puchinya/soraoto_dsp_diff_singer) | DiffSingerの音源で歌うプラグイン。ブラウザのWebGPUで動きます(非公式) |
| [soraoto_dsp_voicevox](https://github.com/puchinya/soraoto_dsp_voicevox) | VOICEVOX COREで歌うプラグイン(非公式、開発中でまだ使えません) |
| [soraoto_dsp_soraoto_synth](https://github.com/puchinya/soraoto_dsp_soraoto_synth) | 同梱の音源SoraotoSynth。ビルドのときに、リリース物をダウンロードします |
| [soraoto_dsp_soraoto_drums](https://github.com/puchinya/soraoto_dsp_soraoto_drums) | 同梱のドラム音源SoraotoDrums。ビルドのときに、リリース物をダウンロードします |
| [soraoto_wasm_codecs](https://github.com/puchinya/soraoto_wasm_codecs) | FLAC、WavPack、Opusのエンコーダーとデコーダー(WebAssembly) |
| [soraoto_wasm_external_libs](https://github.com/puchinya/soraoto_wasm_external_libs) | 音声の伸縮と移調に使う、ほかの作者のライブラリ(WebAssembly) |

## テスト

エンジンをビルドしてから、リポジトリの最上位で実行します。

```bash
# 再生エンジン
node engine/test.ts

# Web Player
npm --prefix web-player test
```

1つずつ実行する方法は[`engine/README.md`](engine/README.md)にあります。

## コントリビュート

不具合の報告や提案は、[Issue](https://github.com/puchinya/soraoto_dsl/issues)へお寄せください。

変更はIssueごとに行い、Pull Requestで取り込みます。始める前に、対応するIssueを確認するか、新しく作成してください。作業の規則は[`AGENTS.md`](AGENTS.md)と[作業手順](docs/agent-workflow/README.md)にあります。

## ライセンス

[MIT License](LICENSE)で公開しています。

### 謝辞

グランドピアノの調整には、Alexander HolmのSalamander Grand Piano V3([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/))を測った数値を使っています。録音そのものは含みません。詳しくは[Soraoto Synthの製品仕様](https://github.com/puchinya/soraoto_dsp_soraoto_synth/blob/main/docs/specs/soraoto-synth-spec.md#6-実際のピアノに合わせる要件)を参照してください。
