# 音源サーバー

**soraotoDSL:** Draft v0.5  
**状態:** 規範の草案  
**最上位:** `../soraotoDSL.md`

---

# 71. 音源サーバー

音源サーバーは、利用者のコンピューター(PC)で動き、WASMにできない音源をHostに使わせるプログラムである。Hostとサーバーは1本の**回線**で話し、WASM Pluginの呼び出し(§23)をそのまま運ぶ。descriptor(§24.3)、パラメータ、ステート、ファイル、コマンド、画面(§69、§70)、合成器の要求(§31.16)の意味は、WASM Pluginと変わらない。

回線には次の2つがある。メッセージ(§71.2)から後は、どちらも同じである。

| 回線 | 使うところ | 決まり |
|---|---|---|
| WebSocket | サーバーと同じPCで動くHost | §71.1 |
| WebRTC | スマートフォンなど、ほかの端末で動くHost | §71.9 |

Hostは、2つの回線を自動で切り替えない。

値は、特に書かないかぎりDeterministic CBOR(§61)、整数の並びはlittle-endianとする。

## 71.1 同じPCからの接続と許可

- サーバーは、WebSocketを`127.0.0.1`だけで待ち受ける(MUST)。既定のポートは47810とする。回線のURLは`ws://127.0.0.1:<ポート>/v1`とする。
- 画像、descriptor、アーカイブ、ファイルを含め、すべてのデータを回線で送る。HTTPで答えるのは、許可の画面`/allow`だけとする。
- サーバーは、`Origin`と鍵の組で相手を確かめる。知っている組なら、すぐに`HELLO`の答えを返す。
- 知らない相手には、4桁の数字と`/allow`のURLを`WAITING`で送る。利用者は、`/allow`に同じ数字が出ていることを確かめて許可する。サーバーは鍵を作り、`HELLO`の答えで1度だけ渡す。Hostは、鍵をその端末だけに保存する。
- 同時に待てるのは1つのサイトだけとし、5分で待ちを終える。`/allow`は、ほかのサイトからの埋め込みと送信を受け付けてはならない(MUST NOT)。
- サーバーは15秒ごとにWebSocketのpingを送り、45秒の間何も届かない回線を閉じる。Hostは`PING`で確かめる。
- ブラウザは、WebSocketが開く前に、PCの中への接続の許可を利用者に求めることがある。Hostはその間も待ち、許可を待っていることを示し、やめられるようにする。ブラウザが接続を止めたときは、その理由を示す。

次は、どちらの回線にも当てはまる。

- 最初のメッセージは`HELLO`とする(MUST)。それまでサーバーは、ほかの呼び出しに答えない。
- Hostは、最初の接続を、利用者の操作だけで始める(MUST)。1度許可されたサーバーには、自動でつないでよい。
- 利用者は、サイトと端末の許可を取り消せる。取り消すと、その回線はすぐに切れる。
- 切れたとき、Hostは間を延ばしながらつなぎ直す。画面に戻ったときは、すぐにつなぎ直す。

## 71.2 メッセージ

WebSocketでもDataChannelでも、1つのバイナリメッセージは、16バイトの頭と内容からなる。

