# Web PlayerのPluginホストの範囲

移植可能なPluginの意味は、`docs/specs/soraotoDSL/spec/`の`03-plugin-model.md`、`04-realtime-abi.md`、`05-plugin-services.md`、`09-conformance.md`が定める。

この文書は、ブラウザのホストの範囲だけを定める。

## 発見とメタデータ

- Pluginのバイナリは、必須のcustom section `soraoto.plugin.v1`をちょうど1つ含まなければならない。
- 実行時の発見には、その中のDeterministic CBORの`PluginDescriptorV1`を使う。
- `soraoto.interface`は、記述と確認のための任意のメタデータである。あれば、対応する範囲を実行時のdescriptorと照合する。
- 外部の`*.manifest.json`は取得しない。
- ABIにない形のエクスポート(`init`、`process`、`set_parameter`、`note_on`、`note_off`、`note_expression`など)だけを持つモジュールは、変換せずに拒否する。

## ブラウザでの実行

リアルタイムのPluginの処理にはAudioWorkletを使うため、配布先ではsecure contextが必要である。`OfflineAudioContext`が使えるときのオフライン描画は、同じPlugin ABIをオフラインの処理で使う。

ブラウザのホストは、実際に実装した機能だけを通知する。移植可能な仕様にあるという理由だけで、Web Playerが接続していない任意のサービスを通知してはならない。

## プリセットとパラメータの順序

トラックがfactory presetを選んだときは、次の順に行う。

1. 書かれたプリセット名を、安定したfactory presetのIDへ解決する。
2. Plugin ABIの制御を通じて、factory presetを読み込む。
3. DSLに明示したパラメータの値を適用する。

したがって、明示した値はプリセットの既定値に優先する。

## 失敗時の動作

検査や初期化に失敗したPluginを、部分的にABI適合として扱ってはならない。標準の楽器の代替の動作は`instrument-resolution.md`が定める。これはWeb Playerの障害対策であり、Plugin ABIの規則ではない。
