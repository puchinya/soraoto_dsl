# Soraoto DSL 仕様

**版:** Draft v0.5  
**状態:** 相互運用に必要な定義を備えた規範の設計草案  
**意味のずれの防止:** 意味ごとに担当を1つにする(§60.0)  
**Component ABI:** `soraoto:component@1.0.0`  
**WASM Plugin ABI:** `1.0`  
**VSTの機能の目標:** `VST 3.8.1`

Soraoto DSL は作曲・アレンジ・演奏表現・歌詞・DAW構造・オートメーション・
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
| `spec/01-language.md` | 音符 / コード / `let` / Macro / 文法 | §4–19, §55, §62 |
| `spec/02-component.md` | コンパイル時のJS/WASM Component | §20–21 |
| `spec/03-plugin-model.md` | Pluginのパッケージ / descriptor / 制御 / パラメータ / ライフサイクル / Plugin Interface Source (`soraoto.interface`) | §22–28 |
| `spec/04-realtime-abi.md` | リアルタイムABI / 歌のイベント / Deterministic CBOR | §29, §61 |
| `spec/05-plugin-services.md` | 設定 / サービス / Adapter / 適合 / 整合の登録簿 | §30–31, §49–50, §59–60 |
| `spec/06-project-audio.md` | 区間 / 演奏順 / ミックス / オートメーション / 描画 / DSP | §32–34, §41–48, §51–54, §64–65 |
| `spec/07-performance.md` | 楽器の演奏 / 歌詞 / ドラム / Performance IR | §35–40, §63 |
| `spec/08-interchange.md` | クリップボード / VST-XMLブリッジ | §66 |
| `spec/09-conformance.md` | 検査器 / 相互運用 / 完全性の一覧 | §67–68 |
| `spec/10-ui.md` | GUIの宣言言語 | §69 |
| `spec/11-plugin-ui.md` | Pluginの専用GUI / ステート / ファイル / コマンド | §70 |
| `spec/12-sound-server.md` | 音源サーバー / WebSocketとWebRTCの通信 / 仲介サーバー | §71 |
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

- 音色とミックスは`track`に、音符とオートメーションは`section`に、演奏順は`arrangement`に書く。
- 同じ意味の書き方は1つにする。
- 小節は`|`で区切り、過不足を小節ごとに見つける。
- コード進行はコード譜に近い記法で書き、ベースや伴奏をそこから作れる。
- 再利用する内容には、`let`で名前を付ける。
- `let`と`macro`は純粋かつ決定論的に展開する。
- 楽器固有の「弾き方」は Instrument Performance Compiler が担当する。
- 高水準 DAW 構造は JavaScript / WebAssembly Component で拡張できる。
- Realtime instrument / effect / generator / event processor は WASM Plugin として実装できる。
- Component は compile-time、WASM Plugin は runtime とし、同一 Audio Thread 上で混同しない。
- DSL source、JS Component、WASM Component を Audio Thread で評価しない。
- GUI・AI・CLIは、同じソースを編集する(§53)。
- 生成物は provenance を保持し、元の場所をたどれる。
- 乱数は`seed`から決定的に求め、再現可能にする。
- WASM Plugin の目標は **VST クラスの plugin-host 機能と専用の画面を表現できること**であり、VST3 binary ABI 互換を意味しない。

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
Section / Fragment / Repeat Expansion
 ↓
Transposition / Chord Resolution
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

再利用する`let`と`macro`は、別のファイルに分けられる(§62.19)。外部の音源とエフェクトは、`import plugin`で読み込む(§51.6)。

```soraoto
import "patterns/bass.soraoto"
import plugin MySynth from "./plugins/my-synth.wasm"
```

## 3.1 内蔵の音源とエフェクト

次は、importせずに使える。

```text
音源:
    SoraotoSynth
    SoraotoDrums

エフェクト:
    Gain
    EQ
    Compressor
    Limiter
    Delay
    ChannelStrip
    Reverb
    StereoDelay
    Distortion
    Chorus
    NoiseGate
    Flanger
    Phaser
    Tremolo
    AutoFilter
    Expander
    DeEsser
    Enveloper
    MultibandCompressor
    AmpSimulator
    Bitcrusher
    Exciter
    PitchShifter
```

動作は§45、§65と、各製品の仕様が定める。

---