```text
u8  kind         1 CALL  2 RETURN  3 PART  4 CANCEL  5 CREDIT  6 EVENT
u8  flags        1 = LAST。内容の最後  2 = PACKED。内容が圧縮されている(§71.3)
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

## 71.3 分割、流量、圧縮

- 16 KiBを超える内容は分ける。最初の16 KiBをLASTのない`CALL`か`RETURN`で送り、残りを16 KiBまでの`PART`で送る。
- 送る側は、内容のある実体から順番に1つずつ送る。大きな内容が、ほかの実体を止めてはならない(MUST NOT)。
- 実体と向きごとに、相手が受け取れる量を1 MiBとする。`CALL`、`RETURN`、`PART`の内容を、送った大きさで数え、足りなければ待つ。
- 受け取った側は、512 KiB以上を受け取るたびに、その量を`u32`で`CREDIT`として返す。
- `EVENT`、`CANCEL`、`CREDIT`は量を数えず、先に送る。
- サーバーへの1つの呼び出しの内容は、圧縮する前の大きさで16 MiBまでとする。

### 圧縮

`HELLO`の`compress`が`true`の回線では、どちらの側も、`CALL`と`RETURN`の内容を圧縮してよい。`false`の回線では圧縮してはならない(MUST NOT)。圧縮の決まりは、WebSocketでもWebRTCでも同じとする。Hostは、圧縮するかどうかを、WebSocketとWebRTCで別々に利用者に選ばせる。初めの値は、WebSocketではしない、WebRTCではするとする。

圧縮した内容は次の形とし、最初のメッセージに`PACKED`を付ける。分割は、圧縮した後に行う。

```text
u32 size        圧縮する前の大きさ
Bytes           deflate(RFC 1951)。zlibやgzipの頭は付けない
```

- 圧縮する前の内容が1 KiB未満のとき、または圧縮した形が元の大きさ以上になるときは、圧縮せずに`PACKED`なしで送る(MUST)。
- 失敗した`RETURN`、`EVENT`、`CANCEL`、`CREDIT`は圧縮しない。
- 受け取る側は、`size`がその呼び出しの上限を超えるもの、戻した大きさが`size`と違うもの、途中で終わるもの、後に余りがあるものを、その呼び出しの失敗とする(MUST)。`size`を超えて戻してはならない(MUST NOT)。回線とほかの呼び出しは続く。

## 71.4 サーバーの呼び出し

実体0への呼び出しである。

| 番号 | 名前 | 要求 | 答え |
|---|---|---|---|
| 1 | `HELLO` | `{version: 1, compress: Bool, key: String?, name: String?}` | `{version, abi, server, name, key: String?, grant: GrantV1?, registration: RegistrationV1?, settings, resources}` |
| 2 | `LIST_PLUGINS` | `{}` | `{plugins: List<RemotePluginV1>}` |
| 3 | `GET_ARCHIVE` | `{plugin}` | アーカイブ(§70.1)のZIP |
| 4 | `RESTART` | `{plugin}` | なし。止まった音源をもう一度使えるようにする |
| 5 | `LIST_FILES` | `{plugin}` | `{files: List<RemoteFileV1>, free: UInt64}` |
| 6 | `READ_FILE` | `{plugin, path}` | 内容。`presets/`だけ |
| 7 | `WRITE_FILE` | `{plugin, path, offset, size, data}` | `data`は1 MiBまで。先頭から順に送る |
| 8 | `RENAME_FILE` | `{plugin, path, to}` | なし |
| 9 | `REMOVE_FILE` | `{plugin, path}` | なし |
| 10 | `DOWNLOAD` | `{plugin, slot, name, agreed: true}` | なし。§71.6 |
| 11 | `LIST_GRANTS` | `{}` | `{grants: List<{id: String, kind: "site" \| "device", name, added, used: Int64, own: Bool}>}` |
| 12 | `REVOKE_GRANT` | `{id}` | なし |
| 13 | `CREATE` | `{plugin}` | `{instance: UInt32}` |
| 14 | `DESTROY` | `{instance}` | なし |
| 15 | `PING` | なし | なし |
| 16 | `RESCAN` | `{}` | `LIST_PLUGINS`と同じ。使えなかった音源をもう一度探す |
| 17 | `CONFIRM` | `{}` | なし。渡された鍵を保存したことを知らせる。§71.9 |
| 18 | `RENEW_ICE` | `{}` | `RelayV1`。§71.9 |
| 19 | `RESTART_ICE` | `{offer: String}` | `{answer: String}`。§71.9 |
| 20 | `MEASURE` | `{size: UInt32}` | `size`バイトの乱数。1 MiBまで。圧縮しない |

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

`settings`と`resources`は、設定と保存の場所を人に示す文である。`HELLO`の答えの`name`はPCの名前、要求の`name`は端末の名前とする。`LIST_GRANTS`の`name`は、サイトでは`Origin`、端末ではその名前とし、`own`は、尋ねた相手自身であることを示す。`at`、`added`、`used`は、1970年からのミリ秒とする。

## 71.5 実体の呼び出し

§23の関数を次の番号で呼ぶ。`soraoto_plugin_layout`と`create`は`CREATE`に、`destroy`は`DESTROY`にまとめる。

| 番号 | 関数 | 内容 |
|---|---|---|
| 32 | `control` | `i32`のopcodeと、CBORの要求。答えはCBORの全体で、大きさを先に尋ねない |
| 33〜36 | `activate`、`deactivate`、`start_processing`、`stop_processing` | なし |
| 37 | `process` | 1つ以上の区画。それぞれの前に`{u32 size, 0, 0, 0}`の16バイトを置く |
| 38 | `reset` | なし |
| 39、40 | `latency_samples`、`tail_samples` | 答えは`i32`、`i64` |
| 41 | 合成器の`render`(§31.16) | 要求のCBOR。答えは下の「できた音」 |

- `CONFIGURE`から始まる順序、`role`、ライフサイクルは§23に従う。
- `SET_FILE`と`RUN_COMMAND`の`asset://<sha256>`は、枠にある同じ内容のファイルを指す。サーバーが音源のためにその場所へ置き換え、内容を回線で送らない。ないときは`-8`とする。
- 音源が`asset_read`で曲のファイル(枠のないファイル)を読む方法は、まだない(未実装)。曲のファイルを要る音源は、曲で使えない。

