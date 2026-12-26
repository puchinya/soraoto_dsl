# 音源サーバー

**soraotoDSL:** Draft v0.5  
**状態:** 規範の草案  
**最上位:** `../soraotoDSL.md`

---

# 71. 音源サーバー

音源サーバーは、Hostと同じコンピューターで動き、WASMにできない音源をHostに使わせるプログラムである。HostとサーバーはWebSocketの1本の**回線**で話し、WASM Pluginの呼び出し(§23)をそのまま運ぶ。descriptor(§24.3)、パラメータ、ステート、ファイル、コマンド、画面(§69、§70)、合成器の要求(§31.16)の意味は、WASM Pluginと変わらない。

値は、特に書かないかぎりDeterministic CBOR(§61)、整数の並びはlittle-endianとする。

## 71.1 接続と許可

- サーバーは`127.0.0.1`だけで待ち受ける(MUST)。既定のポートは47810とする。回線のURLは`ws://127.0.0.1:<ポート>/v1`とする。
- 画像、descriptor、アーカイブ、ファイルを含め、すべてのデータを回線で送る。HTTPで答えるのは、許可の画面`/allow`だけとする。
- 最初のメッセージは`HELLO`とする(MUST)。それまでサーバーは、ほかの呼び出しに答えない。
- サーバーは、`Origin`と鍵の組で相手を確かめる。知っている組なら、すぐに`HELLO`の答えを返す。
- 知らない相手には、4桁の数字と`/allow`のURLを`WAITING`で送る。利用者は、`/allow`に同じ数字が出ていることを確かめて許可する。サーバーは鍵を作り、`HELLO`の答えで1度だけ渡す。Hostは、鍵をその端末だけに保存する。
- 同時に待てるのは1つのサイトだけとし、5分で待ちを終える。`/allow`は、ほかのサイトからの埋め込みと送信を受け付けてはならない(MUST NOT)。
- 利用者は、サイトの許可を取り消せる。取り消すと、そのサイトの回線はすぐに切れる。
- Hostは、最初の接続を、利用者の操作だけで始める(MUST)。1度許可されたサーバーには、自動でつないでよい。
- サーバーは15秒ごとにWebSocketのpingを送り、45秒の間何も届かない回線を閉じる。Hostは`PING`で確かめる。切れたとき、Hostは間を延ばしながらつなぎ直す。
- ブラウザは、WebSocketが開く前に、PCの中への接続の許可を利用者に求めることがある。Hostはその間も待ち、許可を待っていることを示し、やめられるようにする。ブラウザが接続を止めたときは、その理由を示す。

## 71.2 メッセージ

1つのWebSocketのバイナリメッセージは、16バイトの頭と内容からなる。

```text
u8  kind         1 CALL  2 RETURN  3 PART  4 CANCEL  5 CREDIT  6 EVENT
u8  flags        1 = LAST。内容の最後
u16 function     呼び出しの番号。PARTでは 0 = CALLの続き、1 = RETURNの続き
u32 instance     実体。0はサーバー自身
u32 call         呼び出しごとの番号。RETURN、PART、CANCELで同じ番号を使う
i32 status       RETURNの結果。ほかでは0
```

- 答えは、呼び出した順に返るとはかぎらない。1つの実体への呼び出しは、届いた順に始める。違う実体の呼び出しは、互いを待たない(MUST NOT)。
- 失敗した`RETURN`の内容は、理由のUTF-8の文とする。
- `CANCEL`を受けた呼び出しは、できるだけ早く`-10`で終わる。すでに終わっていれば、何も起きない。

`status`は次とする。§23の値と同じ番号を使う。

| 値 | 意味 |
|---|---|
| 0 | 成功 |
| -1 | 引数が正しくない |
| -2 | 今はできない。実体への呼び出しでは、音源のプログラムが終わったことを示し、Hostは実体を作り直す |
| -3 | 対応していない |
| -6 | メモリが足りない |
| -8 | ファイルがない |
| -9 | 内部の誤り |
| -10 | 取り消された |

