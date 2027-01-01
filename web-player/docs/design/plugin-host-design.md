# プラグインの読み込み

プラグインの検査、実体化、実行、破棄は[再生エンジン](../../../docs/design/engine/playback-engine-design.md)が行う。Web Playerが受け持つのは、ファイルの取得と、メモリの種類の決定だけである。

## 取得

`src/core/modules.ts`が、モジュールを取得してコンパイルする。同梱の音源は名前から、曲が`import plugin`したものは、`id`だけなら`plugin:<id>`という名前で`Plugins`から、場所なら`songs/`からの相対のパスから決まる。同梱の音源と`Plugins/`のものは、[`Plugins`フォルダ](storage-sync-design.md#pluginsフォルダ)に保存した内容から作る。曲をコンパイルして初めて、どのPluginの情報が要るかが分かるため、足りないものを取得してから、もう一度コンパイルする(`src/core/song.ts`)。同じモジュールは1回だけコンパイルし、曲を替えても使い回す。取得に失敗した項目は、次の読み込みを妨げないように取り除く。

`.soraotoplug`の`/resources/`のファイルは、`Blob`のまま渡す。プラグインが求めた部分だけを、読むためのWorkerがメモリに載せる。

標準プラグインは、`.wasm`か`.soraotoplug`として配る。合成器を持つものは必ず`.soraotoplug`になり、合成器を持たないものもこの形にできる(SoraotoSynth)。一覧(`catalog.json`)の`file.form`がその形式を示す。

サイズが大きい任意のプラグイン(例: DiffSinger)は本体サイトへ同梱せず、同じサイトの`plugins/marketplace.json`に追加プラグイン一覧(`name`、`owner`、`plugins`配下にID、名前、表示名、説明、作者、版、大きさ、SHA-256、配布元`source`、ライセンス)を置く。GitHub ReleaseはCORSヘッダーを返さないため、Cloudflare Worker(`web-player/worker/index.ts`)および開発サーバーに`GET /plugins/marketplace/<sha256>`の中継経路を置き、`marketplace.json`に載っているSHA-256だけを中継する。利用者が「プラグイン」タブの「追加できるプラグイン」から選んだときに取得し、大きさとSHA-256を確かめて`Plugins`フォルダへ保存する。`src/core/plugin/plugins.ts`は、SHA-256が`catalog.json`または`marketplace.json`と一致するプラグインにだけ`renderer`を付けてエンジンへ渡し、一致しない経路では拒否する。

画面と案内の文章は一覧(`catalog.json`)の`texts`から出すので、プラグインの取得を待たない。画面が画像を使うもの(一覧の`pictures`)だけは、プラグイン本体のアーカイブを開いて画面を出す。

URLには識別子を付ける。識別子はエンジンのファイルの内容から作るため、変更したモジュールは必ず取得し直される。

## メモリの種類

同梱の音源は`shared`、ほかは`isolated`とする。`Plugins`から読んでも変わらない。理由は[`../specs/plugin-host-profile.md`](../specs/plugin-host-profile.md)にある。

## 音源サーバーの音の圧縮

規則は[§71](../../../docs/specs/soraotoDSL/spec/12-sound-server.md)の71.3、71.5、71.7、71.9にある。ここには実現の方法を書く。

```text
設定(LAN、インターネット) ┐
ROUTEの答え               ├→ server.ts: 今の音質 ─→ open(id, 用途) ─→ 合成器のid
codecs                    ┘                                             │
                                             rendered.ts: 音の鍵 ←──────┤
                                             remote.ts: 41か42 ←────────┘
```

- **音質:** `exact`、`opus128`、`opus96`の3つとし、この順に高い。`server.ts`が、経路、設定、`codecs`から今の音質を1つ決める。WebSocketと、`codecs`に`opus`のないサーバーでは、いつも`exact`とする。切れている間は、最後の音質を保つ。
- **用途:** `player.ts`の`sourcesOf`に、`playing`か`exact`を渡す。再生、先に作る処理、可逆を選ばない書き出しは`playing`、可逆を選んだ書き出しと、評価のための描画は`exact`とする。
- **鍵:** 音質を合成器の`id`の終わりに付ける。`exact`では何も付けない。`FarRenderer`に、代わりに使える音の`id`の一覧`also`を加え、今より高い音質のものを入れる。`rendered.ts`は、曲を用意するとき、`id`と`also`から作った鍵のうち、音がすでにあるものを使い、なければ`id`の鍵で頼む。このため、外へ出て不可逆に変わっても、可逆で受け取った音は取り直さない。
- **経路:** `server.ts`は、つないだとき、`iceTransport`の`selectedcandidatepairchange`、中継の認証情報を替えたとき、画面に戻ったとき、15秒ごとの`PING`のときに`ROUTE`を呼ぶ。イベントのないブラウザでも、15秒以内に気づく。音質が変わったときだけ`changed()`を呼び、曲の音源を開き直す。鳴っている音は、新しい音が届くまで残る。画面の「経路」も同じ値を示し、`link.ts`の`routeOf`はなくす。
- **復号:** `sound.ts`は`format` 4のとき、渡された関数でOgg Opusを復号する。Web Playerは、`soraoto-wasm-codecs`の`opus.wasm`を使うWorkerを渡す。WASMは、初めて要るときに取得する。`engine/host/`は、このパッケージに依存しない。
- **実体:** 音質ごとに合成器の実体を分ける。書き出しの間だけ、サーバーの実体が1つ増える。使わなくなって10秒で消える。
- **ためる長さ:** 自動は、届いた記録から決めるので変えない。計測からすすめる値は、音1秒の大きさを、今の音質のビットレートから見積もる。

音源サーバー(`soraoto_sound_server`)は、42を`line.rs`で受け、41と同じ鍵で保存した音を探すか作り、符号化して返す。`rtc.rs`の`route`は、`ROUTE`の条件どおりに経路を分けている。符号化にはlibopus(BSD)を使い、配布物のライセンス表示に加える。

## 音源サーバーでの音の確認

規則は[§71.7](../../../docs/specs/soraotoDSL/spec/12-sound-server.md)と[プレイヤーの動作](../specs/player-behavior.md)にある。ここには実現の方法を書く。

```text
押す、離す ─→ hear ─→ LiveNotes ─→ 37か43 ─→ 音源サーバー
                        │                      │
                        │        復号、サンプルレートの変換
                        │                      ↓
                        └─ 時計 ←── エンジン ←─ 輪のメモリ
                                    (エフェクト、音量) ─→ 出力
```

- **振り分け:** `listen.ts`は、押し続ける操作を`Session.press`へ渡す。`LivePlayer`(`core/live.ts`)は、トラックの音源のdescriptorに`renderer`と`realtime`があれば`LiveNotes`(`engine/host/live.ts`)で鳴らし、なければ長さの決まった試聴(`pitchTrial`)を鳴らす。`server:`の音源を使わないトラックは、初めから試聴にする。ドラムの行と、一覧の試聴は、いつも試聴とする。画面のボタンからの試し弾きは、離す操作が来ないので、秒数を付けて渡す。`LivePlayer`は、音源の用意ができてから数えて、その秒数で離す。
- **曲:** `audition.ts`の`liveTrial`で、トラックの音源、音量、定位、エフェクトを持つ、音符のない曲を作り、エンジンに読ませて1時間分再生する。音源に`live`を付けると、`rendered`の入力には、2秒の**輪のメモリ**を指す部分を、1時間分くり返して並べた一覧を渡す。エンジンは一覧のアドレスを読むだけなので、エンジンのABIとWASMは変えない。音は`Song.pour`で書き、書ける最初の位置を`Song.edge`で得る。
- **書く位置:** 輪には、エンジンが計算し終えた所より先にだけ書く。書いた音の先は、いつも0で埋めておき、間に合わなかった所を無音にする。エンジンは`setInteractive(true)`で先読みを約30 msに減らす。
- **先に頼む量:** 20 msの区画を、`往復時間 + ゆとり`の分だけ先に頼む。往復時間は、答えが届くまでの実測から決める。ゆとりは40 msから始め、間に合わなければ20 msずつ400 msまで増やす。間に合わない区画のない5秒ごとに20 msずつ減らし、20 msを下回らない。音の高さの変更と離鍵は、まだ頼んでいない最初の区画に入れる。
- **始まり:** 押したとき、ゆとりの分の区画をまとめて頼み、最初の答えが届いたら書き始める。それまでは頼み足さない。このため、最初の音までの時間は、`往復時間 + 音源が作る時間 + エンジンの先読み`になる。
- **実体:** `Remote.make`に処理モードを渡せるようにし、`realtime`の実体を1つだけ持つ。対応した音源のピアノロールを開いて、試聴の設定がオンで、回線がつながっているときに用意する。トラックか、枠のファイル、ステートが変われば作り直し、パラメータだけなら次の区画で送る。60秒使わないか、ピアノロールを閉じるか、再生を始めたら消す。
- **終わり:** 押している音がなくなり、届いた区画が0.5秒続けて無音になるか、離してから10秒たったら、`STOP_PROCESSING`と`DEACTIVATE`を呼び、曲を止める。
- **サンプルレート:** 可逆では、実体をエンジンのサンプルレートで作る。不可逆では48 kHzで作り、違うときは§71.5の式で、区画をまたいで続けて変換する。
- **復号:** 流れるOpusのため、`soraoto-wasm-codecs`に、Oggを使わずパケットを1つずつ復号する関数を加える。ブラウザの`AudioDecoder`は、対応していないブラウザがあり、遅れも決まらないので使わない。
- **送る順:** `Line`は、待っている内容の中で37と43を先に出す。処理している実体がある間、`ROOM`を32 KiBにする。WebSocketでは、順番だけを変える。

音源サーバー(`soraoto_sound_server`)では、次のようにする。

- **モード:** VST3とAudio Unitのdescriptorの`process_modes`を`["offline", "realtime"]`にする。`CONFIGURE`の`process_mode`で、Audio Unitの`kAudioUnitProperty_OfflineRender`と、VST3の`processMode`を決める。VOICEVOXとUTAUは`["offline"]`のままとする。descriptorを保存している一覧は、形の番号(`CACHE_SCHEMA`)を上げて作り直す。
- **43:** `line.rs`が受け、`bitrate`を外して37として音源のプログラムへ渡し、答えのmainの出力を符号化する。符号器は実体ごとに持ち、`START_PROCESSING`で初めに戻す。音源のプログラムは、圧縮のことを知らない。
- **できた音:** `shelf.rs`の`Sounds`を、メモリの置き場に替える。端末の`id`ごとに、鍵、圧縮した内容、使った順を持つ。持つ形は、並べ替えてdeflateした`PACKED`の内容で、WebRTCの41へは、展開も圧縮もせずにそのまま送る。WebSocketの41と、42では、展開して並べ替えを戻す。小さくならない音は、そのままの形で持つ。
- **設定:** `config.yaml`に`sound_memory_mb`(500)と`devices`(2)を加え、トレイの設定の画面で選べるようにする。上限の最大は、起動したときのPCのメモリから計算する。`config.yaml`の値が範囲の外なら、最も近い値を使う。

## エンジンの使い回し

エンジンのモジュールは、サンプルレートごとに1回だけ用意する。Workerとメモリは曲ごとに作り、曲と一緒に破棄する。
