# Soraoto DSL Web Reference Player

Soraoto DSL Draft v0.5の、ブラウザ用の参照実装。

## 実行

HTTPで開く。`file://`では動かない。先に、リポジトリの最上位で再生エンジンをビルドする([必要なもの](../engine/README.md))。

```bash
node engine/build.ts
```

次からは`web-player/`で行う。初めに、ライブラリを入れる。

```bash
npm ci
```

```bash
npm run dev
```

`http://localhost:5173/`を開く。

配布用の出力は次で作る。

```bash
npm run build
```

```bash
npm run preview
```

`npm run build`は、エンジンのビルド、型の検査、ファイルのまとめを順に行う。`dist/`を配る。JSの名前とWASMのURLは内容から決まるため、版の違うファイルがキャッシュで混ざらない。ライセンス、サードパーティライセンス、利用規約、プライバシーポリシーのページは、`legal/`の文章から作る。サードパーティの一覧は、含まれるライブラリからビルドのたびに作る。保存、通信、含む素材を変えたら、`legal/`も直す。

### 配布先の条件

再生と音声の書き出しには、HTTPS(または`localhost`)が必要である。複数のスレッドで計算するために、**すべての応答**に次のヘッダーを付ける。

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

ただし`signin.html`には、この2つを**付けない**。Googleのサインインの窓とやり取りするためである。

ヘッダーを設定できない配布先(GitHub Pagesなど)では、1つのスレッドで計算する。機能は同じだが、同時に鳴らせる音の量が少なく、操作の反応が遅い。HTTPSでないときと、ブラウザに必要な機能がないときは、画面の下に理由を示し、再生と音声の書き出しを使えなくする。編集とMIDIの書き出しは使える。`npm run dev`と`npm run preview`のサーバーは、このヘッダーを付ける。

`dist/_headers`は、同じヘッダーをCloudflareで付ける設定である。`soraoto.app`への公開は[`../site/README.md`](../site/README.md)にある。

### アプリとして入れる

`dist/`はPWAで、対応するブラウザから端末に入れられる。通信できないときの動作と更新は[仕様](docs/specs/app-behavior.md)にある。`npm run dev`ではService Workerを使わない。

### Google Driveとの同期

使うには、公開する人が次を準備する。準備しなくても、ほかの機能は使える。

