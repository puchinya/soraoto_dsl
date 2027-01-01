# 紹介ページと公開

`public/`は、アプリの紹介ページである。ビルドは要らない。`ja/`と`en/`に同じ内容の日本語版と英語版があり、直すときは両方を直す。`index.html`は共通の入口で、ブラウザの言語が日本語なら`/ja/`、ほかは`/en/`へ移す。JavaScriptがなくても、説明と、両方の言語、規約、プライバシーポリシーへのリンクが読める。内容は[マニュアル](../web-player/manual/ja/)に合わせ、対応ブラウザ、できないこと、音源サーバーの版が変わったら、ここも直す。

## 画面の図

`public/images/`の図は、Web Playerの実物の画面である。英語版の図は`public/images/en/`に同じ名前で置き、英語の画面で撮る。画面が変わったら撮り直す。`app`、`export`、`phone-*`は、付属の曲「Blue Hour Signal」を開いて2倍の解像度で撮り、WebPにする。

| ファイル | 画面 | 大きさ(px) |
|---|---|---|
| `app.webp` | コンピューターの全体。ソース、セクション、ピアノロールを並べる | 2000×1250 |
| `export.webp` | 「トラックをオーディオで書き出す」の窓 | 1440×1236 |
| `phone-sections.webp`、`phone-notes.webp`、`phone-mixer.webp` | スマートフォンのセクション、ピアノロール、ミキサー | 780×1600 |
| `mixer.webp`、`soraotosynth.webp` | マニュアルの図`mixer.webp`と`device-soraotosynth.webp`の写し(`web-player/manual/figures/`の`ja/`と`en/`) | 元と同じ |

## 公開する場所

| 場所 | 内容 | 公開の時期 |
|---|---|---|
| `https://dev.soraoto.app` | [Web Player](../web-player/README.md)(開発用) | `main`へのpushのたび |
| `https://wwwdev.soraoto.app` | 紹介ページ(開発用) | `main`へのpushのたび |
| `https://soraoto.app` | Web Player(本番) | 手動 |
| `https://www.soraoto.app` | 紹介ページ(本番) | 手動 |
| `https://linkdev.soraoto.app` | [仲介サーバー](../link/README.md)(開発用) | `main`へのpushのたび |
| `https://link.soraoto.app` | 仲介サーバー(本番) | 手動 |
| `https://linkdev-admin.soraoto.app` | [中継の管理画面](../link/README.md#登録コードの管理)(開発用) | `main`へのpushのたび |
| `https://link-admin.soraoto.app` | 中継の管理画面(本番) | 手動 |

GitHub Actionsの[`publish`](../.github/workflows/publish.yml)が、CloudflareのWorkersへ公開する。Web Playerと紹介ページは静的ファイルだけである。場所の設定は[`web-player/wrangler.jsonc`](../web-player/wrangler.jsonc)と[`wrangler.jsonc`](wrangler.jsonc)にある。検索エンジンへの対応は[下](#検索エンジン)にある。

新しいバージョンを出すときは、[リリースの手順](../docs/standard/release-procedure.md)に従う。本番は、GitHubの画面のActions → publish → Run workflowで、`main`を選んで公開する。次のコマンドでもよい。

```bash
gh workflow run publish.yml --ref main
```

## 初めの準備

GitHubのリポジトリに、次を登録する。

| 種類 | 名前 | 内容 |
|---|---|---|
| Secret | `CLOUDFLARE_API_TOKEN` | Cloudflareの「Edit Cloudflare Workers」のひな形で作るAPIトークン。対象は、このアカウントと`soraoto.app`だけにする。[仲介サーバー](../link/README.md#初めの準備)のために、D1の編集の権限を加える |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | CloudflareのアカウントID |

### Google Driveの値

[Google Driveとの同期](../web-player/README.md#google-driveとの同期)のクライアントIDとAPIキーは、本番用と開発用で違う。リポジトリの変数ではなく、GitHubの画面のSettings → Environmentsで、次の2つのEnvironmentの変数に登録する。なくても公開できる。

| Environment | `GOOGLE_CLIENT_ID`と`GOOGLE_API_KEY` | 使われる場所 |
|---|---|---|
| `production` | 本番用のプロジェクトの値 | `https://soraoto.app` |
| `dev` | 開発用のプロジェクトの値 | `https://dev.soraoto.app` |

同じ名前の変数がリポジトリにもあると、Environmentにないときに、そちらが使われる。取り違えを防ぐため、Environmentに登録したら、リポジトリの変数からは消す。

## 検索エンジン

| 場所 | 扱い |
|---|---|
| 開発用の2か所 | 検索結果に載せない。[`web-player/scripts/files.ts`](../web-player/scripts/files.ts)と[`public/_headers`](public/_headers)が、すべての応答に`X-Robots-Tag: noindex`を付ける |
| 本番の2か所 | 検索結果に載せる。どちらにも`robots.txt`と`sitemap.xml`がある |

- Web Playerの`robots.txt`と`sitemap.xml`は、ビルドが[`scripts/search.ts`](../web-player/scripts/search.ts)で作る。マニュアルのページを足すと、サイトマップにも入る。
- 紹介ページのものは`public/`にある。ページを足したら、`sitemap.xml`にも足す。
- 開発用でも`robots.txt`で拒否しない。拒否すると、検索エンジンが`noindex`を読めず、URLだけが検索結果に載ることがある。

本番を初めて公開した後に、所有者が1回だけ次を行う。

1. [Google Search Console](https://search.google.com/search-console)で、ドメイン`soraoto.app`をプロパティとして追加し、示されたTXTレコードをCloudflareのDNSに加えて確認する。
2. 「サイトマップ」で`https://soraoto.app/sitemap.xml`と`https://www.soraoto.app/sitemap.xml`を送信する。
3. [Bing Webmaster Tools](https://www.bing.com/webmasters)で、Search Consoleから取り込む。