## 71.3 分割と流量

- 64 KiBを超える内容は分ける。最初の64 KiBをLASTのない`CALL`か`RETURN`で送り、残りを64 KiBまでの`PART`で送る。
- 送る側は、内容のある実体から順番に1つずつ送る。大きな内容が、ほかの実体を止めてはならない(MUST NOT)。
- 実体と向きごとに、相手が受け取れる量を1 MiBとする。`CALL`、`RETURN`、`PART`の内容を数え、足りなければ待つ。
- 受け取った側は、512 KiB以上を受け取るたびに、その量を`u32`で`CREDIT`として返す。
- `EVENT`、`CANCEL`、`CREDIT`は量を数えず、先に送る。
- サーバーへの1つの呼び出しの内容は、16 MiBまでとする。

## 71.4 サーバーの呼び出し

実体0への呼び出しである。

| 番号 | 名前 | 要求 | 答え |
|---|---|---|---|
| 1 | `HELLO` | `{version: 1, key: String?}` | `{version, abi, server, key: String?, settings, resources}` |
| 2 | `LIST_PLUGINS` | `{}` | `{plugins: List<RemotePluginV1>}` |
| 3 | `GET_ARCHIVE` | `{plugin}` | アーカイブ(§70.1)のZIP |
| 4 | `RESTART` | `{plugin}` | なし。止まった音源をもう一度使えるようにする |
| 5 | `LIST_FILES` | `{plugin}` | `{files: List<RemoteFileV1>, free: UInt64}` |
| 6 | `READ_FILE` | `{plugin, path}` | 内容。`presets/`だけ |
| 7 | `WRITE_FILE` | `{plugin, path, offset, size, data}` | `data`は1 MiBまで。先頭から順に送る |
| 8 | `RENAME_FILE` | `{plugin, path, to}` | なし |
| 9 | `REMOVE_FILE` | `{plugin, path}` | なし |
| 10 | `DOWNLOAD` | `{plugin, slot, name, agreed: true}` | なし。§71.6 |
| 11 | `LIST_GRANTS` | `{}` | `{sites: List<{origin, added, own}>}` |
| 12 | `REVOKE_GRANT` | `{origin}` | なし |
| 13 | `CREATE` | `{plugin}` | `{instance: UInt32}` |
| 14 | `DESTROY` | `{instance}` | なし |
| 15 | `PING` | なし | なし |
| 16 | `RESCAN` | `{}` | `LIST_PLUGINS`と同じ。使えなかった音源をもう一度探す |

```text
RemotePluginV1 {
    id: String?                 読めない音源ではnull
    name: String
    state: "ready" | "running" | "stopped" | "broken"
    reason: String?
    descriptor: Bytes?          PluginDescriptorV1
    archive_sha256: String?
}

RemoteFileV1 {
    path: String                "枠のID/名前"か"presets/名前"
    size: UInt64
    sha256: String
    consent: { at: Int64, url, sha256: String, terms: List<{title, url, text}>, credits: List<String> }?
}
```

`settings`と`resources`は、設定と保存の場所を人に示す文である。`at`は、1970年からのミリ秒とする。

## 71.5 実体の呼び出し

§23の関数を次の番号で呼ぶ。`soraoto_plugin_layout`と`create`は`CREATE`に、`destroy`は`DESTROY`にまとめる。

| 番号 | 関数 | 内容 |
|---|---|---|
| 32 | `control` | `i32`のopcodeと、CBORの要求。答えはCBORの全体で、大きさを先に尋ねない |
| 33〜36 | `activate`、`deactivate`、`start_processing`、`stop_processing` | なし |
| 37 | `process` | 1つ以上の区画。それぞれの前に`{u32 size, 0, 0, 0}`の16バイトを置く |
| 38 | `reset` | なし |
| 39、40 | `latency_samples`、`tail_samples` | 答えは`i32`、`i64` |
| 41 | 合成器の`render`(§31.16) | 要求のCBOR。答えは`u32`の`lead`、チャンネル数、長さ、0と、チャンネルごとの`f32` |

