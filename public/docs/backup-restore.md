# 復元手順

この手順はアプリの管理者が行う。バックアップは帳簿(利用者)ごとに1つのJSONファイルで、訂正・取消の履歴を含めて帳簿全体を復元できる。

## 1. 保存先

| 保存先 | 目的 | 頻度 |
|---|---|---|
| Cloudflare Workers KV | データの破損や書き換えに気づき、直近の状態に戻す | 毎日 3:15 に自動 |
| Google Driveの「青色帳簿バックアップ」フォルダー | 帳簿とKVがあるCloudflareのアカウントごと使えなくなったときに備える | 毎月1日に自動 |

変更がないときは、新しいファイルを作らない。Google Driveのフォルダーは共有しない。

KVのファイルは次のコマンドで取り出す。帳簿2以降は、`backups/` を `ledgers/2/backups/` のように変える。

```
npx wrangler kv key list --binding BACKUP --remote --prefix backups/
npx wrangler kv key get --binding BACKUP --remote "〔ファイル名〕" > ledger.json
```

ファイルが壊れていないかは、次のコマンドで確認できる。

```
npm run backup:verify -- ledger.json
```

## 2. 復元

入力の誤りは、復元ではなくアプリの訂正・取消で直す。D1のTime Travel機能は、訂正・取消の履歴が消えるため使わない。

データベースが壊れたときは、元のデータベースを残したまま、新しいデータベースに復元する。

1. 新しいデータベースを作り、表示されたIDと名前を `wrangler.jsonc` に書く

```
npx wrangler d1 create aoiro-ledger-2
npm run migrate:remote
```

2. `wrangler.jsonc` の変更を `main` に入れて公開する
3. アプリの「利用者」画面で、元と同じ帳簿番号になる順に利用者を登録する
4. 帳簿ごとに復元する。最後の数字は帳簿番号

```
npm run restore:sql -- ledger.json restore.sql 1
npx wrangler d1 execute DB --remote --file restore.sql
```

5. 仕訳の件数と残高を確認し、バックアップより後の仕訳を入力し直す
6. 復元した日時と理由を記録し、`restore.sql` を削除する

## 3. 控えと一致しないとき

アプリは、操作ログが後から書き換えられていないかを、KVとブラウザの控えで確かめている。一致しないと「バックアップ」画面に警告が出る。

1. 警告を解除する前に、今の内容と、変わる前のバックアップを用意する。今の内容は、本人が「帳簿データの控え」画面で書き出す
2. 次のコマンドで比べる。違いがあれば、最初に違う操作ログの番号が表示される

```
npm run backup:verify -- 今の内容.json 変わる前.json
```

3. 書き換えられていた場合は、「2. 復元」の手順で戻す。復元などの正当な作業が原因の場合だけ、理由を書いて警告を解除する

利用者の画面だけに警告が出ているときは、同じように確認し、本人が「帳簿データの控え」画面で解除する。
