# DSLが持つPluginの設定と、一時的なProject IR

- 状態: 所有者が承認済み

## 方針

正となるのはDSLだけとする。状態の保存と復元という概念は持たず、Projectは一時的なIRとする。

## ソースから実行まで

人が書く正式な入力は、DSLのソース、importしたDSLモジュール、明示したasset、Pluginのメタデータだけである。作るたびに、これらをメモリ上の新しいProjectと`Resolved Project IR`へコンパイルし、`ResolvedGraphV1`を組み立て、Pluginの実体を作って設定する。

```text
DSL source + imports + explicit assets + Plugin metadata
  -> parse/compile
  -> Project / Resolved Project IR (ephemeral)
  -> ResolvedGraphV1
  -> instantiate and configure Plugins
  -> activate runtime
```

Projectの抽象、`project {}`の構文、`ProjectConfigV1`、編曲と時間軸の意味、`Resolved Project IR`は、コンパイラと実行時の生成データであり、利用者の保存形式ではない。Projectの保存、読み込み、復元はなく、直列化したIRを実行時の入力として受け付けない。診断用にIRを書き出してもよいが、使い捨てとし、正式なデータとして読み込まない。

Web Playerの簡易保存には、DSLのソースだけを入れる。Project/IR、グラフ、Pluginの状態、選択中のプリセット、パラメータの控えは保存しない。ソースを読み直すと、コンパイルして実体を作り直す。コンパイルやプリセットの解決に失敗したら、その構築を失敗とし、以前の状態を参照しない。

実体が生きている間のDSPのメモリは必要である。発音の割り当て、オシレーターの位相、フィルタの履歴、エンベロープ、遅延バッファ、LFOの位相、assetのハンドル、導いた係数は一時的なもので、グラフを作り直すと捨てる。`RELOAD_INSTANCE`は、現在のコンパイル済みの設定から新しい実体を作り、入れ替えて、元の実体を破棄する。生きている状態は写さない。

## 宣言によるPluginの設定

同梱のPluginは、書かれた設定をコンパイル済みのDSLから受け取る。設定には、バイパス、factory preset、program、unitの選択、コントローラーの割り当て、安定したパラメータIDごとの型付きの値、明示したassetの参照を含める。

Hostは、Hostの要件、宣言されたプリセット、program、unitの選択、コントローラーの割り当て、明示したパラメータの値の順に適用し、その後でオートメーションとモジュレーションを結び付けて有効にする。実体を作り直すときも同じ順にする。再コンパイル後も残したいUIの編集は、DSLのソースを編集する。実行時だけの編集は、同じソースを再コンパイルすると消える。

factory presetの選択はDSLの設定であり、Pluginの状態ではない。SuperSynthでは、プリセットの定義を`presets.json`、グランドピアノの物理データを`grand-piano.json`、グラフの各ノードがどのプリセットを選ぶかをDSLが持つ。Project IRにもPluginにも、プリセットIDの写し、生成した係数、生きているパラメータの控えを保存しない。

`.soraotopreset`は、選択、型付きのパラメータの値、明示したasset、メタデータを含む、宣言によるプリセットの成果物である。Projectの入れ物でも、中身の見えないPluginの状態でもない。

## ABI

Pluginに、中身の見えない状態の保存機能を持たせない。状態のdescriptor、状態の書き出しと読み込み、`STATE_DIRTY`、状態専用の識別キー、実体、program、unitの不透明なデータを定めない。形だけの状態APIも置かない。reset、パラメータの問い合わせ、プリセットとprogramの選択、オートメーション、モジュレーション、asset、制御のサービスは別の機能として持つ。

## 検証

- 同じDSLを、実行環境を完全に破棄してから2回コンパイルし、状態を引き継がずに、初期のProject、IR、グラフ、Pluginの設定が同じになる。
- Projectの保存と読み込み、正式なIRの読み込み機能がない。
- Web Playerの簡易保存に、DSLのソースだけが入る。
- 同梱の全Pluginのdescriptorとモジュールに、状態のメタデータと保存、読み込みのAPIがない。
- プリセット、program、unitの選択が、明示したパラメータの値より先に適用される。ソースを編集しない限り、実行時の編集は再コンパイル後に消える。
- 同じDSLとプリセットから作ったSuperSynthの新しい実体が、同じ初期の物理データと設定になる。