### できた音

`render`の答えは、音源が作ったままの形の音とする。32ビットへの変換、サンプルレートの変換、音量の適用は、Hostが行う。小さい形のまま送り、変換で増えた量を回線に載せないためである。

```text
u32 lead            フレーズの始まりより前に鳴るサンプル数。変換した後のサンプルで数える
u32 channels        1か2
u32 length          1つのチャンネルのサンプル数。変換する前のサンプルで数える
u8  format          1 = 16ビット整数  2 = 24ビット整数  3 = f32
u8  filter          0 = なし  1 = 並べ替え
u16 0
f64 sample_rate     この音のサンプルレート。8000..192000
f32 gain_hz         音量の値の細かさ。gain_countが0なら0
u32 gain_count
f32 gain[]          音量(dB)。gain_count個
Bytes               チャンネルごとのサンプル
```

- サーバーは、音源が整数で作った音を、ビット数とサンプルレートを変えずに送る(MUST)。浮動小数点で作った音は`f32`で送る。
- 音量だけを変える処理は、サンプルに掛けずに`gain`で送る(SHOULD)。
- 要求の`sample_rate`は、曲のサンプルレートのままとする。

`filter`が1のとき、圧縮しやすい順に並べ替える。`compress`が`true`の回線だけで使える。チャンネルごとに、ビット数を`b`として次のようにする。

```text
整数:  d[i] = x[i] - 2·x[i-1] + x[i-2]        x[-1] = x[-2] = 0。2^bを法とし、-2^(b-1)..2^(b-1)-1で表す
       z[i] = 2·d[i]          d[i] >= 0
              -2·d[i] - 1     d[i] < 0
f32:   z[i] = x[i]の32ビットをそのまま整数と見た値
並び:  すべてのzの一番下のバイト、次に2番目のバイト、…、最後に一番上のバイト
```

Hostは次の順に変換する(MUST)。計算は64ビットの浮動小数点で行い、最後に32ビットに丸める。

1. 16ビット整数は32768で、24ビット整数は8388608で割る。
2. 音のサンプルレート`from`が曲の`to`と違うとき、次の窓付きsincで変換する。同じなら何もしない。

