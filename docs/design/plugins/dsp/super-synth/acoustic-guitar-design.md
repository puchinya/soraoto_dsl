# アコースティックギターの設計

- 仕様: [`acoustic-guitar-spec.md`](../../../../specs/plugins/dsp/super-synth/acoustic-guitar-spec.md)

## 1. 取り込み元の記録

| 項目 | 値 |
|---|---|
| リポジトリ | https://github.com/puchinya/soraoto_dsp_guitar_phys |
| 取り込んだタグ | https://github.com/puchinya/soraoto_dsp_guitar_phys/tree/1.0.0 |
| commit | `a163055070ecba745bd2aa260550487c139ce9e4` |
| 写した場所 | `crates/guitar-phys-core`から`engine/crates/soraoto-acoustic-guitar`へ |
| 著作者とライセンス | puchinya、MIT。このリポジトリと同じなので、descriptorの`third_party`には書かない |

胴の響きのデータは計算で作ったもので、録音を含まない。

写した後に変えたのは次のとおり。

- 胴のデータを`bodies.i16`の1ファイルにした。
- ストロークの計画を、試聴用の道具からでなく、音源の中で呼ぶ。
- 胴の響きが−100 dBを下回ったら出力を0にして休む。後ろのコーラスも休めるようにするためである。
- 使わない部分と、実在の製品名を含む説明を除いた。

## 2. 分担

| 場所 | 担当 |
|---|---|
| `string_wg.rs` | 弦1本の導波管、奏法、フレットの鳴りときしみ |
| `body_convolver.rs`、`bodies.rs` | 胴、マイク2本、部屋 |
| `allocator.rs` | 弦とフレットの割り当て。和音は、弦が重ならず、押さえる幅が最も小さい組にする |
| `strum.rs` | ストロークの弦ごとの時刻、強さ、弾く位置 |
| `lib.rs` | 音符の受け取り、待ち行列、弦どうしの共鳴、表情 |
| SuperSynthの`src/lib.rs` | パラメータと奏法の番号を渡し、コーラスの手前で出力を足す |

状態は約0.5 MBある。スタックに置くとあふれるため、0で埋めたメモリに直接作る。モデルが選ばれたときに用意し、演奏中にメモリを確保しない。計算はエンジンのサンプルレートで行う。

## 3. 音符から弦まで

1. 音符は待ち行列に入り、次の処理で、同じ時刻のものをまとめて弦に割り当てる。
2. 3つ以上なら`plan_strum`が弦ごとの遅れを決める。テンポはSDKの`Plugin::tempo`で受け取る。descriptorの`process_context_requirements`に`tempo`を書く。
3. 音符の長さが分かるときは、長さから`guitar_chord_change_gap`の間を引いた時刻に左手を離す。音源は次の和音を知らないため、次のストロークからでなく長さから決める。

乱数の種は固定で、resetで元に戻る。

## 4. 測った負荷

2026-12-26に、開発機(macOS、arm64)のNodeで、6音を鳴らし続けて測った。値は実時間に対する割合である。

| レート | `concert_grand` | `acoustic_guitar` | `nylon_guitar` |
|---|---:|---:|---:|
| 48 kHz | 10.61% | 5.26% | 5.01% |
| 96 kHz | 11.37% | 10.05% | 9.83% |

胴の種類か大きさを変えると、胴の響きを作り直す。ネイティブの計算で約0.9 msかかり、値を受け取った処理の中で行う。演奏中に連続して動かす用途には向かないので、説明にもそう書いている。

## 5. 検証との対応

| 対象 | 証拠 |
|---|---|
| 音程、有限の値、和音、7音目、休止、くり返し、37個のパラメータ、奏法、ストローク | `soraoto-acoustic-guitar`の単体試験 |
| SuperSynthの中での切り替え、奏法、テンポ、reset | `soraoto-super-synth`の単体試験 |
| プリセットの音量と音の記録 | `engine/host/sounds.test.ts` |
| 奏法の番号と警告 | `engine/compiler/plan.test.ts` |