- `CONFIGURE`から始まる順序、`role`、ライフサイクルは§23に従う。
- `SET_FILE`と`RUN_COMMAND`の`asset://<sha256>`は、枠にある同じ内容のファイルを指す。サーバーが音源のためにその場所へ置き換え、内容を回線で送らない。ないときは`-8`とする。
- 音源が`asset_read`で曲のファイル(枠のないファイル)を読む方法は、まだない(未実装)。曲のファイルを要る音源は、曲で使えない。

`EVENT`は次とする。

| 番号 | 名前 | 内容 |
|---|---|---|
| 1 | `PROGRESS` | `{share: Float64, title: String}`。`instance`と`call`が、進んでいる呼び出しを指す |
| 2 | `FILES` | `{plugin}`。ファイルが変わった |
| 3 | `PLUGINS` | なし。音源の一覧か状態が変わった |
| 4 | `WAITING` | `{code: String, url: String}`。§71.1 |

## 71.6 ファイルとダウンロード

ファイルの枠(§70.6)とユーザープリセットは、サーバーのコンピューターに保存する。Hostは、その内容を自分の保存先、曲、クラウドの同期に写してはならない(MUST NOT)。枠の検査と、曲がSHA-256で指す規則は§70.6と同じである。

枠は、`downloads`(§70.2)で、公式の配布元から取れるファイルを宣言できる。

- Hostは、ダウンロードの前に、大きさ、`terms`のすべての規約の全文、`credits`を示し、利用者の同意を得る(MUST)。
- サーバーは`agreed: true`のない`DOWNLOAD`を断り、宣言した大きさとSHA-256に一致したものだけを保存する(MUST)。
- サーバーは、同意した時刻と、そのとき示した規約の全文を、ファイルと一緒に保存する。利用者は後からも読める。
- `unavailable`があるものは、その理由を示し、取れないものとする。

## 71.7 曲で鳴らす

曲からは、`server:`に続けて音源の`id`を書く(§51.6)。

- Hostは、その音源の`rendered`の入力をそのままmainの出力へ渡すモジュールを、エンジンで鳴らす。その後のミキサーとエフェクトは、ほかの音源と同じである。
- フレーズの切り方、要求、使い回し、再生と書き出しは§31.16に従う。合成器の`files`の鍵には、音源の`id`と版、使う枠のファイルのSHA-256を使う。
- `render`は、`request.state`とその実体へ`SET_FILE`したファイルだけから音を決める。サーバーは、descriptorの`id`と版、枠のファイル、要求が同じ音を、保存したものから返してよい。
- 1つの音源のプログラムが終わっても、サーバー、ほかの音源、エンジンは動き続ける(MUST)。サーバーは次の`CREATE`でプログラムを始め直す。フレーズを1つも作れずに2度続けて終わったら`stopped`とし、`RESTART`まで始めない。
- Hostは、最後に見たdescriptorとアーカイブを保存する。サーバーがないときも曲を開いて編集でき、その音源のtrackは無音とし、理由を示す。ほかのtrackは鳴る。サーバーが戻れば、足りないフレーズを作る。
- 書き出しは、サーバーがないと、理由を示して失敗する。
- `process`は、リアルタイムの音源のために番号と形を決めてある。Hostはまだ曲で使わない(未実装)。

## 71.8 画面

音源の画面はアーカイブの`/ui/main.soraotoui`で書き、Hostが描く。画面の`editor`の実体はサーバーに作り、コマンド、独自の描画、進み具合を回線で送る。§70.3から§70.10の規則は変わらない。

画面で選んだ内容は、`song`のステートと枠のファイルの名前として曲に書く。回線が切れている間、画面はそのことを示し、値の操作だけを受け付ける。

Hostは、サーバーの状態、保存の場所、許可したサイト、枠のファイル、規約への同意を示す画面を持つ。