```text
step = from / to
cut  = min(1, to / from) · 0.97
wide = ceil(16 / cut)
長さ  = floor(length / step)
y[j] = Σ x[k] · sinc(j·step - k) · (0.5 + 0.5·cos(π·(j·step - k) / wide))
       kは floor(j·step) - wide + 1 から floor(j·step) + wide まで。範囲の外のxは0
sinc(d) = sin(π·d·cut) / (π·d)      d = 0ではcut
```

3. `gain_count`が1以上なら、`y[j]`に`10^(g/20)`を掛ける。`g`は、`gain[]`を位置`j / to · gain_hz`で直線補間した値とし、最後の値より後ろでは最後の値とする。

変換した後の音が、§31.16の`audio`と`lead`になる。長さと有限の値の条件は、変換した後の音で確かめる。

### 知らせ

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

## 71.9 ほかの端末からの接続

ほかの端末のHostは、WebRTCのDataChannelでサーバーとつながる。つなぐための情報は、**仲介サーバー**(§71.10)を通して受け渡す。音、曲、ファイルは仲介サーバーを通らない。

仲介サーバーは信用しない。読まれても、書き換えられても、使い回されても、知らない相手とつながってはならない(MUST NOT)。

### 鍵

値は、特に書かないかぎり、暗号用の乱数で作る。

| 名前 | 大きさ | 持つもの | 使い道 |
|---|---|---|---|
| 部屋の秘密 | 32バイト | サーバー | 部屋の主であることを、仲介サーバーに示す |
| 部屋のID | 32バイト | すべて | `SHA-256("soraoto link room" ‖ 部屋の秘密)` |
| QRの秘密 | 16バイト | サーバー、QRを読んだ端末 | 最初の端末の登録。5分で切れる |
| 登録用の鍵 | 32バイト | サーバー、登録した端末 | 同じ利用者の、別の端末の登録 |
| 端末の鍵 | 32バイト | サーバー、その端末 | ふだんの接続 |

```text
GrantV1        { device: Bytes(16), key: Bytes(32) }
RegistrationV1 { room: Bytes(32), key: Bytes(32), generation: UInt32, name: String }
RelayV1        { servers: List<{urls: List<String>, username, credential: String?}>, until: Int64?, reason: String? }
```

- Hostは、`RegistrationV1`を、利用者自身のアカウントで同期してよい。`GrantV1`、WebSocketの鍵(§71.1)、`RelayV1`、QRの秘密は、同期してはならない(MUST NOT)。
- 同じ部屋の`RegistrationV1`が2つあるとき、`generation`の大きい方を使う。
- サーバーは、端末の許可を取り消すたびに、登録用の鍵を作り直し、`generation`を1つ増やす(MUST)。
- 取り消した端末が同期のアカウントを使い続けられるなら、書き換えられた`RegistrationV1`を読んで登録し直せる。Hostは、取り消す画面でこのことを示す(MUST)。

### 仲介サーバーを通した握手

端末とサーバーは、次の順に話す。値はすべてCBORとする。

1. 端末は`KnockV1`を送る。
2. サーバーは`{nonce: Bytes(16)}`を返す。断るときは`{refuse: String}`を返す。
3. ここから後の内容は、すべて暗号化する。端末は`{name: String}`を送る。サーバーは、これを復号できたことで、端末が鍵を持つと確かめる。
4. サーバーは`{relay: RelayV1}`を返す。断るときは`{refuse: String}`を返す。
5. 端末は`{offer: String}`を、サーバーは`{answer: String}`を送る。どちらもSDPである。
6. どちらも、見つけた接続先を`{candidate: String}`で、終わりを`{candidate: null}`で送る。集め終わるのを待ってはならない(MUST NOT)。

```text
KnockV1 {
    version: 1
    kind: "pair" | "registration" | "device"      使う鍵
    device: Bytes(16)?                            deviceのときだけ
    nonce: Bytes(16)
}
```

暗号は次とする。

