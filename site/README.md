# 紹介ページと公開

`public/`は、アプリの紹介ページである。今は仮の内容を置いている。ビルドは要らない。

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

本番は、GitHubの画面のActions → publish → Run workflowで、`main`を選んで公開する。次のコマンドでもよい。

```bash
gh workflow run publish.yml --ref main
```

## 初めの準備

GitHubのリポジトリに、次を登録する。

| 種類 | 名前 | 内容 |
|---|---|---|
| Secret | `CLOUDFLARE_API_TOKEN` | Cloudflareの「Edit Cloudflare Workers」のひな形で作るAPIトークン。対象は、このアカウントと`soraoto.app`だけにする。[仲介サーバー](../link/README.md#初めの準備)のために、D1の編集の権限を加える |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | CloudflareのアカウントID |
| Variable | `GOOGLE_CLIENT_ID` | [Google Driveとの同期](../web-player/README.md#google-driveとの同期)のクライアントID。なくても公開できる |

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
