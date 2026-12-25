# 楽器の選択の設計

`src/js/instruments.mjs`は、コンパイル済みのトラックの楽器と名前から、同梱の音源とプリセットを選ぶ。`engine/compiler/plan.mjs`が、音源を書いていないトラックについてだけ呼び出す。

対応は製品の規則なので、エンジンではなくWeb Playerに置く。外から見えるため、変えるときは[`../specs/instrument-resolution.md`](../specs/instrument-resolution.md)も更新する。

選択処理は、DSLを解析せず、コンパイル済みの曲も変えない。

音源の実装とプリセットは、`wasm/plugins/dsp/`の各プラグインのフォルダに置く。
