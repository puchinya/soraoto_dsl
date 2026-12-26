# SuperSynthの状況

現在の証拠だけを記録する。規範ではなく、要件は製品仕様、決定は承認済みの設計が定める。過去の経緯はGitの履歴とIssueに残る。

## 現在の状態(2026-12-27)

- `concert_grand`は、鍵が弦を持つモーダルピアノで動く。所有者の判断により、現状のまま[PR #8](https://github.com/puchinya/soraoto_dsl/pull/8)でマージ済みである。
- 音の改善は[Issue #13](https://github.com/puchinya/soraoto_dsl/issues/13)で続ける。所有者による音の最終判定は未了である。
- Plugin ID、表示名、ファイル名から版番号を除いた([Issue #17](https://github.com/puchinya/soraoto_dsl/issues/17))。
- 10番目の音源モデル`acoustic_guitar`、種類ごとの専用画面、`.soraotoplug`での配布を加えた([Issue #82](https://github.com/puchinya/soraoto_dsl/issues/82))。アコギの4つのプリセットは、所有者が試聴し、このままでよいと判定した(2026-12-26)。
- ピアノとアコギ以外の音源を作り直した([Issue #98](https://github.com/puchinya/soraoto_dsl/issues/98))。物理モデル7種の倍音、強弱、胴、人数、波形方式の低音の倍音、エンベロープの形が変わった。録音との比較はしておらず、[Issue #99](https://github.com/puchinya/soraoto_dsl/issues/99)で行う。所有者が変更前後の16音色を試聴し、この音でよいと判定した(2026-12-27)。
- よく使う楽器のプリセットを45個加えた([Issue #101](https://github.com/puchinya/soraoto_dsl/issues/101))。録音との比較と、所有者による試聴は未了である。

## 検証

| 項目 | 結果 |
|---|---|
| CTest(`production-lifecycle`を除く) | 38件すべてPASS |
| 全鍵と全ベロシティのライフサイクル | 1,408件すべてPASS。音高の誤差は最大4.0セント、最大ピーク-6.0 dBFS |
| 48 kHzでのCPU | 期限内。192 kHzのHostでは、88鍵を開放した最も重い負荷で期限を超える |
| 所有者による音の最終判定 | 未実施 |

録音との差と残る課題は、[グランドピアノ設計](../../../../design/plugins/dsp/super-synth/grand-piano-design.md)の「録音との差」に書く。