```text
鍵の元   = HKDF-SHA-256(ikm = 使う鍵, salt = 端末のnonce ‖ サーバーのnonce,
                        info = "soraoto link 1 " ‖ kind ‖ 部屋のID ‖ device, 64バイト)
端末の送る鍵     = 初めの32バイト
サーバーの送る鍵 = 残りの32バイト
内容     = AES-256-GCM(鍵, IV = u32 0 ‖ u64 番号, 追加のデータなし)。16バイトの印を後ろに付ける
番号     = 向きごとに0から1つずつ増える
```

- 文字列はUTF-8とし、`device`がないときは何も足さない。`‖`はつなげることを示す。
- 復号できない内容が1つでも届いたら、その握手をやめる(MUST)。
- 暗号化されていない`refuse`は、仲介サーバーにも作れる。Hostは、理由として示してよいが、保存した鍵を消してはならない(MUST NOT)。
- サーバーが同時に受ける握手は4つまで、1つの握手は30秒までとする。
- `refuse`は`"unknown"`(知らない鍵)、`"busy"`(ほかの端末を登録している、または握手が多すぎる)、`"full"`(つないでいる端末が多すぎる)、`"version"`とする。`"full"`は暗号化して返す。

例(16進)。連番は、1バイトずつ1増える。

```text
部屋の秘密          00から始まる32バイトの連番
部屋のID            c7c394c093f898fcfba975f604cf5b54
                    f6bc997bd36add8303975415171c790c
端末の鍵            40から始まる32バイトの連番
device              80から始まる16バイトの連番
端末のnonce         a0から始まる16バイトの連番
サーバーのnonce     b0から始まる16バイトの連番
端末の送る鍵        5a080faa33f8a249601f7cace34821df
                    a254cb857a7ed55215875400b40ca96a
サーバーの送る鍵    79865e32473f031d7576145de038b2fb
                    4e9d1e6bfd237bf585507356a261c1b4
内容                a1646e616d65666950686f6e65        {name: "iPhone"}
端末から、番号0     88e8931c8b9ed72d0c71a176efcc076a
                    92e89f2f11d759bbe754439011
端末から、番号1     03c9d7e6bfda1b2371bc498443b6851a
                    0822e70169d0fb6f80c3708ba1
```

### 回線

- 端末は、`line`という名前の、順序を守り必ず届くDataChannelを1本だけ作る。
- どちらの側も、DTLSの相手の証明書を、暗号化して受け取ったSDPのfingerprintと比べる(MUST)。これで回線の相手が、握手の相手と同じだと分かる。回線の`HELLO`には`key`を付けない。
- サーバーは、IPv4とIPv6の両方で接続先を集める。
- 1つのメッセージは、頭を含めて16 KiB + 16バイトまでとする。DataChannelに預けて送り終わっていない量を256 KiBまでとし、超えたら待つ(MUST)。`CANCEL`などが後ろで待たされないようにするためである。
- Hostは15秒ごとに`PING`を送る。サーバーは、開いてから10秒の間`HELLO`が来ない回線と、45秒の間何も届かない回線を閉じる。
- 同時につなげる端末は5台までとし、WebSocketの回線は数えない。同じ端末の新しい回線は、古い回線を置き換える。

### 登録

- サーバーは、`https://soraoto.app/#pair=1.<部屋のID>.<QRの秘密>`をQRで示す。どちらも、詰め文字のないbase64urlとする。サイトのアドレスは設定で変えられる。
- Hostは、読んだ値をすぐにアドレスから消し、履歴に残さない(MUST)。
- Hostは、このURLを開いただけでつないではならない(MUST NOT)。利用者が、つなぐことを1回操作してから始める。Hostの中のカメラで読んだときは、読むことをその操作とする。
- `pair`か`registration`の鍵でつないだ回線では、`HELLO`の答えに`grant`と`registration`を付ける。Hostは両方を保存してから`CONFIRM`を呼ぶ。サーバーは、`CONFIRM`まで、`HELLO`、`CONFIRM`、`PING`のほかに答えない。
- サーバーは、`CONFIRM`を受けて初めて、端末を登録し、QRの秘密を使用済みにする(MUST)。その前に回線が切れたら、渡した`grant`を捨て、期限の中ならQRの秘密をもう一度受け付ける。
- QRの秘密を同時に使える回線は1つとする。登録したことは、PCの利用者に知らせる。
- `device`の鍵でつないだ回線でも、`HELLO`の答えに今の`registration`を付ける。Hostは、同期している内容が古ければ書き換える。
- サーバーは、180日つながらない端末を消す。

