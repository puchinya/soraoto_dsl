# Plugin ABI 検査スクリプト

`soraoto_abi_check.py`は、WASMモジュールが[Plugin ABI 1.0](../../docs/specs/soraotoDSL/spec/03-plugin-model.md)に適合するかを検査する。このリポジトリに依存しない1つのファイルなので、プラグインのリポジトリへコピーし、元のコミットを記録して使う。出力には、ABIの版と検査スクリプトの改訂番号が出る。

```bash
python3 soraoto_abi_check.py plugin.wasm
python3 soraoto_abi_check.py plugin.soraotoplug
```

| オプション | 効果 |
|---|---|
| `--static-only` | 標準ライブラリだけで検査し、プラグインを実行しない |
| `--json FILE` | CI用に結果を書き出す |
| `--timeout SECONDS` | 動的な検査の組ごとの制限時間 |

動的な検査には、Python 3.10以降と`pip install wasmtime`が必要である。

| 終了コード | 意味 |
|---|---|
| 0 | 適合 |
| 1 | 不適合 |
| 2 | 未完了。使い方の誤り、または`--static-only`なしでwasmtimeがない |

動的な検査は、ステート、ファイル、コマンド、GUIの出力([§70](../../docs/specs/soraotoDSL/spec/11-plugin-ui.md))も、descriptorが宣言したものについて行う。静的な検査は、`soraoto.archive`の形と大きさ、ライセンス([§24.3](../../docs/specs/soraotoDSL/spec/03-plugin-model.md))も調べる。

対象外: 1つのモジュールを複数のスレッドで動かす場合、`f64`のサンプル、モジュレーションのバッファ、assetの読み取り、Hostがプラグインの読み込みと設定に使わないdescriptorの項目。`test_soraoto_abi_check.py`は、各規則が違反を検出することを確かめる。
