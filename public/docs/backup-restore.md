# バックアップ・復元手順

バックアップは、すべての操作ログを1つのJSONファイルにしたものです。このファイルが1つあれば、訂正・取消の履歴を含めて帳簿全体を復元できます。

## 1. 自動バックアップ

| 保存先 | 方法 | 頻度 |
|---|---|---|
| Cloudflare Workers KV | アプリが自動で保存 | 毎日 3:15(日本時間)。変更がない日は確認日時だけを更新 |
| PC・外付けディスクなど | 「バックアップ」画面の「この端末へダウンロード」 | 毎月の入力後 |
| NASなど(任意) | `scripts/pull-backup.sh` を定期実行 | 毎日を推奨 |

Workers KVは帳簿と同じCloudflareアカウントにあり、削除を防ぐ設定もありません。誤って消した場合やアカウントが使えなくなる場合に備え、PCやNASなど外部への保存も必ず続けてください。

KVに保存したファイルは、アプリが動かないときでも次の手順で取り出せます。

```
npx wrangler kv key list --binding BACKUP --remote --prefix backups/
npx wrangler kv key get --binding BACKUP --remote "〔ファイル名〕" > ledger.json
```

無料プランで保存できる量は1GBまでです。超えると保存に失敗し、アプリに警告が表示されます。

## 2. NAS・PCへの自動取得の設定

1. Cloudflare Zero Trustの管理画面でサービストークンを作成し、Client IDとClient Secretを控える
2. 帳簿のAccessアプリケーションに、アクションが「Service Auth」、対象がこのトークンのポリシーを追加する
3. `npx wrangler secret put BACKUP_CLIENT_ID` を実行し、Client IDを登録する
4. NASやPCに次の内容の設定ファイルを作り、本人だけが読める権限(600)にする

```
export LEDGER_URL=https://〔アプリのURL〕
export CF_ACCESS_CLIENT_ID=〔Client ID〕
export CF_ACCESS_CLIENT_SECRET=〔Client Secret〕
export BACKUP_DIR=〔保存先フォルダー〕
```

5. cronなどで毎日実行する

```
30 4 * * * . /home/〔ユーザー〕/.ledger-backup.env && /〔配置場所〕/scripts/pull-backup.sh
```

このトークンでできるのはバックアップの取得だけです。有効期限が切れると取得が止まるので、期限を予定表に登録してください。

## 3. 復元テスト(年1回以上)

本番のデータには触れず、手元のPCだけで確認します。

1. 保存先からバックアップファイルを1つ選ぶ
2. ファイルを検査する。仕訳件数と期末残高の合計が表示される

```
npm run backup:verify -- ledger-20270401.json
```

3. テスト用のデータベースに復元して起動する

```
npm run restore:sql -- ledger-20270401.json restore.sql
npx wrangler d1 migrations apply DB --local --persist-to .wrangler/restore-test
npx wrangler d1 execute DB --local --persist-to .wrangler/restore-test --file restore.sql
npx wrangler dev --persist-to .wrangler/restore-test
```

4. `http://localhost:8787` を開き、仕訳件数、残高試算表、訂正履歴が本番と一致することを確認する
5. 結果を運用規程の「復元テストの記録」に書き、`restore.sql` と `.wrangler/restore-test` を削除する

## 4. 本番の復元

元のデータベースは消さず、新しいデータベースに復元して切り替えます。

1. 使用するバックアップを「3. 復元テスト」の手順2で検査する
2. 新しいデータベースを作り、表示されたIDを `wrangler.jsonc` の `database_id` に、名前を `database_name` に設定する

```
npx wrangler d1 create aoiro-ledger-2
```

3. テーブルを作り、データを復元する

```
npm run migrate:remote
npm run restore:sql -- ledger-20270401.json restore.sql
npx wrangler d1 execute DB --remote --file restore.sql
```

4. `npm run deploy` で公開し、仕訳件数と残高を確認する
5. バックアップより後に入力した仕訳があれば、入力し直す
6. `restore.sql` を削除し、復元した日時と理由を記録する

## 5. 誤操作を戻すとき

誤って登録・訂正・取消した仕訳は、復元ではなく、アプリの訂正・取消や再登録で直します。

D1のTime Travel機能は、本番のデータベースには使わないでください。データベース全体を過去の時点に上書きするため、その時点より後の登録・訂正・取消の履歴が帳簿から消え、優良な電子帳簿の要件を満たせなくなるおそれがあります。データベースが壊れた場合も、「4. 本番の復元」の手順で新しいデータベースに復元します。