Google Cloudのプロジェクトは、本番用と開発用に分ける。Googleの[OAuthポリシー](https://developers.google.com/identity/protocols/oauth2/policies)が、本番のアプリに求めている。次の手順を、それぞれのプロジェクトで行う。

| | 本番用 | 開発用 |
|---|---|---|
| 公開する場所 | `https://soraoto.app`だけ | `https://dev.soraoto.app`と`http://localhost:5173` |
| 公開ステータス | 本番環境 | テスト |
| 審査 | [申請する](#本番用の審査) | しない。使う人をテストユーザーに登録する |

- 本番用に、`localhost`と開発用の場所を加えない。
- 開発用の許可は7日で切れるので、そのたびにつなぎ直す。テストユーザーは100人まで登録できる。
- 2つは別のアプリとして扱われる。片方で保存した曲と設定は、もう片方には出ない。

1. Google Cloudでプロジェクトを作り、Google Drive APIを有効にする。
2. OAuthの同意画面に、`drive.file`と`drive.appdata`の権限を登録する。
3. 「ウェブ アプリケーション」のクライアントIDを作り、承認済みのJavaScript生成元に、上の表の公開する場所を加える。承認済みのリダイレクトURIには、同じ場所を、最後の`/`まで付けて加える(`https://soraoto.app/`など)。これがないと、つないだ端末で開いたときにGoogleのエラーのページで止まる。
4. クライアントIDを渡してビルドする。IDは秘密ではない。クライアントシークレットは使わない。

```bash
GOOGLE_CLIENT_ID=発行されたID npm run build
```

Google Driveのファイルを選べるようにするには、さらに次の準備が要る。

1. 同じプロジェクトで、Google Picker APIを有効にする。
2. APIキーを作る。アプリケーションの制限は「ウェブサイト」にし、上の表の公開する場所(`https://soraoto.app/*`など)と`https://docs.google.com/*`を加える。APIの制限は、Google Picker APIだけにする。
3. 環境変数`GOOGLE_API_KEY`で渡す。キーはページに載るので、上の制限を必ず付ける。公開のワークフローに渡す方法は、[`../site/README.md`](../site/README.md#google-driveの値)にある。

```bash
GOOGLE_CLIENT_ID=発行されたID GOOGLE_API_KEY=作ったキー npm run build
```

マイドライブに作るフォルダーの名前は、環境変数`GOOGLE_DRIVE_FOLDER`で渡す。渡さなければ「Soraoto」になる。開発用では`Soraoto-dev`を渡し、本番のフォルダーと見分けられるようにする。公開のワークフローは、`dev.soraoto.app`にこの名前を渡している。名前を使うのは、フォルダーを作るときと画面の文だけである。アプリは作ったフォルダーを名前では探さないので、すでにあるフォルダーは、Google Driveで名前を変えてもそのまま使える。

```bash
GOOGLE_CLIENT_ID=開発用のID GOOGLE_API_KEY=開発用のキー GOOGLE_DRIVE_FOLDER=Soraoto-dev npm run dev
```

#### 本番用の審査

求める権限は`drive.file`と`drive.appdata`だけで、どちらもGoogleの分類で[「非機密」](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)である。ブランドの確認を受ける。機密や制限付きの権限のための審査は要らない。

1. [Google Search Console](https://search.google.com/search-console)で、本番用のプロジェクトの所有者か編集者のアカウントを使い、`soraoto.app`の所有を確認する。
2. 同意画面に、アプリ名、ロゴ、連絡先、承認済みドメイン`soraoto.app`、ホームページ`https://www.soraoto.app/`、プライバシーポリシー`https://soraoto.app/privacy/`、利用規約`https://soraoto.app/terms/`を入れる。ホームページのリンクも、プライバシーポリシーと同じURLにする。`/privacy/`と`/terms/`は、見る人のブラウザに合わせて日本語か英語のページへ移る。審査ではこれらのページが見られるので、先に[本番へ公開](../site/README.md#公開する場所)しておく。
3. 公開ステータスを「本番環境」にし、確認を申請する。

### AIエージェントから使う(WebMCP)

対応するブラウザでは、AIエージェントが、曲を読む、作る、直す、鳴らすツールと、音源やエフェクトの説明を読んで使うツールを使える。動作は[仕様](docs/specs/agent-behavior.md)にある。

手元のChromeで試すには、`chrome://flags/#enable-webmcp-testing`を有効にする。公開した場所で、フラグなしで使えるようにするには、公開する人が次を行う。

1. [Chromeのオリジントライアル](https://developer.chrome.com/origintrials/#/register_trial/4163014905550602241)に、公開する場所ごとに登録する。
2. 受け取ったトークンを、空白で区切って環境変数`ORIGIN_TRIAL_TOKENS`に入れ、ビルドする。GitHub Actionsでは、同じ名前のリポジトリ変数に入れる。トークンはページに載るもので、秘密ではない。期限が来たら取り直す。

## ソースと実行時のデータ

コンパイラ([`../engine/compiler/`](../engine/README.md))がブラウザの中で動き、DSLのソースからコンパイル済みの曲と、エンジンへ渡す`plan`をメモリ上に作る。どちらも一時的な実行時のデータで、保存形式ではない。ソースを読み直すと作り直す。再生は[`../engine/`](../engine/README.md)の再生エンジンが行う。

再生中もソースを編集できる。画面の操作はすぐに、入力は0.3秒止まるか`Ctrl`+`Enter`(macOSは`Command`+`Enter`)で、鳴らしたまま反映する。誤りがあれば位置と内容を画面の下に示し、誤りのない部分を鳴らし続ける。

曲、共有モジュール、`Plugins`フォルダの中身、設定、履歴は、ブラウザのIndexedDB(`soraoto`)に入れる。選んだ画面の言語(`soraoto.language`)と、保存領域を使ったことの印(`soraoto.storage`)は、`localStorage`に入れる。コンパイルした曲、グラフ、Pluginの状態は、保存も復元もしない。詳しくは[保存と同期の仕様](docs/specs/storage-sync-behavior.md)にある。

## マニュアル

原稿は`manual/ja/`と`manual/en/`にある。書き方と仕組みは[マニュアルの設計](docs/design/manual-design.md)にある。`npm run dev`では`/manual/ja/`で確かめられ、読み込み直すと原稿の変更が反映される。

画面が変わったら、図を撮り直す。エンジンのビルドと、PlaywrightのChromiumが要る。名前を付けると、その図だけを撮る:

```bash
npm run figures -- drums volume
```

## 更新履歴

原稿は`changelog/ja.md`と`changelog/en.md`にある。先頭のバージョンだけがアプリに入り、すべては公開ページ`/changelog/`に出る。[書き方](../docs/standard/changelog-rules.md)と[リリースの手順](../docs/standard/release-procedure.md)に従う。

ようこそ画面から開く紹介ページは、ビルドのときの環境変数`INTRODUCTION_SITE`で変える。なければ本番の`https://www.soraoto.app`を使う。公開のワークフローは、`dev.soraoto.app`に`https://wwwdev.soraoto.app`を渡している。

## 文書

- Web Playerの外部動作と対応範囲: [`docs/specs/README.md`](docs/specs/README.md)
- Web Playerの構造: [`docs/design/README.md`](docs/design/README.md)
- 移植可能なSoraoto DSLとPluginの規範仕様: [`../docs/specs/soraotoDSL/README.md`](../docs/specs/soraotoDSL/README.md)

## 検証

型の検査と、画面を使わない試験:

```bash
npm run check
```

```bash
npm test
```

`npm test`は約90秒かかり、その大部分は収録曲を描画する2つの試験である。音に関わらない変更の途中では、描画を除いた`npm run test:quick`で足りる。描画だけは`npm run test:sound`で行う。CIは両方を行う。

AIによる作曲を、WebMCPの変更の前後で比べる道具は`bench/`にある。手で動かし、CIでは仕組みだけを試す([ベンチマークの設計](docs/design/agent-benchmark-design.md))。

実際のブラウザでの試験は、`npm run build`で作った`dist/`を使う。初めに`npx playwright install`でブラウザを入れる。画面の試験は音を鳴らさない:

```bash
npm run test:screen
```

これはChromiumだけで行う。`npm run test:browser`は、再生も含めて、手元の全ブラウザで行う。Chromeそのものでの画面の試験は、GitHub Actionsだけで行う。

再生の試験は、音量を0にして曲を鳴らし、鳴らしたまま編集する。`play-firefox`もある:

```bash
npm run test:browser -- --project=play-chrome
```

音源サーバー([仕様の§71](../docs/specs/soraotoDSL/spec/12-sound-server.md))の試験は、隣のフォルダに[`soraoto_sound_server`](https://github.com/puchinya/soraoto_sound_server)があり、`cargo build`と`cargo build --release`を済ませているときだけ動く。音は鳴らさない。`server-firefox`もある:

```bash
npm run test:browser -- --project=server
```

スマートフォンからの接続の試験は、さらに`link/`で`npm ci`を済ませておく。仲介サーバーもこのPCで動かすので、外とは通信しない。`phone-firefox`と`phone-webkit`もある:

```bash
npm run test:browser -- --project=phone
```

ページが使う仲介サーバーは、ビルドのときの環境変数`LINK_BROKER`で変える。なければ本番の`wss://link.soraoto.app`を使う。開発用のサイトは、公開のときに開発用のものを入れる。

試験は5391番のポートを使う。ほかの作業と重なるときは、環境変数`PLAYER_TEST_PORT`で変える。

収録曲のミックスは、音を鳴らさずに測れる。曲とセクションごとのラウドネス、ピーク、左右の広がり、帯域の割合を表示する。`--tracks`はトラックごとの音量を加え、`--wav=フォルダ`はWAVを書き出す。`--edits`は、編集してからコンパイルが終わるまでの時間だけを測る:

```bash
node scripts/measure.ts --tracks public/songs/jpop-blue-hour-signal.soraoto
```

再生エンジンと同梱の音源の試験は、[`../engine/README.md`](../engine/README.md)にある。

時間のかかる確認は2つあり、GitHub Actionsの`acceptance`で実行する。手で始めるほか、PRがブラウザの試験か、再生するコード(`src/core/audio.ts`、`session.ts`、`player.ts`など、と`engine/host/`)を変えたときに動く。

- `node scripts/verify-songs.ts [曲のID…]`: 曲の全体を1、2、4 Workerと分離メモリで描画し、全サンプルの一致を確かめる。1曲に数分かかる。GitHub Actionsでは代表の4曲だけを調べる。
- 再生の試験: ChromeとFirefoxで行う。音切れの数は表示するだけで、合否には使わない。Safariは、手元のmacOSとiOSシミュレーターで同じ操作をして確かめる。

`dist/`とリポジトリの`build/`は、生成した出力である。
