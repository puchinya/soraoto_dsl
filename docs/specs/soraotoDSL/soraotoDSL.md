# soraotoDSL 仕様

**版:** Draft v0.5  
**状態:** 相互運用に必要な定義を備えた規範の設計草案  
**意味のずれの防止:** 意味ごとに担当を1つにする(§60.0)  
**Component ABI:** `soraoto:component@1.0.0`  
**WASM Plugin ABI:** `1.0`  
**VSTの機能の目標:** `VST 3.8.1 non-GUI`

soraotoDSL は作曲・アレンジ・演奏表現・歌詞・DAW構造・オートメーション・
compile-time Component・realtime/offline WASM Plugin を同一Project IRへ統合するDSL。

## 正となるソース

通常の編集・参照ではこのrootと `spec/*.md` を使用する。
このrootと `spec/*.md` が完全なauthoritative normative sourceであり、意味論の編集は
担当するsplit moduleへ行う。統合snapshotは管理しない。

Semantic ownershipは§60.0に従う。
同じ型signature/schema/意味論を複数のnormative章で再定義しない。

## 構成

| ファイル | 範囲 | 節 |
|---|---|---|
| `spec/01-language.md` | Core DSL / Harmony / Fragment / Pattern / Macro / 文法 | §4–19, §55, §62 |
| `spec/02-component.md` | コンパイル時のJS/WASM Component | §20–21 |
| `spec/03-plugin-model.md` | Pluginのパッケージ / descriptor / 制御 / パラメータ / ライフサイクル / Plugin Interface Source (`soraoto.interface`) | §22–28 |
| `spec/04-realtime-abi.md` | リアルタイムABI / 歌のイベント / Deterministic CBOR | §29, §61 |
| `spec/05-plugin-services.md` | 設定 / サービス / Adapter / 適合 / 整合の登録簿 | §30–31, §49–50, §59–60 |
| `spec/06-project-audio.md` | Project / 経路 / オートメーション / 描画 / DSP | §32–34, §41–48, §51–54, §64–65 |
| `spec/07-performance.md` | 楽器の演奏 / 歌詞 / ドラム / Performance IR | §35–40, §63 |
| `spec/08-interchange.md` | クリップボード / VST-XMLブリッジ | §66 |
| `spec/09-conformance.md` | 検査器 / 相互運用 / 完全性の一覧 | §67–68 |
| `examples/soraotoDSL-example.md` | 例 / 早見表 / 役割ごとの案内 | §56–58 |

## 保守

関連するconformance sectionと内部Markdown link/pathを確認する。repository内にspec validatorが
存在する場合のみ実行する。不存在のtoolをあるものとして前提にせず、統合snapshotも生成しない。

## 規範の優先順位

```text
1. 明示したwire/バイナリのschema
2. 形式文法 / 型付きのIRのschema
3. 担当する規範の意味の規則(§60.0)
4. 横断的な規範の制約
5. 説明の文章
6. 規範でない例
```

同優先度で矛盾した場合は仕様エラーであり、実装自由度ではない。

---

# 1. 設計原則

- メロディは相対音程を短く記述できる。
- コード進行はコード譜に近い記法で入力できる。
- `chords` を曲全体の Harmony Timeline として第一級に扱う。
- ベース、ピアノ、ギター、ストリングスなどを Harmony から派生生成できる。
- `pattern`、`fn`、`macro` は純粋かつ決定論的に展開する。
- 楽器固有の「弾き方」は Instrument Performance Compiler が担当する。
- 高水準 DAW 構造は JavaScript / WebAssembly Component で拡張できる。
- Realtime instrument / effect / generator / event processor は WASM Plugin として実装できる。
- Component は compile-time、WASM Plugin は runtime とし、同一 Audio Thread 上で混同しない。
- DSL source、JS Component、WASM Component を Audio Thread で評価しない。
- GUI・AI・CLI は同じ AST / Project Model を編集する。
- 生成物は provenance を保持し、GUI から Detach / Expand できる。
- random / humanize / probability は seed を要求し、再現可能にする。
- WASM Plugin の目標は **GUI を除く VST クラスの plugin-host 機能を表現できること**であり、VST3 binary ABI 互換を意味しない。

---

# 2. コンパイル / 実行モデル

```text
Source (.soraoto)
 ↓
Parser
 ↓
AST
 ↓
Name / Type Resolution
 ↓
Harmony Resolution
 ↓
Pattern Expansion
 ↓
Macro Expansion
 ↓
External Component Expansion (JS / WASM)
 ↓
Instrument Performance Compilation
 ↓
Performance IR
 ↓
Timeline Resolution
 ↓
Automation / Modulation Compilation
 ↓
Audio / Event Graph Construction
 ↓
Resolved Project IR
 ↓
Runtime Plugin Binding / External Plugin Adaptation
 ↓
Realtime Engine / Offline Renderer
```

Realtime Engine が扱うのは Resolved Project IR 以降のみである。

---

# 3. ファイルとモジュール

標準ソース拡張子は `.soraoto`。

```text
song.soraoto
patterns/
components/
plugins/
audio/
```

soraotoDSLのモジュール:

```text
import "patterns/bass.soraoto"
```

コンパイル時のComponent:

```text
import component Sidechain from "./components/sidechain.js"
import component VocalChain from "./components/vocal-chain.wasm"
```

リアルタイムのWASM Plugin:

```text
import plugin SuperSynth from "./plugins/super-synth.wasm"
import plugin SoraotoDelay from "./plugins/delay.wasm"
```

`.wasm` は Component と Plugin の両方に利用できるため、import kind を必ず明示する。

## 3.1 標準のPrelude

基本 utility processor:

```text
EQ
Compressor
Limiter
Gain
ChannelMixer
```

高水準 DAW 構造は Standard Component:

```text
import component Sidechain from "std:components/sidechain"
import component StereoDelay from "std:components/stereo-delay"
```

---
