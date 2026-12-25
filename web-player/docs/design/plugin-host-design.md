# Pluginホストの設計

## メタデータの経路

`src/js/plugin-host.js`は、処理ノードを作る前に、必須の`soraoto.plugin.v1`を検査し、`PluginDescriptorV1`を復号する。

`soraoto.interface`があれば、`src/js/plugin-interface.js`が、ブラウザが対応する記述の範囲を検査し、descriptorと重なる項目を照合する。実行時の正は`soraoto.plugin.v1`である。

外部のmanifestを、実行時のもう1つの正として使わない。

## Workletの境界

リアルタイムのPluginの実行は、`src/worklets/soraoto-plugin-processor.js`に閉じ込める。

メインスレッドの担当は次のとおり。

- WASMモジュールのfetchとキャッシュ
- 静的な検査
- 使うbusと設定の選択
- AudioWorkletNodeの作成
- 書かれたパラメータの値から、Pluginの正規化した値への変換
- 音符、音符ごとの表情、パラメータ、reset、トランスポートの原点、破棄のメッセージの送信

Workletは、リアルタイムのPluginの実体と、Plugin ABIの処理の呼び出しを担当する。

## プリセットの初期化

メインスレッドのホストは、書かれた初期値を計算し、選んだfactory presetを読み込ませ、その後で明示した値を送り直す。これにより、プリセットが先、明示した値が後、という必要な順序を守る。

## 破棄

`node.dispose()`は非同期である。Workletに破棄を求め、明示の`disposed`の応答で完了する。壊れたWorkletが後片付けを止め続けないよう、時間切れを設ける。

DSLのソースの読み直し(`src/js/app.js::releaseProjectAudioContext()`)は、グラフの破棄を待ってから`AudioContext`を閉じる。Stop(`src/js/app.js::stopPlayback()`)もグラフの破棄を待つが、次の再生のために`AudioContext`は開いたままにする。

## キャッシュの範囲

Pluginモジュールのキャッシュのキーには、公開物やビルドの識別とPluginのURLを含める。fetchや検査に失敗した項目は、後の読み込みを妨げないように取り除く。
