# aoiro-ledger

個人事業主のための、複式簿記の記帳アプリです。1つの環境を複数の事業者で使え、帳簿は利用者ごとに分かれます。青色申告の仕訳帳と総勘定元帳を「優良な電子帳簿」として保存することを目的に、訂正・削除履歴、遅延入力の表示、帳簿間の相互移動、組み合わせ検索を備えています。申告書の作成と送信は行いません。

- 実行環境: Cloudflare Workers + D1 + Workers KV(バックアップ)。認証は Cloudflare Access
- 経理方式: 税抜経理
- 同梱文書: [システム概要書](public/docs/system-overview.md) / [操作説明書](public/docs/operation-manual.md) / [運用規程](public/docs/operating-rules.md) / [復元手順](public/docs/backup-restore.md)

> このリポジトリに帳簿データやバックアップを入れないでください。

## ローカルで試す

Node.js 22.13以降が必要です。

```sh
npm install
cp .dev.vars.example .dev.vars
npm run dev        # http://localhost:8787
```

データは `.wrangler/` に保存されます。ローカルでは自動バックアップが動かないため、実際の記帳には公開環境を使ってください。公開した後の試し入力も、本番の帳簿に記録を残さないよう、ローカルで行ってください。

## 公開する

1. データベースとバックアップ先を作る

   ```sh
   npm install
   npx wrangler login
   npx wrangler d1 create aoiro-ledger
   npx wrangler kv namespace create aoiro-ledger-backup
   ```

   `wrangler.jsonc` の `database_id` と `kv_namespaces` の `id` には、このリポジトリの作者の環境のIDが入っている。表示された自分のIDに書き換えてコミットする(秘密情報ではない)

2. IDを書き換えてから、`npm run migrate:remote` でテーブルを作り、`npm run deploy` で公開する。この時点では認証が未設定なので、すべてのアクセスが拒否される
3. Cloudflareの管理画面で Zero Trust(Freeプラン)を有効にする。無料でも支払い方法の登録が必要。次に Workers & Pages → `aoiro-ledger` → 「Domains」タブで、workers.dev のアドレスに Cloudflare Access を有効にし、許可するメールアドレスを自分だけにする。続けて、パスキーでログインできるようにする
   - Zero Trust → Integrations → Identity providers → 「Add an identity provider」で「Passkeys」を追加する
   - Access controls → Applications → 帳簿のアプリケーションの「Login methods」で「Passkeys」を許可する。ログイン方法はパスキーだけでもよい。その場合、パスキーの登録時の本人確認には、メールで届くコードを使う
4. 表示された値と自分のメールアドレスを登録する

   ```sh
   npx wrangler secret put TEAM_DOMAIN     # https://<チーム名>.cloudflareaccess.com(末尾に / を付けない)
   npx wrangler secret put POLICY_AUD      # AccessアプリケーションのAUDタグ
   npx wrangler secret put ADMIN_EMAIL     # 管理者のメールアドレス
   ```

5. アプリを開いて初期設定をし、管理者メニューの「バックアップ」画面で「今すぐバックアップ」を実行する
6. ほかの利用者を加えるときは、管理者メニューの「利用者の管理」にメールアドレスを登録し、手順3のAccessのポリシーにも同じアドレスを追加する。利用者ごとに空の帳簿ができ、ほかの人の帳簿は見えない。パスキーは、各自がログイン画面で最初に1回登録する
7. 次の「Google Driveへの自動保存」を設定する

### Google Driveへの自動保存

すべての帳簿を、毎月1日にGoogle Driveへ保存します。

1. Cloudflareの Zero Trust → Access controls → Service credentials → Service Tokens でトークンを作り、Client IDとClient Secretを控える(Secretは一度しか表示されない)
2. 帳簿のAccessアプリケーションに、アクションが「Service Auth」、対象がこのトークンのポリシーを追加する
3. `npx wrangler secret put BACKUP_CLIENT_ID` で、Client IDを登録する
4. `https://script.google.com` で新しいプロジェクトを作り、[scripts/google-drive-backup.gs](scripts/google-drive-backup.gs) の内容を貼り付ける
5. 「プロジェクトの設定」の「スクリプト プロパティ」に、`LEDGER_URL`(アプリのアドレス)、`CF_ACCESS_CLIENT_ID`、`CF_ACCESS_CLIENT_SECRET` を追加する
6. 関数「setup」を実行して許可し、Google Driveに「青色帳簿バックアップ」フォルダーができたことを確認する

保存に失敗すると、Googleから通知メールが届きます。スクリプトとフォルダーは共有しないでください。トークンに期限を付けた場合は、切れる前に更新してください。

### 管理者メニュー

アプリの管理者には、メニューの一番下に「管理者メニュー」が表示されます。自動バックアップの停止など、管理者が対応する異常があると、「バックアップ」に「要確認」と表示され、「青色帳簿」の右(幅の狭い画面では「メニュー」のボタン)にも「!」が付きます。

| 画面 | 内容 |
|---|---|
| 利用者の管理 | 利用者の追加、メールアドレスの変更、停止と再開。追加したときは、CloudflareのAccessのポリシーにも同じメールアドレスを追加する |
| バックアップ | 利用者全員分のバックアップの状況、今すぐ保存、不一致の警告の解除 |
| 復元手順 | バックアップから帳簿を戻す手順 |

管理者の画面にも、ほかの利用者の帳簿の内容は表示されません。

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

## 構成

帳簿の正本は、追記専用の操作ログです。すべての利用者の帳簿を `log` テーブルに持ち、`ledger` 列の帳簿番号で分けます(管理者の帳簿が1)。読み書きは `src/ledgers.js` に集め、ほかの帳簿の行が混ざらないようにしています。仕訳や科目を変更すると新しい版が追加され、画面の帳簿と集計はすべてこのログから計算します。`UPDATE` と `DELETE` はデータベースのトリガーで拒否されます。トリガーを外すなどして直接書き換えた場合は、KVとブラウザに控えた指紋(SHA-256)との照合で検出します。

| 場所 | 内容 |
|---|---|
| `public/shared/core.js` | 検査、残高、消費税、決算書、検索、CSVの計算。ブラウザとサーバーで共用 |
| `public/app.js` | 画面の入口 |
| `public/ui/` | 画面の部品、状態と通信、メニューと画面の切り替え |
| `public/pages/` | 各画面。新しい画面は `router.js` の `pages` に登録する |
| `src/` | 認証、帳簿ごとのログの読み書き、利用者の登録、バックアップ |
| `scripts/` | バックアップの検査、復元、外部への取得、画面ファイルのWorkerへの組み込み(公開時に自動実行) |

テストは `npm test` で実行します。画面のテストにはGoogle Chromeを使います。別の場所のChromeやChromiumを使うときは、環境変数 `CHROME_PATH` に実行ファイルの場所を指定します。

## 対応していないもの

一般課税の消費税計算、棚卸(期首・期末商品)、減価償却費の自動計算、税込経理には対応していません。税制は変わるため、申告の前に国税庁の最新情報を確認してください。

## ライセンス

[MIT License](LICENSE)
