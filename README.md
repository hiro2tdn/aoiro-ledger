# aoiro-ledger

個人事業主1名のための、複式簿記の記帳アプリです。青色申告の仕訳帳と総勘定元帳を「優良な電子帳簿」として保存することを目的に、訂正・削除履歴、遅延入力の表示、帳簿間の相互移動、組み合わせ検索を備えています。申告書の作成と送信は行いません。

- 実行環境: Cloudflare Workers + D1 + Workers KV(バックアップ)。認証は Cloudflare Access
- 経理方式: 税抜経理
- 同梱文書: [システム概要書](public/docs/system-overview.md) / [操作説明書](public/docs/operation-manual.md) / [運用規程](public/docs/operating-rules.md) / [バックアップ・復元手順](public/docs/backup-restore.md)

> このリポジトリに帳簿データやバックアップを入れないでください。

## ローカルで試す

Node.js 22.13以降が必要です。

```sh
npm install
cp .dev.vars.example .dev.vars
npm run dev        # http://localhost:8787
```

データは `.wrangler/` に保存されます。ローカルでは自動バックアップが動かないため、実際の記帳には公開環境を使ってください。

## 公開する

1. データベースとバックアップ先を作る。表示されたIDを `wrangler.jsonc` の `database_id` と `kv_namespaces` の `id` に書く

   ```sh
   npx wrangler login
   npx wrangler d1 create aoiro-ledger
   npx wrangler kv namespace create aoiro-ledger-backup
   npm run migrate:remote
   ```

2. `npm run deploy` で公開する。この時点では認証が未設定なので、すべてのアクセスが拒否される
3. Cloudflareの管理画面で Zero Trust(Freeプラン)を有効にする。無料でも支払い方法の登録が必要。次に Workers & Pages → `aoiro-ledger` → 「Domains」タブで、workers.dev のアドレスに Cloudflare Access を有効にし、許可するメールアドレスを自分だけにする
4. 表示された値と自分のメールアドレスを登録する

   ```sh
   npx wrangler secret put TEAM_DOMAIN     # https://<チーム名>.cloudflareaccess.com
   npx wrangler secret put POLICY_AUD      # AccessアプリケーションのAUDタグ
   npx wrangler secret put ALLOWED_EMAIL   # 利用者のメールアドレス
   ```

5. アプリを開いて初期設定をし、「バックアップ」画面で「今すぐバックアップ」を実行する
6. [バックアップ・復元手順](public/docs/backup-restore.md)に従って、PCやNASなどCloudflare以外にも保存し、復元テストをする

### 変更を公開する

CloudflareのWorkers BuildsでこのリポジトリをWorkerに接続しておくと、`main` に入れた変更が自動で公開されます(Workers & Pages → `aoiro-ledger` → Settings → Builds → Connect)。

| 項目 | 値 |
|---|---|
| 本番ブランチ | `main` |
| ビルドコマンド | `node --test test/core.test.mjs`(失敗すると公開されない) |
| デプロイコマンド | `npx wrangler deploy` |
| 本番以外のブランチのビルド | 無効 |

プルリクエストでは、GitHub Actionsの `test` が公開用のビルド(公開はしない)とテストを確認します。`main` のルールで `test` の成功を必須にしているため、失敗するとマージできません。

`migrations/` を追加したときは自動では反映されないため、`main` に入れる前にバックアップを取り、`npm run migrate:remote` を実行してください。

## テスト用の環境

試し入力や動作確認には、本番とは別のアプリ `aoiro-ledger-test` を使います。データベースとバックアップ先も別なので、何を入力しても本番の帳簿には影響しません。画面の右下に「テスト用」と表示されます。

| | 本番 | テスト用 |
|---|---|---|
| アプリ | `aoiro-ledger` | `aoiro-ledger-test` |
| データベース(D1) | `aoiro-ledger` | `aoiro-ledger-test` |
| バックアップ先(KV) | `aoiro-ledger-backup` | `aoiro-ledger-backup-test` |
| テーブルの作成 | `npm run migrate:remote` | `npm run migrate:test` |
| 公開 | `npm run deploy` | `npm run deploy:test` |

認証は本番と別に設定します。「公開する」の手順3と同じように、テスト用アプリにも Cloudflare Access を有効にし、手順4のコマンドに `--env test` を付けて3つの値を登録します(`POLICY_AUD` は本番と異なります)。登録するまで、すべてのアクセスが拒否されます。

Workers Buildsで自動公開する場合は、`aoiro-ledger-test` にもこのリポジトリを接続し、デプロイコマンドを `npx wrangler deploy --env test` にします。`--env test` を忘れると本番のデータベースにつながりますが、アプリがアドレスとの食い違いを検出してアクセスを拒否します。

`migrations/` を追加したときは、先にテスト用へ反映して確認してから本番に反映します。

## 構成

全データの正本は、追記専用の `log` テーブル1つです。仕訳や科目を変更すると新しい版が追加され、画面の帳簿と集計はすべてこのログから計算します。`UPDATE` と `DELETE` はデータベースのトリガーで拒否されます。

| 場所 | 内容 |
|---|---|
| `public/shared/core.js` | 検査、残高、消費税、決算書、検索、CSVの計算。ブラウザとサーバーで共用 |
| `public/app.js` | 画面 |
| `src/` | 認証、ログへの追加、バックアップ |
| `scripts/` | バックアップの検査、復元、外部への取得、画面ファイルのWorkerへの組み込み(公開時に自動実行) |

テストは `npm test` で実行します。

## 対応していないもの

一般課税の消費税計算、棚卸(期首・期末商品)、減価償却費の自動計算、税込経理には対応していません。税制は変わるため、申告の前に国税庁の最新情報を確認してください。
