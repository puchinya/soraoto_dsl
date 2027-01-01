# 文書の案内

Soraoto DSLの規範仕様と、リポジトリの作業手順を置く。

| 知りたいこと | 入口 |
|---|---|
| Soraoto DSLの言語、Project/DAWモデル、Component、Pluginモデル/ABI、交換形式、適合条件 | [`specs/README.md`](specs/README.md) |
| 画面のデザインルール、更新履歴の書き方、リリースの手順など、作るときにそろえる決まり | [`standard/README.md`](standard/README.md) |
| Issueの段階、設計、実装、レビュー、証拠、中断と再開 | [`agent-workflow/README.md`](agent-workflow/README.md) |
| 再生エンジンの動作と設計 | [`specs/engine/playback-engine-spec.md`](specs/engine/playback-engine-spec.md)と[`design/engine/playback-engine-design.md`](design/engine/playback-engine-design.md) |
| プラグイン製品の動作と設計 | [`specs/plugins/README.md`](specs/plugins/README.md)と[`design/README.md`](design/README.md) |
| 実装の進捗と検証の状況 | [`status/README.md`](status/README.md) |
| Web Playerの実行とビルド | [`../web-player/README.md`](../web-player/README.md) |
| `soraoto.app`への公開と紹介ページ | [`../site/README.md`](../site/README.md) |
| スマートフォンと音源サーバーの仲介サーバー、登録コードの管理 | [`../link/README.md`](../link/README.md) |
| 再生エンジンのビルドと試験 | [`../engine/README.md`](../engine/README.md) |
| 言語の文法と例の検査 | [`../tools/soraoto-grammar/README.md`](../tools/soraoto-grammar/README.md) |
| Plugin ABIの適合検査 | [`../tools/soraoto-abi/README.md`](../tools/soraoto-abi/README.md) |
| Web Player固有の動作 | [`../web-player/docs/specs/README.md`](../web-player/docs/specs/README.md) |
| Web Playerの内部設計 | [`../web-player/docs/design/README.md`](../web-player/docs/design/README.md) |

## 権限の境界

- 仕様にはWHAT、設計にはHOWだけを書く。分け方は[`specs/README.md`](specs/README.md#仕様と設計の分担)にある。
- `docs/specs/engine/`: 再生エンジンの動作を定める。共通のDSLやPlugin ABIの意味は再定義しない。
- `docs/specs/soraotoDSL/`: 移植可能なSoraoto DSLの意味、Componentの動作、Plugin ABI、Project IRの動作、適合規則を定める。
- `web-player/docs/specs/`: ブラウザ版プレーヤーの対応範囲を狭めたり、ブラウザだけの動作を定めたりできる。共通のDSLやPlugin ABIの意味は再定義しない。
- `web-player/docs/design/`: 実装の設計だけを記録する。設計と実装の動作が規範仕様に優先することはない。
- `docs/specs/plugins/`: リポジトリ内のプラグインの製品仕様を定める。製品の動作を狭めてよいが、共通のSoraoto DSLとPlugin ABIの意味は再定義しない。
- `docs/standard/`: 新しいものを既存のものとそろえるための決まりを置く。製品の動作は定めない。
- `docs/design/`は承認済みの実装設計、`docs/status/`は進捗と検証の写しを記録し、どちらも仕様や設計を変えない。

規範仕様は分割したMarkdownだけで管理し、結合版は置かない。版の扱いは[`AGENTS.md`](../AGENTS.md)の"Documents and versions"に従う。
