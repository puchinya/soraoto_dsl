# リリースの手順

Soraotoの新しいバージョンを本番(`soraoto.app`)で公開するときの手順である。更新履歴を書き、タグを打ち、パイプラインで公開する。公開の仕組みと初めの準備は[`site/README.md`](../../site/README.md)にある。

本番の公開は、所有者が決める。AIエージェントは、所有者の指示なしにタグを打ったり、本番を公開したりしない。

## 1. バージョンを決める

| 上げる所 | 例 | 使うとき |
|---|---|---|
| 3つ目 | 0.1.0 → 0.1.1 | ふだんのリリース |
| 2つ目 | 0.1.1 → 0.2.0 | 大きな機能を加えた、または今までの曲や使い方に影響する変更がある |

前のリリースからの変更は、次で一覧できる。

```bash
git log --first-parent --oneline "$(git describe --tags --abbrev=0 origin/main)"..origin/main
```

## 2. 更新履歴を書く

リリース用のブランチで行い、PRにして`main`へ入れる。

1. `web-player/`で、`package.json`と`package-lock.json`のバージョンを上げる。

   ```bash
   npm version 0.1.2 --no-git-tag-version
   ```

2. `web-player/changelog/ja.md`と`en.md`の先頭に、新しいバージョンを足す。書き方は[更新履歴の書き方](changelog-rules.md)に従う。
3. 確かめる。

   ```bash
   npm run check && npm test && npm run build
   ```

4. PRを`main`へマージする。公開する日がずれたら、更新履歴の日付を直してから進む。

## 3. 開発版で確かめる

`main`に入ると、`publish`が開発版(`https://dev.soraoto.app`)へ自動で公開する。終わったら、次を確かめる。

- [ ] `check`と`publish`が成功している
- [ ] ようこそ画面に、新しいバージョン番号と更新履歴が出る
- [ ] 過去の更新履歴のページが、日本語と英語で開く
- [ ] サンプル曲が再生できる

## 4. タグを打つ

確かめた`main`のコミットに、`v`とバージョン番号のタグを打つ。

```bash
git fetch origin
```

```bash
git tag -a v0.1.2 -m "Soraoto 0.1.2" origin/main
```

```bash
git push origin v0.1.2
```

公開したタグは、動かしたり打ち直したりしない。誤りがあれば、次のバージョンで直す。

## 5. パイプラインで公開する

`publish`を`main`で実行する。GitHubの画面のActions → publish → Run workflowでもよい。

```bash
gh workflow run publish.yml --ref main
```

`publish`は、タグではなく、実行したときの`main`の先頭を公開する。タグを打ってから公開が始まるまで、`main`にほかの変更を入れない。

## 6. 本番で確かめる

- [ ] `publish`が成功し、そのコミットがタグと同じである
- [ ] `https://soraoto.app`のようこそ画面に、新しいバージョン番号が出る
- [ ] 前のバージョンを使っていたブラウザで、更新の知らせとようこそ画面が1回だけ出る
- [ ] ようこそ画面から、本番の紹介ページ(`https://www.soraoto.app`)と更新履歴のページが開く
- [ ] サンプル曲が再生できる

問題があれば、`main`で直し、次のバージョンとして手順1からやり直す。