### 中継

直接つながらないときは、TURNの中継を使う。中継を使うのは端末だけとし、サーバーはSTUNだけを使う。

- `RelayV1`の`servers`には、使えるSTUNとTURNを入れる。TURNを使えないときは、STUNだけを入れ、`reason`を付ける。直接の接続は、それでも試す。
- `reason`は`"none"`(登録コードがない)、`"code"`(登録コードの上限)、`"total"`(全体の上限)、`"stopped"`(止められている)、`"unknown"`(使用量が分からない)、`"unreachable"`(仲介サーバーにつながらない)とする。
- `until`は、認証情報の期限とする。Hostは、期限の15分前に`RENEW_ICE`で新しい`RelayV1`を受け取り、接続に設定し、接続先を集め終わったSDPで`RESTART_ICE`を呼ぶ。回線は切れない。
- 新しい認証情報を受け取れないとき、Hostは理由と、中継が間もなく終わることを示す。直接の接続は続く。

## 71.10 仲介サーバー

仲介サーバーは、部屋の主(音源サーバー)と端末の間で、握手の内容を受け渡す。内容を読もうとせず、保存も記録もしない(MUST NOT)。

回線は`wss://link.soraoto.app/v1/rooms/<部屋のID>`のWebSocketとし、部屋の主は後ろに`/owner`を付ける。部屋のIDはbase64urlとする。アドレスは設定で変えられる。

端末の回線では、バイナリメッセージ1つが、握手の内容1つである。仲介サーバーは、主がいないときは`4404`で、主が端末を断ったときは`4403`で、量の制限を超えたときは`4429`で閉じる。

主の回線では、CBORの次の値を送る。

| 向き | 値 | 意味 |
|---|---|---|
| 主から | `{own: Bytes(32)}` | 最初のメッセージ。部屋の秘密。IDと合わなければ`4401`で閉じる |
| 主へ | `{ready: {relay: String?}}` | 部屋の主と認めた。`relay`は、中継を使えない理由(§71.9)。使えるときは`null` |
| 主へ | `{joined: UInt32}` | 端末が来た。値は、この回線の中での端末の番号 |
| 両方 | `{peer: UInt32, data: Bytes}` | 端末との内容 |
| 両方 | `{left: UInt32}` | 端末が去った、または主が端末を断った |
| 主から | `{relay: UInt32}` | 中継の認証情報を求める。値は、主が決める番号 |
| 主へ | `{relay: UInt32, value: RelayV1}` | その答え |
| 主から | `{code: String}` | 登録コードを使う |
| 主へ | `{code: Bool, reason: String?}` | 登録できたか。`reason`は`"wrong"`、`"used"`、`"expired"`、`"many"` |

- 同じ部屋に新しい主が来たら、前の主を`4409`で閉じる。閉じられた主は、利用者が求めるまでつなぎ直さない(MUST NOT)。
- 生存確認は、文字の`ping`に`pong`で答える。
- 1つのメッセージは64 KiBまで、1つの部屋で待てる端末は8つまで、1つの端末の回線は60秒までとする。
- 仲介サーバーは、部屋の主が求めたときだけ、認証情報を発行する(MUST)。期限は1時間とする。登録コードのない部屋には、TURNの認証情報を発行してはならない(MUST NOT)。
- 音源サーバーは、登録した端末があるとき、QRを出している間、登録コードを使うとき、中継の状態を確かめるときだけ、仲介サーバーにつなぐ(MUST)。
